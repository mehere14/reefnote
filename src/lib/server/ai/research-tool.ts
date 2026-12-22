import {z} from 'zod';

/**
 * A way to look things up outside Reefnote. None is included. No configured provider offers one.
 * To add one, call registerResearchTool while the server starts, once the author has set the service up.
 * Registering it makes the choice appear. The author still allows each search separately.
 */
export interface ResearchTool{
 /** Shown to the author before and after a search. */
 name:string;
 /** Receives only the author’s question. Honor the signal, which also stops a paused search. */
 search(question:string,signal:AbortSignal):Promise<{title:string;url:string;text:string}[]>;
}
let current:ResearchTool|null=null;
export function registerResearchTool(tool:ResearchTool|null){current=tool}
export const researchTool=()=>current;
export const researchAccess=()=>({web:!!current,tool:current?.name??null});

const webAddress=z.string().max(2000).url().refine(u=>/^https?:$/.test(new URL(u).protocol));
const result=z.object({title:z.string().trim().min(1).transform(t=>t.replace(/[\[\]\s]+/g,' ').slice(0,240)),url:webAddress,text:z.string().trim().min(1).transform(t=>t.slice(0,20000))});
/** Keep only results that can be cited. */
export const usableResults=(value:unknown)=>(Array.isArray(value)?value:[]).flatMap(r=>{const parsed=result.safeParse(r);return parsed.success?[parsed.data]:[]}).slice(0,8);
