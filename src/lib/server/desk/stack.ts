import {ulid} from 'ulid';
import {z} from 'zod';
import db from '../db';
import {CoreError,getNovel,saveProse,updateCard,versionSnapshot} from '../core';
import {bringBack,exactly,lostLines,type FoundLine,type Slip,type Swap} from '../../desk';
import {cleanDraft} from '../../theatre';
import {activeChat} from '../ai/chats';
import {getPrompt} from '../ai/prompts';
import {draftOutput} from '../ai/providers';
import {getConfig} from '../ai/settings';
import {scenePlots} from './plots';
import {useIfDone} from '../usage';
import {applyEdits} from './steer';
import {tableAt,type Kit} from './table';

export const stack='stack';
const {jobs,slipRows,slip,lay,mark,change,say,begin,strong,light,progress}=tableAt(stack);
const id=z.string().min(1).max(200),words=z.string().trim().min(1).max(4000);
const action=z.discriminatedUnion('action',[
 z.object({action:z.enum(['check','carry']),text:words}),
 z.object({action:z.literal('voice'),text:words,scenes:z.array(id).min(1).max(200)}),
 z.object({action:z.enum(['go-on','drop']),id}),
 z.object({action:z.literal('swap'),id,index:z.number().int().min(0),off:z.boolean()}),
 z.object({action:z.enum(['keep','undo']),batch:id}),
 z.object({action:z.literal('back'),scene:id,version:id,lines:z.array(z.number().int().min(0)).min(1).max(2000)}),
 z.object({action:z.literal('stop')}),
]);
type Piece={id:string;type:string;title:string;text:string};
const sceneOrder='c.position IS NULL,c.position,c.id,s.position,s.id';
const scenes=(novel:string):(Piece&{chapter:string})[]=>(db.prepare(`SELECT s.id,'scene' type,s.title,p.text,coalesce(c.title,'') chapter FROM cards s LEFT JOIN cards c ON c.id=s.parent_id JOIN scene_prose p ON p.scene_id=s.id WHERE s.novel_id=? AND s.type='scene' AND trim(p.text)!='' ORDER BY ${sceneOrder}`).all(novel) as any[]);
const cards=(novel:string):Piece[]=>db.prepare("SELECT id,type,title,body text FROM cards WHERE novel_id=? AND trim(body)!='' AND type!='style' ORDER BY type,position,id").all(novel) as any[];
/** The words a change replaces: a scene's prose, or any other card's body. */
function current(novel:string,target:string,type:string){
 const card=db.prepare('SELECT * FROM cards WHERE id=? AND novel_id=?').get(target,novel) as any;
 if(!card)return null;
 const prose=type==='scene'?db.prepare('SELECT text,rev FROM scene_prose WHERE scene_id=?').get(target) as {text:string;rev:number}|undefined:undefined;
 return type==='scene'?{text:prose?.text||'',rev:prose?.rev??0,title:card.title}:{text:card.body as string,rev:card.rev as number,title:card.title};
}
function write(novel:string,target:string,type:string,text:string,rev:number,note:string,source='ai'){
 if(type==='scene')saveProse(target,{text,baseRev:rev},{source,note});else updateCard(target,{body:text,baseRev:rev},{source,note});
}

const findPrompt=`Read these pieces of a novel and its cards as data. The novelist names one fact or decision. List every line that states it, implies it or depends on it, whether or not it agrees. Include short lines that never name it but would read wrongly if it changed, such as a count, a date or an age worked out from it.
Return only JSON: {"lines":[{"piece":1,"quote":"one whole sentence copied exactly from that piece","says":"what it says about this, in a few words"}]}. Return {"lines":[]} if there are none.`;
const findReply=z.object({lines:z.array(z.object({piece:z.coerce.number().int(),quote:z.string().trim().min(1).max(1500),says:z.string().max(300).default('')})).max(200)});
const oddReply=z.object({answer:z.string().trim().min(1).max(2000),odd:z.array(z.object({line:z.coerce.number().int(),why:z.string().max(400).default(''),replace:z.string().max(3000).default('')})).max(200).default([])});
const oddEnd=`
Return only JSON: {"answer":"one to three plain sentences","odd":[{"line":1,"why":"a few words","replace":"the whole line rewritten"}]}. Change as little of each line as you can and keep its voice. A character who is lying or mistaken on purpose is not an error.`;
const checkPrompt=`
These are all the lines in a novel about one fact. Say what the book tells us, and find the lines that disagree with the rest.`+oddEnd;
const carryPrompt=`
The novelist has made a decision. These are all the lines in the book it could touch. Find the ones that are no longer true, and rewrite each so that it is.`+oddEnd;
const voicePrompt=`
Rewrite this scene in the voice the novelist describes. Keep every event, fact, name, line of information and their order. Change how it is told, never what happens. Keep about the same length.
Return only the scene.`;

