import {ulid} from 'ulid';
import {z} from 'zod';
import db from '../db';
import {CoreError,getNovel,saveProse,updateCard,versionSnapshot} from '../core';
import {bringBack,exactly,lostLines,quoted,type FoundLine,type LooseEnd,type Slip,type Swap} from '../../desk';
import {cleanDraft} from '../../theatre';
import {activeChat} from '../ai/chats';
import {getPrompt} from '../ai/prompts';
import {draftOutput} from '../ai/providers';
import {getConfig} from '../ai/settings';
import {scenePlots} from './plots';
import {useIfDone} from '../usage';
import {applyEdits} from './steer';
import {assemble} from '../ai/context';
import {pencilIn} from './board';
import {byName,craft,namedCards} from './edits';
import {everyCard,tableAt,type Kit} from './table';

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
 z.object({action:z.literal('clash'),scenes:z.array(id).min(1).max(60,'Choose up to 60 scenes at a time.'),/** Things not in the book yet, which the scenes are checked against too. */considering:z.array(z.string().trim().min(1).max(20000)).max(20).default([])}),
 z.object({action:z.literal('loose'),text:z.string().trim().max(4000).default('')}),
 z.object({action:z.literal('pin'),id,end:z.number().int().min(0),idea:z.number().int().min(0)}),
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
Rewrite this scene in the voice the novelist describes. Keep every event, fact, name, line of information and their order. Change how it is told, never what happens. Keep about the same length. The rules of the book say how to write, so do not add a detail to the scene only because a rule names it.
Return only the scene.`;

const clashPrompt=`
Find what this scene contradicts in the rest of the book: facts, order of events, what someone knows, the rules of the world, or who a person is. Compare it only with the material you are given. A character who lies, is mistaken or has changed for a reason is not a contradiction. Something missing, unexplained or not yet planned is not one either. Most scenes have none.
Return only JSON: {"answer":"one or two plain sentences","issues":[{"quote":"one whole sentence copied exactly from the scene","source":"the exact words it contradicts, copied from the material","conflicts":"why both cannot be true, in one plain sentence","replace":"the scene's sentence rewritten so that it fits"}]}. Return {"answer":"...","issues":[]} when nothing clashes.`;
const clashReply=z.object({answer:z.string().trim().min(1).max(2000),issues:z.array(z.object({quote:z.string().trim().min(1).max(1500),source:z.string().trim().min(1).max(1500),conflicts:z.string().max(600).default(''),replace:z.string().max(3000).default('')})).max(40)});
const endsPrompt=`Read these scenes of a novel as data, in order. List every setup (something planted that a reader will expect to matter), every question the story raises and does not answer on the spot, every payoff of something earlier, and every escape from a tight corner.
Return only JSON: {"lines":[{"piece":1,"quote":"one whole sentence copied exactly from that piece","kind":"setup|question|payoff|escape","about":"a few words"}]}. Return {"lines":[]} if there are none.`;
const endsReply=z.object({lines:z.array(z.object({piece:z.coerce.number().int(),quote:z.string().trim().min(1).max(1500),kind:z.enum(['setup','question','payoff','escape']),about:z.string().max(300).default('')})).max(200)});
const loosePrompt=`
These lines are in story order. Say which of these are still open. A setup or question is "paid" when a later line pays it off or a planned beat will, and "open" when nothing does. An escape is "paid" when an earlier line makes it fair, and "unearned" when nothing does. Payoffs are listed only to help you decide. A question the ending is meant to leave open is not a loose end.
For each open setup or question, and each unearned escape, offer one to three beats that would settle it, each in a scene that exists. An unearned escape needs its setup in an earlier scene.
Return only JSON: {"answer":"one to three plain sentences","ends":[{"line":1,"state":"open|paid|unearned","why":"one plain sentence","ideas":[{"title":"two to seven words","what":"one to three plain sentences","scene":"exact scene title"}]}]}.`;
const looseReply=z.object({answer:z.string().trim().min(1).max(2000),ends:z.array(z.object({line:z.coerce.number().int(),state:z.enum(['open','paid','unearned']),why:z.string().max(600).default(''),ideas:z.array(z.object({title:z.string().trim().min(1).max(160),what:z.string().trim().min(1).max(2000),scene:z.string().max(200)})).max(5).default([])})).max(200)});

/** Pieces of the book, in piles a light model can read at once. */
function pilesOf(pieces:Piece[]){
 const piles:Piece[][]=[];let size=0;
 for(const p of pieces){if(!piles.length||size+p.text.length>60000){piles.push([]);size=0}piles.at(-1)!.push(p);size+=p.text.length}
 return piles;
}
/** One scene at a time, against the cards and what comes before it. A clash counts only when both lines are really in the book. */
async function contradictions(kit:Kit,wanted:string[],considering:string[]=[]){
 const all=scenes(kit.novel),chosen=all.filter(s=>wanted.includes(s.id)),fresh=considering.length?[{id:'',title:'What you are deciding',type:'idea',text:considering.join('\n')}]:[],book=[...cards(kit.novel),...all,...fresh],found:FoundLine[]=[],swaps=new Map<string,Swap[]>();
 for(const [i,s] of chosen.entries()){
  kit.status('Checking “'+s.title+'”'+(chosen.length>1?', '+(i+1)+' of '+chosen.length:''));
  const before=all.slice(Math.max(0,all.findIndex(x=>x.id===s.id)-6),all.findIndex(x=>x.id===s.id));
  const reply=await strong(kit,clashReply,craft('check')+clashPrompt,assemble(kit.novel,s.id,'check','Check this scene.',kit.c,1,true,false,[],undefined,stack).text+everyCard(kit.novel)+'\n\nThe scenes just before it:\n'+JSON.stringify(before.map(b=>({title:b.title,text:b.text.slice(-12000)})))+'\n\nThe scene to check, “'+s.title+'”:\n'+s.text+(fresh.length?'\n\nThe novelist is deciding these now. They are not in the book yet. Check the scene against them too, and copy "source" from here when the scene does not fit them. The first is their own question, which may state nothing:\n'+fresh[0].text:''));
  for(const x of reply.issues){
   const quote=exactly(s.text,x.quote),other=quote&&book.find(p=>quoted(p.text,x.source)&&!(p.id===s.id&&(x.source.includes(quote)||quote.includes(x.source))));
   if(!quote||!other||found.some(f=>f.card===s.id&&f.quote===quote))continue;
   found.push({card:s.id,title:s.title,type:'scene',quote,says:x.conflicts,odd:true,against:{card:other.id,title:other.title,type:other.type,quote:x.source}});
   if(x.replace.trim()&&x.replace.trim()!==quote)swaps.set(s.id,[...(swaps.get(s.id)||[]),{find:quote,replace:x.replace.trim(),why:x.conflicts}]);
  }
 }
 const title=chosen.length===1?'“'+chosen[0].title+'”':chosen.length+' scenes';
 if(!found.length)return say(kit.novel,'assistant','I checked '+title+' against your cards'+(fresh.length?', what you are deciding':'')+' and the scenes before, and found no contradiction.');
 clear(kit.novel);
 const batch=ulid(),answer=found.length===1?'One line does not fit with the rest of the book.':found.length+' lines do not fit with the rest of the book.';
 lay(kit,[{kind:'found',title,body:answer,found,contradictions:true,batch},...changesFor(kit.novel,found,swaps,batch)]);
 say(kit.novel,'assistant',answer);
}
async function loose(kit:Kit,said:string){
 const pieces=scenes(kit.novel),lines:{card:string;title:string;quote:string;kind:'setup'|'question'|'payoff'|'escape';about:string}[]=[];
 if(!pieces.length)throw new CoreError(409,'There is nothing written to look through yet.');
 let done=0;
 for(const pile of pilesOf(pieces)){
  kit.status('Reading '+(done+1)+' to '+(done+pile.length)+' of '+pieces.length+' scenes');
  const reply=await light(kit,endsReply,endsPrompt,JSON.stringify({looking_for:said,pieces:pile.map((p,i)=>({piece:i+1,title:p.title,text:p.text}))}),8000);
  for(const l of reply.lines){const p=pile[l.piece-1],quote=p&&exactly(p.text,l.quote);if(quote&&!lines.some(x=>x.card===p.id&&x.quote===quote))lines.push({card:p.id,title:p.title,quote,kind:l.kind,about:l.about})}
  done+=pile.length;
 }
 if(!lines.some(l=>l.kind!=='payoff'))return say(kit.novel,'assistant','I read every scene and found no loose ends.');
 kit.status('Matching setups to payoffs');
 const every=namedCards(kit.novel).filter(c=>c.type==='scene');
 const reply=await strong(kit,looseReply,craft('threads','payoff','escapes','earned')+loosePrompt,everyCard(kit.novel)+'\n\n'+JSON.stringify({novelist_asks:said,scenes_in_order:db.prepare(`SELECT s.title,coalesce(c.title,'') chapter FROM cards s LEFT JOIN cards c ON c.id=s.parent_id WHERE s.novel_id=? AND s.type='scene' ORDER BY ${sceneOrder}`).all(kit.novel),
  lines:lines.map((l,i)=>({line:i+1,scene:l.title,kind:l.kind,text:l.quote,about:l.about}))}));
 const seen=new Set<number>(),ends=reply.ends.flatMap((e):LooseEnd[]=>{
  const l=lines[e.line-1];
  if(!l||l.kind==='payoff'||seen.has(e.line))return [];
  seen.add(e.line);
  return [{card:l.card,title:l.title,quote:l.quote,kind:l.kind,state:e.state,why:e.why,ideas:e.state==='paid'?[]:e.ideas.flatMap(i=>{const scene=byName(every,i.scene);return scene?[{title:i.title,what:i.what,scene:scene.id}]:[]}).slice(0,3)}];
 });
 if(!ends.length)return say(kit.novel,'assistant','I read every scene and found no loose ends.');
 clear(kit.novel);
 lay(kit,[{kind:'loose',title:'Loose ends',body:reply.answer,ends,batch:ulid()}]);
 say(kit.novel,'assistant',reply.answer);
}
/** The light model turns through the whole book, stopping at each line that matters. */
async function scan(kit:Kit,said:string):Promise<FoundLine[]>{
 const pieces=[...cards(kit.novel),...scenes(kit.novel)],piles=pilesOf(pieces);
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
const changesFor=(novel:string,found:FoundLine[],swaps:Map<string,Swap[]>,batch:string)=>[...swaps].flatMap(([target,list])=>{
 const line=found.find(l=>l.card===target)!,now=current(novel,target,line.type),result=now&&applyEdits(now.text,list);
 return now&&result?.changed?[{kind:'change' as const,title:line.title,body:line.type,target,before:now.text,after:result.text,swaps:list,batch}]:[];
});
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
 lay(kit,[{kind:'found',title:said,body:reply.answer,found,decision,batch},...changesFor(kit.novel,found,swaps,batch)]);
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
  case 'clash':{
   const known=new Set(scenes(novel).map(s=>s.id)),chosen=op.scenes.filter(s=>known.has(s));
   if(!chosen.length)throw new CoreError(400,'Choose a written scene. Pencil is checked once you keep it.');
   return begin(novel,'',kit=>contradictions(kit,chosen,op.considering));
  }
  case 'loose':return begin(novel,op.text,kit=>loose(kit,op.text));
  case 'pin':return db.transaction(()=>{
   const s=slip(novel,op.id),end=s.ends?.[op.end],idea=end?.ideas[op.idea];
   if(!end||!idea)throw new CoreError(400,'That idea is not here.');
   if(idea.pinned)throw new CoreError(409,'That is on the board already.');
   pencilIn(novel,{title:idea.title,body:idea.what,kind:end.kind==='escape'?'setup':'payoff',scene:idea.scene});
   idea.pinned=true;change(s.id,{ends:s.ends});
   return {ok:true};
  })();
  case 'stop':jobs.get(novel)?.abort.abort();return {ok:true};
 }
}
export function stackState(novel:string,look:{scene?:string|null;version?:string|null}){
 const info=getNovel(novel) as any,{working,error,last}=progress(novel),chat=activeChat(novel,stack),pile=scenes(novel);
 const slips=slipRows(novel,"status='slip'"),head=slips.filter(s=>s.kind==='found'||s.kind==='voice'||s.kind==='loose').at(-1);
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
  plots:scenePlots(novel),titles:db.prepare("SELECT id,title FROM cards WHERE novel_id=? AND type='scene'").all(novel) as {id:string;title:string}[],scenes:pile.map(s=>({id:s.id,title:s.title,chapter:s.chapter,words:s.text.split(/\s+/).filter(Boolean).length})),
  head:head?{id:head.id,kind:head.kind,title:head.title,body:head.body,batch:head.batch!,found:head.found||[],decision:!!head.decision,clash:!!head.contradictions,ends:head.ends||[],left:head.queue?.length||0}:null,set,
  scene:scene?{id:scene.id,title:scene.title,text:scene.text}:null,versions,earlier:old?{id:look.version!,text:old,lost:lostLines(old,scene!.text)}:null};
}
