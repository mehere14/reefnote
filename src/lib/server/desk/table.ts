import {ulid} from 'ulid';
import {z} from 'zod';
import db from '../db';
import {CoreError} from '../core';
import type {Slip} from '../../desk';
import {providerFactory} from '../ai/api';
import {activeChat,newChat} from '../ai/chats';
import {draftOutput,providerError,type Config,type Provider} from '../ai/providers';
import {getConfig} from '../ai/settings';
import {ask} from './steer';

type Job={turn:string;said:string;status:string;abort:AbortController};
export type Kit={novel:string;turn:string;c:Config;provider:Provider;signal:AbortSignal;status:(message:string)=>void};

/** What the night table and the board share: slips that cannot change the book, and one piece of work at a time. */
/** With `quiet`, the work keeps no chat of its own, because it is done for another place. */
export function tableAt(place:string,quiet=false){
const jobs=new Map<string,Job>();

const slipRows=(novel:string,where:string,...args:unknown[])=>(db.prepare(`SELECT id,status,payload,created_at FROM suggestions WHERE novel_id=? AND scope='${place}' AND fingerprint LIKE 'slip:%' AND ${where} ORDER BY created_at,rowid`).all(novel,...args) as any[])
 .map((r):Slip=>({...JSON.parse(r.payload),id:r.id,status:r.status}));
function slip(novel:string,wanted:string,status:string[]=['slip']){
 const found=slipRows(novel,'id=?',wanted)[0];
 if(!found||!status.includes(found.status))throw new CoreError(404,'That is no longer here.');
 return found;
}
/** A slip is a suggestion nothing can accept, so leaving it on the table can never change the book. */
function lay(kit:Kit,slips:Omit<Slip,'id'|'status'>[]){
 const add=db.prepare(`INSERT INTO suggestions(id,novel_id,turn_id,origin,scope,action,payload,what,why,preview,fingerprint,status,created_at) VALUES(?,?,?,'ai','${place}','create_card',?,?,'',?,?,'slip',?)`);
 db.transaction(()=>slips.forEach(s=>{const key=ulid();add.run(key,kit.novel,kit.turn,JSON.stringify(s),s.title,s.body.slice(0,600),'slip:'+key,Date.now())}))();
}
const mark=(slipId:string,status:string)=>db.prepare('UPDATE suggestions SET status=?,resolved_at=? WHERE id=?').run(status,status==='slip'?null:Date.now(),slipId);
const change=(slipId:string,more:object)=>{const row=db.prepare('SELECT payload FROM suggestions WHERE id=?').get(slipId) as any;db.prepare('UPDATE suggestions SET payload=? WHERE id=?').run(JSON.stringify({...JSON.parse(row.payload),...more}),slipId)};
function say(novel:string,role:'user'|'assistant',words:string){
 const chat=activeChat(novel,place)||newChat(novel,place);
 db.prepare('INSERT INTO messages(id,novel_id,scope,role,text,chat_id,created_at) VALUES(?,?,?,?,?,?,?)').run(ulid(),novel,place,role,words,chat.id,Date.now());
}
const strong=async<T>(kit:Kit,schema:z.ZodType<T,z.ZodTypeDef,unknown>,system:string,content:string)=>{
 for(let attempt=0;;attempt++)try{return await ask(schema,kit.provider,kit.c.modelWrite,system,content,draftOutput(kit.c,8192),kit.signal,kit.c.temps?.write??.9)}
 catch(error){if(attempt||kit.signal.aborted||!(error instanceof z.ZodError||error instanceof SyntaxError))throw error;kit.status('That came back broken, so it is trying again')}
};
const light=<T>(kit:Kit,schema:z.ZodType<T,z.ZodTypeDef,unknown>,system:string,content:string,max=2000)=>ask(schema,kit.provider,kit.c.modelStruct,system,content,max,AbortSignal.any([kit.signal,AbortSignal.timeout(90000)]));
function begin(novel:string,said:string,work:(kit:Kit)=>Promise<unknown>){
 if(jobs.has(novel))throw new CoreError(409,'It is still working on the last thing you asked.');
 const c=getConfig();
 if(!c)throw new CoreError(400,'Add an AI provider in Settings first.');
 const chat=quiet?null:activeChat(novel,place)||newChat(novel,place),turn=ulid(),abort=new AbortController();
 // Its own status keeps the sweep for lost streams away from this turn.
 db.prepare(`INSERT INTO turns(id,novel_id,scope,flow,status,model_write,model_struct,created_at,chat_id) VALUES(?,?,?,'desk_${place}','table',?,?,?,?)`).run(turn,novel,place,c.modelWrite,c.modelStruct,Date.now(),chat?.id??null);
 const job:Job={turn,said,status:'Reading what you said',abort};
 jobs.set(novel,job);
 const end=db.prepare('UPDATE turns SET status=?,error=?,finished_at=? WHERE id=?');
 // It carries on when the page closes. The result is waiting on the table.
 void (async()=>{
  try{await work({novel,turn,c,provider:providerFactory(c),signal:abort.signal,status:m=>{job.status=m}});end.run('done',null,Date.now(),turn)}
  catch(error){
   if(!abort.signal.aborted&&!(error instanceof CoreError))console.warn('Desk ('+place+'):',error instanceof Error?error.message:error);
   end.run('error',abort.signal.aborted?'Stopped.':error instanceof CoreError?error.message:error instanceof z.ZodError||error instanceof SyntaxError?'The answer came back broken twice. Nothing was changed. Try again.':providerError(error),Date.now(),turn);
  }finally{jobs.delete(novel)}
 })();
 return {working:true};
}

/** What it is doing now, or why the last thing failed. */
function progress(novel:string){
 const job=jobs.get(novel),last=db.prepare('SELECT id,status,error FROM turns WHERE novel_id=? AND flow=? ORDER BY created_at DESC,rowid DESC LIMIT 1').get(novel,'desk_'+place) as {id:string;status:string;error:string|null}|undefined;
 return {last,working:job?{status:job.status,said:job.said}:null,
  error:job||!last?'':last.status==='table'?'That was interrupted before it finished. Ask again.':last.status==='error'&&last.error!=='Stopped.'?last.error||'':''};
}
return {jobs,slipRows,slip,lay,mark,change,say,begin,strong,light,progress};
}