/** The light model turns through the whole book, stopping at each line that matters. */
async function scan(kit:Kit,said:string):Promise<FoundLine[]>{
 const pieces=[...cards(kit.novel),...scenes(kit.novel)],piles:Piece[][]=[];
 let size=0;
 for(const p of pieces){if(!piles.length||size+p.text.length>60000){piles.push([]);size=0}piles.at(-1)!.push(p);size+=p.text.length}
 if(!pieces.length)throw new CoreError(409,'There is nothing written to look through yet.');
 const found:FoundLine[]=[],seen=new Set<string>();
 let done=0;
 for(const pile of piles){
  kit.status('Looking through '+(done+1)+' to '+(done+pile.length)+' of '+pieces.length+' scenes and cards');
  const reply=await light(kit,findReply,findPrompt,JSON.stringify({looking_for:said,pieces:pile.map((p,i)=>({piece:i+1,kind:p.type,title:p.title,text:p.text}))}),6000);
  for(const l of reply.lines){
   const p=pile[l.piece-1],quote=p&&exactly(p.text,l.quote);
   if(!quote||seen.has(p.id+quote))continue;
   seen.add(p.id+quote);found.push({card:p.id,title:p.title,type:p.type,quote,says:l.says,odd:false});
  }
  done+=pile.length;
 }
 return found;
}
async function look(kit:Kit,said:string,decision:boolean){
 const found=await scan(kit,said);
 if(!found.length)return say(kit.novel,'assistant','I looked through the whole book and found no line about that.');
 kit.status(decision?'Working out what it changes':'Comparing the lines');
 const reply=await strong(kit,oddReply,getPrompt('preamble')+(decision?carryPrompt:checkPrompt),JSON.stringify({[decision?'decision':'fact']:said,lines:found.map((l,i)=>({line:i+1,from:l.title,kind:l.type,text:l.quote,says:l.says}))}));
 const swaps=new Map<string,Swap[]>();
 for(const o of reply.odd){
  const line=found[o.line-1];
  if(!line||line.odd)continue;
  line.odd=true;
  if(o.replace.trim()&&o.replace.trim()!==line.quote)swaps.set(line.card,[...(swaps.get(line.card)||[]),{find:line.quote,replace:o.replace.trim(),why:o.why}]);
 }
 clear(kit.novel);
 const batch=ulid();
 lay(kit,[{kind:'found',title:said,body:reply.answer,found,decision,batch},...[...swaps].flatMap(([target,list])=>{
  const line=found.find(l=>l.card===target)!,now=current(kit.novel,target,line.type),result=now&&applyEdits(now.text,list);
  return now&&result?.changed?[{kind:'change' as const,title:line.title,body:line.type,target,before:now.text,after:result.text,swaps:list,batch}]:[];
 })]);
 say(kit.novel,'assistant',reply.answer);
}
/** One scene in the new voice. A reply that lost a good part of the scene is asked for again, then refused. */
async function retell(kit:Kit,note:string,scene:Piece){
 const voice=(db.prepare("SELECT body FROM cards WHERE novel_id=? AND type='style' AND subtype='book'").get(kit.novel) as any)?.body||'',count=(t:string)=>t.split(/\s+/).filter(Boolean).length;
 for(let attempt=0;;attempt++){
  let raw='';
  for await(const delta of kit.provider.stream({model:kit.c.modelWrite,system:getPrompt('preamble')+voicePrompt,messages:[{role:'user',content:'How this book sounds:\n'+voice+'\n\nThe new voice: '+note+'\n\nThe scene, “'+scene.title+'”:\n'+scene.text}],...draftOutput(kit.c,16000),temperature:kit.c.temps?.write??.8,signal:kit.signal}))raw+=delta;
  const text=raw.trim()?cleanDraft(raw):'';
  if(count(text)>=count(scene.text)*.6)return text;
  if(attempt)throw new CoreError(502,'“'+scene.title+'” came back with parts missing, twice. It is as it was. The scenes before it are ready.');
  kit.status('“'+scene.title+'” came back short, so it is trying again');
 }
}
async function workDown(kit:Kit,wanted:string,count:number){
 for(let i=0;i<count;i++){
  const set=slip(kit.novel,wanted),[next,...queue]=set.queue||[];
  if(!next)return;
  const scene=scenes(kit.novel).find(s=>s.id===next);
  if(scene){
   kit.status('Rewriting “'+scene.title+'”'+(count>1?', '+queue.length+' to go after it':''));
   const text=await retell(kit,set.title,scene);
   db.transaction(()=>{lay(kit,[{kind:'change',title:scene.title,body:'scene',target:scene.id,before:scene.text,after:text,whole:true,batch:set.batch}]);change(set.id,{queue})})();
  }else change(set.id,{queue});
 }
}
/** Only one set is on the table at a time. The last one is put aside, not deleted. */
const clear=(novel:string)=>db.prepare(`UPDATE suggestions SET status='aside',resolved_at=? WHERE novel_id=? AND scope='${stack}' AND status='slip'`).run(Date.now(),novel);
const changes=(novel:string,batch:string,status:string)=>slipRows(novel,"status=? AND json_extract(payload,'$.batch')=?",status,batch).filter(s=>s.kind==='change');

