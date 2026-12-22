import {z} from 'zod';
import db from '../db';
import {CoreError} from '../core';
import {enqueue,registerJob} from '../queue';
import {providerError,type Provider} from './providers';
import {getPrompt} from './prompts';

/** Shared by Theatre work that reads a whole book in the background and cites what it finds. */
export const flat=(value:string)=>value.replace(/[“”]/g,'"').replace(/[‘’]/g,"'").replace(/\s+/g,' ').trim().toLowerCase();

/**
 * The model cites material by short labels such as C9. Show the author titles instead.
 * Bare labels are left alone when the author's own material uses the same characters.
 */
export function withTitles(text:string,names:Map<string,string>,source=''){
 return text.replace(/(\[?)\b([A-Z]\d{1,3}(?:(?:, | and )[A-Z]\d{1,3})*)\b(\]?)(?: \(\*?([^()*]+)\*?\))?/g,(all,open,list,close,aside)=>{
  const refs:string[]=list.split(/, | and /),bracketed=!!open&&!!close;
  if(refs.some(r=>!names.has(r)||!bracketed&&new RegExp('\\b'+r+'\\b').test(source)))return all;
  const title=[...new Set(refs.map(r=>names.get(r)!))].join(', ');
  return (bracketed?'':open)+title+(bracketed?'':close)+(aside&&flat(aside)!==flat(title)?all.slice(all.indexOf(' (',open.length+list.length)):'');
 });
}

export async function ask<T>(provider:Provider,model:string,flows:string[],instruction:string,prompt:string,schema:z.ZodType<T,z.ZodTypeDef,any>,limit:number,signal:AbortSignal):Promise<T>{
 const system=[getPrompt('preamble'),...flows.map(flow=>getPrompt('flow.'+flow)),instruction].join('\n');
 if(system.length+prompt.length>limit)throw new CoreError(400,'The material exceeds the context budget. Increase it in Settings.');
 for(let attempt=0;;attempt++){
  try{return schema.parse(await provider.structured({model,system,prompt:prompt+(attempt?'\nReturn complete, valid JSON. Use only the references supplied.':''),schema,maxTokens:8192,signal}))}
  catch(error){
   if(!(error instanceof z.ZodError||error instanceof SyntaxError))throw error;
   if(attempt)throw new CoreError(422,'The Co-writer returned an incomplete result. Nothing was changed. Try again.');
  }
 }
}

/**
 * Runs one model step per job, so card summaries and checks are not held up by a long reading.
 * The table needs id, rev, status, state and updated columns. A step returns true when more remain.
 */
export function backgroundReading<S extends {error?:string},R extends {id:string;rev:number;state:string}>(kind:string,table:string,step:(row:R,state:S,signal:AbortSignal)=>Promise<boolean>){
 const controllers=new Map<string,AbortController>();
 const queue=(id:string)=>enqueue(kind,kind+':'+id,id,100);
 async function run(id:string){
  const row=db.prepare(`SELECT * FROM ${table} WHERE id=? AND status='queued'`).get(id) as R|undefined;
  if(!row||!db.prepare(`UPDATE ${table} SET status='running' WHERE id=? AND rev=? AND status='queued'`).run(id,row.rev).changes)return;
  const state:S=JSON.parse(row.state),control=new AbortController();
  controllers.set(id,control);
  let more=false;
  try{
   more=await step(row,state,AbortSignal.any([control.signal,AbortSignal.timeout(240000)]));
   delete state.error;
  }catch(error){
   state.error=error instanceof CoreError?error.message:/^\d{3}: /.test((error as Error)?.message||'')?providerError(error)+' Completed reading is saved.':'The Co-writer could not finish this step. Completed reading is saved.';
  }finally{if(controllers.get(id)===control)controllers.delete(id)}
  const saved=db.prepare(`UPDATE ${table} SET status=?,state=?,updated=?,rev=rev+1 WHERE id=? AND rev=? AND status='running'`)
   .run(state.error?'failed':more?'queued':'ready',JSON.stringify(state),Date.now(),id,row.rev).changes;
  if(saved&&more&&!state.error)queue(id);
 }
 registerJob(kind,run);
 return {run,queue,stop:(id:string)=>controllers.get(id)?.abort(),
  /** Only on process boot. */
  recover(){
   db.prepare(`UPDATE ${table} SET status='queued',rev=rev+1 WHERE status='running'`).run();
   for(const id of db.prepare(`SELECT id FROM ${table} WHERE status='queued'`).pluck().all() as string[])queue(id);
  }};
}
