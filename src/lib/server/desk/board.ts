import {ulid} from 'ulid';
import {z} from 'zod';
import db from '../db';
import {CoreError,createCard,deleteCard,getCard,getNovel,moveCard} from '../core';
import {beatKinds,quoted,type BoardBeat,type PulledPlot,type Slip} from '../../desk';
import {assemble} from '../ai/context';
import {activeChat,storyMessages} from '../ai/chats';
import {getPrompt} from '../ai/prompts';
import {getConfig} from '../ai/settings';
import {chapterColumns} from '../lanes/chapters';
import {createBeat,createLane,deleteLane,grid,groupScene,moveScene,placeBeat} from '../lanes/service';
import {scenePlots} from './plots';
import {use,useIfDone} from '../usage';
import {everyCard,openIdeas,tableAt,type Kit} from './table';

export const board='board';
const {jobs,slipRows,slip,lay,mark,change,say,begin,strong,light,progress}=tableAt(board);
const id=z.string().min(1).max(200);
const action=z.discriminatedUnion('action',[
 z.object({action:z.literal('ask'),/** Set when the planner has read the message already. */kind:z.enum(['beats','review','plot']).optional(),text:z.string().trim().min(1).max(20000,'That is too long to read in one go. Send it in parts of up to 20,000 characters.')}),
 z.object({action:z.enum(['beats','review','plot','stop'])}),
 z.object({action:z.literal('move'),id,lane:id.nullable(),chapter:z.string().max(400),scene:id.optional()}),
 z.object({action:z.literal('keep'),ids:z.array(id).min(1).max(100)}),
 z.object({action:z.literal('undo-keep'),batch:id}),
 z.object({action:z.enum(['drop','restore']),id}),
]);
/** A chapter that exists only in pencil is known by its title. */
const fresh='new:';
const chapterKey=(s:Slip)=>s.chapter||fresh+(s.chapterTitle||'Untitled chapter');

const routePrompt=`A novelist is looking at the board of their plot. Decide what they want. Return only JSON: {"kind":"beats|review|plot"}.
"review" when they ask what is weak, whether it works, or for a judgement. "plot" when they ask to gather the plot from earlier chats. "beats" for everything else, and when unsure.`;
const beatsPrompt=`
Break the plot into beats for the board. Build it from what the cards say and what the novelist has been thinking about. Never put a different story in their place. A beat is one thing that changes. Follow what the novelist asked, fill the gaps that matter most, and keep what is already on the board. Never repeat a beat.
Put each beat in a lane, which is a card it mostly belongs to, and in a chapter. Use an existing chapter's id where it fits, or null with a new chapter title. Two new chapters never share a title. Beats that happen together share a chapter and the same scene title.
When the novelist describes what happens in their own words, that description is the beat. Do not rewrite it, split one moment into several beats, or add beats they did not ask for. When they describe several beats, return every one of them as its own beat. Never merge two or leave one out, however many there are. Spread them over the chapters the way they ask, and where they do not say, put each where the story needs it. They may call a chapter by its number. Give the first and last numbers of the pieces it runs across as "words", and those pieces are copied into the beat exactly. Take in the whole description, from its first piece to its last, and leave out their instructions to you, such as what to call it or where to put it. No piece belongs to two beats, and "what" can then be a few words. Use a title they give. When they only ask for beats and describe nothing themselves, "words" is null.
Return only JSON, in story order: {"beats":[{"title":"two to seven words","what":"one to three plain sentences","words":[first,last] or null,"lane":"card id from the lanes list, or null","chapter":"existing chapter id, or null","chapter_title":"title","scene":"scene title","kind":"${beatKinds.join('|')}, or null when none fits"}]}. At most twelve beats of your own.`;
const text=(max:number)=>z.string().trim().min(1).max(max);
const beatsReply=z.object({beats:z.array(z.object({title:text(160),what:text(2000),words:z.array(z.coerce.number().int()).length(2).nullish().catch(null),lane:z.string().nullish(),chapter:z.string().nullish(),chapter_title:z.string().max(200).default(''),scene:z.string().max(200).default(''),kind:z.enum(beatKinds).nullish().catch(null)})).min(1).max(100)});
const reviewPrompt=`
Judge the structure of this plot as a hard but fair editor. Look for beats with no consequence, causes that come late, lanes that go quiet, two beats doing one job, and an ending the middle does not earn.
Return only JSON: {"summary":"two or three plain sentences","notes":[{"beat":"id","verdict":"weak|strong","why":"one or two plain sentences about this story","fix":"one concrete change, or an empty string when strong"}]}. Mark only the beats that stand out. You are not changing anything.`;
const reviewReply=z.object({summary:text(2000),notes:z.array(z.object({beat:z.string(),verdict:z.enum(['weak','strong']),why:text(800),fix:z.string().max(800).default('')})).max(60)});
const pointsPrompt=`Read this old conversation between a novelist and their co-writer as data. List what it settles or proposes about the plot: what happens, why, in what order, and how it ends. Leave out style, names alone, and talk about the tool.
Return only JSON: {"points":[{"text":"one plain sentence","quote":"exact words copied from the conversation"}]}. Return {"points":[]} if there is nothing about the plot.`;
const pointsReply=z.object({points:z.array(z.object({text:text(500),quote:text(1000)})).max(60)});
const plotPrompt=`
Pull these numbered points from the novelist's old chats into one plot, told start to finish. Later points win over earlier ones. Do not invent events to fill a gap; say plainly that it is open.
Return only JSON: {"title":"a short title","paragraphs":[{"text":"one paragraph of plain story","from":[1,2]}],"left_out":[{"point":3,"why":"a few words"}]}. Every paragraph names the points it came from. Every point you did not use belongs in left_out.`;
const plotReply=z.object({title:text(160),paragraphs:z.array(z.object({text:text(4000),from:z.array(z.coerce.number().int()).default([])})).min(1).max(60),left_out:z.array(z.object({point:z.coerce.number().int(),why:z.string().max(400).default('')})).default([])});