/** Every scene and card in the set changes together, or none does. */
function keep(novel:string,batch:string){return db.transaction(()=>{
 const set=changes(novel,batch,'slip');
 if(!set.length)throw new CoreError(404,'There is nothing here to keep.');
 for(const s of set){
  const now=current(novel,s.target!,s.body);
  if(!now||now.text!==s.before)throw new CoreError(409,'“'+s.title+'” has changed since this was prepared, so nothing was kept. Set it aside, or run this again.');
  if(s.after!==s.before)write(novel,s.target!,s.body,s.after!,now.rev,'Changed through the whole book');
  mark(s.id,'kept');
 }
 return {ok:true};
})()}
function undo(novel:string,batch:string){return db.transaction(()=>{
 const set=changes(novel,batch,'kept');
 if(!set.length)throw new CoreError(404,'There is nothing to undo here.');
 for(const s of set){
  const now=current(novel,s.target!,s.body);
  if(!now||now.text!==s.after)throw new CoreError(409,'You have changed “'+s.title+'” since keeping this. Nothing was undone, so your words are safe.');
  if(s.after!==s.before)write(novel,s.target!,s.body,s.before!,now.rev,'Undid a change made through the whole book','restore');
  mark(s.id,'slip');
 }
 return {ok:true};
})()}
/** An earlier text of one scene, only if it is that scene's. */
function earlier(novel:string,scene:string,version:string){
 const row=db.prepare("SELECT v.id FROM versions v JOIN cards c ON c.id=v.card_id WHERE v.id=? AND v.card_id=? AND c.novel_id=? AND c.type='scene'").get(version,scene,novel);
 if(!row)throw new CoreError(404,'That version is not one of this scene’s.');
 return String(versionSnapshot(version).prose||'');
}

