import {isNeon,neonDraftOutput,thinkingRoom} from '../../../model-context';
import {getPrompt} from '../prompts';
import db from '../../db';
import {toolNow} from '../../usage';
import {ulid} from 'ulid';
import type { ZodType } from 'zod';
import {estimateGeminiCost, type GeminiUsage} from './gemini-cost';
type RequestUsage = {input: number | null; output: number | null; gemini?: GeminiUsage; modelVersion?: string; finishReason?: string};
export type Config={provider:string;apiKey?:string;baseUrl?:string;modelWrite:string;modelStruct:string;styleBudget?:number;budget?:number;temps?:{write?:number;struct?:number};contextWindow?:number;inlineOptions?:number;inlineBreak?:boolean;inlineModel?:'main'|'struct'};
export type ImageInput={name:string;mime:string;data:string};
export type Options={model:string;system:string;messages:Array<{role:string;content:string;images?:ImageInput[]}>;maxTokens:number;temperature:number;thinkingLevel?:'MEDIUM';/** A small choice the writer is waiting on, so it should not be thought over for long. */quick?:boolean;requireCompleteDraft?:boolean;signal?:AbortSignal};
export interface Provider{listModels():Promise<Array<{id:string;contextWindow?:number}>>;stream(opts:Options):AsyncIterable<string>;structured<T>(opts:{model:string;system:string;prompt:string;schema:ZodType<T>;maxTokens:number;signal?:AbortSignal}):Promise<T>;test(model:string):Promise<{ok:boolean;msg:string}>;}
export function draftOutput(c:Config,defaultLimit=8192){
 const neon=c.provider==='google'&&isNeon(c.modelWrite);
 return {
  requireCompleteDraft:true,
  maxTokens:neon?neonDraftOutput:defaultLimit,
  thinkingLevel:neon?'MEDIUM' as const:undefined
 };
}
class DraftOutputLimit extends Error {}
export function providerError(e:any){if(e instanceof DraftOutputLimit)return e.message;const text=String(e?.message||e);if(/401|403|api.?key|unauthorized/i.test(text))return 'The provider rejected the API key. Check it in Settings.';if(/spend(ing)? cap|insufficient_quota|billing/i.test(text))return 'Your AI provider account has reached its spending limit. Raise the limit with the provider, or wait for it to reset.';if(/429|rate.?limit/i.test(text))return 'The provider is rate-limiting requests. Try again in a minute.';if(/context|token.*limit/i.test(text))return 'The request exceeds the model context window.';if(/fetch|network|ENOTFOUND|ECONN/i.test(text))return "Couldn't reach the provider.";return text;}
export function createProvider(config:Config):Provider{
 const kind=config.provider;
 const defaults:Record<string,string>={openai:'https://api.openai.com/v1',openrouter:'https://openrouter.ai/api/v1',anthropic:'https://api.anthropic.com/v1',google:'https://generativelanguage.googleapis.com/v1beta',ollama:'http://127.0.0.1:11434'};
 const base=(config.baseUrl||defaults[kind]||'').replace(/\/$/,'')+(kind==='ollama'?'/v1':'');
 const redact=(text:string)=>config.apiKey?text.replaceAll(config.apiKey,'[redacted]'):text;
 const headers:Record<string,string>={'content-type':'application/json'};
 if(config.apiKey)headers[kind==='anthropic'?'x-api-key':kind==='google'?'x-goog-api-key':'authorization']=kind==='anthropic'||kind==='google'?config.apiKey:`Bearer ${config.apiKey}`;
 if(kind==='anthropic')headers['anthropic-version']='2023-06-01';
 async function request(path:string,body?:any,signal?:AbortSignal){const response=await fetch(base+path,{method:body?'POST':'GET',headers,body:body?JSON.stringify(body):undefined,signal});if(!response.ok)throw new Error(`${response.status}: ${redact(await response.text())}`);return response;}
 function parseLine(line:string,usage:RequestUsage){line=line.trim();if(!line.startsWith('data:'))return '';const raw=line.slice(5).trim();if(raw==='[DONE]')return '';let data:any;try{data=JSON.parse(raw);}catch{return '';}
  const u=data.usage||data.message?.usage||data.usageMetadata;
  if(u){usage.input=u.prompt_tokens??u.input_tokens??u.promptTokenCount??usage.input;usage.output=u.completion_tokens??u.output_tokens??u.candidatesTokenCount??usage.output;}
  if(kind==='google'){
   if(data.usageMetadata)usage.gemini={...usage.gemini,...data.usageMetadata};
   if(typeof data.modelVersion==='string')usage.modelVersion=data.modelVersion;
   usage.finishReason=data.candidates?.[0]?.finishReason??usage.finishReason;
  }
  usage.finishReason=data.choices?.[0]?.finish_reason??data.delta?.stop_reason??usage.finishReason;
  if(data.error)throw new Error(redact(data.error.message||JSON.stringify(data.error)));
  if(kind==='google'){
   return data.candidates?.[0]?.content?.parts?.map((part:{thought?:boolean;text?:string})=>part.thought?'':part.text??'').join('')||'';
  }
  return data.choices?.[0]?.delta?.content||data.delta?.text||'';
 }
 async function* stream(o:Options){
  const tool=toolNow(),started=Date.now(),usage:RequestUsage={input:null,output:null};let status='error';
  try{
  let path='/chat/completions';let body:any={model:o.model,messages:[{role:'system',content:o.system},...o.messages.map(m=>({role:m.role,content:m.images?.length?[{type:'text',text:m.content},...m.images.map(i=>({type:'image_url',image_url:{url:`data:${i.mime};base64,${i.data}`}}))]:m.content}))],max_tokens:o.maxTokens,temperature:o.temperature,stream:true};
  if(kind==='openai'&&/^(o[134](?:-|$)|gpt-5(?:\.|-|$))/.test(o.model)){delete body.max_tokens;delete body.temperature;body.max_completion_tokens=o.maxTokens;}
  if(kind==='anthropic'){path='/messages';body={model:o.model,system:o.system,messages:o.messages.map(m=>({role:m.role,content:m.images?.length?[...m.images.map(i=>({type:'image',source:{type:'base64',media_type:i.mime,data:i.data}})),{type:'text',text:m.content}]:m.content})),max_tokens:o.maxTokens,temperature:Math.min(1,o.temperature),stream:true};}
  if(kind==='google'){path=`/models/${encodeURIComponent(o.model.replace(/^models\//,''))}:streamGenerateContent?alt=sse`;body={systemInstruction:{parts:[{text:o.system}]},contents:o.messages.map(m=>({role:m.role==='assistant'?'model':'user',parts:[{text:m.content},...(m.images||[]).map(i=>({inline_data:{mime_type:i.mime,data:i.data}}))]})),generationConfig:{maxOutputTokens:o.maxTokens+(o.thinkingLevel?0:thinkingRoom(o.model)),temperature:o.temperature}};
   if(o.thinkingLevel)body.generationConfig.thinkingConfig={thinkingLevel:o.thinkingLevel};
   else if(o.quick)body.generationConfig.thinkingConfig={thinkingLevel:'LOW'};
  }
  if(!['anthropic','google'].includes(kind))body.stream_options={include_usage:true};
  // Older models do not know the setting, and refuse the whole request because of it.
  const r=await request(path,body,o.signal).catch(error=>{
   if(!o.quick||!body.generationConfig?.thinkingConfig||!String(error?.message).startsWith('400:'))throw error;
   delete body.generationConfig.thinkingConfig;return request(path,body,o.signal);
  });
  if(!r.body)throw new Error('Provider returned no response body');
  const reader=r.body.getReader(),decoder=new TextDecoder();
  let pending='',hasText=false;
  try{
   while(true){
    const {value,done}=await reader.read();
    if(done)break;
    pending+=decoder.decode(value,{stream:true});
    let index;
    while((index=pending.indexOf('\n'))>=0){
     const delta=parseLine(pending.slice(0,index),usage);
     pending=pending.slice(index+1);
     if(delta){hasText||=Boolean(delta.trim());yield delta;}
    }
   }
   const delta=parseLine(pending+decoder.decode(),usage);
   if(delta){hasText||=Boolean(delta.trim());yield delta;}
  }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
  o.signal?.throwIfAborted();
  if(o.requireCompleteDraft&&['MAX_TOKENS','max_tokens','length'].includes(usage.finishReason||'')){
   const thoughts=usage.gemini?.thoughtsTokenCount;
   const breakdown=thoughts!=null&&usage.output!=null
    ? ` Gemini used ${thoughts.toLocaleString('en-US')} tokens for thinking and ${usage.output.toLocaleString('en-US')} for text.`:'';
   throw new DraftOutputLimit(`The model reached its ${o.maxTokens.toLocaleString('en-US')}-token output limit (${usage.finishReason}).${breakdown} The incomplete scene was not saved as a draft. Try splitting the scene into beats.`);
  }
  if(kind==='google'&&!hasText){
   if(usage.finishReason==='MAX_TOKENS')throw new Error('Gemini used its output budget before producing a reply (MAX_TOKENS). Try sending your message again.');
   throw new Error('Gemini finished without returning a reply. Try sending your message again.');
  }
  status='done';
  }finally{
   if(o.signal?.aborted)status='stopped';
   const cost=usage.gemini
    ? estimateGeminiCost(usage.modelVersion || o.model,started,usage.gemini) ??
      estimateGeminiCost(o.model,started,usage.gemini)
    : undefined;
   db.prepare(`INSERT INTO llm_requests
    (id,provider,model,started_at,latency_ms,tokens_in,tokens_out,status,input_cost_usd,output_cost_usd,tool)
    VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(ulid(),kind,o.model,started,Date.now()-started,usage.input,usage.output,status,cost?.inputUsd??null,cost?.outputUsd??null,tool);
  }
 }
 const p:Provider={stream,
  async listModels(){const d=await(await request('/models')).json();return (d.data||d.models||[]).map((m:any)=>({id:m.id||m.name?.replace(/^models\//,''),contextWindow:m.context_length||m.inputTokenLimit}));},
  async structured(o){let text='';for await(const s of stream({model:o.model,system:o.system+getPrompt('json'),messages:[{role:'user',content:o.prompt}],maxTokens:o.maxTokens,temperature:config.temps?.struct??0,signal:o.signal}))text+=s;return o.schema.parse(JSON.parse(text.replace(/^\s*```(?:json)?\s*/,'').replace(/\s*```\s*$/,'')));},
  async test(model){try{for await(const _ of stream({model,system:getPrompt('connection'),messages:[{role:'user',content:'Connection test'}],maxTokens:kind==='google'?4096:/^(o[134]|gpt-5)/.test(model)?128:8,temperature:0})){}return {ok:true,msg:'Connected.'};}catch(e){return {ok:false,msg:providerError(e)};}}
 };return p;
}