/**
 * What every card says, for work that looks at the whole book. The usual context holds only cards a message names,
 * so without this a plot is built from bare titles. Long books give each card an equal share of the room.
 */
export function everyCard(novel:string,room=24000){
 const cards=db.prepare("SELECT type,title,body FROM cards WHERE novel_id=? AND type NOT IN ('chapter','scene','style') AND trim(body)!='' ORDER BY type='character' DESC,type,position,id").all(novel) as {type:string;title:string;body:string}[];
 const share=Math.max(160,Math.floor(room/Math.max(1,cards.length))),lines:string[]=[];
 let used=0;
 for(const c of cards){const name=c.type+' “'+c.title+'”: ',left=Math.max(80,share-name.length-2),line=name+(c.body.length>left?c.body.slice(0,left)+'…':c.body);if(used+line.length>room)break;used+=line.length;lines.push(line)}
 return lines.length?'\n\nWhat the cards say:\n'+lines.join('\n'):'';
}
/** Ideas still on the night table. They are not decided, and the reader is told so. */
export function openIdeas(novel:string){
 const ideas=(db.prepare("SELECT payload FROM suggestions WHERE novel_id=? AND scope='night' AND status='slip' ORDER BY created_at,id").all(novel) as {payload:string}[]).map(r=>JSON.parse(r.payload)).filter(s=>s.kind==='idea').slice(-12);
 return ideas.length?'\n\nIdeas the novelist is turning over. None is decided, so choose among them rather than using them all:\n'+ideas.map(i=>i.title+': '+i.body).join('\n'):'';
}