export function stackAction(novel:string,input:unknown){
 getNovel(novel);
 const op=action.parse(input);
 return useIfDone('stack.'+op.action,()=>act(novel,op));
}
function act(novel:string,op:z.infer<typeof action>){
 switch(op.action){
  case 'check':case 'carry':{const result=begin(novel,op.text,kit=>look(kit,op.text,op.action==='carry'));say(novel,'user',op.text);return result}
  case 'voice':{
   const known=new Set(scenes(novel).map(s=>s.id)),queue=[...new Set(op.scenes)].filter(s=>known.has(s));
   if(!queue.length)throw new CoreError(400,'Choose at least one written scene.');
   const result=begin(novel,op.text,async kit=>{
    clear(novel);const batch=ulid();
    lay(kit,[{kind:'voice',title:op.text,body:String(queue.length),queue,batch}]);
    await workDown(kit,slipRows(novel,"status='slip'").find(s=>s.kind==='voice')!.id,1);
   });
   say(novel,'user',op.text);
   return result;
  }
  case 'go-on':{const set=slip(novel,op.id);if(set.kind!=='voice'||!set.queue?.length)throw new CoreError(409,'There are no scenes left to rewrite.');return begin(novel,'',kit=>workDown(kit,op.id,set.queue!.length))}
  case 'drop':slip(novel,op.id);mark(op.id,'aside');return {ok:true};
  case 'swap':{
   const s=slip(novel,op.id),swaps=s.swaps?.map((x,i)=>i===op.index?{...x,off:op.off}:x);
   if(!swaps?.[op.index])throw new CoreError(400,'That line is not here.');
   change(s.id,{swaps,after:applyEdits(s.before!,swaps.filter(x=>!x.off)).text});
   return {ok:true};
  }
  case 'keep':return keep(novel,op.batch);
  case 'undo':return undo(novel,op.batch);
  case 'back':return db.transaction(()=>{
   const old=earlier(novel,op.scene,op.version),now=current(novel,op.scene,'scene')!,after=bringBack(old,now.text,op.lines);
   if(after===now.text)throw new CoreError(400,'Those lines are already there.');
   const batch=ulid(),key=ulid();
   db.prepare(`INSERT INTO suggestions(id,novel_id,origin,scope,action,payload,what,why,preview,fingerprint,status,created_at) VALUES(?,?,'user','${stack}','create_card',?,?,'','',?,'slip',?)`).run(key,novel,JSON.stringify({kind:'change',title:now.title,body:'scene',target:op.scene,before:now.text,after,batch}),now.title,'slip:'+key,Date.now());
   keep(novel,batch);
   return {batch};
  })();
  case 'stop':jobs.get(novel)?.abort.abort();return {ok:true};
 }
}
export function stackState(novel:string,look:{scene?:string|null;version?:string|null}){
 const info=getNovel(novel) as any,{working,error,last}=progress(novel),chat=activeChat(novel,stack),pile=scenes(novel);
 const slips=slipRows(novel,"status='slip'"),head=slips.filter(s=>s.kind==='found'||s.kind==='voice').at(-1);
 const show=(s:Slip)=>{const now=current(novel,s.target!,s.body);return {id:s.id,status:s.status,title:s.title,type:s.body,target:s.target!,whole:!!s.whole,before:s.whole?s.before:'',after:s.whole?s.after:'',swaps:s.swaps||[],stale:s.status==='slip'&&now?.text!==s.before}};
 const set=head?[...changes(novel,head.batch!,'slip'),...changes(novel,head.batch!,'kept')].map(show):[];
 const message=chat?db.prepare('SELECT role,text FROM messages WHERE chat_id=? ORDER BY created_at DESC,rowid DESC LIMIT 1').get(chat.id) as {role:string;text:string}|undefined:undefined;
 const laid=last&&db.prepare('SELECT 1 FROM suggestions WHERE turn_id=? LIMIT 1').get(last.id);
 const scene=look.scene?pile.find(s=>s.id===look.scene):undefined;
 let previous='';
 // Only versions whose words differ from the one after them are worth offering.
 const versions=scene?(db.prepare('SELECT id,note,created_at at FROM versions WHERE card_id=? ORDER BY created_at DESC,id DESC LIMIT 60').all(scene.id) as {id:string;note:string;at:number}[]).flatMap(v=>{const text=String(versionSnapshot(v.id).prose||''),same=!text.trim()||text===scene.text||text===previous;previous=text;return same?[]:[{...v,lost:lostLines(text,scene.text).length}]}):[];
 const old=scene&&look.version?earlier(novel,scene.id,look.version):'';
 return {novel:{id:info.id,title:info.title},ready:!!getConfig(),working,error,reply:!laid&&message?.role==='assistant'?message.text:'',
  plots:scenePlots(novel),scenes:pile.map(s=>({id:s.id,title:s.title,chapter:s.chapter,words:s.text.split(/\s+/).filter(Boolean).length})),
  head:head?{id:head.id,kind:head.kind,title:head.title,body:head.body,batch:head.batch!,found:head.found||[],decision:!!head.decision,left:head.queue?.length||0}:null,set,
  scene:scene?{id:scene.id,title:scene.title,text:scene.text}:null,versions,earlier:old?{id:look.version!,text:old,lost:lostLines(old,scene!.text)}:null};
}