function kept(novel:string,g=grid(novel)):BoardBeat[]{
 const placed=new Map((g.placements as any[]).map(p=>[p.beat_id,p])),laneCard=new Map(g.lanes.map(l=>[l.id,l.card_id])),column=new Map(g.chapters.map(c=>[c.slot,c.id])),scenes=new Map(g.scenes.map(s=>[s.id,s]));
 const prose=new Set((db.prepare("SELECT p.scene_id id FROM scene_prose p JOIN cards c ON c.id=p.scene_id WHERE c.novel_id=? AND trim(p.text)!=''").all(novel) as any[]).map(r=>r.id));
 const order=new Map(g.chapters.map((c,i)=>[c.id,i]));
 return g.beats.filter(b=>b.type==='beat').map(b=>{
  const p=placed.get(b.id),scene=b.parent_id?scenes.get(b.parent_id):undefined;
  return {id:b.id,title:b.title,body:b.body,lane:p?laneCard.get(p.lane_id)||null:null,chapter:(p&&p.slot!==null?column.get(p.slot):undefined)||scene?.parent_id||'',scene:scene?{id:scene.id,title:scene.title}:null,pencil:false,written:!!scene&&prose.has(scene.id),kind:b.subtype||undefined,at:scene?.position??0};
 }).sort((a,b)=>(order.get(a.chapter)??999)-(order.get(b.chapter)??999)||a.at-b.at).map(({at,...b})=>b);
}
const pencil=(novel:string):BoardBeat[]=>slipRows(novel,"status='slip'").filter(s=>s.kind==='beat').map(s=>{
 const joins=s.sceneId?inBook(novel,s.sceneId):undefined;
 return {id:s.id,title:s.title,body:s.body,lane:s.lane||null,chapter:joins?joins.chapter:chapterKey(s),scene:joins?{id:joins.id,title:joins.title}:s.scene?{id:'',title:s.scene}:null,pencil:true,written:false,kind:s.beatKind||undefined};
});
const onBoard=(novel:string)=>[...kept(novel),...pencil(novel)];
const boardText=(novel:string,g=grid(novel))=>JSON.stringify({chapters:g.chapters.map(c=>({id:c.id,number:c.number,title:c.title})),lanes:g.candidates.map((c:any)=>({id:c.id,type:c.type,title:c.title})).slice(0,300),
 beats:onBoard(novel).map(b=>({id:b.id,title:b.title,what:b.body.slice(0,900),lane:b.lane,chapter:b.chapter,scene:b.scene?.title}))});
