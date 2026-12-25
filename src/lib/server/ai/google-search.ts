import {toolNow} from '../usage';
import {estimateGeminiCost} from './providers/gemini-cost';
import {ulid} from 'ulid';
import db from '../db';
import type {WebAnswer} from '../../desk';
import {CoreError} from '../core';
import type {Config} from './providers';

/**
 * One question answered by Gemini with Google Search, for the writer to read.
 * Google's terms ask that the answer is shown as given, beside its search suggestions, and not handed to
 * another model. So this is not a ResearchTool, and what it returns must stay out of every later request.
 * https://ai.google.dev/gemini-api/terms
 */
export const googleSearch='Google Search';
export const canSearch=(c:Config|null)=>c?.provider==='google'&&!!c.apiKey;
const instruction=`Search the web and answer the question for a novelist who needs it to be believable. Write short plain sentences, no headings, lists or Markdown, and no more than 150 words in all.
First say what is true. Then name the weakest point for a story that relies on it. Then give two or three ways a story could make it hold.

Question: `;
const link=(value:unknown)=>{try{const u=new URL(String(value));return /^https?:$/.test(u.protocol)?u.href:''}catch{return ''}};

/** Split the answer where its sources attach. Google counts in bytes, not characters. */
export function webAnswer(candidate:any):WebAnswer|null{
 const parts:any[]=candidate?.content?.parts||[],text=parts.filter(p=>!p.thought).map(p=>p.text||'').join(''),meta=candidate?.groundingMetadata;
 const sources:WebAnswer['sources']=[],number=new Map<number,number>();
 (meta?.groundingChunks||[]).forEach((c:any,i:number)=>{
  const url=link(c?.web?.uri);if(!url)return;
  let at=sources.findIndex(s=>s.url===url);
  if(at<0)at=sources.push({title:String(c.web.title||new URL(url).hostname).slice(0,240),url})-1;
  number.set(i,at+1);
 });
 // A source is credited after its full stop, not before.
 const bytes=Buffer.from(text),past=(end:number)=>{while(end<bytes.length&&'.,;:!?'.includes(String.fromCharCode(bytes[end])))end++;return end},ends=new Map<number,Set<number>>();
 for(const s of meta?.groundingSupports||[]){
  const raw=s?.segment?.endIndex,end=Number.isInteger(raw)?past(raw):raw,from=(s?.groundingChunkIndices||[]).flatMap((i:number)=>number.get(i)||[]);
  if(!Number.isInteger(end)||end<=0||end>bytes.length||!from.length)continue;
  const set=ends.get(end)||new Set<number>();from.forEach((n:number)=>set.add(n));ends.set(end,set);
 }
 if(!text.trim()||!ends.size)return null;
 const answer:WebAnswer={parts:[],sources,suggestions:String(meta?.searchEntryPoint?.renderedContent||'')};
 let start=0;
 for(const end of [...ends.keys()].sort((a,b)=>a-b)){answer.parts.push({text:bytes.subarray(start,end).toString(),sources:[...ends.get(end)!].sort((a,b)=>a-b)});start=end}
 if(start<bytes.length)answer.parts.push({text:bytes.subarray(start).toString(),sources:[]});
 return answer;
}
export async function searchGoogle(c:Config,question:string,signal:AbortSignal):Promise<WebAnswer|null>{
 const base=(c.baseUrl||'https://generativelanguage.googleapis.com/v1beta').replace(/\/$/,''),started=Date.now();
 let status='error',usage:any;
 try{
  const r=await fetch(base+'/models/'+encodeURIComponent(c.modelWrite.replace(/^models\//,''))+':generateContent',{method:'POST',headers:{'content-type':'application/json','x-goog-api-key':c.apiKey!},
   body:JSON.stringify({contents:[{role:'user',parts:[{text:instruction+question}]}],tools:[{google_search:{}}],generationConfig:{maxOutputTokens:8192}}),signal:AbortSignal.any([signal,AbortSignal.timeout(120000)])});
  const raw=await r.text();
  if(!r.ok)throw new Error(r.status+': '+raw.replaceAll(c.apiKey!,'[redacted]'));
  const data=JSON.parse(raw),candidate=data.candidates?.[0];usage=data.usageMetadata;
  if(candidate?.finishReason==='MAX_TOKENS')throw new CoreError(502,'Google’s answer was cut off, so nothing was kept. Try a narrower question.');
  status='done';
  return webAnswer(candidate);
 }finally{
  // Google does not charge for the pages it reads, so only the question and the answer are priced. Its search fee is not included.
  const cost=usage&&estimateGeminiCost(c.modelWrite,started,{promptTokenCount:usage.promptTokenCount,cachedContentTokenCount:usage.cachedContentTokenCount,candidatesTokenCount:usage.candidatesTokenCount,thoughtsTokenCount:usage.thoughtsTokenCount});
  db.prepare('INSERT INTO llm_requests(id,provider,model,started_at,latency_ms,tokens_in,tokens_out,status,input_cost_usd,output_cost_usd,tool) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(ulid(),'google',c.modelWrite,started,Date.now()-started,usage?.promptTokenCount??null,usage?.candidatesTokenCount??null,signal.aborted?'stopped':status,cost?.inputUsd??null,cost?.outputUsd??null,toolNow());
 }
}
