import {getElement,updateScenePurpose} from '../subplots/service';
import {createHash} from 'node:crypto';
import {ulid} from 'ulid';
import {z} from 'zod';
import db from '../db';
import {CoreError,getCard,updateCard} from '../core';
import {facetInfo,normalizeHeading} from '../../facets';
import {stanceKey,whyKey} from '../../groups';
import {appendText,findSection,markdownHeadings,parseSectionTarget,setSection} from '../../markdown-sections';
import {resolveProfile} from '../groups/resolve';
import {assemble} from './context';
import {getPrompt} from './prompts';
import {getConfig} from './settings';
import {providerError,type Config,type Provider} from './providers';
import {storeSuggestion} from './structure';

const namedFields:Record<string,string>={purpose:'Purpose',opens:'Opens on',closes:'Closes on',corner:'The corner',fails:'Exits that fail',way:'The unexpected way out'};
const suggestionInput=z.object({field:z.string().max(1000),steer:z.string().max(1000).optional(),more:z.boolean().optional()});
export const inlineAcceptance=z.object({mode:z.enum(['replace','append']).optional(),edits:z.string().optional(),stanceWhy:z.string().optional(),force:z.boolean().optional()});

function target(card:ReturnType<typeof getCard>,field:string){
 const section=parseSectionTarget(field);
 if(section&&['character','group'].includes(card.type)){
  const match=findSection(card.body,section.key,section.occurrence);
  const info=facetInfo(section.key);
  const inherited=!match&&section.occurrence===1?resolveProfile(card.id,card.novel_id).facets.find(f=>f.key===section.key):undefined;
  if(match||section.occurrence===1&&(info||inherited)){
   return {section,text:match?.text||'',heading:match?.heading||inherited?.heading||info?.heading||section.key,exists:!!match,guidance:info?.guidance};
  }
 }
 if(field==='element:purpose'&&card.type==='scene'){
  const element=getElement(card.id);
  return {element:true,text:element.purpose as string,heading:'Scene purpose',exists:true};
 }
 const key=field.startsWith('fields.')?field.slice(7):'';
 if(card.type==='chapter'&&['purpose','opens','closes'].includes(key)||card.type==='beat'&&card.subtype==='trap-and-escape'&&['corner','fails','way'].includes(key)){
  return {key,text:card.fields[key]||'',heading:namedFields[key],exists:true};
 }
 if(field==='body'&&(card.type==='scene'||card.type==='beat'&&card.subtype!=='trap-and-escape')){
  return {text:card.body as string,heading:card.type==='scene'?'Scene plan':'What happens',exists:true};
 }
 throw new CoreError(400,'Choose a field on this card');
}

export function fieldHash(card:ReturnType<typeof getCard>,field:string){
 const current=target(card,field);
 return createHash('sha256').update(JSON.stringify([current.exists,current.heading,current.text])).digest('hex');
}

export function parseFieldOptions(text:string,groups:{id:string;title:string}[],count:number){
 const headings=markdownHeadings(text).filter(h=>h.level===2&&/^Option \d+$/i.test(h.heading));
 return headings.flatMap((h,i)=>{
  let content=text.slice(h.bodyStart,headings[i+1]?.start??text.length).replace(/^(?:[ \t]*\r?\n)+/,'');
  let kind='fresh',why='',groupId:string|undefined;
  const read=(name:string)=>{const match=content.match(new RegExp('^'+name+':[ \\t]*([^\\r\\n]*)(?:\\r?\\n|$)','i'));if(match)content=content.slice(match[0].length);return match?.[1].trim();};
  const label=read('Kind')?.match(/^(fits|breaks)(?: from)?\s+(.+)$/i);
  if(label){
   const matches=groups.filter(g=>g.id===label[2]||normalizeHeading(g.title)===normalizeHeading(label[2]));
   if(matches.length===1){kind=label[1].toLowerCase();groupId=matches[0].id;}
  }
  why=read('Why')||'';
  return content.trim()?[{text:content.trim(),kind,why,groupId}]:[];
 }).slice(0,count);
}

function fieldRows(){
 return db.prepare("SELECT * FROM suggestions WHERE target_card_id=? AND origin='inline' AND json_extract(payload,'$.field')=? ORDER BY created_at DESC,id DESC");
}

export function applyInline(cardId:string,payload:any,input:z.infer<typeof inlineAcceptance>,suggestionId:string){
 const card=getCard(cardId),current=target(card,payload.field),text=input.edits??payload.text;
 const mode=input.mode||'replace', fields={...card.fields};
 let body=card.body;
 if(current.section){
  const {key,occurrence}=current.section;
  if(markdownHeadings(text).some(h=>h.level<=2))throw new CoreError(400,'This suggestion contains another section heading. Edit it before using it.');
  if(payload.kind==='breaks'){
   const layer=resolveProfile(card.id,card.novel_id).facets.find(f=>f.key===key)?.inherited.find(l=>l.groupId===payload.group_id);
   if(!layer)throw new CoreError(409,'This group no longer provides the section. Ask for new ideas.');
   fields[stanceKey(key,layer.groupId)]='breaks';
   fields[whyKey(key,layer.groupId)]=input.stanceWhy??payload.why??'';
  }
  body=setSection(body,key,text,mode,occurrence,payload.heading);
 }else if(current.key){
  fields[current.key]=mode==='append'?appendText(current.text,text):text;
 }else{
  body=mode==='append'?appendText(current.text,text):text;
 }
 const meta={source:'suggestion',suggestionId,note:'Used inline suggestion: '+current.heading};
 const result=current.element?updateScenePurpose(cardId,mode==='append'?appendText(current.text,text):text,meta):updateCard(cardId,{body,fields,baseRev:card.rev},meta);
 db.prepare("UPDATE suggestions SET status='superseded',resolved_at=? WHERE target_card_id=? AND id!=? AND origin='inline' AND status IN ('pending','stale') AND json_extract(payload,'$.batch_id')=?")
  .run(Date.now(),cardId,suggestionId,payload.batch_id);
 return result;
}

