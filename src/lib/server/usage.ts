import {AsyncLocalStorage} from 'node:async_hooks';
import {ulid} from 'ulid';
import db from './db';
import {tools,type ToolUse} from '../tools';

/** The tool at work right now. It follows the work through every await, so each AI call can say what it was for. */
const at=new AsyncLocalStorage<string>();
export const toolNow=()=>at.getStore()??null;
export const inTool=<T>(tool:string,work:()=>T)=>at.run(tool,work);
/** One line for each use. It holds the tool and the time, and nothing the writer said. */
export function used(tool:string){
 // Counting is a nicety. It never stops the work.
 try{db.prepare('INSERT INTO tool_uses(id,tool,used_at) VALUES(?,?,?)').run(ulid(),tool,Date.now())}catch(error){console.warn('Tool count was skipped:',error instanceof Error?error.message:error)}
}
export const use=<T>(tool:string,work:()=>T)=>{used(tool);return inTool(tool,work)};
/** For a button or request. One that was refused is not a use. */
export function useIfDone<T>(tool:string,work:()=>T):T{
 const count=<V>(value:V)=>{if(!(value instanceof Response)||value.ok)used(tool);return value},result=inTool(tool,work);
 return result instanceof Promise?result.then(count) as T:count(result);
}
export function toolUses(days?:number):ToolUse[]{
 const since=days?Date.now()-days*86400000:0,rows=new Map<string,ToolUse>(tools.map(t=>[t.id,{tool:t.id,uses:0,last:null,calls:0,failed:0,cost:null,unpriced:0}]));
 const row=(tool:string)=>rows.get(tool)||rows.set(tool,{tool,uses:0,last:null,calls:0,failed:0,cost:null,unpriced:0}).get(tool)!;
 for(const r of db.prepare('SELECT tool,count(*) uses,max(used_at) last FROM tool_uses WHERE used_at>=? GROUP BY tool').all(since) as any[])Object.assign(row(r.tool),r);
 for(const r of db.prepare(`SELECT tool,count(*) calls,sum(status='error') failed,sum(input_cost_usd+output_cost_usd) cost,sum(input_cost_usd IS NULL OR output_cost_usd IS NULL) unpriced FROM llm_requests WHERE tool IS NOT NULL AND started_at>=? GROUP BY tool`).all(since) as any[])Object.assign(row(r.tool),r);
 return [...rows.values()];
}