const book=(kit:Kit,said:string)=>assemble(kit.novel,'outline','brainstorm',said,kit.c,1,true,false,[],undefined,board).text+everyCard(kit.novel)+openIdeas(kit.novel);

/** The writer's message in small pieces. The model answers with numbers, so it can choose their words but never change them. */
const pieces=(said:string)=>[...said.matchAll(/\S[\s\S]*?(?:[.!?…:;,]+["”’')\]*_]*(?=\s|$)|(?=\s*\n)|$)/g)].map(m=>({from:m.index,to:m.index+m[0].length,text:m[0]}));
const notInBeat='\n\nNot put in any beat: ';
/** What the writer typed that no beat took, so nothing of theirs goes missing quietly. Short bits such as titles are not worth a mention, but the end of a sentence that a beat began always is. */
function leftOut(said:string,typed:{from:number;to:number;text:string}[],used:Set<number>){
 const runs:string[]=[];
 for(let i=1;i<=typed.length;i++)if(!used.has(i)){const from=i;while(i<typed.length&&!used.has(i+1))i++;const run=said.slice(typed[from-1].from,typed[i-1].to).replace(/\s*\n\s*(?:\d+[.)]|[-*•])$/,'');if(run.split(/\s+/).length>=8||from>1&&/[,;]$/.test(typed[from-2].text))runs.push(run)}
 return runs.length?notInBeat+runs.map(r=>'“'+r+'”').join(' '):'';
}
async function suggest(kit:Kit,said:string){
 kit.status('Working out the beats');
 const typed=pieces(said),g=grid(kit.novel),{beats}=await strong(kit,beatsReply,getPrompt('preamble')+beatsPrompt,book(kit,said||'Break the plot into beats.')+'\n\nThe board:\n'+boardText(kit.novel,g)+(typed.length?'\n\nWhat the novelist just typed, in numbered pieces:\n'+typed.map((t,i)=>(i+1)+'. '+t.text).join('\n'):''));
 const lanes=new Set(g.candidates.map((c:any)=>c.id)),chapters=new Map(g.chapters.map(c=>[c.id,c.title])),byTitle=new Map(g.chapters.map(c=>[c.title.trim().toLowerCase(),c.id]));
 const there=onBoard(kit.novel),seen=new Set(there.map(b=>b.title.toLowerCase())),bodies=new Set(there.map(b=>b.body));
 const used=new Set<number>();let own=0,ideas=0;
 const list=beats.map(b=>{
  let [first,last]=b.words||[1,0];
  if(first<1||last>typed.length)[first,last]=[1,0];
  // A piece goes to the first beat that claims it.
  while(first<=last&&used.has(first))first++;while(last>=first&&used.has(last))last--;
  for(let i=first;i<=last;i++)if(used.has(i))last=i-1;
  for(let i=first;i<=last;i++)used.add(i);
  return {...b,own:first<=last?said.slice(typed[first-1].from,typed[last-1].to).replace(/^[-*•]\s+/,''):''};
 }).filter(b=>{
  // The writer's own words are never dropped for sharing a title with another beat, only for being there already.
  const again=b.own?bodies.has(b.own):seen.has(b.title.toLowerCase());
  seen.add(b.title.toLowerCase());return !again&&(b.own?++own>0:++ideas<=12);
 });
 if(!list.length)return say(kit.novel,'assistant','Everything it thought of is already on the board. Tell it which part feels thin.');
 lay(kit,list.map(b=>{
  const chapter=b.chapter&&chapters.has(b.chapter)?b.chapter:byTitle.get(b.chapter_title.trim().toLowerCase())||null;
  return {kind:'beat' as const,title:b.title,body:b.own||b.what,lane:b.lane&&lanes.has(b.lane)?b.lane:null,chapter,chapterTitle:chapter?undefined:b.chapter_title.trim()||b.scene.trim()||b.title,scene:b.scene.trim()||b.title,beatKind:b.kind};
 }));
 say(kit.novel,'assistant','Beats: '+list.map(b=>b.title).join(', ')+(own?leftOut(said,typed,used):''));
}
const wording=(b:{title:string;body:string})=>b.title+'\n'+b.body;
async function review(kit:Kit){
 const beats=onBoard(kit.novel);
 if(beats.length<2)throw new CoreError(409,'There is not enough on the board to judge yet. Add a few beats first.');
 kit.status('Reading the whole structure');
 const reply=await strong(kit,reviewReply,getPrompt('preamble')+reviewPrompt,book(kit,'Judge the structure.')+'\n\nThe board:\n'+boardText(kit.novel));
 const find=new Map(beats.map(b=>[b.id,b]));
 const notes=reply.notes.flatMap(n=>{const b=find.get(n.beat);return b?[{...n,about:wording(b)}]:[]});
 for(const old of slipRows(kit.novel,"status='slip'"))if(old.kind==='review')mark(old.id,'aside');
 lay(kit,[{kind:'review',title:'The structure',body:reply.summary,notes,judged:beats.map(wording)}]);
 say(kit.novel,'assistant',reply.summary);
}
const chunk=40000,most=20;
/** Every story conversation in the book, oldest first, cut into pieces a light model can read. */
function talk(novel:string){
 const rows=db.prepare(`SELECT m.role,m.text,m.created_at at,c.id chat,c.card_name name FROM messages m JOIN chats c ON c.id=m.chat_id WHERE m.novel_id=? AND c.scope!=? AND ${storyMessages.replaceAll('turn_id IS','m.turn_id IS').replaceAll('turn_id NOT','m.turn_id NOT').replaceAll('m.m.','m.')} ORDER BY c.created_at,c.id,m.created_at,m.rowid`).all(novel,board) as {role:string;text:string;at:number;chat:string;name:string}[];
 const pieces:{chat:string;name:string;at:number;text:string}[]=[];
 for(const r of rows){
  // A long draft is a scene, not talk about the plot.
  const line=r.role+': '+(r.role==='assistant'&&r.text.length>6000?r.text.slice(0,2500)+' […]':r.text.slice(0,chunk)),last=pieces.at(-1);
  if(last?.chat===r.chat&&last.text.length+line.length<chunk)last.text+='\n\n'+line;
  else pieces.push({chat:r.chat,name:r.name,at:r.at,text:line});
 }
 return pieces;
}
async function pull(kit:Kit){
 const all=talk(kit.novel),pieces=all.slice(-most);
 if(!pieces.length)throw new CoreError(409,'There are no old chats to read yet.');
 const points:PulledPlot['points']=[];
 for(const [i,p] of pieces.entries()){
  kit.status('Reading “'+p.name.slice(0,60)+'”, '+(i+1)+' of '+pieces.length);
  const reply=await light(kit,pointsReply,pointsPrompt,p.text,4000);
  for(const x of reply.points)if(quoted(p.text,x.quote))points.push({text:x.text,quote:x.quote,chat:p.name,date:p.at});
 }
 if(!points.length)return say(kit.novel,'assistant','I read '+pieces.length+' old '+(pieces.length===1?'chat':'chats')+' and found nothing about the plot.');
 kit.status('Putting the plot together');
 const reply=await strong(kit,plotReply,getPrompt('preamble')+plotPrompt,JSON.stringify({points:points.map((p,i)=>({point:i+1,said:new Date(p.date).toISOString().slice(0,10),text:p.text}))}));
 const real=(n:number)=>n>=1&&n<=points.length,paragraphs=reply.paragraphs.map(p=>({text:p.text,from:[...new Set(p.from.filter(real))]})),used=new Set(paragraphs.flatMap(p=>p.from));
 const why=new Map(reply.left_out.filter(l=>real(l.point)).map(l=>[l.point,l.why]));
 // Whatever was not used is listed, even when the model forgot to say so.
 const pulled:PulledPlot={paragraphs,points,left:points.flatMap((_,i)=>used.has(i+1)?[]:[{point:i+1,why:why.get(i+1)||'Not used'}]),unread:all.length-pieces.length};
 const body=paragraphs.map(p=>p.text).join('\n\n');
 db.transaction(()=>{
  db.prepare("UPDATE suggestions SET status='superseded' WHERE novel_id=? AND scope=? AND fingerprint LIKE 'pulled:%' AND status='pending'").run(kit.novel,board);
  db.prepare("INSERT INTO suggestions(id,novel_id,turn_id,origin,scope,action,payload,what,why,preview,fingerprint,status,created_at) VALUES(?,?,?,'ai',?,'create_card',?,?,?,?,?,'pending',?)")
   .run(ulid(),kit.novel,kit.turn,board,JSON.stringify({type:'plot',title:reply.title,body,fields:{},links:[],parent_id:null,subtype:'',pulled}),reply.title,'Pulled from '+new Set(points.map(p=>p.chat)).size+' old chats.',body.slice(0,600),'pulled:'+kit.turn,Date.now());
 })();
 say(kit.novel,'assistant','The plot is on the board, from '+points.length+' points in your old chats.');
}

/** A scene of this book and its chapter, which is empty for one still waiting in its plot. */
const inBook=(novel:string,scene:string)=>db.prepare("SELECT s.id,s.title,coalesce(c.id,'') chapter FROM cards s LEFT JOIN cards c ON c.id=s.parent_id AND c.type='chapter' WHERE s.id=? AND s.novel_id=? AND s.type='scene'").get(scene,novel) as {id:string;title:string;chapter:string}|undefined;
/** Clear away a scene the board made, once its last beat has gone, unless the writer has done anything in it. */
function tidy(novel:string,scene:string){
 const made=slipRows(novel,"status='kept'").some(s=>s.made?.scene===scene),card=db.prepare('SELECT body FROM cards WHERE id=?').get(scene) as {body:string}|undefined;
 if(!made||!card||card.body||db.prepare('SELECT 1 FROM cards WHERE parent_id=?').get(scene))return;
 if((db.prepare('SELECT text FROM scene_prose WHERE scene_id=?').get(scene) as any)?.text.trim())return;
 for(const table of ['turns','messages','suggestions','chats'])if(db.prepare('SELECT 1 FROM '+table+' WHERE novel_id=? AND scope=?').get(novel,scene))return;
 deleteCard(scene);
}
/** Give pencil beats their lane, chapter and scene. One press is one batch, and one Undo takes it all back. */
function keep(novel:string,ids:string[]){return db.transaction(()=>{
 const batch=ulid(),chapters=()=>chapterColumns(novel);
 grid(novel);
 for(const wanted of slipRows(novel,"status='slip'").filter(s=>ids.includes(s.id)&&s.kind==='beat')){
  const made:NonNullable<Slip['made']>={batch,beat:''},title=wanted.chapterTitle||'Untitled chapter';
  const joins=wanted.sceneId?inBook(novel,wanted.sceneId):undefined;
  // A beat goes where its scene is, even when that is not in a chapter yet.
  let chapter=joins?chapters().find(c=>c.id===joins.chapter):chapters().find(c=>c.id===wanted.chapter)||chapters().find(c=>!wanted.chapter&&c.title.trim().toLowerCase()===title.toLowerCase());
  if(!chapter&&!joins){made.chapter=createCard(novel,{type:'chapter',title},{note:'Made on the board'}).id;grid(novel);chapter=chapters().find(c=>c.id===made.chapter)!}
  const name=wanted.scene||wanted.title;
  let scene=joins?.id||(db.prepare("SELECT id FROM cards WHERE parent_id=? AND type='scene' AND lower(title)=lower(?)").get(chapter!.id,name) as any)?.id as string|undefined;
  if(!scene)scene=made.scene=createCard(novel,{type:'scene',title:name,parentId:chapter!.id},{note:'Made on the board'}).id as string;
  let lane:string|undefined;
  if(wanted.lane&&db.prepare('SELECT 1 FROM cards WHERE id=? AND novel_id=?').get(wanted.lane,novel)){
   lane=(db.prepare('SELECT id FROM lanes WHERE novel_id=? AND card_id=?').get(novel,wanted.lane) as any)?.id;
   if(!lane)lane=made.lane=createLane(novel,{card_id:wanted.lane}).id;
  }
  made.beat=createBeat(novel,{title:wanted.title,body:wanted.body,subtype:wanted.beatKind||'',scene_id:scene,...(lane?{lane_id:lane,...(chapter?{slot:chapter.slot,chapter_id:chapter.id}:{})}:{})}).card.id;
  change(wanted.id,{made});mark(wanted.id,'kept');
 }
 return {batch};
})()}
function unkeep(novel:string,batch:string){return db.transaction(()=>{
 const slips=slipRows(novel,"status='kept'").filter(s=>s.made?.batch===batch).reverse();
 if(!slips.length)throw new CoreError(404,'There is nothing to undo here.');
 const card=(x:string)=>db.prepare('SELECT * FROM cards WHERE id=?').get(x) as any,empty=(x:string)=>!db.prepare('SELECT 1 FROM cards WHERE parent_id=?').get(x);
 for(const s of slips){
  const beat=card(s.made!.beat);
  if(!beat||beat.title!==s.title||beat.body!==s.body)throw new CoreError(409,'You have changed “'+s.title+'” since keeping it. Nothing was undone, so your words are safe.');
  deleteCard(beat.id);
 }
 // Anything the writer has since added to is left where it is.
 for(const s of slips){
  const {scene,lane}=s.made!;
  if(scene&&card(scene)&&empty(scene)&&!card(scene).body&&!(db.prepare('SELECT text FROM scene_prose WHERE scene_id=?').get(scene) as any)?.text.trim())deleteCard(scene);
  if(lane&&db.prepare('SELECT 1 FROM lanes WHERE id=?').get(lane)&&!db.prepare('SELECT 1 FROM beat_placements WHERE lane_id=?').get(lane))deleteLane(lane);
 }
 for(const s of slips){
  const chapter=s.made!.chapter;
  if(chapter&&card(chapter)&&empty(chapter)&&!card(chapter).body)deleteCard(chapter);
  change(s.id,{made:undefined});mark(s.id,'slip');
 }
 return {ok:true};
})()}
/** Pencil in a beat thought of somewhere else in the app. It waits here for a Keep like any other. */
export function pencilIn(novel:string,beat:{title:string;body:string;kind:string;scene:string}){
 const joins=inBook(novel,beat.scene),key=ulid();
 if(!joins)throw new CoreError(409,'That scene is no longer in your book.');
 db.prepare(`INSERT INTO suggestions(id,novel_id,origin,scope,action,payload,what,why,preview,fingerprint,status,created_at) VALUES(?,?,'ai','${board}','create_card',?,?,'',?,?,'slip',?)`)
  .run(key,novel,JSON.stringify({kind:'beat',title:beat.title,body:beat.body,lane:null,chapter:joins.chapter||null,sceneId:joins.id,scene:joins.title,beatKind:beat.kind}),beat.title,beat.body.slice(0,600),'slip:'+key,Date.now());
}
/** `into` is a scene to join, or `own` for a scene of the beat's own. Without it, a beat keeps the scene it has where it can. */
function move(novel:string,wanted:string,laneCard:string|null,to:string,into?:string){return db.transaction(()=>{
 const chapter=chapterColumns(novel).find(c=>c.id===to);
 if(laneCard&&!grid(novel).candidates.some((c:any)=>c.id===laneCard))throw new CoreError(400,'That card cannot be a lane.');
 const join=into&&into!=='own'?inBook(novel,into):undefined;
 if(!chapter&&!join&&!to.startsWith(fresh))throw new CoreError(400,'Choose a chapter.');
 if(into&&into!=='own'&&join?.chapter!==to)throw new CoreError(409,'That scene has moved since. Choose again.');
 const pencilled=slipRows(novel,"id=? AND status='slip'",wanted)[0];
 if(pencilled?.kind==='beat'){
  const leaves=into==='own'||!into&&!!pencilled.sceneId&&pencilled.chapter!==to;
  if(join)change(wanted,{sceneId:join.id,scene:join.title});else if(leaves)change(wanted,{sceneId:undefined,scene:pencilled.title});
  change(wanted,{lane:laneCard,chapter:chapter?.id||null,chapterTitle:chapter||join?undefined:to.slice(fresh.length)});return {ok:true};
 }
 const beat=getCard(wanted);
 if(beat.novel_id!==novel||beat.type!=='beat')throw new CoreError(404,'That beat is no longer here.');
 if(!chapter&&!join)throw new CoreError(409,'Keep the beats in that chapter first, so the chapter exists.');
 if(!laneCard)throw new CoreError(400,'Choose a lane.');
 const lane=(db.prepare('SELECT id FROM lanes WHERE novel_id=? AND card_id=?').get(novel,laneCard) as any)?.id||createLane(novel,{card_id:laneCard}).id;
 const scene=beat.parent_id&&getCard(beat.parent_id),alone=scene&&(db.prepare('SELECT count(*) n FROM cards WHERE parent_id=?').get(scene.id) as any).n===1;
 if(join){if(scene?.id!==join.id)moveCard(beat.id,{parentId:join.id})}else if(into==='own'&&scene&&(!alone||scene.parent_id===chapter!.id))moveCard(beat.id,{parentId:null});
 // A scene with one beat travels with it. A beat that leaves company gets a scene of its own.
 if(!join&&getCard(beat.id).parent_id&&alone&&scene.parent_id!==chapter!.id){moveCard(scene.id,{parentId:chapter!.id});moveScene(scene.id,{slot:chapter!.slot,chapter_id:chapter!.id})}
 placeBeat(beat.id,{lane_id:lane,...(chapter?{slot:chapter.slot,chapter_id:chapter.id}:{})});
 if(!getCard(beat.id).parent_id){groupScene({beat_ids:[beat.id]})}
 if(scene&&getCard(beat.id).parent_id!==scene.id)tidy(novel,scene.id);
 return {ok:true};
})()}

export function boardAction(novel:string,input:unknown){
 getNovel(novel);
 const op=action.parse(input);
 return useIfDone('board.'+op.action,()=>act(novel,op));
}
function act(novel:string,op:z.infer<typeof action>){
 switch(op.action){
  case 'ask':{
   const result=begin(novel,op.text,async kit=>{
    if(!op.kind)kit.status('Reading what you said');
    const {kind}=op.kind?{kind:op.kind}:await light(kit,z.object({kind:z.enum(['beats','review','plot']).catch('beats')}),routePrompt,op.text,200).catch(error=>{if(kit.signal.aborted)throw error;return {kind:'beats' as const}});
    return use('board.'+kind,()=>kind==='review'?review(kit):kind==='plot'?pull(kit):suggest(kit,op.text));
   });
   say(novel,'user',op.text);
   return result;
  }
  case 'beats':return begin(novel,'',kit=>suggest(kit,''));
  case 'review':return begin(novel,'',review);
  case 'plot':return begin(novel,'',pull);
  case 'stop':jobs.get(novel)?.abort.abort();return {ok:true};
  case 'move':return move(novel,op.id,op.lane,op.chapter,op.scene);
  case 'keep':return keep(novel,op.ids);
  case 'undo-keep':return unkeep(novel,op.batch);
  case 'drop':slip(novel,op.id);mark(op.id,'aside');return {ok:true};
  case 'restore':slip(novel,op.id,['aside']);mark(op.id,'slip');return {ok:true};
 }
}

export function boardState(novel:string){
 const info=getNovel(novel) as any,g=grid(novel),{working,error,last}=progress(novel),chat=activeChat(novel,board);
 const slips=slipRows(novel,"status='slip'"),pencilled=pencil(novel),latest=slips.filter(s=>s.kind==='review').at(-1);
 const all=[...kept(novel,g),...pencilled],now=new Set(all.map(wording)),judged=latest?.judged||latest?.notes?.map(n=>n.about)||[],still=judged.filter(j=>now.has(j)).length;
 // A review of beats that have mostly gone is about another plot.
 const review=latest&&(!judged.length||still*2>=judged.length)?latest:undefined;
 // A note goes by the beat's words, so it survives Keep and Undo, and stops once the beat is rewritten.
 const beats=all.map(b=>({...b,note:review?.notes?.find(n=>n.about===wording(b))}));
 const titles=new Map(g.candidates.map((c:any)=>[c.id,c])),used=[...new Set([...g.lanes.map(l=>l.card_id),...pencilled.flatMap(b=>b.lane?[b.lane]:[])])];
 const lastKept=slipRows(novel,"status='kept'").sort((a,b)=>(a.made?.batch||'')<(b.made?.batch||'')?-1:1).at(-1)?.made?.batch;
 const plot=db.prepare("SELECT id,status,payload FROM suggestions WHERE novel_id=? AND scope=? AND fingerprint LIKE 'pulled:%' AND status IN ('pending','accepted') ORDER BY created_at DESC,rowid DESC LIMIT 1").get(novel,board) as any;
 const messages=chat?(db.prepare('SELECT role,text FROM messages WHERE chat_id=? ORDER BY created_at DESC,rowid DESC LIMIT 1').all(chat.id) as {role:string;text:string}[]):[];
 const laid=last&&db.prepare('SELECT 1 FROM suggestions WHERE turn_id=? LIMIT 1').get(last.id);
 const next=beats.find(b=>!b.pencil&&b.scene&&!b.written);
 const p=plot&&JSON.parse(plot.payload);
 return {novel:{id:info.id,title:info.title},ready:!!getConfig(),working,error,
  reply:messages[0]?.role!=='assistant'||messages[0].text.startsWith('Notes from our last chat')?'':!laid?messages[0].text:pencilled.length&&messages[0].text.includes(notInBeat)?messages[0].text.slice(messages[0].text.indexOf(notInBeat)).trim():'',
  chapters:[...g.chapters.map(c=>({id:c.id,title:c.title,number:c.number,pencil:false})),...[...new Set(pencilled.map(b=>b.chapter).filter(c=>c.startsWith(fresh)))].map((c,i)=>({id:c,title:c.slice(fresh.length),number:g.chapters.length+i+1,pencil:true}))],
  lanes:used.flatMap(c=>titles.has(c)?[{id:c,title:(titles.get(c) as any).title}]:[]),candidates:g.candidates,beats,review:review?{id:review.id,body:review.body,changed:still<judged.length||all.length>judged.length&&!!latest?.judged}:null,
  plots:scenePlots(novel),scenes:db.prepare("SELECT s.id,s.title,coalesce(c.id,'') chapter,coalesce(c.title,'') inside FROM cards s LEFT JOIN cards c ON c.id=s.parent_id AND c.type='chapter' WHERE s.novel_id=? AND s.type='scene' ORDER BY c.position IS NULL,c.position,c.id,s.position,s.id").all(novel) as {id:string;title:string;chapter:string;inside:string}[],
  aside:slipRows(novel,"status='aside'").filter(s=>s.kind==='beat').slice(-20).reverse(),lastKept:lastKept||'',next:next?{scene:next.scene!.id,title:next.scene!.title}:null,
  chats:(db.prepare('SELECT count(*) n FROM chats c WHERE c.novel_id=? AND c.scope!=? AND EXISTS(SELECT 1 FROM messages m WHERE m.chat_id=c.id)').get(novel,board) as any).n,plot:p?{id:plot.id,status:plot.status,title:p.title,...p.pulled as PulledPlot}:null};
}
