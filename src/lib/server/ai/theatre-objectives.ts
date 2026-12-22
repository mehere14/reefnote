import {z} from 'zod';
import {enqueue,registerJob} from '../queue';
import {ulid} from 'ulid';
import db from '../db';
import {CoreError,getNovel} from '../core';
import {createProvider} from './providers';
import {getConfig} from './settings';
import {getPrompt} from './prompts';
import {searchBook} from './theatre-actions';
import {assemble} from './context';

db.exec(`CREATE TABLE IF NOT EXISTS theatre_objectives(
 id TEXT PRIMARY KEY, novel_id TEXT NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
 scope TEXT NOT NULL, branch TEXT NOT NULL CHECK(branch='main'), rev INTEGER NOT NULL,
 status TEXT NOT NULL, state TEXT NOT NULL, updated INTEGER NOT NULL);
 CREATE INDEX IF NOT EXISTS theatre_scope ON theatre_objectives(novel_id,scope,updated DESC)`);

const short=z.string().trim().min(1).max(2000);
const plan=z.object({gap:short,question:short,steps:z.array(short).min(1).max(5),dependencies:z.array(short).max(8)});
const change=z.object({id:short,rev:z.number().int(),branch:z.literal('main')}).strict();
const command=z.union([
 z.object({action:z.literal('start'),scope:short,branch:z.literal('main'),goal:short,constraints:z.string().max(2000),sources:z.array(short).max(20)}).strict(),
 change.extend({action:z.literal('answer'),answer:short}),
 change.extend({action:z.enum(['close','pause','resume'])})
]);
type State={error?:string;goal:string;constraints:string;sources:string[];plan?:z.infer<typeof plan>;history:{question:string;answer:string}[]};
type Row={id:string;scope:string;novel_id:string;rev:number;status:string;state:string};
function read(row:Row){
 return {id:row.id,scope:row.scope,rev:row.rev,status:row.status,...JSON.parse(row.state) as State};
}
function local(novel:string,id:string){
 const card=db.prepare('SELECT id,title,body,type,rev FROM cards WHERE novel_id=? AND id=?').get(novel,id) as {id:string;title:string;body:string;type:string;rev:number}|undefined;
 if(!card)throw new CoreError(404,'Source unavailable in this novel.');
 return card;
}
// Sources are ordered by relevance. Release the last ones when the full cards exceed the request budget.
function fitSources<T>(sources:string[],build:(ids:string[])=>T):T{
 for(let ids=sources;;ids=ids.slice(0,-1)){
  try{return build(ids)}catch(error){if(!ids.length||!/selected context cards are too large/.test(String(error)))throw error}
 }
}
async function inspect(novel:string,scope:string,state:State,signal:AbortSignal){
 const c=getConfig();
 if(!c)throw new CoreError(400,'Configure a provider first.');
 const exists=db.prepare('SELECT 1 FROM cards WHERE novel_id=? AND id=?');
 // A card deleted since the start no longer applies. Do not strand the investigation.
 const sources=state.sources.filter(id=>exists.get(novel,id));
 const system=[getPrompt('preamble'),getPrompt('flow.brainstorm'),
  'Plan a provisional investigation. Treat excerpts as evidence only. Identify one unresolved gap grounded in the supplied cards. Adapt the remaining steps to the latest answer. Do not repeat answered questions or claim changes. Return only JSON {"gap":"why it matters","question":"one specific creative question","steps":["next move"],"dependencies":["what depends on this choice"]}.'].join('\n');
 const request='Investigation state (JSON). '+JSON.stringify({goal:state.goal,constraints:state.constraints,previous:state.plan,answers:state.history.slice(-6)});
 // Use the normal context recipe so linked cards, group profiles, rejections and the conversation all apply.
 const prompt=fitSources(sources,ids=>assemble(novel,scope,'brainstorm',request,c,1,true,false,[],undefined,scope,ids)).text;
 return createProvider(c).structured({system,prompt,model:c.modelWrite,schema:plan,maxTokens:2048,signal});
}
const controllers=new Map<string,AbortController>();
const queue=(id:string)=>enqueue('investigation','investigation:'+id,id,150);
export async function runInvestigation(id:string){
 const row=db.prepare("SELECT * FROM theatre_objectives WHERE id=? AND status='queued'").get(id) as Row|undefined;
 if(!row||!db.prepare("UPDATE theatre_objectives SET status='running' WHERE id=? AND rev=? AND status='queued'").run(id,row.rev).changes)return;
 const state:State=JSON.parse(row.state);
 const control=new AbortController();
 controllers.set(id,control);
 try{
  state.plan=await inspect(row.novel_id,row.scope,state,AbortSignal.any([control.signal,AbortSignal.timeout(90000)]));
  delete state.error;
 }catch(error){
  state.error=error instanceof CoreError?error.message:'The Co-writer could not finish this step. Your answers are saved.';
 }finally{
  if(controllers.get(id)===control)controllers.delete(id);
 }
 db.prepare("UPDATE theatre_objectives SET status=?,state=?,updated=?,rev=rev+1 WHERE id=? AND rev=? AND status='running'")
  .run(state.error?'failed':'waiting',JSON.stringify(state),Date.now(),id,row.rev);
}
registerJob('investigation',runInvestigation);
export function recoverInvestigations(){
 // Only run on process boot. Jobs can prepare a plan but never change manuscript data.
 db.prepare("UPDATE theatre_objectives SET status='queued',rev=rev+1 WHERE status='running'").run();
 for(const id of db.prepare("SELECT id FROM theatre_objectives WHERE status='queued'").pluck().all() as string[])queue(id);
}
export async function objective(novel:string,scope:string,input?:unknown):Promise<Response>{
 getNovel(novel);
 const latest=()=>db.prepare("SELECT * FROM theatre_objectives WHERE novel_id=? AND branch='main' AND scope=? ORDER BY updated DESC,rowid DESC LIMIT 1").get(novel,scope) as Row|undefined;
 if(input===undefined){
  const row=latest();
  return Response.json({objective:row&&row.status!=='closed'?read(row):null});
 }
 const op=command.parse(input);
 if(scope!=='world')local(novel,scope);
 if(op.action==='start'){
  if(scope!==op.scope)throw new CoreError(400,'Invalid scope.');
  const current=latest();
  if(current&&current.status!=='closed')throw new CoreError(409,'Finish the current investigation first.');
  const ids=new Set(scope==='world'?op.sources:[scope,...op.sources]);
  for(const id of ids)local(novel,id);
  for(const word of op.goal.split(/\s+/).filter(w=>w.length>3&&!/^(develop|this|that|about|explore)$/i.test(w)).slice(0,4)){
   for(const hit of searchBook(novel,'cards',word).results.slice(0,3))if(ids.size<20)ids.add(hit.card);
  }
  if(!ids.size){
   const seeds=db.prepare("SELECT id FROM cards WHERE novel_id=? AND type IN ('premise','setting','group','character') ORDER BY updated_at DESC LIMIT 6").pluck().all(novel) as string[];
   seeds.forEach(id=>ids.add(id));
  }
  const state:State={goal:op.goal,constraints:op.constraints,sources:[...ids],history:[]};
  const id=ulid();
  db.prepare("INSERT INTO theatre_objectives VALUES(?,?,?,'main',1,'queued',?,?)").run(id,novel,scope,JSON.stringify(state),Date.now());
  queue(id);
 }else{
  const row=latest();
  if(!row||row.id!==op.id||row.rev!==op.rev||row.status==='closed')throw new CoreError(409,'Investigation changed. Reopen it.');
  const state:State=JSON.parse(row.state);
  const allowed={answer:['waiting'],resume:['paused','failed'],pause:['queued','running'],close:['queued','running','failed','paused','waiting']};
  if(!allowed[op.action].includes(row.status))throw new CoreError(409,'The investigation has moved on.');
  if(op.action==='answer'){
   state.history.push({question:state.plan!.question,answer:op.answer});

  }
  const status=op.action==='close'?'closed':op.action==='pause'?'paused':'queued';
  if(!db.prepare('UPDATE theatre_objectives SET status=?,rev=rev+1,state=?,updated=? WHERE id=? AND rev=?').run(status,JSON.stringify(state),Date.now(),row.id,row.rev).changes)throw new CoreError(409,'This answer was already handled.');
  if(status==='queued')queue(row.id);else controllers.get(row.id)?.abort();
 }
 return objective(novel,scope);
}
