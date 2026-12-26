import {draftInTheatre,checkpointSchema} from './theatre-draft';
import {cardsRead,deskPlan,noticeChanges,pageNow,readMood,savePencil,writeAtDesk,type Checkpoint} from '../desk/draft';
import {places} from '../../places';
import {inTool,toolNow,toolUses,use} from '../usage';
import {close,findForks,learn,open,reviseAtDesk,rulesFor,strike,take,updateAtDesk} from '../desk/steer';
import {talkPrompt,withDraftNotes} from '../desk/talk';
import {ruleDetails,changedLines,sentences,type Mood} from '../../desk';
import {checkDraftBudget} from './context/continuity';
import {expandTurnContext,saveTurnContext} from './turn-context';
import {recall,recalledText,recalledManifest} from './theatre-recall';
import {tokens} from './tokens';
import {contextBudget} from './providers/models';
import {suggestBreakdown} from './scene-breakdown';
import {facets} from '../../facets';
import {parseSectionTarget,findSection,setSection} from '../../markdown-sections';
import {stanceKey,whyKey} from '../../groups';
import {resolveProfile} from '../groups/resolve';
import {applyInline,fieldHash,handleInline,inlineAcceptance} from './inline';
import {attachmentSchema,prepareAttachments,attachmentContext} from './attachments';
import {jsonReply} from '../../theatre';
import {scenePlan} from '../../theatre-plan';
import {ulid} from 'ulid';
import {z} from 'zod';
import db from '../db';
import {activeChat,newChat,storyMessages} from './chats';
import {getCard,createCard,updateCard,saveProse,createLink,setPOV,setStyle} from '../core';
import {getConfig,publicConfig,saveConfig} from './settings';
import {createProvider,draftOutput,providerError,type Config,type Provider} from './providers';
import {assemble} from './context';
import {materialize,permissions,sections,storeSuggestion,normalizeStyleSuggestionPayload} from './structure';
import {getPrompt,listPrompts,savePrompt,resetPrompts} from './prompts';
import {convertWriting} from './convert';
import {getElement,getSubplot,getTP} from '../subplots/service';
import {draftChapter} from './chapter-draft';
import {libraryList} from '../style/library';
import {chunkProse} from './tokens';
import {runChecks} from '../checks';
import {enqueue,registerJob} from '../queue';
import {needsSummary,summary,usable} from './context/continuity';
const json=(data:any,status=200)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json'}});
const streams=new Map<string,{recall?:string,completedIds?:string[],resume?:z.infer<typeof checkpointSchema>,events:Array<{event:string,data:any}>,listeners:Set<(e:{event:string,data:any})=>void>,abort:AbortController,started:boolean}>();
// Database statuses survive a restart; generation streams do not.
function reconcileInterruptedTurns(){
 const pending=db.prepare("SELECT id,created_at FROM turns WHERE status IN ('writing','structuring')").all() as Array<{id:string;created_at:number}>;
 const finish=db.prepare("UPDATE turns SET status='error',error=?,finished_at=? WHERE id=?");
 for(const turn of pending){
  const state=streams.get(turn.id);
  if(!state||(!state.started&&Date.now()-turn.created_at>60000)){
   const message='Response interrupted before completion. Please send your message again.';
   finish.run(message,Date.now(),turn.id);
   if(state){event(turn.id,'error',{message});streams.delete(turn.id);}
  }
 }
}
export function stopTurn(id:string){const state=streams.get(id);if(!state)return false;state.abort.abort();return true;}
export let providerFactory:(c:Config)=>Provider=createProvider;
export function setProviderFactory(factory:typeof providerFactory){providerFactory=factory;}
function contextCardLabels(manifest:any[],novelId:string){
 const lookup=db.prepare('SELECT type,title FROM cards WHERE id=? AND novel_id=?');
 return manifest.map(item=>{
  const card=(lookup.get(item.card_id,novelId)||db.prepare("SELECT 'plot' type,title FROM subplots WHERE id=? AND novel_id=? UNION ALL SELECT 'turning_point' type,t.text title FROM turning_points t JOIN subplots p ON p.id=t.subplot_id WHERE t.id=? AND p.novel_id=?").get(item.card_id,novelId,item.card_id,novelId)) as {type:string;title:string}|undefined;
  return {...item,type:card?.type||item.type||'Card',title:card?.title||item.title||'Deleted card'};
 });
}
function event(id:string,name:string,data:any){const state=streams.get(id);if(!state)return;if(name==='context'){const turn=db.prepare('SELECT novel_id FROM turns WHERE id=?').get(id) as any;if(turn)data=contextCardLabels(data,turn.novel_id);}const item={event:name,data};state.events.push(item);state.listeners.forEach(f=>f(item));}
function parse(row:any){
 if(!row)return row;
 const result={...row};
 for(const key of ['payload','context_manifest','style_context','style_exclusions','context_card_ids'])if(typeof result[key]==='string')result[key]=JSON.parse(result[key]);
 if(result.card_set||result.style_set)expandTurnContext(result);
 if(Array.isArray(result.context_manifest))result.context_manifest=contextCardLabels(result.context_manifest,result.novel_id);
 if(result.payload&&result.target_card_id){
  const type=result.target_type||(db.prepare('SELECT type FROM cards WHERE id=?').get(result.target_card_id) as any)?.type;
  result.payload=normalizeStyleSuggestionPayload(type,result.action,result.payload);
 }
 return result;
}
function cardExtractionPrompt(){
 return getPrompt('preamble')+`
Extract card proposals from the complete conversation. Follow the extraction instruction, including restrictions on card types. Later corrections and decisions supersede earlier ideas. Exclude abandoned alternatives, unresolved options and invented facts. Compare titles, aliases, fields and bodies of existing cards. Prefer the matching existing section. Create a new entity only when independently reusable. File a general constraint as a rule and a local exception only on its affected subject. In each Reason name the destination, the nearest plausible alternative if any, and why it stays unchanged. Propose only new or changed cards.
For this task override the general heading convention. Start each card with "# Card title" (one #), then a Reason: line, then the complete resulting body. Reserve ## headings for sections INSIDE that card. If nothing is ready, respond without headings.
For each character, put the summary before the first section without a Summary heading. Put every established detail under its matching ## heading, including preferences mentioned in passing. Use these exact headings where applicable:
${facets.map(f=>'## '+f.heading).join('\n')}
Use ### Dialogue and ### Interior within ## Voice when applicable. Omit unknown fields and empty placeholders. For existing cards preserve unchanged facts and sections, including custom fields, and update matching sections in place. Keep one proposal per character.`;
}

