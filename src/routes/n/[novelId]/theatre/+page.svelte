<script lang="ts">
 import SceneOptions from '$lib/components/SceneOptions.svelte';
 import {renderProse} from '$lib/markdown';
 import {onMount,onDestroy,tick} from 'svelte';
 import {replaceState} from '$app/navigation';
 import {page} from '$app/stores';
 import {api} from '$lib/api';
 import {wordDiff} from '$lib/subplot-diff';
 import ResponseContext from '$lib/components/ResponseContext.svelte';
 import TheatreMemory from '$lib/components/TheatreMemory.svelte';
 import TheatreTrace from '$lib/components/TheatreTrace.svelte';
 import TheatreCompare from '$lib/components/TheatreCompare.svelte';
 import TheatreMerge from '$lib/components/TheatreMerge.svelte';
 import TheatrePass from '$lib/components/TheatrePass.svelte';
 import TheatreResearch from '$lib/components/TheatreResearch.svelte';
 import TheatreAlternate from '$lib/components/TheatreAlternate.svelte';
 import TheatreOutline from '$lib/components/TheatreOutline.svelte';
 import Markdown from '$lib/components/Markdown.svelte';
 import {bodySections,sectionTarget} from '$lib/markdown-sections';
 import {scenePlan} from '$lib/theatre-plan';
 import {implication,conversationLimits,returnView,combineTakes,clueOnly,jsonReply,validateDialogue,revisionRange,revisedCopy,missingLines,type RevisionScope,cleanDraft,directionFor,invitations,improv,passages,insertAt,takesFrom,selectionFrom,selectionPrompt,selectionMarker,related,type Take,type Card,type Proposal} from '$lib/theatre';

 const novel=$page.params.novelId!, path='/novels/'+novel;
 function readable(message:typeof history[number]){
  const text=message.text;
  if(message.role==='user'&&text.startsWith('Director’s Theatre')){
   if(text.includes(' · Brainstorm. '))return text.split('No edits.\n').at(-1)||text;
   if(text.includes(' · Revise the '))return text.split('\nDirection: ').at(-1)?.split('\nBefore:')[0]||'Revise scene';
   if(text.includes(' · Full scene. '))return text.split(' · Full scene. ')[1].split(' Deliver all')[0];
   if(text.includes(' · Blend. '))return 'Combine selected takes';
   if(text.includes(' · Audition. '))return 'Audition three takes · '+(text.split('No markdown. ').at(-1)||'Surprise me');
   if(text.includes('Author decision: '))return text.split('Author decision: ').at(-1)||text;
  }
  if(message.role==='assistant'&&text.includes('"title"')){
   try{const p=scenePlan.parse(jsonReply(text));return '**'+p.title+'**\n\n'+p.purpose+'\n\nViewpoint: '+p.viewpoint+'\n\n'+p.beats.map(b=>'- '+b).join('\n')}catch{}
   try{return takesFrom(text).map(t=>t.title+' — '+t.text).join('\n\n')}catch{}
  }
  return text;
 }
 const storageKey='theatre:'+novel;
 let carry='',book='',lastScene='',readingTop=0,latest:HTMLElement;
 type Checkpoint={scene:string;rev:number;plan:string;completed:number;text:string};
 let checkpoint:Checkpoint|undefined,stopDraft:(()=>void)|undefined,progress='';
 let revisionScope:RevisionScope='whole',revisionInstruction='',excerpt='',locked='',lockDialogue=false,beforeRevision='';
 $: missing=missingLines(beforeRevision||working,working,locked,lockDialogue);
 let draftView:'read'|'compare'|'edit'|'save'|'discard'='read';
 type ChapterPart=Proposal&{status:string};
 let chapterParts:ChapterPart[]=[],chapterDirection='',chapterComplete=false,chapterSelected:string[]=[];
 let chapterText:Record<string,string>={};
 $: chapterKey=storageKey+':chapter:'+current?.parent_id;
 $: chapterTitle=cards.find(c=>c.id===current?.parent_id)?.title;
 let plan:ReturnType<typeof scenePlan.parse>|undefined;
 /** What a saved rewrite changed, while later scenes may still depend on the old version. */
 let rewritten:string|null=null,carried:string|null=null;
 const place=(c:Card)=>[cards.find(x=>x.id===c.parent_id)?.position??-1,c.position];
 $: isLast=!current||!scenes.some(c=>{const [a,b]=place(c),[x,y]=place(current!);return a>x||a===x&&b>y});
 $: siblings=scenes.filter(c=>c.parent_id===current?.parent_id).sort((a,b)=>a.position-b.position||a.id.localeCompare(b.id));
 $: following=siblings[siblings.findIndex(c=>c.id===scene)+1];
 let working='',draftReason='',draftTurn='';
 let cards:Card[]=[], scene='', prose='', rev=0, at=0, ready=false;
 let view:'chapter'|'plan'|'draft'|'stage'|'talk'|'review'|'confirm'|'read'|'insert'='stage';
 let previous:'draft'|'stage'|'read'|'insert'|'talk'='stage', busy='', error='',notice='',stream='',question='',direction='',decision='';
 let quiet=false,brief=false;
 let parts:string[]=[],discovery='';
 let takes:Take[]=[],addition='', undo:{text:string;rev:number}|null=null;
 let history:{id:string;role:string;text:string;turn_id:string}[]=[], context:string[]=[], suggestions:Proposal[]=[],selected:string[]=[], edits:Record<string,string>={};
 let linkFrom='',linkTo='',relation='',linkEditor=false;
 function cardName(id:unknown){return cards.find(c=>c.id===id)?.title||'Unavailable card'}
 function openSource(c:{id:string;type:string}){
  const section=c.type==='group'||c.type==='character'?'characters':c.type==='style'?'styles':'chapters';
  window.open('/n/'+novel+'/'+section+'/'+c.id,'_blank','noopener')
 }
 /** Show prose another panel saved. A working draft keeps its old revision, so saving it is still refused. */
 async function refreshSaved(changed:string[]){
  if(!scene||working||!changed.includes(scene))return;
  const id=scene,data=await api('/cards/'+id+'/prose?limit=100000000');
  if(scene===id){prose=data.text;rev=data.rev;undo=null}
 }
 async function linkCards(){
  busy='Linking cards…';
  await api('/links','POST',{fromId:linkFrom,toId:linkTo,label:relation.trim()});
  context=[...new Set([linkFrom,...context])].filter(id=>id!==scene).slice(0,19);
  notice=cardName(linkFrom)+' → '+relation+' → '+cardName(linkTo);
  linkEditor=false;relation='';linkTo='';
  cards=await api(path+'/cards')
 }
 let source:EventSource|undefined, pane:HTMLElement, destroyed=false;
 $: starters=invitations([...cards].sort((a,b)=>b.updated_at-a.updated_at));
 $: last=history.at(-1);
 $: reply=improv(stream||(last?.role==='assistant'?readable(last):''));
 $: scenes=cards.filter(c=>c.type==='scene');
 $: current=scenes.find(c=>c.id===scene);
 $: chunks=passages(prose);
 $: focus=chunks[at]||chunks[0];
 $: chosen=suggestions.filter(p=>selected.includes(p.id));

 function remember(){
  if(!ready)return;
  try{
   if(scene)localStorage.setItem(storageKey,scene);
   localStorage.setItem(storageKey+':'+(scene||'world'),JSON.stringify({dismissed,deferred,quiet,brief,destination:['talk','review','confirm'].includes(view)?previous:view,parts,discovery,carry,excerpt,revisionScope,revisionInstruction,working,locked,lockDialogue,beforeRevision,draftTurn,checkpoint,draftReason,readingTop:view==='read'?pane?.scrollTop:readingTop,at,rev,context,takes,addition,question,direction,ids:suggestions.map(p=>p.id),edits}));
  }catch{notice='Device storage is full. Keep this page open to retain your rehearsal.'}
 }
 async function run(fn:()=>Promise<void>){
  if(busy)return;
  error=notice=stream='';busy='Opening…';
  try{await fn()}catch(e){error=(e as Error).message}
  finally{busy='';remember()}
 }
 function show(next:typeof view){
  view=next;error='';stream='';if(pane)pane.scrollTop=0;
 }
 async function center(){
  await tick();pane.querySelector('.focused')?.scrollIntoView({block:'center'});
 }
 async function toLatest(){
  await tick();latest?.scrollIntoView({block:'start'});
 }
 async function resume(){
  show(previous);
  await tick();
  if(previous==='read')pane.scrollTop=readingTop;
  if(previous==='talk')void toLatest();
  if(carry&&scene)notice=working?'Try the idea in a revision of your draft.':'Try the idea in a new take or a full draft.';
 }
 function go(index:number){
  if(index!==at){parts=[];takes=[];addition='';direction='';at=index}
  show('stage');remember()
 }
 async function messages(){
  const rows:typeof history=await api(path+'/messages?scope='+(scene||'world'));
  const internal=new Set(rows.filter(m=>m.role==='user'&&m.text.startsWith(selectionMarker)).map(m=>m.turn_id));
  history=rows.filter(m=>!internal.has(m.turn_id));
 }
 async function load(id?:string){
  rewritten=carried=null;revised=[];
  const chosenIdea=ready&&!scene&&id?carry:'';
  if(chosenIdea)carry='';
  remember();ready=false;
  [cards,book]=await Promise.all([api(path+'/cards'),api('/novels').then(rows=>rows.find((n:{id:string})=>n.id===novel)?.title||'Your novel')]);
  const list=cards.filter(c=>c.type==='scene').sort((a,b)=>b.updated_at-a.updated_at);
  lastScene=list.find(c=>c.id===localStorage.getItem(storageKey))?.id||list[0]?.id||'';
  scene=list.find(c=>c.id===id)?.id||'';
  chapterParts=[];chapterSelected=[];chapterComplete=false;chapterDirection='';chapterText={};
  batchUndo=localStorage.getItem(storageKey+':undo')||'';removeId=mergeId='';interpretations=[];searched=false;evidence=[];parts=[];discovery='';plan=undefined;linkFrom=scene;linkTo=relation='';linkEditor=false;readingTop=0;
  let saved:any={};
  try{saved=JSON.parse(localStorage.getItem(storageKey+':'+(scene||'world'))||'{}')}catch{}
  prose='';rev=0;
  if(scene){
  const data=await api('/cards/'+scene+'/prose?limit=200000');
  prose=data.text;rev=data.rev;
  while(data.next!=null){
   const more=await api('/cards/'+scene+'/prose?limit=200000&offset='+data.next);
   if(more.rev!==rev)throw Error('Scene changed. Reopen it.');
   prose+=more.text;data.next=more.next;
  }
  }
  investigation=(await api(workPath())).objective;answer=constraints='';
  await messages();
  const pending:Proposal[]=await api(path+'/suggestions?status=pending');
  suggestions=pending.filter(p=>saved.ids?.includes(p.id));
  const parent=cards.find(c=>c.id===scene)?.parent_id;
  if(parent){
   const stored=JSON.parse(localStorage.getItem(storageKey+':chapter:'+parent)||'{}');
   const ids:string[]=stored.ids||[];
   const accepted:Proposal[]=ids.some(id=>!pending.some(p=>p.id===id))?await api(path+'/suggestions?status=accepted'):[];
   const available=[...pending,...accepted];
   chapterParts=ids.map(id=>available.find(p=>p.id===id)).filter((p):p is ChapterPart=>!!p);
   chapterComplete=!!stored.complete&&!!chapterParts.length;
   if(ids.length!==chapterParts.length){
    chapterParts=[];chapterComplete=false;
    notice='Chapter review changed. Check pending suggestions in Studio before drafting again.'
   }
   chapterDirection=stored.direction||'';
  }
  edits=saved.edits||{};selected=[];decision='';undo=null;
  const same=saved.rev===rev;
  revisionInstruction=same?saved.revisionInstruction||'':'';
  excerpt=same?saved.excerpt||'':'';revisionScope=same?saved.revisionScope||'whole':'whole';
  hint=undefined;deferred=saved.deferred;dismissed=saved.dismissed||[];
  quiet=!!saved.quiet;brief=!!saved.brief;
  parts=same?saved.parts||[]:[];discovery=saved.discovery||'';
  carry=chosenIdea||(same?saved.carry||'':'');
  locked=same?saved.locked||'':'';lockDialogue=same&&!!saved.lockDialogue;beforeRevision=same?saved.beforeRevision||'':'';
  draftView='read';working=same?saved.working||'':'';draftTurn=same?saved.draftTurn||'':'';checkpoint=same?saved.checkpoint:undefined;draftReason=saved.draftReason||'';progress='';
  at=same?Math.min(saved.at||0,passages(prose).length-1):0;takes=same?saved.takes||[]:[];addition=same?saved.addition:'';
  question=saved.question||'';direction=same?saved.direction:'';
  context=(saved.context||[...cards.filter(c=>c.type==='premise'),...related(cards,prose.slice(0,1600)),...cards.filter(c=>['plot','outline'].includes(c.type)).sort((a,b)=>b.updated_at-a.updated_at)].slice(0,5).map(c=>c.id)).filter((id:string)=>cards.some(c=>c.id===id));
  if(id!==undefined){
   const url=new URL(location.href);
   if(scene)url.searchParams.set('scene',scene);else url.searchParams.delete('scene');
   replaceState(url,$page.state)
  }
  previous=scene?returnView(same?saved.destination:'',working,!!checkpoint,addition):'talk';
  readingTop=same?saved.readingTop||0:0;
  show(previous);ready=true;
  if(scene&&previous==='read'){
   if(readingTop){await tick();pane.scrollTop=readingTop}
   else if(at)await center();
  }
  if(!scene&&history.length&&!investigation)await toLatest();
 }
 onMount(()=>{
  const timer=setInterval(refreshPlan,1500);
  const persist=()=>{if(document.hidden)remember()};
  document.addEventListener('visibilitychange',persist);
  window.addEventListener('pagehide',remember);
  void run(()=>load($page.url.searchParams.get('scene')||undefined));
  return ()=>{clearInterval(timer);document.removeEventListener('visibilitychange',persist);window.removeEventListener('pagehide',remember)}
 });
 onDestroy(()=>{destroyed=true;source?.close();remember()});
 function target(p:Proposal){return cards.find(c=>c.id===p.target_card_id)}
 function label(p:Proposal){
  if(p.action==='add_link')return cardName(p.payload.from_id)+' → '+p.payload.label+' → '+cardName(p.payload.to_id);
  return p.payload.title||target(p)?.title||p.what}
 function original(p:Proposal){return p.action==='create_card'?p.payload.body:p.payload.text}
 function edit(p:Proposal){return edits[p.id]??original(p)}
 function pendingChange(p:Proposal){return {...p,payload:{...p.payload,title:label(p),[p.action==='create_card'?'body':'text']:edit(p)}}}
 function talk(){
  if(view==='read'||view==='stage'||view==='draft')previous=view;
  if(view==='read')readingTop=pane.scrollTop;
  show('talk');void toLatest()
 }
 async function turn(text:string,interpret=false,flow='card_chat',partial?:Checkpoint,recall?:string){
  busy=interpret?'Checking your decision…':'Co-writer is thinking…';
  const chapterRun=flow==='chapter_draft';
  const {turnId}=await api(path+'/theatre-actions','POST',{branch:'main',action:flow,scope:chapterRun?current?.parent_id:scene||'world',text,recall,resume:partial,
   completedIds:chapterRun?chapterParts.map(p=>p.id):undefined,
   includeCardContext:!interpret,contextCardIds:interpret||chapterRun?[]:[...new Set([scene,...(flow==='theatre_plan'&&following?[following.id]:[]),...context].filter(Boolean))].slice(0,20)});
  if(flow==='theatre_draft')draftTurn=turnId;
  if(destroyed)return '';
  let output='';
  try{
   await new Promise<void>((resolve,reject)=>{
    const es=source=new EventSource('/api/turns/'+turnId+'/stream');
    function decode(e:MessageEvent){try{return JSON.parse(e.data)}catch{return e.data}}
    es.addEventListener('text',e=>{
     const value=decode(e as MessageEvent);
     output+=typeof value==='string'?value:value.delta||value.text||'';
     if(view==='draft'||chapterRun)stream=output;
     if(view==='talk'){
      const follow=pane.scrollHeight-pane.scrollTop-pane.clientHeight<210;
      stream=output;
      if(follow)void tick().then(()=>pane.scrollTop=pane.scrollHeight);
     }
    });
    if(chapterRun)es.addEventListener('suggestions',e=>{
     chapterParts=decode(e as MessageEvent);rememberChapter()
    });
    if(flow==='theatre_draft'||chapterRun){
     stopDraft=()=>{es.close();reject(Error('Draft stopped. Only completed beats can be resumed.'))};
     es.addEventListener('checkpoint',e=>{checkpoint=decode(e as MessageEvent);remember()})
    }
    es.addEventListener('progress',e=>{const v=decode(e as MessageEvent);if(v.message?.startsWith('Writing '))progress=v.message;else if(v.message)notice=[notice,v.message].filter(Boolean).join(' ')});
    es.addEventListener('context',e=>{const v=decode(e as MessageEvent);if(v[0]?.historyWarning)notice=v[0].historyWarning});
    es.addEventListener('done',e=>{es.close();const v=decode(e as MessageEvent);if(v?.error)reject(Error(v.error));else resolve()});
    es.onerror=(e:any)=>{es.close();const v=e.data?decode(e):null;reject(Error(v?.error||v?.message||(typeof v==='string'?v:'Stream interrupted. Check Conversation before retrying.')))}
   });
  }finally{source?.close();stopDraft=undefined;await messages()}
  if(!output.trim())throw Error('The model returned an empty reply. Try rephrasing.');
  stream='';return flow==='theatre_draft'?(history.find(m=>m.turn_id===turnId&&m.role==='assistant')?.text||output):output
 }
 function anchor(){
  if(carry&&scene)return 'Scene '+current?.title+'. Consider this provisional idea from brainstorming, not established canon: '+carry+'\nFocus after: '+focus.text.slice(-500)+'\n';
  if(!scene)return 'Novel chat across the novel '+book+'. No scene is required. ';
  if(previous==='read'&&view==='talk')return 'The reader paused in '+current?.title+'. Consider the whole scene and follow their topic even if unrelated. ';
  return 'Scene '+current?.title+', paragraph '+(at+1)+'. Paused after: '+(focus.text.slice(-900)||'opening of an empty scene')+'\n'+(view==='talk'&&previous==='insert'&&addition?'Provisional take, not yet saved: '+addition+'\n':'');
 }
 async function audition(){
  const raw=await turn('Director’s Theatre · Audition. '+anchor()+
   'Give three distinct short prose alternatives to INSERT here, preserving both adjoining passages and established facts. These are speculative, not canon. Return only a JSON array of three objects with title (2–5 words) and text (one or two short paragraphs). No markdown. '+direction);
  takes=takesFrom(raw);parts=[];direction='';
 }
 async function blend(){
  const raw=await turn('Director’s Theatre · Blend. '+anchor()+combineTakes(takes,parts));
  addition=cleanDraft(raw);show('insert')
 }
 function rememberChapter(){
  localStorage.setItem(chapterKey,JSON.stringify({ids:chapterParts.map(p=>p.id),complete:chapterComplete,direction:chapterDirection}))
 }
 async function previewChapter(){
  show('chapter');
  for(const part of chapterParts){
   const id=part.target_card_id!;
   const data=await api('/cards/'+id+'/prose?limit=200000');
   if(data.next!=null)throw Error('Review this very long scene in Studio before accepting.');
   chapterText[id]=data.text
  }
 }
 async function draftChapter(){
  if(!chapterParts.length)chapterDirection=question.trim();
  show('chapter');progress='';
  try{
   await turn('Draft the complete chapter, one scene at a time. '+chapterDirection,false,'chapter_draft');
   chapterComplete=true;question=''
  }finally{rememberChapter();await previewChapter()}
 }
 async function acceptChapter(){
  busy='Saving reviewed scenes…';
  try{
   for(const part of chapterParts.filter(p=>chapterSelected.includes(p.id)&&p.status==='pending')){
    const changed=await api('/suggestions/'+part.id+'/accept','POST',{});
    if(part.target_card_id===scene&&changed.text!==undefined){
     prose=changed.text;rev=changed.rev;at=0;undo=null;parts=[];takes=[];addition=''
    }
    part.status='accepted';chapterParts=[...chapterParts];
    chapterSelected=chapterSelected.filter(id=>id!==part.id);
   }
   notice='Selected scenes saved.'
  }finally{rememberChapter();cards=await api(path+'/cards')}
 }
 async function planScene(){
  const raw=await turn('Plan one new scene after '+current?.title+(following?' and before '+following.title:' at the end of this chapter')+
   '.'+(question.trim()?' Author direction: '+question.trim():''),false,'theatre_plan');
  plan=scenePlan.parse(jsonReply(raw));show('plan')
 }
 async function placeScene(){
  const result=await api(path+'/place-scene','POST',{after:scene,before:following?.id??null,plan});
  question='';await load(result.card.id);notice='Scene plan added. Draft the full scene when ready.'
 }
 async function draftFull(continueDraft=false){
  if(!scene)throw Error('Choose the scene to draft.');
  if(!continueDraft){checkpoint=undefined;draftReason=question.trim();revised=[]}
  progress='';show('draft');
  const text=await turn('Director’s Theatre · Full scene. '+(prose.trim()?'Rewrite the complete saved scene.':'Write the complete scene from the plan.')+
   ' Deliver all the prose through the closing beat. Return only the manuscript, with one ## Draft heading. Preserve existing facts and honor the author’s direction. '+
   (carry?'Provisional idea: '+carry+'\n':'')+draftReason,false,'theatre_draft',checkpoint);
  draftView='read';working=cleanDraft(text);checkpoint=undefined;question='';
 }
 async function explore(choice:typeof starters[number]){
  if(choice.source)context=[choice.source,...context.filter(id=>id!==choice.source)].slice(0,19);
  await ask('Brainstorm with me. '+choice.prompt)
 }
 let hint:ReturnType<typeof implication>,deferred:ReturnType<typeof implication>,dismissed:string[]=[];
 async function consider(text:string){
  hint=undefined;
  if(quiet||brief||deferred)return;
  const person=related(cards,text).find(c=>c.type==='character');
  if(!person)return;
  try{
   const {links}=await api(path+'/theatre-actions','POST',{branch:'main',action:'relationships',card:person.id});
   hint=implication(links,cards,dismissed)
  }catch{ /* A missing optional connection must not invalidate a finished answer. */ }
 }
 function putAside(later:boolean){
  if(!hint)return;
  if(later)deferred=hint;else dismissed=[...dismissed,hint.key];
  hint=undefined;remember()
 }
 let investigation:any=null,constraints='',answer='';
 let polling=false;
 async function refreshPlan(){
  if(polling||!investigation||!['running','queued'].includes(investigation.status))return;
  const old=investigation;polling=true;
  try{
   const data=await api(workPath());
   if(!destroyed&&investigation===old)investigation=data.objective;
  }catch{ /* Leave the controls available and retry on the next poll. */ }
  finally{polling=false}
 }
 function workPath(){return path+'/objective?scope='+(scene||'world')}
 async function work(action:string){
  const result=await api(workPath(),'POST',{action,branch:'main',...(action==='start'?{scope:scene||'world',sources:context,goal:question.trim(),constraints}:{id:investigation.id,rev:investigation.rev,...(action==='answer'?{answer:answer.trim()}:{})})});
  investigation=result.objective;answer='';
  if(action==='start'){question=constraints=''}
  pane.scrollTop=0
 }
 let evidence:{title:string;excerpt:string;stamp?:number;card?:string;kind?:string;status?:string;archived?:boolean;archived_at?:number|null;role?:string;inputs?:string}[]=[],searched=false;
 async function investigate(kind:string,query:string){
  const data=await api(path+'/theatre-actions','POST',{branch:'main',action:kind,...(kind==='relationships'?{card:query}:{query})});
  evidence=data.results||data.links.map((l:any)=>({title:l.source,excerpt:l.label+' → '+l.target}));
  searched=true;question='';pane.scrollTop=0;
  if(data.truncated)notice='Showing a limited search. Narrow the phrase for more precise results.'
 }
 async function ask(input=question){
  const text=input.trim();
  if(!text)return;
  const limits=conversationLimits(text,quiet);
  if(limits.defer)putAside(true);else hint=undefined;
  quiet=limits.quiet;brief=limits.brief;
  if(limits.defer||/^(show|resume) suggestions[.!]?$/i.test(text)){
   question='';notice=limits.defer?'Set aside. No changes made.':'Suggestions restored.';return
  }
  if(/^develop\s+/i.test(text)&&!investigation){
   if(view!=='talk')talk();
   question=text;await work('start');return
  }
  const everywhere=text.match(/^(?:search|find in) (?:everything|all sessions) (?:for )?(.+)$/i);
  if(everywhere){
   if(view!=='talk')talk();
   await investigate('recall',everywhere[1]);return
  }
  const search=text.match(/^(?:search|find in) (cards|chats|versions) (?:for )?(.+)$/i);
  if(search||/^show links$/i.test(text)&&scene){
   if(view!=='talk')talk();
   await investigate(search?search[1].toLowerCase():'relationships',search?search[2]:scene);return
  }
  if(/^check continuity\b/i.test(text)&&scene){
   if(view!=='talk')talk();
   await turn(text,false,'check');question='';await toLatest();return
  }
  const intent=directionFor(text);
  if(intent==='chapter'){
   if(!current?.parent_id)throw Error('Choose a scene in the chapter you want to draft.');
   question=text;
   if(chapterParts.length||working||checkpoint)await previewChapter();else await draftChapter();
   return
  }
  if(intent==='scene'){
   question=text;
   if(!scene)throw Error('Choose a scene from the menu to draft it. Your instruction is still in the composer.');
   if(working){show('draft');notice='Review your current draft before requesting a new one.';return}
   await draftFull();return
  }
  if(view!=='talk')talk();
  if(intent==='clarify'){
   notice='Which part should I revise — a passage, the dialogue, the second half or the whole scene?';return
  }
  if(intent==='revise'){
   if(!scene||!(working||prose)||checkpoint)throw Error('Open a completed draft or a saved scene to revise it.');
   if(!working)working=prose;
   revisionScope=/selected passage/i.test(text)?'selection':/second half/i.test(text)?'second half':/^.*?continue\b/i.test(text)?'continue':'dialogue';
   if(/\b(?:keep|preserve|protect)\b.*?dialogue/i.test(text))lockDialogue=true;
   revisionInstruction=text;show('draft');
   if(revisionScope==='selection'&&!excerpt){draftView='edit';notice='Select the passage in the draft first.';return}
   await revise();question='';return
  }
  context=[...new Set([...related(cards,text).map(c=>c.id),...context])].slice(0,19);
  if(intent==='links'||intent==='cards'){
   if(!history.length)await turn('Director’s Theatre · Brainstorm. Identify the subjects and existing facts relevant to this request. No edits.\n'+text,false,scene?'card_chat':'brainstorm');
   await propose(text,intent==='links');question='';return
  }
  if(intent==='commit'){
   if(!history.length){notice='What idea should we establish? Start with a detail to discuss.';return}
   await propose('Only prepare the author’s explicit commitment. Exclude speculation. '+text,false,false,text);
   question='';return
  }
  if(intent==='approval'){
   if(!history.length&&!suggestions.length){notice='What would you like to keep? Describe the idea or open a proposal.';return}
   if(!suggestions.length){
    await propose('Only prepare changes described in the following direction. '+text);
    decision=text;question='';return
   }
   decision=text;show('review');await interpret();question='';return
  }
  const lookup=intent==='question'||intent==='research';
  const instruction=intent==='prefer'?'Explore this preference provisionally. Do not treat it as a decision.':intent==='research'?'Check the claim against the supplied novel material. Separate evidence from gaps. No web access. List what would need outside verification.':
   intent==='question'?'Answer directly from the novel. Cite relevant titles and flag gaps.':
   intent==='rehearse'?'Rehearse the same encounter twice, once through each participant’s perspective. Label each perspective. Keep both brief and provisional. No proposed changes.':
   quiet||brief?'Explore only the author’s idea. No suggestions for next steps, filing or approval.':
   'Follow the author’s lead, including conversation unrelated to any scene. Unless asked for more, answer in a few vivid sentences. Distinguish invention from fact and offer one unexpected consequence. When useful finish with two or three short possible next moves in the author’s voice, each on a separate line starting with → .';
  const limit=(quiet?' No prompts for decisions, filing or follow-up suggestions.':'')+(brief?' Exactly two sentences. No headings or options.':'');
  await turn('Director’s Theatre · Brainstorm. '+anchor()+'You are the Co-writer. '+instruction+limit+' No edits.\n'+text,false,lookup?'ask':scene||intent==='rehearse'?'card_chat':'brainstorm',undefined,text.slice(0,3000));
  if(intent==='explore')await consider(text+' '+reply.body);
  if(question.trim()===text)question='';
  await toLatest()
 }
 let interpretations:{body:string;quote:string}[]=[];
 async function discoverDraft(){
  busy='Checking the draft against existing cards…';
  const result=await api(path+'/theatre-actions','POST',{action:'suggest',branch:'main',scope:scene,draft:working,linksOnly:false,instruction:''});
  previous='draft';suggestions=[...new Map([...suggestions,...result.suggestions].map(p=>[p.id,p])).values()];interpretations=result.interpretations;
  selected=[];decision='';show('review');
  notice=suggestions.length?'Review these discoveries separately. The draft is still unsaved.':'No new cards supported by a matching passage.';
 }
 async function propose(instruction='',linksOnly=false,discoveryOnly=false,commitment?:string){
  interpretations=[];busy='Comparing our discussion with the novel…';
  const result=await api(path+'/theatre-actions','POST',{branch:'main',action:'suggest',commitment,scope:scene||'world',linksOnly,instruction:linksOnly?'Find missing relationships supported by this conversation. '+instruction:
   discoveryOnly?instruction:
   'Propose new or changed story facts, characters, plot and worldbuilding from the latest Director’s Theatre brainstorm. Ignore audition takes, interpretation requests and abandoned ideas. Prefer concise additions to existing cards, create only independently reusable entities. Explain why each belongs there. Include new links between established subjects where justified. No prose or scene edits. '+instruction});
  const made:Proposal[]=result.suggestions.filter((p:Proposal)=>p.action==='add_link'||p.action==='create_card'||(p.action==='update_card'&&p.payload.field!=='prose'));
  suggestions=[...new Map([...suggestions,...made].map(p=>[p.id,p])).values()];selected=[];decision='';
  show('review');
  if(result.suggestions.length>made.length)notice='Additional changes can be reviewed separately in Studio.';
  else if(!made.length)notice='No new card proposals. Check existing pending suggestions in Studio or refine the discussion.'
 }
 async function interpret(){
  selected=[];
  const raw=await turn(selectionPrompt(decision,suggestions.map(pendingChange)),true);
  selected=selectionFrom(raw,suggestions);removeId=mergeId='';await tick();await previewBatch();
 }
 let destination:Record<string,string>={};
 async function redirect(p:Proposal){
  const [card,field]=JSON.parse(destination[p.id]);
  const next=await api(path+'/retarget','POST',{branch:'main',id:p.id,card,field,text:edit(p)});
  suggestions=suggestions.map(x=>x.id===p.id?next:x);
  selected=selected.filter(id=>id!==p.id);
  delete edits[p.id];delete destination[p.id];
  notice='Review the new destination and select it to include it.'
 }
 let removeId='',mergeId='',batchUndo='',review:any,resolve:Record<string,'kept'|'removed'|'both'>={};
 function batchInput(){
  return {branch:'main',items:chosen.map(p=>({id:p.id,edits:edits[p.id]})),remove:removeId||undefined,into:removeId&&mergeId||undefined,resolve:removeId&&mergeId?resolve:undefined};
 }
 async function previewBatch(){
  review=await api(path+'/theatre-batch','POST',{...batchInput(),action:'preview'});
  show('confirm');
 }
 async function restoreBatch(){
  await api(path+'/theatre-batch','POST',{branch:'main',action:'restore',confirmed:true,token:batchUndo});
  batchUndo='';localStorage.removeItem(storageKey+':undo');
  cards=await api(path+'/cards');notice='Restored the previous cards and relationships.';
 }
 async function approve(){
  busy='Applying selected changes…';
  const batch=[...chosen];
  const {outcomes,batch:receipt}=await api(path+'/theatre-batch','POST',{...batchInput(),action:'apply',confirmed:true,token:review.token});
  batchUndo=receipt;removeId=mergeId='';
  try{localStorage.setItem(storageKey+':undo',receipt)}catch{}

  const saved:string[]=[],remaining:string[]=[];
  for(const result of outcomes){
   const p=batch.find(x=>x.id===result.id)!;
   if(result.status!=='verified'){remaining.push(label(p));continue}
   saved.push(label(p));suggestions=suggestions.filter(x=>x.id!==p.id);
   selected=selected.filter(id=>id!==p.id);delete edits[p.id];
   if(result.target&&result.target!==scene&&!context.includes(result.target)&&context.length<19)context=[...context,result.target];
  }
  remember();
  if(remaining.length)show('review');
  else{decision='';await resume()}
  notice=(saved.length?'Verified '+saved.join(', ')+'. ':'')+(remaining.length?'Not applied here — '+remaining.join(', ')+'. '+outcomes.find((r:any)=>r.status==='failed')?.message+' Review remaining changes before retrying. ':'')+'Scene prose unchanged.';
  cards=await api(path+'/cards')
 }
 let revised:string[]=[];
 async function revise(){
  const sourceText=working;
  const range=revisionRange(sourceText,revisionScope,excerpt);
  const selectedPassage=sourceText.slice(range.start,range.end);
  const raw=await turn('Director’s Theatre · Revise the '+revisionScope+' of this working scene. '+
   'Return only finished prose '+(revisionScope==='continue'?'continuing after the last sentence.':'replacing just the marked text, without copying the surrounding context.')+
   (revisionScope==='dialogue'?' Revise the dialogue only. Preserve all narration.':'')+
   (lockDialogue?' Preserve quoted dialogue verbatim.':'')+
   (carry?'\nChosen idea: '+carry:'')+'\nVerbatim protected lines: '+locked+'\nDirection: '+revisionInstruction+
   '\nBefore: '+sourceText.slice(0,range.start)+'\n<target>'+selectedPassage+'</target>\nAfter: '+sourceText.slice(range.end),false,revisionScope==='dialogue'?'theatre_dialogue':'theatre_revise');
  const next=revisedCopy(sourceText,range,raw);
  if(revisionScope==='dialogue')validateDialogue(sourceText,next);
  beforeRevision=sourceText;working=next;
  draftView='compare';revised=[...revised,revisionInstruction.trim()];revisionInstruction='';pane.scrollTop=0
 }
 function clearDraft(){
  working=locked=beforeRevision=excerpt=revisionInstruction=draftTurn=draftReason='';revised=[];lockDialogue=false;draftView='read'
 }
 function useRepair(text:string){
  beforeRevision=working;working=text;draftView='compare';pane.scrollTop=0;remember()
 }
 function openCard(id:string){const c=cards.find(c=>c.id===id);if(c)openSource(c)}
 async function checkLater(){
  carried=rewritten;rewritten=null;quiet=brief=false;talk();
  await tick();setTimeout(()=>pane.querySelector('.pass')?.scrollIntoView({block:'center'}),300)
 }
 async function acceptDraft(){
  if(missing.length)throw Error('Restore the protected passages before saving.');
  if(!working.trim())throw Error('Cannot save an empty draft.');
  const reason=[draftReason,...revised].filter(Boolean).join(' ');
  await write(working);
  clearDraft();
  if(!isLast)rewritten=reason&&'In “'+current!.title+'”: '+reason
 }
 async function write(text:string){
  busy='Saving…';
  if(working&&text!==working)throw Error('Review or discard the pending full draft before changing the saved manuscript.');
  const result=await api('/cards/'+scene+'/prose','PUT',{text,baseRev:rev});
  undo={text:prose,rev:result.rev};prose=result.text;rev=result.rev;at=Math.min(at,passages(prose).length-1);
  parts=[];takes=[];addition='';show('read');await center();notice='Scene saved.'
 }