export async function handleInline(request:Request,cardId:string,factory:(config:Config)=>Provider){
 if(request.method==='GET'){
  const card=getCard(cardId);
  const field=new URL(request.url).searchParams.get('field')||'';
  target(card,field);
  return Response.json((fieldRows().all(card.id,field) as any[]).filter(s=>s.status==='pending').map(s=>({...s,payload:JSON.parse(s.payload)})));
 }
 const {field,steer,more}=suggestionInput.parse(await request.json());
 const card=getCard(cardId);
 const current=target(card,field);
 const hash=fieldHash(card,field);
 const config=getConfig();
 if(!config)throw new CoreError(400,'Add an AI provider in Settings to get ideas.');
 const profile=card.type==='character'?resolveProfile(card.id,card.novel_id):undefined;
 const facet=profile?.facets.find(f=>f.key===current.section?.key);
 const groups=(facet?.inherited||[]).map(layer=>({id:layer.groupId,title:layer.groupTitle,text:layer.text}));
 const rows=(fieldRows().all(card.id,field) as any[]).map(s=>({...s,payload:JSON.parse(s.payload)}));
 const prior=rows.filter(s=>s.status==='rejected'||more);
 const count=config.inlineOptions??3;
 const batch_id=ulid();
 const requestText=JSON.stringify({card:card.title,field:current.heading,current:current.text,guidance:current.guidance,steer,groups,
  other_characters:(db.prepare("SELECT title FROM cards WHERE novel_id=? AND type='character' AND id!=? ORDER BY position,id LIMIT 40").all(card.novel_id,card.id) as {title:string}[]).map(c=>c.title),
  previous_ideas:prior.slice(0,20).map(s=>s.payload.text.slice(0,500))});
 const model=config.inlineModel==='struct'?config.modelStruct:config.modelWrite;
 const context=assemble(card.novel_id,card.id,'field_suggest',requestText, {...config,modelWrite:model});
 const system=getPrompt('flow.field_suggest')+'\nReturn exactly '+count+' options. '+(groups.length?(config.inlineBreak!==false?'Include at least one fit and one deliberate break. ':'')+'Use the supplied group ID after fits or breaks.':'Use fresh for every option.');
 const abort=new AbortController();
 const encoder=new TextEncoder();
 const stream=new ReadableStream({
  async start(controller){
   const send=(event:string,data:unknown)=>{if(!abort.signal.aborted)controller.enqueue(encoder.encode(JSON.stringify({event,data})+'\n'));};
   try{
    let output='';
    for await(const delta of factory(config).stream({model,system,messages:[{role:'user',content:[context.styleText,context.text].filter(Boolean).join('\n\n')}],temperature:config.temps?.write??0.7,maxTokens:3000,signal:abort.signal})){
     if(abort.signal.aborted)return;
     output+=delta;
     // Once the next heading starts, the preceding option can be previewed.
     const complete=markdownHeadings(output).filter(h=>h.level===2&&/^Option \d+$/i.test(h.heading));
     if(complete.length>1)send('preview',parseFieldOptions(output.slice(0,complete.at(-1)!.start),groups,count));
    }
    if(abort.signal.aborted)return;
    const suggestions=db.transaction(()=>{
     const latest=getCard(card.id);
     if(fieldHash(latest,field)!==hash)throw new CoreError(409,'This field changed while ideas were being generated.');
     const shown=new Set(prior.map(s=>s.payload.text.trim()));
     const saved=[];
     for(const option of parseFieldOptions(output,groups,count)){
      if(shown.has(option.text)||current.section&&markdownHeadings(option.text).some(h=>h.level<=2))continue;
      shown.add(option.text);
      const {groupId,...rest}=option;
      const suggestion=storeSuggestion(card.novel_id,card.id,'update_card',
       {card_id:card.id,field,...rest,group_id:groupId,group_title:groups.find(g=>g.id===groupId)?.title,batch_id,mode:'replace',section_hash:hash,heading:current.heading},
       option.text.split(/\r?\n/)[0].slice(0,160),option.why,card.id,null,'inline',option.text);
      if(suggestion)saved.push(suggestion);
     }
     return saved;
    })();
    send('done',{batch_id,suggestions});
   }catch(error){send('error',providerError(error));}
   finally{if(!abort.signal.aborted)controller.close();}
  },
  cancel(){abort.abort();}
 });
 return new Response(stream,{headers:{'Content-Type':'application/x-ndjson','Cache-Control':'no-store'}});
}