export function acceptSuggestion(id:string,input:any={}){let stale=false;const result=db.transaction(()=>{const s=db.prepare('SELECT * FROM suggestions WHERE id=?').get(id) as any;if(!s)throw Object.assign(new Error('Suggestion not found'),{status:404});if(s.status!=='pending'&&!(s.status==='stale'&&input.force))throw Object.assign(new Error('Suggestion already resolved'),{status:409});const p=parse(s).payload,target=s.target_card_id?db.prepare('SELECT * FROM cards WHERE id=?').get(s.target_card_id) as any:null;const groupBreak=s.action==='flag_issue'&&input.fix==='break'?p.group_break:null;const change=s.action==='flag_issue'?p.fix:p;const inline=s.origin==='inline'?inlineAcceptance.parse(input):null;if(inline&&target){let current=false;try{current=fieldHash(getCard(target.id),p.field)===p.section_hash;}catch{}if(!current&&!inline.force){db.prepare("UPDATE suggestions SET status='stale' WHERE id=?").run(id);stale=true;return null;}} if(!inline&&target&&target.rev!==s.base_rev&&(groupBreak||change?.mode==='replace'||['set_link','add_link'].includes(s.action)&&['uses_style','POV'].includes(p.label))&&!input.force){db.prepare("UPDATE suggestions SET status='stale' WHERE id=?").run(id);stale=true;return null;}const meta={source:'suggestion',suggestionId:id,note:'Co-writer addition accepted'};let changed:any={};const edits=typeof input.edits==='string'?input.edits:input.edits?.text;
if(inline){changed=applyInline(target.id,p,inline,id);}else if(s.action==='create_card'){for(const l of p.links||[]){if(l.base_rev!==undefined){const source=db.prepare('SELECT rev FROM cards WHERE id=?').get(l.to_id) as any;if(!source||source.rev!==l.base_rev&&!input.force)throw Object.assign(new Error('A preset assignment target changed; review the suggestion again'),{status:409,reason:'changed'});}}const card=createCard(s.novel_id,{...p,body:edits??p.body,parentId:p.parent_id},meta);changed={card};for(const l of p.links||[])createLink({fromId:l.direction==='in'?l.to_id:card.id,toId:l.direction==='in'?card.id:l.to_id,label:l.label},meta);}else if(s.action==='set_link'){if(p.label==='POV')changed=setPOV(p.from_id,{characterId:p.to_id,baseRev:target.rev},meta);else changed=setStyle(p.from_id,{mode:p.to_id?'preset':p.mode||'inherit',presetId:p.to_id,baseRev:target.rev},meta);}else if(s.action==='add_link'){changed={link:createLink({fromId:p.from_id,toId:p.to_id,label:p.label},meta)};}else if(groupBreak){
 const section=parseSectionTarget(groupBreak.field);
 const facet=resolveProfile(target.id,s.novel_id).facets.find(f=>f.key===section?.key);
 if(!section||!facet?.inherited.some(l=>l.groupId===groupBreak.group_id))throw Object.assign(new Error('This group no longer provides the section'),{status:409});
 const fields={...JSON.parse(target.fields),[stanceKey(section.key,groupBreak.group_id)]:'breaks',[whyKey(section.key,groupBreak.group_id)]:groupBreak.why||''};
 changed=updateCard(target.id,{fields,baseRev:target.rev},meta);
}else if(change){const text=edits??change.text;const append=(old:string)=>change.mode==='append'&&!input.replaceEdited?old+(old?'\n\n':'')+text:text;if(change.field==='prose'){const prose=db.prepare('SELECT * FROM scene_prose WHERE scene_id=?').get(target.id) as any;if(input.previewRev!==undefined&&input.previewRev!==prose?.rev)throw Object.assign(new Error('Scene prose changed. Reopen the review before applying.'),{status:409});changed=saveProse(target.id,{text:append(prose?.text||''),baseRev:prose?.rev||1},meta);}else if(change.field.startsWith('section:')){
 const section=parseSectionTarget(change.field);
 if(!section||!findSection(target.body,section.key,section.occurrence))throw Object.assign(new Error('This section no longer exists'),{status:409});
 changed=updateCard(target.id,{body:setSection(target.body,section.key,text,change.mode,section.occurrence),baseRev:target.rev},meta);
}else if(change.field==='body')changed=updateCard(target.id,{body:append(target.body),baseRev:target.rev},meta);else{const fields=JSON.parse(target.fields),key=change.field.replace(/^fields\./,'');fields[key]=append(fields[key]||'');changed=updateCard(target.id,{fields,baseRev:target.rev},meta);}}
db.prepare("UPDATE suggestions SET status='accepted',resolved_at=?,payload=? WHERE id=?").run(Date.now(),JSON.stringify(p),id);if(changed.card)enqueue('digest',`digest:${changed.card.id}`,{cardId:changed.card.id},30000);enqueue('checks',`checks:${s.novel_id}`,{novelId:s.novel_id},2000);return {...changed,suggestion:parse(db.prepare('SELECT * FROM suggestions WHERE id=?').get(id))};})();if(stale)throw Object.assign(new Error('This card changed since the suggestion was made'),{status:409,reason:'changed'});return result;}
export function rejectSuggestion(id:string){return db.transaction(()=>{const s=db.prepare('SELECT * FROM suggestions WHERE id=?').get(id) as any;if(!s)throw Object.assign(new Error('Suggestion not found'),{status:404});if(!['pending','stale'].includes(s.status))throw Object.assign(new Error('Suggestion already resolved'),{status:409});db.prepare("UPDATE suggestions SET status='rejected',resolved_at=? WHERE id=?").run(Date.now(),id);db.prepare('INSERT OR REPLACE INTO rejections(novel_id,fingerprint,what,created_at) VALUES(?,?,?,?)').run(s.novel_id,s.fingerprint,s.what,Date.now());return parse(db.prepare('SELECT * FROM suggestions WHERE id=?').get(id));})();}
// The Studio scene-ideas prompt asks for several Markdown headings, so a single plan needs its own.
const planInstruction='Plan exactly one new scene for the place in the chapter the writer names. Do not write prose. Return one JSON object with only these keys: title, purpose and viewpoint (non-empty strings), and beats (1 to 20 short strings in story order). This format replaces any other heading or Markdown instruction.';
function runTurn(id:string){
 const flow=(db.prepare('SELECT flow FROM turns WHERE id=?').get(id) as any)?.flow as string||'';
 if(streams.get(id)?.started)return;
 // The desk counted this when it was asked. Everything else is counted as it starts.
 return ['desk_draft','desk_talk'].includes(flow)?inTool(toolNow()||(flow==='desk_talk'?'desk.talk':'desk.write'),()=>writeTurn(id)):use(flow.startsWith('theatre_')?'theatre.'+flow.slice(8):'legacy.'+flow,()=>writeTurn(id));
}
async function writeTurn(id:string){const state=streams.get(id)!;if(state.started)return;state.started=true;const t=db.prepare('SELECT * FROM turns WHERE id=?').get(id) as any;// Theatre reviews a complete working copy. Do not also create a Studio append suggestion.
const desk=t.flow==='desk_draft',talking=t.flow==='desk_talk';
if(talking)t.flow='card_chat';
const rehearsal=desk||t.flow==='theatre_draft';
let pencil:((status:'drafting'|'pending')=>void)|undefined,revisingNow=false;
const planning=t.flow==='theatre_plan';
if(planning)t.flow='scenes';
if(rehearsal)t.flow='draft';
// Revisions use the scene's cast, voices and neighboring prose with the configured writing prompt.
const revising=['theatre_revise','theatre_dialogue'].includes(t.flow);
const promptFlow=t.flow==='theatre_revise'?'draft':t.flow==='theatre_dialogue'?'dialogue':t.flow;
if(revising)t.flow='dialogue';
const historyScope=(db.prepare('SELECT scope FROM chats WHERE id=?').get(t.chat_id) as any)?.scope||t.scope;const user=db.prepare("SELECT text FROM messages WHERE turn_id=? AND role='user'").get(id) as any;try{const c=getConfig();if(!c)throw new Error('Add an AI provider in Settings to use the co-writer.');const provider=providerFactory(c);function buildContext(scale:number,spare=0){
 const build=(config:Config,scale:number)=>assemble(t.novel_id,t.scope,t.flow,user?.text||'',config,scale,t.include_card_context!==0,t.only_current_card===1,JSON.parse(t.style_exclusions||'[]'),undefined,historyScope,JSON.parse(t.context_card_ids||'[]'),talking||!!steer?.fresh||!!steer?.revise?.all);
 const total=contextBudget(c!,scale);
 if(!state.recall||t.include_card_context===0||t.only_current_card===1)return spare?{...build({...c!,budget:total-spare},1),budget:total}:build(c!,scale);
 // Reserve a small share for other sessions. The normal recipe packs everything else.
 const {evidence,omitted}=recall(t.novel_id,state.recall,Math.min(6000,Math.floor(total*.12)),{chat:t.chat_id,scene:t.scope});
 const earlier=recalledText(evidence,omitted);
 if(!earlier)return spare?{...build({...c!,budget:total-spare},1),budget:total}:build(c!,scale);
 const base=build({...c!,budget:total-tokens(earlier)-spare},1);
 return {...base,budget:total,text:earlier+base.text,manifest:[...base.manifest,...recalledManifest(evidence)]};
}
const steer=desk?take(t.scope):undefined;
// A rule in the request counts from this draft on, so it is learned before anything is gathered.
if(steer&&user?.text)for(const rule of await learn(provider,c,t.novel_id,id,t.scope,user.text,state.abort.signal))event(id,'rule',{rule});
let context=buildContext(1);
function unread(){
 const {count}=db.prepare('SELECT count(*) AS count FROM messages WHERE chat_id=? AND turn_id IS NOT ? AND '+storyMessages).get(t.chat_id,id) as {count:number};
 return Math.max(0,count-context.historyCount);
}
function recordHistoryWarning(){
 if(!t.chat_id||t.flow==='chapter_draft')return;
 const missing=unread();
 if(!missing)return;
 const historyWarning=`The AI missed ${missing} earlier ${missing===1?'message':'messages'} in this chat. Drafts may be missing from this response’s context. Your saved messages are intact.`;
 context.manifest.unshift({card_id:'',form:'history warning',tokens:0,historyWarning} as any);
}
recordHistoryWarning();
if(rehearsal){
 const plan=getCard(t.scope);
 const missing=context.manifest.filter(item=>item.form==='omitted').length;
 const warnings:string[]=[];
 if(!plan.body.trim()&&!context.cards.some(x=>x.type==='beat'&&x.parent_id===t.scope))warnings.push('No scene plan or beats. Drafting from your direction and available context.');
 if(missing)warnings.push(missing+' optional references did not fit. Check context before accepting.');
 if(warnings.length)event(id,'progress',{message:warnings.join(' ')});
}
const systemPrompt=()=>talking?[context.styleText,talkPrompt].filter(Boolean).join('\n'):[t.include_card_context===0?getPrompt('conversation'):getPrompt('preamble'),context.styleText,planning?planInstruction+getPrompt('json'):t.include_card_context===0?'':getPrompt('flow.'+promptFlow)].filter(Boolean).join('\n');saveTurnContext(id,context.manifest,context.styleLayers||[]);db.prepare('UPDATE turns SET tokens_in=? WHERE id=?').run(Math.ceil((context.text.length+(context.styleText?.length||0))/3.6),id);event(id,'style',context.styleLayers||[]);event(id,'context',context.manifest);if(desk)event(id,'read',cardsRead(id));event(id,'phase','writing');const attached=attachmentContext(db.prepare("SELECT attachments FROM (SELECT attachments,created_at,rowid FROM messages WHERE chat_id=? AND role='user' ORDER BY created_at DESC,rowid DESC LIMIT 5) ORDER BY created_at,rowid").all(t.chat_id) as any[]);let text='';
const neonChat=t.flow==='card_chat'&&c.provider==='google'&&c.modelWrite.replace(/^models\//,'')==='gemini-4-neon';
const output=revising||t.flow==='draft'||t.flow==='scene_draft'
 ? draftOutput(c,t.flow==='scene_draft'?16000:8192)
 : {maxTokens:neonChat?16_384:4096,thinkingLevel:neonChat?'MEDIUM' as const:undefined};
async function writePlan(prompt:string){
 for(let attempt=0;attempt<2;attempt++){
  let raw='';
  for await(const delta of provider.stream({
   model:c!.modelWrite,system:systemPrompt(),messages:[{role:'user',content:prompt+attached.text+(attempt?'\nReturn one complete, valid JSON object and nothing else.':''),images:attached.images}],
   ...output,temperature:c!.temps?.write??.9,signal:state.abort.signal,
  }))raw+=delta;
  let plan;
  try{plan=scenePlan.parse(jsonReply(raw));}
  catch(error){if(error instanceof z.ZodError||error instanceof SyntaxError)continue;throw error;}
  text=JSON.stringify(plan);event(id,'text',text);
  return;
 }
 throw new Error('The Co-writer did not return a usable scene plan. Nothing was changed. Try again.');
}
async function write(prompt:string){
 if(planning)return writePlan(prompt);
 if(t.flow==='draft')checkDraftBudget(systemPrompt()+prompt+attached.text,context.budget,context.self?.title||'scene');
 for await(const delta of provider.stream({
  model:c!.modelWrite,system:systemPrompt(),messages:[{role:'user',content:prompt+attached.text,images:attached.images}],
  ...output,temperature:c!.temps?.write??.9,signal:state.abort.signal,
 })){text+=delta;if(!revisingNow)event(id,'text',delta);}
}
if(t.flow==='chapter_draft'){const result=await draftChapter(t.novel_id,t.scope,id,user?.text||'',c,provider,state.abort.signal,JSON.parse(t.style_exclusions||'[]'),(name,data)=>event(id,name,data),state.completedIds);db.prepare("UPDATE turns SET status='done',tokens_out=?,finished_at=? WHERE id=?").run(Math.ceil(result.text.length/3.6),Date.now(),id);event(id,'done',{turnId:id});return;}
if(t.flow==='check'&&context.self&&!t.only_current_card){const scenes=context.self.type==='chapter'?context.cards.filter(x=>x.parent_id===t.scope&&x.type==='scene'):[context.self];const passages=scenes.flatMap(scene=>{const prose=db.prepare('SELECT text FROM scene_prose WHERE scene_id=?').get(scene.id) as any;return chunkProse(prose?.text||scene.body).map(chunk=>({...chunk,scene}));});let done=0;const outputs:string[]=[];async function worker(){while(true){const index=done++;if(index>=passages.length)return;const passage=passages[index];const scoped=assemble(t.novel_id,passage.scene.id,'check','',c!,1,true,false,JSON.parse(t.style_exclusions||'[]'));for(const item of scoped.manifest)if(!context.manifest.some(x=>x.card_id===item.card_id&&x.form===item.form))context.manifest.push(item);saveTurnContext(id,context.manifest,context.styleLayers||[]);event(id,'context',context.manifest);let out='';for await(const delta of provider.stream({model:c!.modelWrite,system:[getPrompt('preamble'),scoped.styleText,getPrompt('flow.check')].filter(Boolean).join('\n'),messages:[{role:'user',content:scoped.text+`\nPASSAGE scene ${passage.scene.id} at character ${passage.offset}:\n`+passage.text}],maxTokens:2500,temperature:c!.temps?.write??.9,signal:state.abort.signal}))out+=delta;outputs[index]=out;event(id,'progress',{completed:outputs.filter(Boolean).length,total:passages.length,message:`Checking ${outputs.filter(Boolean).length} of ${passages.length} passages…`});}}
await Promise.all(Array.from({length:Math.min(3,passages.length)},()=>worker()));const known=new Set<string>();for(const output of outputs){for(const part of Object.values(sections(output))){if(!part.title)continue;const key=part.title.toLowerCase()+'|'+(part.text.match(/Conflicts with:([^\n]+)/)?.[1]||'');if(known.has(key))continue;known.add(key);const delta=`${text?'\n\n':''}## ${part.title}\n${part.text}`;text+=delta;event(id,'text',delta);}}if(!text){text='No continuity issues found.';event(id,'text',text);}
}else if(rehearsal){
 const scene=getCard(t.scope);
 const beats=context.cards.filter(x=>x.parent_id===t.scope&&x.type==='beat');
 const generate=async(instruction:string)=>{
  const start=text.length;
  if(start&&!revisingNow)event(id,'text','\n\n');
  // A long chat fills whatever room is free, so the oldest drafts make way as this scene grows.
  if(tokens(systemPrompt()+context.text+'\n'+instruction+attached.text)>context.budget)
   context=buildContext(1,tokens(instruction+attached.text)+tokens(systemPrompt())-tokens(context.styleText||'')+50);
  await write(context.text+'\n'+instruction);
  return text.slice(start);
 };
 const emit=(name:string,data:unknown)=>event(id,name,data);
 if(steer){
  let checkpoint:Checkpoint|undefined=state.resume,mood:Mood|undefined,part='',told:string[]=[];
  const plan=deskPlan(scene,beats),base=steer.revise?.base;
  pencil=status=>{
   if(status==='pending')return savePencil(id,scene,text,status,{mood,steer,marks:base?changedLines(base,text):undefined,...(told.length?{told}:{})});
   // Keep unfinished words too. A pause goes on from the last whole sentence, and a failure from the last whole beat.
   const begun=part.replace(/^\s*## Draft\s*/i,'').trim();
   if(state.abort.signal.aborted&&begun&&!base){
    const whole=sentences(begun),end=whole.at(-1)!;
    if(!/[.!?…]["”’')\]*_]*$/.test(end.text))whole.pop();
    steer.partial=whole.map(x=>x.text+x.gap).join('').trimStart()||undefined;
   }
   savePencil(id,scene,base?'':[checkpoint?.text,steer.partial||begun].filter(Boolean).join('\n\n').trimEnd(),status,{checkpoint,mood,steer,plan});
  };
  const session={steer,beat:state.resume?.completed||0,beats:Math.max(beats.length,1),emit,save:()=>pencil?.('drafting')};
  open(id,session);
  void readMood(provider,c,scene,beats,state.abort.signal).then(found=>{mood=found;if(found)event(id,'mood',found);});
  const rules=rulesFor(t.novel_id,cardsRead(id));
  // What this scene is about, and the people in it, are not details borrowed from a rule.
  const details=ruleDetails(rules.map(r=>r.rule),[scene.title,scene.body,user?.text||'',...beats.flatMap(b=>[b.title,b.body]),...cardsRead(id).flatMap(x=>[x.title,...x.names])].join('\n'));
  const generateSafely=async(instruction:string)=>{
   const start=text.length;
   part='';
   try{return await generate(instruction)}
   catch(error){part=text.slice(start);text=text.slice(0,start);throw error}
  };
  const check=async(written:string,soFar:string)=>{
   if(rules.length)event(id,'progress',{message:'Checking it against your rules'});
   const {prose,strikes}=await strike(provider,c,written,rules,state.abort.signal,{soFar,details});
   for(const hit of strikes){steer.strikes.push(hit);event(id,'strike',hit);}
   return prose;
  };
  if(base){
   if(!steer.revise!.all)event(id,'progress',{message:'Reading your note'});
   const quiet=(name:string,data:unknown)=>{if(name!=='text')emit(name,data);};
   revisingNow=true;
   let revised:string;
   if(steer.revise!.all){
    const done=await updateAtDesk(base,user?.text||'',generateSafely,quiet,state.abort.signal),missing=unread();
    revised=done.text;
    told=[...done.told,...done.missed.map(note=>'I could not fit this in: '+note),...(missing?['This chat is too long to read whole, so I did not see '+missing+' older '+(missing===1?'message':'messages')+'.']:[])];
   }else revised=await reviseAtDesk(steer.revise!,user?.text||'',generateSafely,quiet,state.abort.signal);
   // Only new lines are checked, so a note about one line cannot change the rest.
   const fresh=changedLines(base,revised).join('\n\n');
   const {strikes}=await strike(provider,c,fresh,rules,state.abort.signal);
   text=strikes.reduce((all,hit)=>all.split(hit.line).length===2?all.replace(hit.line,()=>hit.new):all,revised);
   steer.strikes.push(...strikes);
   event(id,'checkpoint',{text});
  }else{
   if(!state.resume&&!steer.partial&&!steer.forks.length){
    event(id,'progress',{message:'Checking the plan for open questions'});
    steer.forks=await findForks(provider,c,{request:user?.text,scene:{title:scene.title,plan:scene.body},beats:beats.map((x,i)=>({number:i+1,title:x.title,plan:x.body})),rules:rules.map(r=>r.rule),cards:cardsRead(id).map(x=>x.title+': '+x.line)},beats.length,state.abort.signal);
   }
   for(const fork of steer.forks)if(fork.answer)event(id,'fork',fork);
   for(const note of steer.notes)event(id,'note',{...note,used:true});
   text=await writeAtDesk(scene,beats,state.resume,id,steer,details,generateSafely,check,beat=>{session.beat=beat;},
    (name,data)=>{if(name==='checkpoint'){checkpoint=data as Checkpoint;part='';savePencil(id,scene,checkpoint.text,'drafting',{checkpoint,mood,steer,plan});}if(name==='restart')part='';emit(name,data);},state.abort.signal);
  }
  close(id);
  pencil('pending');
  // Choices made on the page are part of the talk, so later drafts and notes know about them.
  for(const fork of steer.forks)if(fork.answer)db.prepare('INSERT INTO messages(id,novel_id,scope,role,text,chat_id,created_at) VALUES(?,?,?,?,?,?,?)').run(ulid(),t.novel_id,t.scope,'user','Decided for “'+scene.title+'”: '+fork.question+' '+fork.answer,t.chat_id,Date.now());
 }else text=await draftInTheatre(scene,beats,state.resume,generate,emit,state.abort.signal);
}else if(talking){
 const page=pageNow(t.scope),asked='\n\nThe scene as it stands now, '+(page.pencil?'in pencil and not kept yet':'saved in the book')+':\n'+page.text+'\n\nNow answer what the writer just said: '+(user?.text||'');
 const size=()=>tokens(systemPrompt()+context.text+asked+attached.text);
 // The page always goes along whole, so the cards make way for it.
 if(size()>context.budget){context=buildContext(1,tokens(asked+attached.text)+tokens(talkPrompt)+50);recordHistoryWarning();saveTurnContext(id,context.manifest,context.styleLayers||[]);}
 await write(context.text+asked);
 if(!text.trim())throw new Error('The model sent back a blank reply. Try again.');
}else if(t.flow==='scene_draft'){await write(context.text);}else if(t.flow==='draft'){const beats=context.cards.filter(x=>x.parent_id===t.scope&&x.type==='beat');if(beats.length>1){for(let i=0;i<beats.length;i++){await write(context.text+`\nDraft segment ${i+1} of ${beats.length}, covering only beat ${beats[i].title}: ${beats[i].body}. Covered beats: ${beats.slice(0,i).map(x=>x.title).join(', ')}. Remaining: ${beats.slice(i+1).map(x=>x.title).join(', ')}. Continue seamlessly; use ## Draft only for first segment. Scene drafted so far:\n${text}`);}}else await write(context.text);}else{try{await write(context.text);}catch(e){if(!text&&/context|token.*limit/i.test(String(e))){context=buildContext(.7);recordHistoryWarning();event(id,'context',context.manifest);saveTurnContext(id,context.manifest,context.styleLayers||[]);event(id,'style',context.styleLayers||[]);await write(context.text);}else throw e;}}
if(rehearsal&&!text.replace(/^\s*## Draft\s*/i,'').trim())throw new Error('The provider returned no scene prose. Try again.');
db.prepare('INSERT INTO messages(id,novel_id,scope,role,text,turn_id,created_at) VALUES(?,?,?,?,?,?,?)').run(ulid(),t.novel_id,t.scope,'assistant',text,id,Date.now());let suggestions:any[]=[];if(!planning&&!rehearsal&&!revising&&t.include_card_context!==0&&!['scene_draft','ask','earned','recommend_style','capture','card_chat','brainstorm'].includes(t.flow)){db.prepare("UPDATE turns SET status='structuring' WHERE id=?").run(id);event(id,'phase','structuring');const wanted=new Set(context.manifest.map(x=>x.card_id));const compact=context.cards.slice().sort((a,b)=>Number(wanted.has(b.id))-Number(wanted.has(a.id)));let indexBudget=Math.max(1500,Math.floor(context.budget*.3));const index:any[]=[];for(const x of compact){const row={id:x.id,type:x.type,subtype:x.subtype,title:x.title,aliases:JSON.parse(x.aliases)};const cost=Math.ceil(JSON.stringify(row).length/3.6);if(cost>indexBudget)continue;index.push(row);indexBudget-=cost;}try{const out=await convertWriting(provider,{model:c.modelStruct,flow:t.flow,scope:t.scope,text,cards:index,signal:state.abort.signal});suggestions=materialize(t.novel_id,t.scope,t.flow,text,out,id);}catch(e){if(state.abort.signal.aborted)throw e;db.prepare('UPDATE turns SET error=? WHERE id=?').run(providerError(e),id);}}if(desk){
 // The scene is already safe in pencil, so a failure from here on only costs the card notes.
 pencil=undefined;
 db.prepare("UPDATE turns SET status='structuring' WHERE id=?").run(id);event(id,'written',{});
 for(const said of [...new Set((steer?.notes||[]).map(n=>n.text))])await learn(provider,c,t.novel_id,id,t.scope,said,state.abort.signal).catch(()=>[]);
 try{await noticeChanges(provider,c,id,getCard(t.scope),text,state.abort.signal);}
 catch(e){if(!state.abort.signal.aborted)console.warn('Desk card notes were skipped:',e instanceof Error?e.message:e);db.prepare('UPDATE turns SET error=? WHERE id=?').run('The scene is finished, but I could not check it for new cards.',id);}
}
db.prepare("UPDATE turns SET status='done',tokens_out=?,finished_at=? WHERE id=?").run(Math.ceil(text.length/3.6),Date.now(),id);if(suggestions.length)event(id,'suggestions',suggestions);event(id,'done',{turnId:id,error:(db.prepare('SELECT error FROM turns WHERE id=?').get(id) as any).error});}catch(e){close(id);pencil?.('drafting');const message=state.abort.signal.aborted?'Stopped.':providerError(e);db.prepare("UPDATE turns SET status='error',error=?,finished_at=? WHERE id=?").run(message,Date.now(),id);event(id,'error',{message});}finally{const timer=setTimeout(()=>streams.delete(id),300000);timer.unref?.();}}
registerJob('checks',({novelId})=>{runChecks(novelId);});
async function digestOf(c:Config,content:string){
 let text='';
 // A summary that was cut off is an error, so it is never saved as if it were whole.
 for await(const delta of providerFactory(c).stream({model:c.modelStruct,system:getPrompt('digest'),messages:[{role:'user',content}],maxTokens:1000,temperature:0,requireCompleteDraft:true,signal:AbortSignal.timeout(120000)}))text+=delta;
 text=text.trim();
 return text&&!/[.!?…]["'”’)*_\]]*$/.test(text)?text+'.':text;
}
registerJob('digest',({cardId})=>inTool('background.summary',()=>digestCard(cardId)));
async function digestCard(cardId:string){
 const c=getConfig();
 if(!c)return;
 const card=db.prepare('SELECT * FROM cards WHERE id=?').get(cardId) as any;
 if(!card||!needsSummary(card))return;
 let content=card.body+'\n'+card.fields;
 if(card.type==='chapter')content=(db.prepare('SELECT title,digest,digest_rev,rev,body FROM cards WHERE parent_id=? ORDER BY position').all(cardId) as any[]).map(x=>x.title+': '+(summary(x)||x.body.slice(0,430))).join('\n');
 const prose=db.prepare('SELECT text FROM scene_prose WHERE scene_id=?').get(cardId) as {text:string}|undefined;
 if(prose?.text)for(const chunk of chunkProse(prose.text))content+='\n'+await digestOf(c,chunk.text);
 const saved=db.prepare('UPDATE cards SET digest=?,digest_rev=? WHERE id=? AND rev=?').run(usable(await digestOf(c,content.slice(0,60000))),card.rev,cardId,card.rev).changes;
 if(!saved||!card.parent_id)return;
 // The chapter itself did not change, but what happens in it did.
 db.prepare("UPDATE cards SET digest_rev=0 WHERE id=? AND type='chapter'").run(card.parent_id);
 enqueue('digest',`digest:${card.parent_id}`,{cardId:card.parent_id},30000);
}
registerJob('chapterDigest',({chapterId})=>enqueue('digest',`digest:${chapterId}`,{cardId:chapterId},0));
export async function handleAI(e:any):Promise<Response|null>{
 const [kind,,action,more]=e.url.pathname.replace(/^\/api\//,'').split('/');
 // Requests that call the model themselves. A chat turn names its own tool when it runs.
 const tool=e.request.method!=='POST'?'':kind==='novels'&&action==='suggestions'&&more==='generate'?'legacy.capture':kind==='turns'&&action==='retry-structure'?'legacy.retry-cards':kind==='style-library'&&more==='assist'?'legacy.style-assist':kind==='settings'&&e.url.pathname.endsWith('/test')?'settings.test':'';
 return tool?use(tool,()=>answer(e)):answer(e);
}
async function answer(e:any):Promise<Response|null>{reconcileInterruptedTurns();const path=e.url.pathname.replace(/^\/api\//,'').split('/'),method=e.request.method;try{
if(path[0]==='chapters'&&path[2]==='breakdown'&&method==='POST'){
 const c=getConfig();if(!c)return json({error:'Configure a co-writer provider in Settings first.'},400);
 return json(await use('legacy.breakdown',()=>suggestBreakdown(path[1],c,providerFactory(c),e.request.signal)));
}
if(path[0]==='cards'&&path[2]==='suggest-field'&&['GET','POST'].includes(method))return await (method==='POST'?use('legacy.suggest-field',()=>handleInline(e.request,path[1],providerFactory)):handleInline(e.request,path[1],providerFactory));
if(path[0]==='novels'&&path[2]==='pins'){
 if(method==='GET'){
  const scope=e.url.searchParams.get('scope');
  if(!scope)return json({error:'Chat scope required'},400);
  return json(db.prepare(`SELECT m.*,p.created_at AS pinned_at FROM pinned_messages p
   JOIN messages m ON m.id=p.message_id AND m.novel_id=p.novel_id
   JOIN chats c ON c.id=m.chat_id AND c.novel_id=m.novel_id
   WHERE p.novel_id=? AND c.scope=? AND c.archived_at IS NULL
   ORDER BY p.created_at DESC`).all(path[1],scope));
 }
 if(path[3]&&['PUT','DELETE'].includes(method)){
  const message=db.prepare("SELECT id FROM messages WHERE id=? AND novel_id=? AND role='assistant'").get(path[3],path[1]);
  if(!message)return json({error:'Response not found'},404);
  if(method==='PUT')db.prepare('INSERT OR IGNORE INTO pinned_messages(novel_id,message_id,created_at) VALUES(?,?,?)').run(path[1],path[3],Date.now());
  else db.prepare('DELETE FROM pinned_messages WHERE novel_id=? AND message_id=?').run(path[1],path[3]);
  return json({ok:true});
 }
}
if(path[0]==='style-library'&&path[3]==='assist'&&method==='POST'){const c=getConfig();if(!c)return json({error:'Configure a provider first'},400);const entry=libraryList(true).find(e=>e.category===path[1]&&e.slug===path[2]);if(!entry)return json({error:'Entry not found'},404);const b=z.object({action:z.enum(['improve','sample']),body:z.string().max(100000).optional()}).parse(await e.request.json());const provider=providerFactory(c);let text='';for await(const part of provider.stream({model:c.modelWrite,system:'Propose a complete revised style-library body. Preserve the intended voice and template headings. '+(b.action==='sample'?'Add or improve one short original sample passage.':'Improve clarity and concrete craft guidance.'),messages:[{role:'user',content:entry.title+'\n'+(b.body??entry.body)}],maxTokens:4096,temperature:c.temps?.write??.9}))text+=part;const proposal=await provider.structured({model:c.modelStruct,system:'Extract the exact proposed body without rewriting it, and a short reason for the change. Return JSON.',prompt:text,schema:z.object({body:z.string().max(100000),why:z.string()}),maxTokens:6000});return json(proposal);}
if(path[0]==='settings'){if(path[1]==='prompts'&&path.length===2){if(method==='GET')return json(listPrompts());if(method==='PUT'){const b=z.object({id:z.string(),value:z.string().trim().min(1).max(50000).nullable()}).strict().parse(await e.request.json());if(!listPrompts().some(p=>p.id===b.id))return json({error:'Unknown prompt'},400);return json(savePrompt(b.id,b.value));}if(method==='DELETE')return json(resetPrompts());}if(path[1]==='tools'&&method==='GET')return json(toolUses(Math.min(3650,Math.max(0,Number(e.url.searchParams.get('days'))||0))));if(path[1]==='requests'&&method==='GET')return json(db.prepare('SELECT * FROM llm_requests ORDER BY started_at DESC,id DESC LIMIT 200').all());if(path.length===1&&method==='GET')return json(publicConfig());if(path.length===1&&method==='PUT'){const schema=z.object({provider:z.enum(['anthropic','openai','google','openrouter','ollama','openai_compatible']),apiKey:z.string().optional(),baseUrl:z.string().url().optional(),modelWrite:z.string().min(1),modelStruct:z.string().min(1),budget:z.number().int().positive().optional(),styleBudget:z.number().int().min(100).max(20000).optional(),inlineOptions:z.number().int().min(2).max(5).optional(),inlineBreak:z.boolean().optional(),inlineModel:z.enum(['main','struct']).optional(),contextWindow:z.number().int().positive().optional(),temps:z.object({write:z.number().min(0).max(2).optional(),struct:z.number().min(0).max(2).optional()}).optional()});return json(saveConfig(schema.parse(await e.request.json())));}if(path[1]==='test'&&method==='POST'){let body:any={};try{body=await e.request.json();}catch{}const saved=getConfig();const c={...saved,...body,apiKey:body.apiKey!==undefined?body.apiKey:(body.provider&&body.provider!==saved?.provider?undefined:saved?.apiKey)} as Config;if(!c.provider)return json({ok:false,write:{ok:false,msg:'Choose a provider.'},struct:{ok:false,msg:'Choose a provider.'}});const p=providerFactory(c),[write,struct]=await Promise.all([p.test(c.modelWrite),p.test(c.modelStruct)]);return json({ok:write.ok&&struct.ok,write,struct});}if(path[1]==='models'&&method==='GET'){const saved=getConfig();const selected=e.url.searchParams.get('provider')||saved?.provider;const c={...saved,provider:selected,apiKey:selected===saved?.provider?saved?.apiKey:undefined,baseUrl:e.url.searchParams.get('baseUrl')||(selected===saved?.provider?saved?.baseUrl:undefined)} as Config;return json(await providerFactory(c).listModels());}}
if(path[0]==='novels'&&path[2]==='chats'){
 const novel=path[1];
 if(!db.prepare('SELECT id FROM novels WHERE id=?').get(novel))return json({error:'Novel not found'},404);
 if(method==='GET'&&path[3]){
  const chat=db.prepare('SELECT * FROM chats WHERE id=? AND novel_id=?').get(path[3],novel);
  if(!chat)return json({error:'Chat not found'},404);
  return json({chat,messages:db.prepare('SELECT * FROM messages WHERE novel_id=? AND chat_id=? ORDER BY created_at,rowid').all(novel,path[3])});
 }
 if(method==='POST'&&path[3]&&path[4]==='resume'){
  return db.transaction(()=>{
   const chat=db.prepare('SELECT * FROM chats WHERE id=? AND novel_id=?').get(path[3],novel) as any;
   if(!chat)return json({error:'Chat not found'},404);
   const exists=db.prepare('SELECT id FROM cards WHERE id=? AND novel_id=? UNION ALL SELECT id FROM subplots WHERE id=? AND novel_id=? UNION ALL SELECT t.id FROM turning_points t JOIN subplots p ON p.id=t.subplot_id WHERE t.id=? AND p.novel_id=?').get(chat.scope,novel,chat.scope,novel,chat.scope,novel);
   if(!exists&&!['premise','outline','characters','arcs','world','styles','plots','chapters','flags'].includes(chat.scope))return json({error:'This card was deleted. Its chats remain available in the archive.'},409);
   if(db.prepare("SELECT t.id FROM turns t JOIN chats c ON c.id=t.chat_id WHERE c.novel_id=? AND c.scope=? AND t.status IN ('writing','structuring')").get(novel,chat.scope))return json({error:'Wait for the current response before switching chats.'},409);
   if(chat.archived_at!=null){
    db.prepare('UPDATE chats SET archived_at=? WHERE novel_id=? AND scope=? AND archived_at IS NULL').run(Date.now(),novel,chat.scope);
    db.prepare('UPDATE chats SET archived_at=NULL WHERE id=? AND novel_id=?').run(chat.id,novel);
   }
   return json(activeChat(novel,chat.scope));
  })();
 }
 if(method==='GET'){
  const scopes=e.url.searchParams.get('scopes')?.split(',').slice(0,500);
  // The current chat of each of these cards, last answered first. A message that was stopped before its answer does not count.
  if(scopes)return json(db.prepare("SELECT c.scope,(SELECT max(m.created_at) FROM messages m WHERE m.chat_id=c.id AND m.role='assistant') at FROM chats c WHERE c.novel_id=? AND c.archived_at IS NULL AND c.scope IN (SELECT value FROM json_each(?)) ORDER BY at DESC NULLS LAST,c.rowid DESC").all(novel,JSON.stringify(scopes)));
  const scope=e.url.searchParams.get('scope');
  if(scope)return json(db.prepare("SELECT c.*, (SELECT substr(m.text,1,180) FROM messages m WHERE m.chat_id=c.id AND m.role='user' ORDER BY m.created_at,m.rowid LIMIT 1) AS preview, (SELECT count(*) FROM messages m WHERE m.chat_id=c.id) AS message_count FROM chats c WHERE c.novel_id=? AND c.scope=? AND c.archived_at IS NOT NULL ORDER BY c.archived_at DESC,c.rowid DESC").all(novel,scope));
  return json(db.prepare('SELECT * FROM chats WHERE novel_id=? ORDER BY created_at DESC,rowid DESC').all(novel));
 }
 if(method==='POST'){
  const b=z.object({scope:z.string().min(1)}).parse(await e.request.json());
  const card=db.prepare('SELECT id FROM cards WHERE novel_id=? AND id=?').get(novel,b.scope);
  if(!card&&!db.prepare('SELECT id FROM subplots WHERE id=? AND novel_id=? UNION ALL SELECT t.id FROM turning_points t JOIN subplots p ON p.id=t.subplot_id WHERE t.id=? AND p.novel_id=?').get(b.scope,novel,b.scope,novel)&&!['premise','outline','characters','arcs','world','styles','plots','chapters','flags'].includes(b.scope))return json({error:'Unknown scope'},400);
  if(db.prepare("SELECT id FROM turns WHERE novel_id=? AND chat_id IN (SELECT id FROM chats WHERE novel_id=? AND scope=? AND archived_at IS NULL) AND status IN ('writing','structuring')").get(novel,novel,b.scope))return json({error:'Wait for the current response before starting a new chat.'},409);
  return json(newChat(novel,b.scope),201);
 }
}
if(path[0]==='novels'&&path[2]==='checks'&&path[3]==='run'&&method==='POST')return json(runChecks(path[1]));if(path[0]==='novels'&&path[2]==='messages'&&method==='GET')return json(withDraftNotes(db.prepare(`SELECT messages.*, (SELECT json_extract(context_manifest,'$[0].historyWarning') FROM turns WHERE id=messages.turn_id) AS history_warning,
 (SELECT status='done' AND error IS NOT NULL FROM turns WHERE id=messages.turn_id) AS retry_structure FROM messages WHERE novel_id=? AND chat_id IS (SELECT id FROM chats WHERE novel_id=messages.novel_id AND scope=? AND archived_at IS NULL) ORDER BY created_at,rowid`).all(path[1],e.url.searchParams.get('scope')||'')));if(path[0]==='novels'&&path[2]==='suggestions'&&method==='GET'){const status=e.url.searchParams.get('status')||'pending',scope=e.url.searchParams.get('scope'),cardId=e.url.searchParams.get('cardId');let rows=db.prepare('SELECT s.*, c.title AS target_title, c.type AS target_type FROM suggestions s LEFT JOIN cards c ON c.id=s.target_card_id AND c.novel_id=s.novel_id WHERE s.novel_id=? AND s.status=? ORDER BY s.created_at DESC,s.id DESC').all(path[1],status) as any[];if(cardId){const descendants=db.prepare('WITH RECURSIVE d(id) AS (SELECT id FROM cards WHERE id=? UNION ALL SELECT c.id FROM cards c JOIN d ON c.parent_id=d.id) SELECT id FROM d').all(cardId) as any[];const ids=new Set(descendants.map(x=>x.id));rows=rows.filter(r=>ids.has(r.target_card_id)||ids.has(r.scope));}else if(scope){const types=({premise:['premise'],outline:['outline'],characters:['character','group','relationship'],arcs:['arc'],world:['setting','rule','object','event'],styles:['style'],plots:['plot','secret','theme','question'],chapters:['chapter','scene','beat']} as any)[scope]||[];rows=rows.filter(r=>r.scope===scope||types.includes((db.prepare('SELECT type FROM cards WHERE id=?').get(r.target_card_id) as any)?.type));}return json(rows.map(parse));}
if(path[0]==='novels'&&path[2]==='suggestions'&&path[3]==='generate'&&method==='POST'){
 if(!db.prepare('SELECT id FROM novels WHERE id=?').get(path[1]))return json({error:'Novel not found'},404);
 const b=z.object({scope:z.string().min(1),linksOnly:z.boolean().default(false),draft:z.string().trim().min(1).max(200000).optional(),commitment:z.string().trim().min(1).max(3000).optional(),instruction:z.string().trim().max(10000).default('')}).parse(await e.request.json());
 const scopeCard=db.prepare('SELECT novel_id FROM cards WHERE id=?').get(b.scope) as any;
 if(scopeCard?scopeCard.novel_id!==path[1]:!db.prepare('SELECT id FROM subplots WHERE id=? AND novel_id=? UNION ALL SELECT t.id FROM turning_points t JOIN subplots p ON p.id=t.subplot_id WHERE t.id=? AND p.novel_id=?').get(b.scope,path[1],b.scope,path[1])&&!['premise','outline','characters','arcs','world','styles','plots','chapters','flags'].includes(b.scope))return json({error:'Unknown scope'},400);
 const history=db.prepare('SELECT role,text,turn_id FROM messages WHERE novel_id=? AND chat_id IS (SELECT id FROM chats WHERE novel_id=messages.novel_id AND scope=? AND archived_at IS NULL) AND '+storyMessages+' ORDER BY created_at,rowid').all(path[1],b.scope) as any[];
 if(!history.length&&!b.draft)return json({error:'Start a conversation before requesting cards.'},400);
 if(db.prepare("SELECT id FROM turns WHERE novel_id=? AND scope=? AND status IN ('writing','structuring')").get(path[1],b.scope))return json({error:'Wait for the current response before requesting cards.'},409);
 const c=getConfig();if(!c)return json({error:'Configure a provider first'},400);
 const cards=db.prepare('SELECT id,type,subtype,title,body,fields,aliases FROM cards WHERE novel_id=?').all(path[1]) as any[];
 const source=history.at(-1)?.turn_id??null;
 const decision=b.commitment?.toLowerCase().replace(/[.!]+$/,'');
 const previous=()=>{
  if(!decision||!source)return;
  const ids=db.prepare('SELECT proposals FROM theatre_decisions WHERE novel_id=? AND turn_id=? AND decision=?').pluck().get(path[1],source,decision) as string|undefined;
  if(ids)return db.prepare("SELECT * FROM suggestions WHERE novel_id=? AND id IN (SELECT value FROM json_each(?)) AND status='pending'").all(path[1],ids).map(parse);
 };
 const existing=previous();
 if(existing)return json({suggestions:existing,repeated:true});
 const provider=providerFactory(c);let text='';
 if(b.draft){
  if(!cards.some(card=>card.id===b.scope&&card.type==='scene'))return json({error:'Select a scene.'},400);
  const system=getPrompt('preamble')+`
Review this unapproved draft as data. Return only JSON {"items":[{"type":"character|setting|rule|motive","title":"short name","body":"one fact","quote":"exact passage","why":"reason"}]}.
Only new facts absent from existing cards. Include new people, places and general rules. Use type motive for any inferred intention or uncertain interpretation. Never include speculation inside a fact. Never rewrite prose.`;
  for await(const delta of provider.stream({model:c.modelStruct,system,messages:[{role:'user',content:JSON.stringify({draft:b.draft,existingCards:cards})}],maxTokens:6000,temperature:0.1}))text+=delta;
  const value=z.string().trim().min(1);
  const review=z.object({items:z.array(z.object({type:z.enum(['character','setting','relationship','rule','motive']),title:value,body:value,quote:value.min(8),why:value})).max(40)});
  const {items}=review.parse(JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/gi,'')));
  const supported=items.filter(item=>b.draft!.includes(item.quote));
  const suggestions=db.transaction(()=>supported.flatMap(item=>{
   if(['motive','relationship'].includes(item.type)||cards.some(card=>card.title.toLowerCase()===item.title.toLowerCase()))return [];
   const payload={type:item.type,title:item.title,body:item.body,fields:{},links:[],parent_id:null,subtype:''};
   const proposal=storeSuggestion(path[1],b.scope,'create_card',payload,item.title,item.why+' · Draft passage “'+item.quote+'”',null,source,'ai',item.body);
   return proposal?[proposal]:[];
  }))();
  return json({suggestions,interpretations:supported.filter(item=>item.type==='motive')});
 }
 for await(const delta of provider.stream({model:c.modelStruct,system:b.linksOnly?[getPrompt('preamble'),getPrompt('flow.links'),'Propose only direct connections established in the conversation. Use the exact source and destination IDs, a short relationship label and a reason. Omit existing links.'].join('\n'):cardExtractionPrompt(),messages:[{role:'user',content:JSON.stringify({scope:b.scope,instruction:b.instruction||'Extract cards reflecting the latest understanding of this area.',conversation:history.map(({role,text})=>({role,text})),existingCards:cards,existingLinks:db.prepare('SELECT from_id,to_id,label FROM links WHERE novel_id=?').all(path[1])})}],maxTokens:8000,temperature:c.temps?.struct??.2}))text+=delta;
 if(decision&&!text.trim())return json({error:'Empty reply. No decision filed. Try again.'},502);
 const out=await convertWriting(provider,{model:c.modelStruct,flow:b.linksOnly?'links':'capture',scope:b.scope,text,cards});
 const suggestions=db.transaction(()=>{
  const concurrent=previous();
  if(concurrent)return concurrent;
  const made=materialize(path[1],b.scope,b.linksOnly?'links':'capture',text,out,source);
  if(source&&decision&&made.length)db.prepare('INSERT INTO theatre_decisions VALUES(?,?,?,?,?,?)').run(path[1],source,decision,b.scope,JSON.stringify(made.map(p=>p.id)),Date.now());
  return made;
 })();
 return json({suggestions});
}
if(path[0]==='novels'&&path[2]==='turns'&&method==='POST'){if(!db.prepare('SELECT id FROM novels WHERE id=?').get(path[1]))return json({error:'Novel not found'},404);const b=z.object({scope:z.string().min(1),conversationScope:z.string().min(1).optional(),flow:z.enum(Object.keys(permissions) as [string,...string[]]),text:z.string().optional(),attachments:attachmentSchema,includeCardContext:z.boolean().default(true),onlyCurrentCard:z.boolean().default(false),recall:z.string().max(3000).optional(),completedIds:z.array(z.string()).optional(),resume:checkpointSchema.optional(),contextCardIds:z.array(z.string().min(1).max(200)).max(20).default([]),styleExclusions:z.array(z.string().max(200)).max(100).default([])}).parse(await e.request.json());if(b.contextCardIds.some(id=>!db.prepare('SELECT id FROM cards WHERE id=? AND novel_id=?').get(id,path[1])))return json({error:'Choose context cards from this novel.'},400);const scopeCard=db.prepare('SELECT novel_id,type FROM cards WHERE id=?').get(b.scope) as any;if(scopeCard&&scopeCard.novel_id!==path[1])return json({error:'Scope belongs to another novel'},400);if(!scopeCard&&!db.prepare('SELECT id FROM subplots WHERE id=? AND novel_id=? UNION ALL SELECT t.id FROM turning_points t JOIN subplots p ON p.id=t.subplot_id WHERE t.id=? AND p.novel_id=?').get(b.scope,path[1],b.scope,path[1])&&!['premise','outline','characters','arcs','world','styles','plots','chapters','flags'].includes(b.scope))return json({error:'Unknown scope'},400);if(b.onlyCurrentCard&&!scopeCard)return json({error:'Select a card to send only current card'},400);if(['theatre_draft','desk_draft','desk_talk'].includes(b.flow)&&scopeCard?.type!=='scene')return json({error:'Choose a scene for this draft.'},400);
if(['draft','theatre_draft','desk_draft'].includes(b.flow)&&scopeCard?.type==='scene'&&(!b.includeCardContext||b.onlyCurrentCard))return json({error:'Scene drafting needs manuscript continuity. Enable Send card context and turn off Send only current card.'},400);if(b.flow==='chapter_draft'){if(scopeCard?.type!=='chapter')return json({error:'Select a chapter to draft its scenes.'},400);if(!b.includeCardContext||b.onlyCurrentCard)return json({error:'Draft chapter needs scene context. Enable Send card context and turn off Send only current card.'},400);if(!db.prepare("SELECT id FROM cards WHERE parent_id=? AND type='scene' LIMIT 1").get(b.scope))return json({error:'Add scenes to this chapter before drafting it.'},400);}if(!getConfig())return json({error:'Add an AI provider in Settings to use the co-writer.'},400);if(b.flow==='scene_draft'){const scene=getElement(b.scope);if(scene.novel_id!==path[1]||!scene.subplot_id||scene.status!=='approved'||getSubplot(scene.subplot_id).status!=='approved'||scene.turning_point_id&&getTP(scene.turning_point_id).status!=='approved')return json({error:'Approve the premise, turning point, and scene plan first'},400);if(!b.includeCardContext||b.onlyCurrentCard)return json({error:'Scene drafting requires full scene context'},400);}const conversationScope=b.conversationScope||b.scope;
if(conversationScope!==b.scope){const parent=db.prepare('WITH RECURSIVE a(id,parent_id) AS (SELECT id,parent_id FROM cards WHERE id=? AND novel_id=? UNION ALL SELECT c.id,c.parent_id FROM cards c JOIN a ON c.id=a.parent_id) SELECT id FROM a WHERE id=?').get(b.scope,path[1],conversationScope);if(!parent)return json({error:'Conversation must belong to this card or its chapter'},400);}
const attachments=prepareAttachments(b.attachments);const chat=activeChat(path[1],conversationScope)||newChat(path[1],conversationScope);const c=getConfig()!,id=ulid();db.prepare('INSERT INTO turns(id,novel_id,scope,flow,status,model_write,model_struct,created_at,include_card_context,only_current_card,style_exclusions) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(id,path[1],b.scope,b.flow,'writing',c.modelWrite,c.modelStruct,Date.now(),b.includeCardContext?1:0,b.onlyCurrentCard?1:0,JSON.stringify(b.styleExclusions));db.prepare('UPDATE turns SET context_card_ids=? WHERE id=?').run(JSON.stringify([...new Set(b.contextCardIds)]),id);db.prepare('INSERT INTO messages(id,novel_id,scope,role,text,turn_id,created_at) VALUES(?,?,?,?,?,?,?)').run(ulid(),path[1],b.scope,'user',b.text||getPrompt('flow.'+b.flow),id,Date.now());db.prepare('UPDATE messages SET attachments=? WHERE turn_id=? AND role=?').run(JSON.stringify(attachments),id,'user');db.prepare('UPDATE turns SET chat_id=? WHERE id=?').run(chat.id,id);db.prepare('UPDATE messages SET chat_id=? WHERE turn_id=?').run(chat.id,id);streams.set(id,{recall:b.recall,completedIds:b.completedIds,resume:b.resume,events:[],listeners:new Set(),abort:new AbortController(),started:false});if(['desk_draft','desk_talk'].includes(b.flow))void runTurn(id);return json({turnId:id},201);}
if(path[0]==='turns'&&path[2]==='retry-structure'&&method==='POST'){const turn=db.prepare('SELECT * FROM turns WHERE id=?').get(path[1]) as any;if(!turn)return json({error:'Turn not found'},404);if(['desk_draft','desk_talk'].includes(turn.flow))return json({error:'Review this scene in '+places.desk.name+'.'},409);if(['theatre_draft','theatre_revise','theatre_dialogue'].includes(turn.flow))return json({error:'Review the working draft in Theatre.'},409);if(turn.flow==='chapter_draft')return json({error:'Completed scene drafts are already available in Suggestions. Run Draft chapter again to generate a new draft.'},409);const message=db.prepare("SELECT text FROM messages WHERE turn_id=? AND role='assistant'").get(turn.id) as any;if(!message)return json({error:'No writing response available'},409);if(turn.include_card_context===0)return json({error:'Card suggestions are disabled for this conversation-only turn'},409);const c=getConfig();if(!c)return json({error:'Configure a provider first'},400);const cards=turn.only_current_card?db.prepare('SELECT id,type,subtype,title,aliases FROM cards WHERE novel_id=? AND id=?').all(turn.novel_id,turn.scope):db.prepare('SELECT id,type,subtype,title,aliases FROM cards WHERE novel_id=?').all(turn.novel_id);const out=await convertWriting(providerFactory(c),{model:c.modelStruct,flow:turn.flow,scope:turn.scope,text:message.text,cards});const suggestions=materialize(turn.novel_id,turn.scope,turn.flow,message.text,out,turn.id);db.prepare("UPDATE turns SET status='done',error=NULL WHERE id=?").run(turn.id);return json({suggestions});}
if(path[0]==='turns'&&path.length===2&&method==='GET'){const turn=db.prepare('SELECT * FROM turns WHERE id=?').get(path[1]);return turn?json(parse(turn)):json({error:'Turn not found'},404);}
if(path[0]==='turns'&&path[2]==='stream'&&method==='GET'){const id=path[1],turn=db.prepare('SELECT * FROM turns WHERE id=?').get(id) as any;if(!turn)return json({error:'Turn not found'},404);let state=streams.get(id);if(!state){state={events:[],listeners:new Set(),abort:new AbortController(),started:false};streams.set(id,state);if(['done','error'].includes(turn.status)){const message=db.prepare("SELECT text FROM messages WHERE turn_id=? AND role='assistant'").get(id) as any;if(message)state.events.push({event:'text',data:message.text});state.events.push({event:turn.status==='done'?'done':'error',data:{turnId:id,message:turn.error}});state.started=true;}}const current=state;let listener:any;const stream=new ReadableStream({start(controller){listener=(item:any)=>{try{controller.enqueue(new TextEncoder().encode(`event: ${item.event}\ndata: ${JSON.stringify(item.data)}\n\n`));if(['done','error'].includes(item.event)){current.listeners.delete(listener);controller.close();}}catch{current.listeners.delete(listener);}};current.listeners.add(listener);for(const item of current.events)listener(item);if(!current.started)void runTurn(id);},cancel(){current.listeners.delete(listener);if(!['desk_draft','desk_talk'].includes(turn.flow)&&!current.listeners.size&&!current.events.some(x=>['done','error'].includes(x.event)))current.abort.abort();}});return new Response(stream,{headers:{'content-type':'text/event-stream','cache-control':'no-cache','connection':'keep-alive'}});}
if(path[0]==='suggestions'&&path[1]==='accept-batch'&&method==='POST'){const b=z.object({ids:z.array(z.string())}).parse(await e.request.json());const results=b.ids.map(id=>{try{return {id,...acceptSuggestion(id)};}catch(err:any){return {id,error:err.message,status:err.status||400};}});return json({results});}if(path[0]==='suggestions'&&method==='POST'){if(path[2]==='accept'){let b={};try{b=await e.request.json();}catch{}return json(acceptSuggestion(path[1],b));}if(path[2]==='reject')return json({suggestion:rejectSuggestion(path[1])});}return null;}catch(err:any){return json({error:providerError(err),...(err.reason?{reason:err.reason}:{})},err.status||400);}}