</script>
<svelte:head><title>Director’s Theatre · Reefnote</title></svelte:head>
<div class="theatre" bind:this={pane}>
<header>
 <a href={'/n/'+novel+'/chapters'+(scene?'/'+scene:'')}>← Studio</a>
 <span>◒　Director’s Theatre</span>
 <div class="nav">
 {#if scene}<button disabled={!!busy} on:click={()=>run(()=>load(''))}>Free brainstorm</button>{/if}
 {#if scenes.length}<select aria-label="Choose scene" value={scene} disabled={!!busy} on:change={e=>{const id=e.currentTarget.value;void run(()=>load(id))}}>
 <option value="">Open a scene…</option>
 <SceneOptions {scenes} {novel}/>
 </select>{/if}
 </div>
</header>
<div class="sky" aria-hidden="true"><i></i></div>
<main>
 {#if error}<p role="alert">{error} <a href="/settings">Settings</a> · <button on:click={()=>location.reload()}>Reload</button></p>{/if}
 {#if batchUndo}<details><summary>Undo last card batch</summary><button on:click={()=>run(restoreBatch)}>Restore cards and links together</button></details>{/if}
 {#if notice}<p role="status">{notice}</p>{/if}
 {#if ready}
 <div class="eyebrow">{book}{scene && view==='talk'?'　/　Scene paused':''}</div>
 <h1>{view==='talk'?(scene?'Let’s talk it through':history.length?'The conversation':'What’s on your mind?'):view==='review'?'What belongs in the book?':view==='confirm'?'Did I get that right?':current?.title}</h1>
 <fieldset disabled={!!busy}>
 {#if carry}<details><summary>Idea you chose to carry forward</summary><Markdown text={carry} interactive={false}/><button on:click={()=>carry=''}>Set this idea aside</button></details>{/if}
 {#if view==='stage'}
 <article><p>{@html renderProse(focus.text||'The page is yours.')}</p></article>
 <div class="row">
 <button class="primary" on:click={talk}>Brainstorm</button>
 <button on:click={()=>{show('read');void center()}}>Return to full scene</button>
 </div>
 <section>
 <b>✦　Co-writer</b>
 <p class="idea">{takes.length?'Which take would you like to try?':'Where should we take this moment?'}</p>
 {#each takes as t}
 <button class="take" on:click={()=>{addition=t.text;show('insert')}}><b>{t.title} →</b><span>{t.text}</span></button>
 {/each}
 {#if takes.length>1}
 <details><summary>Combine takes</summary>
 {#each takes as t,i}<label>{t.title}<input placeholder="What should survive from this take?" bind:value={parts[i]}/></label>{/each}
 <button disabled={parts.filter(p=>p?.trim()).length<2} on:click={()=>run(blend)}>Preview combined take</button></details>
 {/if}
 <textarea rows="2" aria-label="Direction" placeholder="Give a direction, or let the Co-writer surprise you…" bind:value={direction}></textarea>
 <div class="row"><button class="accent" on:click={()=>run(audition)}>{takes.length?'Another three takes':'Audition three takes'} →</button>
 <button on:click={()=>{show('insert')}}>{addition?'Return to insert':'Write my own'}</button>
 {#if undo?.rev===rev}<button on:click={()=>run(async()=>{await write(undo!.text);undo=null})}>Undo prose save</button>{/if}</div>
 </section>
 {:else if view==='insert'}
 <article><p>{@html renderProse(focus.text)}</p></article>
 <label>Insert here<textarea rows="7" bind:value={addition}></textarea></label>
 <article><p>{@html renderProse(chunks[at+1]?.text||'End of scene')}</p></article>
 <div class="row"><button class="primary" disabled={!addition.trim()} on:click={()=>run(()=>write(insertAt(prose,focus.end,addition)))}>Save insert to manuscript</button><button on:click={()=>show('stage')}>Back to stage</button><button on:click={()=>{previous='insert';talk()}}>Brainstorm</button></div>

 {:else if view==='draft'}
 <div class="row"><button on:click={()=>show('read')}>← Saved scene</button>
 <button on:click={talk}>Brainstorm</button></div>
 {#if busy}<b>{progress}</b><article>{stream||'Gathering the scene plan and story context…'}</article>
 {:else if working||draftView==='edit'}
 <div class="row">
 <button on:click={()=>draftView='read'}>Read</button>
 <button on:click={()=>draftView='compare'}>Compare</button>
 <button on:click={()=>draftView='edit'}>Edit draft</button>
 <button disabled={!working.trim()} on:click={()=>run(discoverDraft)}>Review discoveries</button>
 {#if beforeRevision}<button on:click={()=>{working=beforeRevision;beforeRevision='';draftView='read'}}>Undo revision</button>{/if}
 <button on:click={()=>draftView='discard'}>Discard</button>
 </div>
 {#if draftView==='edit'}
 <textarea on:select={e=>{const t=e.currentTarget;if(t.selectionEnd>t.selectionStart){excerpt=t.value.slice(t.selectionStart,t.selectionEnd);revisionScope='selection'}}} aria-label="Working draft"  rows="20" bind:value={working} on:change={remember}></textarea>
 {:else if draftView==='compare'||draftView==='save'}
 <small>Removed text is struck through. Underlined text will be added.</small>
 <article>{#each wordDiff(prose,working) as [kind,part]}{#if kind===1}<ins>{part}</ins>{:else if kind===-1}<del>{part}</del>{:else}{part}{/if}{/each}</article>
 {:else if draftView==='discard'}
 <p>Discard this working copy? The manuscript stays unchanged and the original reply stays in chat.</p>
 <button on:click={()=>{clearDraft();show('read');remember()}}>Discard working copy</button>
 {:else}<article>{working}</article>{/if}
 {#if missing.length}<p role="alert">Protected text missing or changed. Restore it before saving.</p>{#each missing as line}<p>{line}</p>{/each}{/if}
 <details>
 <summary>Direct a revision or protect lines</summary>
 <label>Scope <select bind:value={revisionScope}>{#each ['whole','second half','selection','dialogue','continue'] as item}<option value={item}>{item}</option>{/each}</select></label>
 {#if revisionScope==='selection'}<textarea rows="3" aria-label="Exact passage" placeholder="Paste an exact sentence or passage, or select it in Edit draft" bind:value={excerpt}></textarea>{/if}
 <label class="row"><input type="checkbox" bind:checked={lockDialogue}/>Keep quoted dialogue verbatim</label>
 <textarea rows="2" aria-label="Protected lines" placeholder="Exact lines to keep, one per line" bind:value={locked}></textarea>
 <textarea rows="2" aria-label="Revision direction" placeholder="How should the scene change?" bind:value={revisionInstruction}></textarea>
 <button disabled={!!missing.length||!working.trim()} on:click={()=>run(revise)}>Revise working copy</button>
 </details>
 {#if draftView!=='discard'}{#key scene}<TheatreCompare {novel} {scene} {rev} draft={working} {openCard} onrepair={useRepair}/>{/key}{/if}
 {#if draftView==='save'}
 <button class="primary" disabled={!working.trim()||!!missing.length} on:click={()=>run(acceptDraft)}>Confirm and save full scene</button>
 {:else if draftView!=='discard'}
 <button class="primary" disabled={!!missing.length||!working.trim()||working===prose} on:click={()=>{draftView='save';pane.scrollTop=0}}>Review before saving</button>
 {/if}
 {#if draftTurn}{#key draftTurn}<ResponseContext turnId={draftTurn} openCard={openSource}/>{/key}{/if}
 <button on:click={()=>show('read')}>Keep working copy & return</button>
 {:else if checkpoint}
 <p>Incomplete · {checkpoint.completed} completed beats. No manuscript changes.</p>
 <article>{checkpoint.text}</article>
 {#key scene}<TheatreCompare {novel} {scene} {rev} draft={checkpoint.text} completed={checkpoint.completed} {openCard} onrepair={useRepair}/>{/key}
 <button class="primary" on:click={()=>run(()=>draftFull(true))}>Resume draft</button>
 <button on:click={()=>run(draftFull)}>Start over</button>
 {:else}<p>No complete draft yet. Your saved scene is unchanged.</p>
 <button on:click={()=>run(draftFull)}>Try again</button>{/if}
 {:else if view==='chapter'}
 <h2>{chapterTitle}</h2>
 <button on:click={()=>show('read')}>Back to scene</button>
 {#if working||checkpoint}<p>Finish or discard the current scene draft first.</p>
 {:else if busy}<article>{stream||'Preparing the chapter…'}</article>
 {:else}
 {#if !chapterComplete}
 <p>{chapterParts.length} of {siblings.length} scenes prepared. No unfinished scene will replace your prose.</p>
 {#each siblings as sibling}<p>{sibling.title}</p>{/each}
 <button class="primary" on:click={()=>run(draftChapter)}>{chapterParts.length?'Resume chapter':'Draft '+siblings.length+' scenes'}</button>
 {/if}
 {#each chapterParts as part}
 <section>
 <h3>{cardName(part.target_card_id)}</h3>
 <article>{part.payload.text}</article>
 {#if part.status==='pending'}
 <details><summary>Compare with saved scene</summary>
 <article>{#each wordDiff(chapterText[part.target_card_id!]||'',part.payload.text||'') as [kind,str]}{#if kind===1}<ins>{str}</ins>{:else if kind===-1}<del>{str}</del>{:else}{str}{/if}{/each}</article></details>
 <label class="row"><input type="checkbox" bind:group={chapterSelected} value={part.id}/>Replace this scene</label>
 {:else}<small>Saved</small>{/if}
 </section>
 {/each}
 {#if chapterParts.length}
 <button on:click={()=>chapterSelected=chapterParts.filter(p=>p.status==='pending').map(p=>p.id)}>Select pending scenes</button>
 <button class="primary" disabled={!chapterSelected.length} on:click={()=>run(acceptChapter)}>Confirm and save {chapterSelected.length} scenes</button>
 {#if chapterComplete}<button on:click={()=>{chapterParts=[];chapterSelected=[];chapterComplete=false;rememberChapter();show('read')}}>Close review · leave pending in Studio</button>{/if}
 {/if}
 {/if}
 {:else if view==='plan'&&plan}
 <p>After {current?.title}{following?' · Before '+following.title:' · End of chapter'}</p>
 <label>Title<textarea rows="1" bind:value={plan.title}></textarea></label>
 <label>Purpose<textarea bind:value={plan.purpose}></textarea></label>
 <label>Viewpoint<textarea rows="1" bind:value={plan.viewpoint}></textarea></label>
 {#each plan.beats as beat,i}<label>Beat {i+1}<textarea bind:value={plan.beats[i]}></textarea></label>{/each}
 <button class="primary" on:click={()=>run(placeScene)}>Approve and add scene</button>
 <button on:click={()=>show('read')}>Back</button>
 {:else if view==='read'}
 <div class="row"><button class="primary" on:click={talk}>Brainstorm</button>
 <button class="accent" on:click={()=>working||checkpoint?show('draft'):run(draftFull)}>{checkpoint?'Resume draft':working?'Review full draft':prose.trim()?'Rewrite full scene':'Draft full scene'}</button>
 {#if prose&&!working&&!checkpoint}<button on:click={()=>{working=prose;draftView='read';show('draft')}}>Revise saved scene</button>{/if}
 {#if current?.parent_id}<button on:click={()=>run(previewChapter)}>{chapterParts.length?'Review chapter':'Draft chapter'}</button><button on:click={()=>run(planScene)}>Plan a scene after this</button>{/if}
 <small>Tap any passage to direct it.</small>
 {#if undo?.rev===rev}<button on:click={()=>run(async()=>{await write(undo!.text);undo=null;rewritten=null})}>Undo prose save</button>{/if}</div>
 {#if rewritten!==null}<p>Later scenes may still rely on what you changed here.</p>
 <div class="row"><button on:click={checkLater}>Check later scenes</button><button on:click={()=>rewritten=null}>Not now</button></div>{/if}
 <article>{#each chunks as chunk,i}<button class:focused={i===at&&at>0} class="para" title="Direct this moment" on:click={()=>{readingTop=pane.scrollTop;go(i)}}>{@html renderProse(chunk.text||'Begin this scene')}</button>{/each}</article>
 {:else if view==='talk'}
 {#if scene}<div class="row"><button on:click={resume}>← Resume {current?.title}</button></div>{/if}
 {#if investigation}
 <section>
 <b>✦　{investigation.goal}</b>
 {#if investigation.status==='waiting'}
 <p>{investigation.plan.gap}</p>
 <details><summary>Plan · {investigation.history.length} answered</summary>
 <p>{investigation.constraints}</p>
 <p>Sources · {investigation.sources.map(cardName).join(', ')}</p>
 {#each investigation.history as entry}<p>{entry.question} — {entry.answer}</p>{/each}
 <ol>{#each investigation.plan.steps as step}<li>{step}</li>{/each}</ol>
 {#each investigation.plan.dependencies as dependency}<p>{dependency}</p>{/each}
 </details>
 <label>{investigation.plan.question}<textarea rows="2" bind:value={answer}></textarea></label>
 <button disabled={!answer.trim()} on:click={()=>run(()=>work('answer'))}>Update plan</button>
 {:else if ['paused','failed'].includes(investigation.status)}
 <p role="status">{investigation.status==='paused'?'Paused':investigation.error}</p>
 <button on:click={()=>run(()=>work('resume'))}>{investigation.status==='failed'?'Retry investigation':'Resume investigation'}</button>
 {:else}
 <p role="status">{investigation.status==='running'?'Reading linked sources…':'Queued…'} You can keep writing.</p>
 <button on:click={()=>run(()=>work('pause'))}>Pause</button>
 {/if}
 <button on:click={()=>run(()=>work('close'))}>{investigation.status==='waiting'?'End investigation':'Cancel investigation'}</button>
 </section>
 {/if}
 {#if searched}
 <section><b>{evidence.length} {evidence.length===1?'result':'results'}</b> <button on:click={()=>searched=false}>Close results</button>
 {#each evidence as result}
 <p><strong>{result.title}</strong> {result.stamp?new Date(result.stamp).toLocaleString():''}
 {#if result.kind}<small> · {[result.kind,result.status,result.archived?'archived chat':'',result.role==='user'?'you':result.role==='assistant'?'Co-writer, original inputs: '+result.inputs:''].filter(Boolean).join(' · ')}</small>{/if}</p>
 <article>{result.excerpt}</article>
 {/each}</section>
 {/if}
 {#if history.length>4}<details><summary>Earlier conversation</summary>
 {#each history.slice(0,-4) as m}<b>{m.role==='user'?'You':'Co-writer'}</b><Markdown text={readable(m)} interactive={false}/>{/each}
 </details>{/if}
 {#each history.slice(-4,-1) as m}
 <div class:you={m.role==='user'}><b>{m.role==='user'?'You':'✦　Co-writer'}</b><Markdown text={improv(readable(m)).body} interactive={false}/></div>
 {/each}
 <div bind:this={latest} class="latest">
 {#if stream||last}
 <b>{!stream&&last?.role==='user'?'You':'✦　Co-writer'}</b>
 <Markdown text={stream?reply.body:last?.role==='user'?readable(last):reply.body} interactive={false}/>
 {#if !stream&&last?.role==='assistant'&&!quiet&&!brief}
 {#if hint}
 <section><small>{hint.relationship}</small><p class="idea">{hint.question}</p>
 <button on:click={()=>run(async()=>{const idea=hint!.question;putAside(false);await ask('Rehearse this possibility. '+idea)})}>Play it out</button>
 <button on:click={()=>putAside(true)}>Later</button>
 <button on:click={()=>putAside(false)}>Dismiss</button></section>
 {:else if deferred}
 <button on:click={()=>{hint=deferred;deferred=undefined;remember()}}>Revisit the connection</button>
 {:else}
 <div class="paths">{#each (reply.choices.length?reply.choices:['Play this out as a short encounter.','What if the opposite were true?']) as choice}<button on:click={()=>run(()=>ask(choice))}>{choice} <b>→</b></button>{/each}</div>
 {/if}
 <details><summary>Take an idea back to the scene</summary>
 <textarea rows="3" aria-label="Idea for the scene" placeholder="Which conclusion should guide the draft?" bind:value={carry}></textarea>
 <button on:click={()=>carry=reply.body.slice(0,3000)}>Use this reply</button>
 {#if scene}<button disabled={!carry.trim()} on:click={resume}>Return with this idea</button>{:else}<small>Open a scene to use this idea.</small>{/if}
 </details>
 <details><summary>Keep only a discovery</summary>
 <textarea rows="2" aria-label="Discovery" placeholder="The clock runs seven minutes fast…" bind:value={discovery}></textarea>
 <button disabled={!discovery.trim()} on:click={()=>run(async()=>{await propose(clueOnly(discovery),false,true);discovery=''})}>Review this fact alone</button></details>
 {/if}
 {:else if scene}<p class="idea">We can leave this moment here. What would you like to explore?</p>{/if}
 </div>
 {:else}
 {#if view==='review'}{#each interpretations as idea}
 <section><b>Possible motive · discussion only</b><p>{idea.body}</p><q>{idea.quote}</q></section>
 {/each}{/if}
 {#if view==='review'&&suggestions.length}
 <p class="idea">Choose below or tell me what to keep. I’ll show you the exact changes first.</p>
 <textarea rows="2" aria-label="Approval instructions" bind:value={decision} placeholder="Keep the custom, but leave the school event for later…"></textarea>
 <div class="row"><button class="primary" disabled={!decision.trim()} on:click={()=>run(interpret)}>Interpret my decision →</button>
 <button on:click={()=>selected=suggestions.map(p=>p.id)}>Select all</button></div>
 {:else if view==='confirm'}<p>Only the selected changes will be applied. Scene prose stays untouched.</p>
 {#if chosen.length<suggestions.length}<p>Deferred for later · {suggestions.filter(p=>!selected.includes(p.id)).map(label).join(', ')}</p>{/if}
 <p>Review your edits below before confirming.</p>{/if}
 {#if view==='review'}
 <details><summary>Merge or delete a standalone card</summary>
 <select aria-label="Card to remove" bind:value={removeId} on:change={()=>{mergeId='';resolve={}}}>
 <option value="">No removal</option>
 {#each cards.filter(c=>['object','setting','character','rule','event','relationship','secret','theme','question'].includes(c.type)) as c}<option value={c.id}>{c.title}</option>{/each}
 </select>
 {#if removeId}
 <select aria-label="Merge destination" bind:value={mergeId} on:change={()=>resolve={}}><option value="">Delete without merging</option>
 {#each cards.filter(c=>c.id!==removeId&&c.type===cards.find(x=>x.id===removeId)?.type) as c}<option value={c.id}>Merge into {c.title}</option>{/each}</select>
 <p>{mergeId?'Merge into '+cardName(mergeId):'Delete'} · {cardName(removeId)}</p>
 {#if mergeId}<TheatreMerge {novel} remove={removeId} into={mergeId} bind:resolve/>{/if}
 {/if}</details>
 {:else if review}
 {#each review.changes as change}
 <section><h3>{!change.after?'Remove':!change.before?'Create':'Update'} · {change.after?.title||change.before.title}</h3>
 <article>{#each wordDiff(change.before?.body||'',change.after?.body||'') as [kind,str]}{#if kind===1}<ins>{str}</ins>{:else if kind===-1}<del>{str}</del>{:else}{str}{/if}{/each}</article>
 {#if change.before?.fields!==change.after?.fields||change.before?.aliases!==change.after?.aliases}
 <p>Fields and aliases before · {change.before?.fields} {change.before?.aliases}</p>
 <p>After · {change.after?.fields} {change.after?.aliases}</p>{/if}</section>
 {/each}
 {#if review.merge}
 <p>Added from {review.merge.from} · {review.merge.added.map((f:any)=>f.text).join(' · ')||'Nothing extra'}</p>
 {#if review.merge.dropped.length}<p role="alert">Left out by your choice · {review.merge.dropped.map((f:any)=>f.section+': '+f.text+' ('+f.card+')').join(' · ')}</p>{/if}{/if}
 <p>References before · {review.linksBefore.join(' · ')||'None'}</p>
 <p>After · {review.linksAfter.join(' · ')||'None'}</p>
 {/if}
 {#each (view==='confirm'?chosen:suggestions) as p (p.id)}
 <section>
 <label class="row">{#if view==='review'}<input type="checkbox" value={p.id} bind:group={selected}/>{/if}<b>#{suggestions.indexOf(p)+1} · {p.action==='add_link'?'Link':p.action==='create_card'?'Create':'Update'} · {label(p)}</b></label>
 <p>{p.what}</p><small>{p.payload.mode||p.payload.type} {p.payload.field||''} · {p.why}</small>
 {#if target(p)}<details><summary>Existing card</summary><article>{target(p)?.body}</article></details>{/if}
 {#if original(p)!==undefined}
 {#if view==='review'}<textarea aria-label={'Review '+label(p)} rows="5" value={edit(p)} on:input={e=>edits[p.id]=e.currentTarget.value}></textarea>
 <details><summary>Change destination</summary>
 <p>Edit the text above to contain only the new detail. It will be appended to the destination you choose.</p>
 <select aria-label="New destination" bind:value={destination[p.id]}>
 <option value="">Choose a card or section</option>
 {#each cards as c}
 <option value={JSON.stringify([c.id,'body'])}>{c.title} · {c.type}</option>
 {#each bodySections(c.body||'') as section}
 <option value={JSON.stringify([c.id,sectionTarget(section)])}>{c.title} / {section.heading}</option>
 {/each}{/each}
 </select>
 <button disabled={!destination[p.id]||!edit(p)?.trim()} on:click={()=>run(()=>redirect(p))}>Redirect proposal</button>
 </details>
 {:else}<article>{edit(p)}</article>{/if}
 {/if}
 <details open={view==='confirm'}><summary>Full change</summary><pre>{JSON.stringify(pendingChange(p).payload,null,2)}</pre></details>
 </section>
 {/each}
 <div class="row">
 {#if view==='confirm'}<button class="primary" disabled={!chosen.length&&!removeId} on:click={()=>run(approve)}>Approve {chosen.length+(removeId?1:0)} & resume</button><button on:click={()=>show('review')}>Adjust</button>
 {:else}<button class="primary" disabled={!chosen.length&&!removeId} on:click={()=>run(previewBatch)}>Preview {chosen.length+(removeId?1:0)} selected →</button>{/if}
 <button on:click={talk}>Keep talking</button><button on:click={resume}>Resume without applying</button></div>
 {/if}

 {#if view==='talk'||view==='read'}
 <div class="theatre-input">
 <textarea aria-label="Brainstorm" rows={view==='read'?1:2} bind:value={question} placeholder={scene?'Ask anything while you read…':'Ask anything or think aloud…'} on:keydown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&question.trim()){e.preventDefault();void run(()=>ask())}}}></textarea>
 <div class="row">
 {#if scene&&view==='talk'}<button on:click={resume}>Resume scene</button>{/if}
 {#if view==='read'}<button on:click={talk}>Brainstorm</button>{:else if history.length&&!quiet&&!brief}<button disabled={!!question.trim()} on:click={()=>run(()=>propose())}>Suggest cards</button>{/if}
 <button on:click={()=>{if(view==='read')previous=view;show('review')}}>{suggestions.length?'Review ('+suggestions.length+')':'Organize cards'}</button>
 <button class="primary send" disabled={!question.trim()} on:click={()=>run(()=>ask())}>{busy||'Send →'}</button>
 </div>
 </div>
  {#if view==='talk'&&scene&&!quiet&&!brief&&previous!=='draft'}<button class="accent" on:click={()=>working||checkpoint?show('draft'):run(draftFull)}>{checkpoint?'Resume draft':working?'Review full draft':prose.trim()?'Rewrite full scene':'Draft full scene'}</button>{/if}
 {#if view==='talk'&&quiet}<button on:click={()=>{quiet=brief=false;remember()}}>Show suggestions</button>{/if}
 {#if view==='talk'&&history.length&&!quiet&&!brief}<small>Explore freely, or say “Keep…” to prepare a change for your review.</small>{/if}
 {#if view==='talk'&&!history.length&&!quiet}
 <section><b>✦　Co-writer</b>
 <p class="idea">Or we could start here…</p>
 <div class="paths">{#each starters as choice}<button on:click={()=>run(()=>explore(choice))}><span>{choice.prompt}{#if choice.reason}<small class="source-note">{choice.reason}</small>{/if}</span><b>→</b></button>{/each}</div></section>
 {/if}
 {#if !scene&&lastScene}<button class="resume" on:click={()=>run(()=>load(lastScene))}>Open {scenes.find(c=>c.id===lastScene)?.title} →</button>{/if}
 {/if}
 {#if view==='talk'||view==='stage'}
 {#if last?.turn_id}
 {#key last.turn_id}<ResponseContext turnId={last.turn_id} openCard={openSource}/>{/key}
 {/if}
 <div class="row">
 {#if view==='talk'&&!investigation&&!quiet}
 <details><summary>Develop an idea</summary><p>Write your goal in the conversation box. The Co-writer will follow links and find a question to explore.</p>
 <label>Constraints<textarea rows="2" bind:value={constraints}></textarea></label>
 <button disabled={!question.trim()} on:click={()=>run(()=>work('start'))}>Investigate</button></details>
 {/if}
 <details><summary>Search the novel</summary>
 <p>Type “Search everything for …” to include archived chats, decisions, earlier versions and prose. Type “Search chats for …”, “Search cards for …” or “Search versions for …” in the conversation.</p>
 {#if scene}<button on:click={()=>run(()=>investigate('relationships',scene))}>Show links/relationships</button>
 <button on:click={()=>run(()=>ask('Check continuity for this scene.'))}>Check continuity</button>{/if}</details>
 <button on:click={()=>linkEditor=!linkEditor}>{linkEditor?'Close links':'Link cards'}</button>
 {#if history.length&&!quiet&&!brief}<button on:click={()=>run(()=>propose('',true))}>Suggest links</button>{/if}
 </div>
 {#if view==='talk'&&!quiet}
 {#key scene}<TheatreMemory {novel} {scene} message={last?.id||''} {cardName}/>{/key}
 <TheatreOutline {novel} onapplied={async()=>{cards=await api(path+'/cards')}}/>
 <TheatreTrace {novel} {cards} {scene} onexplore={text=>{question=text;void tick().then(()=>{const box=pane.querySelector<HTMLTextAreaElement>('.theatre-input textarea');box?.scrollIntoView({block:'center'});box?.focus()})}} {openCard} onprepared={p=>{suggestions=[...suggestions.filter(x=>x.id!==p.id),p];selected=[p.id];interpretations=[];decision='';show('review')}}/>
 <TheatreAlternate {novel} onbook={async()=>{cards=await api(path+'/cards');if(scene)await refreshSaved([scene])}}/>
 <TheatrePass {novel} {cards} suggested={carried} onsaved={refreshSaved} openCard={id=>{const c=cards.find(c=>c.id===id);if(c)openSource(c)}}/>
 <TheatreResearch {novel} {cards} openCard={id=>{const c=cards.find(c=>c.id===id);if(c)openSource(c)}} onprepared={list=>{suggestions=[...suggestions.filter(x=>!list.some(p=>p.id===x.id)),...list];selected=list.map(p=>p.id);interpretations=[];decision='';show('review')}}/>
 {/if}
 {#if linkEditor}
 <section class="linker">
 <label>From<select aria-label="From" bind:value={linkFrom}><option value="">Choose a card</option>{#each cards as c}<option value={c.id}>{c.title} · {c.type}</option>{/each}</select></label>
 <label>Relationship<input bind:value={relation} placeholder="e.g. trained, present, set in"/></label>
 <label>To<select aria-label="To" bind:value={linkTo}><option value="">Choose a card</option>{#each cards as c}<option disabled={linkFrom===c.id} value={c.id}>{c.title} · {c.type}</option>{/each}</select></label>
 <button class="primary" disabled={!linkFrom||!linkTo||linkFrom===linkTo||!relation.trim()||['POV','uses_style'].includes(relation.trim())} on:click={()=>run(linkCards)}>Create link</button>
 <small>Saved immediately. Use Studio to replace a POV or style assignment.</small>
 </section>
 {/if}
 <details><summary>AI context · {scene?'Scene':'World'} chat and {context.length} cards</summary>
 <small>{scene?'Uses this scene and its chat.':'Free brainstorming uses the novel’s World chat.'} Linked cards are retrieved from the scene and selected subjects. Matching names can add subjects. Suggestions compare the discussion with all cards.</small>
 {#each cards.filter(c=>c.id!==scene) as c}<label class="row"><input type="checkbox" value={c.id} bind:group={context} disabled={context.length>=19&&!context.includes(c.id)}/>{c.title} · {c.type}</label>{/each}
 </details>
 {/if}
 </fieldset>
 {/if}
 {#if busy}<p role="status">{progress&&stopDraft?progress:busy} {#if stopDraft}<button on:click={stopDraft}>Stop draft</button>{/if}</p>{/if}
</main>
</div>
<style>
.theatre{height:100dvh;overflow:auto;background:var(--paper);--copper:#9e441d;--glow:#ffb77866;overflow-wrap:anywhere}
:global([data-theme=dark]) .theatre{--copper:#ffb583;--glow:#db622e44}
header,.row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
header{justify-content:space-between;padding:12px 4%;border-bottom:1px solid var(--line)}
header span{font:18px var(--serif)}
select{max-width:min(100%,320px)}
.sky{height:106px;position:relative;overflow:hidden;background:radial-gradient(ellipse 53% 96% at 50% 100%,var(--glow),transparent)}
.sky i{position:absolute;bottom:-30px;left:50%;width:104px;height:104px;border-radius:50%;transform:translateX(-50%);background:linear-gradient(165deg,var(--copper),var(--glow));box-shadow:0 0 50px var(--glow)}
.sky:after{content:"";position:absolute;width:144%;height:300px;left:-22%;top:60%;border:1px solid var(--line);border-radius:50%;background:var(--paper)}
main{max-width:680px;width:90%;margin:-24px auto 0;padding-bottom:100px;position:relative}
fieldset{border:none;padding:0;margin:0;min-width:0}
h1{text-align:center;font:400 clamp(25px,5vw,38px)/1.26 var(--serif);letter-spacing:-.04em;margin:10px 0 26px}
.eyebrow{text-align:center;text-transform:uppercase;letter-spacing:2px;font-size:11px}
article,.take span,.para,.idea{font:17px/1.75 var(--serif);white-space:pre-wrap}
article,p,.row,details,textarea{margin:12px 0}
.idea{font-style:italic}
section{padding:16px 0;border-top:1px solid var(--line);margin-top:20px}
button,select,textarea{font:inherit;color:inherit;background:var(--soft);border:1px solid var(--line);border-radius:10px;padding:10px 14px;min-height:44px}
button,summary{cursor:pointer}
button:not(.para):hover,.focused{border-color:var(--copper)}
button:disabled{opacity:.65;cursor:default}
.primary{background:var(--ink);color:var(--paper)}
textarea{box-sizing:border-box;width:100%;font-size:16px;resize:vertical}
input[type=checkbox]{width:19px;height:19px}
a,.eyebrow,b,.accent{color:var(--copper)}
.take,.para{width:100%;text-align:left;background:transparent;display:block;margin:10px 0}
.take span{display:block;margin-top:9px}
small,summary{color:var(--dim);font-size:14px}
summary{padding:9px 0}
pre{white-space:pre-wrap;overflow-wrap:anywhere}
[role=alert],[role=status]{padding:12px;background:var(--soft);border-radius:10px;position:sticky;top:0;z-index:2}
[role=alert]{color:var(--danger)}

.nav,.paths button{display:flex;align-items:center;gap:10px}
.nav{min-width:0}.nav select{min-width:0}
header{position:sticky;top:0;z-index:4;background:var(--paper)}
.theatre-input{position:sticky;bottom:10px;background:var(--soft);border:1px solid var(--line);border-radius:17px;box-shadow:var(--shadow-lg);padding:10px 14px;margin:18px 0 24px;z-index:1}
.theatre-input textarea{margin:0;padding:8px 3px;border:none;background:transparent;display:block;min-height:46px;line-height:1.4;resize:vertical}
.theatre-input .row{margin:0;gap:3px}
.theatre-input button:not(.primary){border:none;padding:7px;color:var(--copper)}
.send{margin-left:auto}
.paths button{width:100%;text-align:left;justify-content:space-between;background:transparent;border:0;border-top:1px solid var(--line);border-radius:0;padding:15px 4px;font-size:16px}
.source-note{display:block;margin-top:5px;line-height:1.4;opacity:.8}
.paths button:hover,.para:hover{background:var(--soft)}
.para{padding:6px 8px;margin:4px 0;border-color:transparent}
.focused{border-left:2px solid var(--copper)}
.you{margin:24px 0 20px 12%;background:var(--soft);padding:12px 18px;border-radius:16px}
.latest,.focused{scroll-margin-top:100px}
.resume{margin:14px 0}
[role=alert],[role=status]{top:85px}
@media(max-width:700px){header{padding:6px 4%;gap:3px}.nav{width:100%;justify-content:space-between}.nav button{white-space:nowrap}.nav select{flex:1;max-width:100%}.sky{height:80px}.sky i{bottom:-45px}main{margin-top:-14px}.theatre-input{padding:8px}.theatre-input button{font-size:13px}.latest{scroll-margin-top:110px}[role=alert],[role=status]{top:95px}}
.linker label,.linker input,.linker select{display:block;width:100%;max-width:100%;margin:6px 0 12px}
.linker input{font:inherit;color:inherit;padding:12px;background:var(--soft);border:1px solid var(--line);border-radius:10px}
ins{background:var(--ins-bg)}del{background:var(--del-bg)}
</style>
