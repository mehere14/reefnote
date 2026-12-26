<script lang="ts">
 import SceneOptions from '$lib/components/SceneOptions.svelte';
 import {renderProse} from '$lib/markdown';
 import {trackView} from '$lib/view-motion';
 import {panelMotion} from '$lib/panel-motion';
 import {mode,setMode} from '$lib/appearance';
 import ExpandableEditor from '$lib/components/ExpandableEditor.svelte';
 import CoWriterComposer from './CoWriterComposer.svelte';
 import ChatAttachments from './ChatAttachments.svelte';
 let attachmentDrafts:Record<string,Array<{name:string;data:string;mime?:string}>>={};
 $: attachmentKey=novelId+'/'+conversationScope;
 $: if(!attachmentDrafts[attachmentKey])attachmentDrafts[attachmentKey]=[];
 $: pendingAttachments=attachmentDrafts[attachmentKey]||[];
 import VersionHistory from './VersionHistory.svelte';
 import HelpTip from './HelpTip.svelte';
 import {places,tabs} from '$lib/places';
 import NavIcon from './NavIcon.svelte';
 import CardLinkOptions from './CardLinkOptions.svelte';
 import { onMount, tick } from 'svelte';
 import { page } from '$app/stores';
 import { goto } from '$app/navigation';
 import ChapterPlanner from './ChapterPlanner.svelte';
 let chapterBeats:any[]=[];
 $: numbered=cards.filter(c=>c.type==='chapter'&&c.title.trim().toLowerCase()!=='prologue');
 $: numberOf=(id:string)=>numbered.findIndex(c=>c.id===id)+1;
 import { api } from '$lib/api';
 import ChatHistory from './ChatHistory.svelte';
 import { PDF_SIZES, DEFAULT_PDF_SIZE } from '$lib/pdf-sizes';
 let pdfPageSize:string=DEFAULT_PDF_SIZE;
 import { CardMutationQueue, clearSavedDrafts } from '$lib/card-mutations';
 import SubplotEditor from './SubplotEditor.svelte';
 import CardAppearances from './CardAppearances.svelte';
 import StyleControls from './StyleControls.svelte';
 import StyleLibrary from './StyleLibrary.svelte';
 import type {StyleLayer} from '$lib/style';
 import ProseEditor from './ProseEditor.svelte';
 import Markdown from './Markdown.svelte';
 import ResponseContext from './ResponseContext.svelte';
 import ProfileView from './ProfileView.svelte';
 import InlineSuggest from './InlineSuggest.svelte';
 import MarkdownField from './MarkdownField.svelte';
 import { MEMBERSHIP_LABEL } from '$lib/groups';
 const sections=[{key:'premise',name:'Premise',desc:'The seed of your story.',types:['premise']},{key:'outline',name:'Outline',desc:'See the shape of the story.',types:['outline']},{key:'characters',name:'Characters',desc:'The people who make things happen.',types:['character','group','relationship']},{key:'arcs',name:'Character arcs',desc:'How your people change.',types:['arc']},{key:'world',name:'World & rules',desc:'Places, rules, and the things that matter.',types:['setting','rule','object','event']},{key:'styles',name:'Voice & Style',desc:'The voice of your book and its recurring modes.',types:['style']},{key:'plots',name:'Plots',desc:'Develop your story, plot by plot.',types:['plot','secret','theme','question']},{key:'chapters',name:'Chapters',desc:'Build your story, scene by scene.',types:['chapter']}];
 const beats=['setup','payoff','reveal','reversal','trap-and-escape','confrontation','decision','betrayal','loss','reunion','breather','cliffhanger'];
 const suggestionChange=(s:any)=>s.action==='flag_issue'?s.payload?.fix:s.payload;
 function suggestionOperation(s:any):string {
  if(s.action==='create_card')return 'Create card';
  if(s.action==='add_link')return ['uses_style','POV'].includes(s.payload?.label)?'Set '+s.payload.label:'Add link';
  if(s.action==='set_link')return (s.payload?.to_id?'Set ':'Clear ')+s.payload?.label;
  if(s.action==='flag_issue'&&!s.payload?.fix)return 'Flag issue';
  const change=s.action==='flag_issue'?s.payload?.fix:s.payload;
  if(s.action==='update_card'||s.action==='flag_issue'){
   const target=change?.field==='prose'?'scene prose':change?.field?.startsWith('fields.')?'card field':'card content';
   const operation=change?.mode==='append'?`Append to ${target}`:change?.mode==='replace'?`Replace ${target}`:'Update card';
   return s.action==='flag_issue'?`Fix issue · ${operation}`:operation;
  }
  return 'Suggestion';
 }
 const names:Record<string,string>={character:'Characters',group:'Groups',relationship:'Relationships',setting:'Settings',rule:'Rules',object:'Objects',event:'Timeline events',plot:'Plots',secret:'Secrets',theme:'Themes',question:'Open questions'};
 const mutations=new CardMutationQueue(id=>api(`/cards/${id}`),(id,patch)=>api(`/cards/${id}`,'PATCH',patch));
 let planner:ChapterPlanner|undefined;
 let proseEditor:ProseEditor|undefined; let exporting=false;
 let drafts:Record<string,Record<string,string>>={};
 $: fieldValue=(field:string)=>drafts[card?.id]?.[field]??(field.startsWith('fields.')?card?.fields?.[field.slice(7)]:card?.[field])??'';
 function editField(field:string,value:string){drafts={...drafts,[card.id]:{...drafts[card.id],[field]:value}};}
 let ruleWorlds:{id:string;title:string;type:string}[]=[];
 let mounted=false, novels:any[]=[], novel:any, cards:any[]=[], allCards:any[]=[], card:any=null, children:any[]=[], ancestors:any[]=[], overview:any={sections:[]}, suggestions:any[]=[], messages:any[]=[], links:any[]=[], versions:any[]=[], reader:any[]=[], readNext:any=null, readerSentinel:HTMLElement, observer:IntersectionObserver;
 let chapter:any=null, sceneList:any[]=[], sceneFilter='', editorTab='prose', detailsOpen=false, navCollapsed=false, mainCollapsed=false, chatCollapsed=false, bookNavigation=false;
 type WorkspacePane='main'|'chat';
 let pendingToggle:ReturnType<typeof setTimeout>|undefined;
 let pendingPane:WorkspacePane|undefined;
 function togglePane(pane:WorkspacePane){
  if(pane==='main'){
   mainCollapsed=!mainCollapsed;
   if(mainCollapsed)chatCollapsed=false;
  }else{
   chatCollapsed=!chatCollapsed;
   if(chatCollapsed)mainCollapsed=false;
  }
 }
 function clickPane(event:MouseEvent,pane:WorkspacePane){
  clearTimeout(pendingToggle);
  if(pendingPane && (pendingPane!==pane || event.detail!==2))togglePane(pendingPane);
  pendingPane=undefined;
  if(event.detail===2){
   navCollapsed=true;
   detailsOpen=false;
   mainCollapsed=pane!=='main';
   chatCollapsed=pane!=='chat';
   mobile=pane;
  }else if(event.detail===0){
   togglePane(pane);
  }else{
   // Wait briefly so a double-click doesn't animate the pane closed first.
   pendingPane=pane;
   pendingToggle=setTimeout(()=>{pendingPane=undefined;togglePane(pane);},250);
  }
 }
 let railOptions=false;
 let bookTrigger:HTMLButtonElement,sectionTrigger:HTMLButtonElement,optionsTrigger:HTMLButtonElement;
 function dismissRailMenus(event:PointerEvent){const target=event.target;if(!(target instanceof Element))return;if(!target.closest('.book'))menu=false;if(!target.closest('.rail-section-nav'))bookNavigation=false;if(!target.closest('.rail-options'))railOptions=false;}
 function escapeRailMenus(event:KeyboardEvent){if(event.key!=='Escape'||event.defaultPrevented)return;if(railOptions){railOptions=false;optionsTrigger?.focus();}else if(bookNavigation){bookNavigation=false;sectionTrigger?.focus();}else if(menu){menu=false;bookTrigger?.focus();}else return;event.preventDefault();}
 let pinStorageKey='';
 // False until the first route load lands, so empty states and the AI-provider banner don't flash while data is still in flight.
 let ready=false;
 $: if(mounted&&pinStorageKey){localStorage.setItem(pinStorageKey,JSON.stringify({activePin,showPins}));}
 let conversationScope='', chatChoices:{scope:string;label:string;scene:boolean}[]=[], chatsFor='', pinned:any[]=[], activePin='', showPins=false, chatWidth=420;
 let reviewLoading=false, reviewVersion=0;
 let review:any=null, reviewText='', reviewBefore='', reviewDestination='', reviewField='prose', reviewRev=0;
 let composerDrafts:Record<string,string>={}, chatPositions:Record<string,number>={};
 $: workspace=!!novelId;
 let subplotEditor:SubplotEditor|undefined,subplotNavigation:HTMLElement;
 let subplotSelection:any={subplot:null,element:null};let subplotCards:any[]=[];
 $: subplotActive=sectionKey==='plots'&&($page.url.searchParams.has('subplot')||$page.url.searchParams.has('impact')||$page.url.searchParams.has('work'));
 $: rootCard=chapter||ancestors[0]||card;
 $: navigatorItems=chapter?sceneList:children;
 $: navigatorLabel=chapter?'Chapter':section.name;
 $: selectedTitle=subplotActive?(subplotSelection.element?.title||subplotSelection.subplot?.title||'Plots'):(card?.title||section.name);
 function onSubplotSelection(value:any){const changed=(subplotSelection.subplot?.id||'')!==(value.subplot?.id||'')||(subplotSelection.element?.scene_id||'')!==(value.element?.scene_id||'')||(subplotSelection.turningPoint||'')!==(value.turningPoint||'');subplotSelection=value;if(changed&&mounted){mobile='main';void reload();}}
 async function validateTurningPoints(){
  if(running||suggesting)return;
  await subplotEditor?.openOverview();
  await tick();
  await reload();
  chatCollapsed=false;mobile='chat';
  const draft=composer;
  await run('card_chat',`Validate the current plot's turning points as a thoughtful story editor. Give feedback in this chat only; do not change or approve anything.
Start with a brief, candid assessment of whether these are real turning points and form a coherent arc. Then give concise numbered sharpening notes referencing TP1, TP2, etc. Evaluate:
- Is each point a concrete event or consequential decision that changes the situation, rather than a state, feeling, observation, or worldbuilding fact? Suggest a single-line rewrite where useful.
- Do the points connect through cause and effect, escalate stakes, and bridge the premise's start and end states? Identify gaps, repetition, and opportunities to merge points.
- Who acts, what do they decide, and what consequences follow? Does the arc deliver on the title and premise, including central characters or groups that are missing?
- Are there setups or world facts that could pay off as plot consequences? Distinguish established facts from optional new ideas; do not invent canon.
- Which explanatory details belong in reference cards instead of the turning-point line?
- Is there a workable POV for scenes, especially across long spans of time? Offer options only when useful.
Mention specific strengths worth keeping, flag typos briefly, and end with the most useful structural question or next step. If the arc is sound, say so without manufacturing problems. Keep the feedback practical and conversational.

Current plot snapshot:
${JSON.stringify({title:subplotSelection.subplot.title,premise:subplotSelection.subplot.premise,theme:subplotSelection.subplot.theme,start_state:subplotSelection.subplot.start_state,end_state:subplotSelection.subplot.end_state,turning_points:subplotSelection.subplot.turning_points.map((tp:any,i:number)=>({number:i+1,text:tp.text})),scenes:subplotSelection.subplot.elements.map((e:any)=>({title:e.title,purpose:e.purpose,summary:e.summary}))})}`);
  composer=draft;
 }
 let sceneDraftCards:any[]=[],draftCardEdits:Record<string,string>={};
 async function draftSceneInChat(){if(running||suggesting)return;await reload();chatCollapsed=false;mobile='chat';includeCardContext=true;onlyCurrentCard=false;await run('scene_draft','Draft this scene from its approved plan and story context. Return the complete scene prose only. I will discuss revisions here before preparing an acceptance card.');}
 async function prepareSceneDraft(m:any){await safely(async()=>{await subplotEditor?.flush();await api(`/elements/${subplotSelection.element.scene_id}/draft-card`,'POST',{message_id:m.id});await reload();notify('Scene draft card ready below the conversation');});}
 async function resolveSceneDraft(p:any,accept:boolean){await safely(async()=>{await subplotEditor?.flush();await api(`/subplot-proposals/${p.id}/${accept?'accept':'reject'}`,'POST',accept?{payload:{...p.payload,text:draftCardEdits[p.id]??p.payload.text}}:{});await subplotEditor?.refreshDraft();await reload();notify(accept?'Draft accepted into scene prose':'Draft dismissed');});}
 async function openSubplot(id:string){await flushEdits();mobile='main';await goto(`/n/${novelId}/plots?subplot=${id}`);}

 $: filteredScenes=sceneList.length>5?sceneList.filter(c=>c.title.toLowerCase().includes(sceneFilter.toLowerCase())):sceneList;
 /** A scene opens on the page. Any other card comes along to be read with the next request. */
 function enterDesk(){
  void safely(async()=>{
   await profileView?.flush();
   await flushEdits();
   const scene=card?.type==='scene'?card.id:card?.type==='beat'?card.parent_id:null;
   await goto(`/n/${novelId}/desk${scene?'?scene='+scene:card?'?card='+card.id:''}`);
  });
 }
 const enterNight=()=>void safely(async()=>{await profileView?.flush();await flushEdits();await goto(`/n/${novelId}/night`)});
 const enterBoard=()=>void safely(async()=>{await profileView?.flush();await flushEdits();await goto(`/n/${novelId}/board`)});
 const enterStack=()=>void safely(async()=>{await profileView?.flush();await flushEdits();await goto(`/n/${novelId}/stack`)});
 const enter={desk:enterDesk,night:enterNight,board:enterBoard,stack:enterStack};
 function enterTheatre(){
  void safely(async()=>{
   await profileView?.flush();
   await flushEdits();
   const scene=card?.type==='scene'?card.id:card?.type==='beat'?card.parent_id:null;
   await goto(`/n/${novelId}/theatre${scene?'?scene='+scene:''}`);
  });
 }
 async function flushEdits(){
  if(subplotActive)await subplotEditor?.flush();
  if(!card)return;
  if(card.type==='scene')await proseEditor?.flush();else if(card.type==='chapter')await planner?.flushProse();
  await mutations.flush(card.id);
  const pending=drafts[card.id];if(pending&&Object.keys(pending).length){const patch:any={};for(const [k,v] of Object.entries(pending)){if(k.startsWith('fields.')){patch.fields||={};patch.fields[k.slice(7)]=v;}else patch[k]=v;}await saveCard(patch);if(Object.keys(drafts[card.id]||{}).length)throw new Error('Save your edits before switching.');}
 }
 async function switchConversation(to:string){if(running||suggesting||to===conversationScope)return;await reload(to);}
 /** A chapter page offers its own chat and one for each scene. A scene or beat offers the chats it belongs to. */
 function choicesFor(detail:any){
  if(!chapter)return [];
  const at=detail.card,above=[...detail.ancestors,at].map((c:any)=>c.id);
  const scenes=at.type==='chapter'?sceneList:sceneList.filter((s:any)=>above.includes(s.id));
  return [...scenes.map((s:any)=>({scope:s.id,label:'Scene chat · '+s.title,scene:true})),{scope:chapter.id,label:'Chapter chat · '+chapter.title,scene:false}];
 }
 /** A scene opens its own chat, which is the one Write uses. A chapter opens whichever of its chats was answered last. */
 async function openingChat(choices:typeof chatChoices,on:string){
  const used:{scope:string;at:number}[]=await api(`/novels/${novelId}/chats?scopes=${choices.map(c=>c.scope).join(',')}`);
  const own=choices.find(c=>c.scene)?.scope;
  if(on!=='chapter'&&own&&(used.some(u=>u.scope===own)||!used.length))return own;
  return used[0]?.scope||chapter.id;
 }
 function chatPins(){
  return api(`/novels/${novelId}/pins?scope=${encodeURIComponent(conversationScope)}`);
 }
 function setChatPins(rows:any[],selected=''){
  const chatId=messages[0]?.chat_id;
  const key=chatId?`reef-pins-${novelId}-${chatId}`:'';
  if(key!==pinStorageKey){
   pinStorageKey=key;
   activePin='';showPins=false;
   try{
    const saved=key&&JSON.parse(localStorage.getItem(key)||'{}');
    activePin=saved?.activePin||'';showPins=!!saved?.showPins;
   }catch{}
  }
  pinned=rows.filter(p=>p.chat_id===chatId);
  if(selected){activePin=selected;showPins=true;}
  if(!pinned.some(p=>p.id===activePin))activePin=pinned[0]?.id||'';
  if(!pinned.length)showPins=false;
 }
 async function pinResponse(m:any){
  await safely(async()=>{
   const exists=pinned.some(p=>p.id===m.id);
   await api(`/novels/${novelId}/pins/${m.id}`,exists?'DELETE':'PUT');
   if(messages[0]?.chat_id!==m.chat_id)return;
   const rows=await chatPins();
   if(messages[0]?.chat_id===m.chat_id)setChatPins(rows,exists?'':m.id);
  });
 }
 function resizeWorkspaceChat(event:PointerEvent){resizingChat=true;const handle=event.currentTarget as HTMLElement;handle.setPointerCapture(event.pointerId);const move=(e:PointerEvent)=>{chatWidth=Math.max(300,Math.min(700,window.innerWidth-e.clientX));};const end=()=>{resizingChat=false;handle.removeEventListener('pointermove',move);handle.removeEventListener('lostpointercapture',end);localStorage.setItem('reef-chat-width',String(chatWidth));};handle.addEventListener('pointermove',move);handle.addEventListener('lostpointercapture',end);}
 async function destinationPreview(){
  const version=++reviewVersion,destination=reviewDestination,field=reviewField;reviewLoading=true;
  try{await flushEdits();const d=await api(`/cards/${destination}`);let before=d.card.body||'',rev=d.card.rev;
   if(field==='prose'){let data=await api(`/cards/${destination}/prose?offset=0&limit=200000`);before=data.text||'';rev=data.rev;while(data.next!=null){data=await api(`/cards/${destination}/prose?offset=${data.next}&limit=200000`);before+=data.text||'';}}
   if(version===reviewVersion){reviewBefore=before;reviewRev=rev;}
  }finally{if(version===reviewVersion)reviewLoading=false;}
 }
 async function reviewResponse(m:any){await safely(async()=>{reviewDestination=card?.type==='scene'?card.id:sceneList[0]?.id||'';reviewField='prose';reviewText=m.text;review={message:m};if(reviewDestination)await destinationPreview();mobile='main';await tick();document.querySelector('.review-editor')?.scrollIntoView({block:'start'});});}
 async function reviewProseSuggestion(s:any){await safely(async()=>{reviewDestination=s.target_card_id;reviewField='prose';reviewText=suggestionChange(s)?.text??s.preview??'';review={suggestion:s};await destinationPreview();if(suggestionChange(s)?.mode==='append')reviewText=reviewBefore+(reviewBefore?'\n\n':'')+reviewText;await tick();document.querySelector('.review-editor')?.scrollIntoView({block:'start'});mobile='main';detailsOpen=false;});}
 async function applyReview(){await safely(async()=>{await flushEdits();if(review.suggestion){await api(`/suggestions/${review.suggestion.id}/accept`,'POST',{edits:reviewText,replaceEdited:true,previewRev:reviewRev,force:true});}else if(reviewField==='prose'){await api(`/cards/${reviewDestination}/prose`,'PUT',{text:reviewText,baseRev:reviewRev,snapshot:true});}else{await api(`/cards/${reviewDestination}`,'PATCH',{body:reviewText,baseRev:reviewRev});}
  review=null;await reload();proseGeneration++;notify('Applied to scene');});}
 let proseGeneration=0;
 let chatThread:HTMLDivElement|undefined;
 let suggesting=false, suggestionInstruction='';
 async function startNewChat(){if(running||suggesting)return;await safely(async()=>{await api(`/novels/${novelId}/chats`,'POST',{scope:conversationScope||scope});composer='';attachmentDrafts[attachmentKey]=[];contextDrafts[attachmentKey]=[];suggestionInstruction='';await reload();notify('New chat started. Previous chat is in the archive.');});}
 function openChatArchive(){goto(`/n/${novelId}/archive`);}
 let includeCardContext=true;
 let onlyCurrentCard=false;
 let chatHeight=46;
 let chatResized=false;
 let chatExpanded=false;
 let resizingChat=false;
 function resizeChat(event:PointerEvent){
  if(event.button!==0)return;
  const handle=event.currentTarget as HTMLElement;
  const main=handle.closest('main')!;
  handle.setPointerCapture(event.pointerId);
  resizingChat=true;
  const move=(e:PointerEvent)=>{
   const bounds=main.getBoundingClientRect();
   chatHeight=Math.max(20,Math.min(70,(bounds.bottom-e.clientY)/bounds.height*100));
   chatResized=true;
  };
  const end=()=>{
   resizingChat=false;
   handle.removeEventListener('pointermove',move);
   handle.removeEventListener('lostpointercapture',end);
  };
  handle.addEventListener('pointermove',move);
  handle.addEventListener('lostpointercapture',end);
 }
 function resizeChatKey(event:KeyboardEvent){
  const values:Record<string,number>={ArrowUp:chatHeight+5,ArrowDown:chatHeight-5,Home:20,End:70};
  if(!(event.key in values))return;
  event.preventDefault();chatHeight=Math.max(20,Math.min(70,values[event.key]));chatResized=true;
 }
 let settings:any={};
 let contextDrafts:Record<string,Array<{id:string;title:string;type:string}>>={};
 $: if(!contextDrafts[attachmentKey])contextDrafts[attachmentKey]=[];
 let mobile='main', tab='suggestions', menu=false, toast='', error='', composer='', running=false, phase='', streamed='', source:EventSource, dialog:HTMLDialogElement, dialogKind='',title='',premise='',type='character',subtype='',newCardGroupId='',parentId:string|null=null, linkTarget='',linkLabel='',linkDirection='out',confirmText='',confirmAction:()=>Promise<void>, editSuggestion:any=null, editText='', loading=false;
 let stylePreview:StyleLayer[]=[],styleExclusions:string[]=[],saveLibrarySource=false;
 let descendantThreads:any[]=[];let failedTurn='';
 $: novelId=$page.params.novelId;
 $: sectionKey=$page.params.section||'premise';
 $: cardId=$page.params.cardId;
 $: section=sections.find(x=>x.key===sectionKey)||sections[0];
 // On a chapter page, a message in a scene's chat is about that scene.
 $: chatScene=card?.type==='chapter'?sceneList.find((s:any)=>s.id===conversationScope):null;
 $: scope=subplotActive?(subplotSelection.element?.scene_id||subplotSelection.turningPoint||subplotSelection.subplot?.id||'plots'):cardId||sectionKey;
 $: reading=$page.url.searchParams.get('read')==='1';
 $: routeKey=`${novelId}/${sectionKey}/${cardId}/${reading}/${$page.url.searchParams.get('subplot')||''}/${$page.url.searchParams.get('impact')||''}`;
 let searchQuery='', searchResults:any[]=[], searchBusy=false, searchError='', searchVersion=0;
 let searchTimer:ReturnType<typeof setTimeout>;
 $: scheduleSearch(searchQuery,novelId);
 function scheduleSearch(query:string,novel:string|undefined){
  clearTimeout(searchTimer);const version=++searchVersion;searchResults=[];searchError='';searchBusy=!!query.trim();
  if(!query.trim()||!novel){searchBusy=false;return;}
  searchTimer=setTimeout(async()=>{try{const results=await api(`/novels/${novel}/search?q=${encodeURIComponent(query)}`);if(version===searchVersion)searchResults=results;}catch(e:any){if(version===searchVersion)searchError=e.message;}finally{if(version===searchVersion)searchBusy=false;}},200);
 }
 let loadVersion=0;let loadedRoute='';let openedNovel='';let activeTurnScope='';
 function stopTurn(){source?.close();running=false;streamed='';phase='';activeTurnScope='';}
 $: if(mounted&&routeKey!==loadedRoute){loadedRoute=routeKey;trackView(loadRoute());}
 function notify(text:string){toast=text;setTimeout(()=>{if(toast===text)toast='';},2400);}
 async function safely(fn:()=>Promise<any>){try{error='';return await fn();}catch(e:any){error=e.message;notify(e.message);}}
 const sectionOf=(t:string)=>sections.find(s=>s.types.includes(t))?.key||'chapters';
 let profileView:ProfileView;
 function openCard(c:any){void safely(async()=>{await profileView?.flush();await flushEdits();if(conversationScope){composerDrafts[conversationScope]=composer;chatPositions[conversationScope]=chatThread?.scrollTop||0;}mobile='main';await goto(`/n/${novelId}/${sectionOf(c.type)}/${c.id}`);});}
 function openSection(key:string){void safely(async()=>{await profileView?.flush();await flushEdits();mobile='main';await goto(`/n/${novelId}/${key}`);});}
 async function reload(chat=''){await loadRoute(chat);}
 async function loadRoute(chat=''){const version=++loadVersion;const key=routeKey;if(!subplotActive)subplotSelection={subplot:null,element:null};if(running&&activeTurnScope!==`${novelId}/${conversationScope}`)stopTurn();loading=true;try{
  novels=await api('/novels');settings=await api('/settings');
  if(!novelId){novel=null;card=null;if(novels.length){const last=[...novels].sort((a,b)=>(b.last_opened_at||0)-(a.last_opened_at||0))[0];await goto(`/n/${last.id}/chapters`);}return;}
  if(openedNovel!==novelId){openedNovel=novelId;await api(`/novels/${novelId}/open`,'POST');}
  const detail=cardId?await api(`/cards/${cardId}`):null;if(detail?.card.type==='plot'){const plot=await api(`/novels/${novelId}/subplots`,'POST',{plot_id:detail.card.id});await goto(`/n/${novelId}/plots?subplot=${plot.id}`,{replaceState:true});return;}if(key!==routeKey||version!==loadVersion)return;
  chapter=detail?.card.type==='chapter'?detail.card:detail?.ancestors.find((a:any)=>a.type==='chapter')||null;
  sceneList=chapter?(detail?.card.type==='chapter'?detail.children:(await api(`/cards/${chapter.id}`)).children).filter((c:any)=>c.type==='scene'):[];
  const nextBeats=chapter?(await api('/chapters/'+chapter.id+'/plan')).beats:[];
  if(key!==routeKey||version!==loadVersion)return;
  chapterBeats=nextBeats;
  const choices=detail?choicesFor(detail):[],offers=(to:string)=>choices.some(c=>c.scope===to);
  const nextConversation=!choices.length?scope:offers(chat)?chat:chatsFor===routeKey&&offers(conversationScope)?conversationScope:await openingChat(choices,detail.card.type);
  if(key!==routeKey||version!==loadVersion)return;
  chatChoices=choices;chatsFor=key;
  if(running&&activeTurnScope!==`${novelId}/${nextConversation}`)stopTurn();
  const changedConversation=conversationScope!==nextConversation;
  if(changedConversation&&conversationScope){composerDrafts[conversationScope]=composer;chatPositions[conversationScope]=chatThread?.scrollTop||0;}
  conversationScope=nextConversation;if(changedConversation)composer=composerDrafts[conversationScope]||'';
  const results=await Promise.all([api(`/novels/${novelId}/overview`),api(`/novels/${novelId}/cards?section=${sectionKey==='flags'?'chapters':sectionKey}`),api(`/novels/${novelId}/messages?scope=${conversationScope}`),api(`/novels/${novelId}/suggestions?${cardId?'cardId='+cardId:'scope='+scope}&status=pending`),chatPins(),detail?.card?.type==='rule'?api(`/novels/${novelId}/rule-worlds`):[]]);
  if(key!==routeKey||version!==loadVersion)return;novel=novels.find(n=>n.id===novelId);ready=true;[overview,cards,messages,suggestions]=results;setChatPins(results[4]);ruleWorlds=results[5];sceneDraftCards=subplotSelection.element&&subplotActive?(await api(`/novels/${novelId}/subplot-work`)).proposals.filter((p:any)=>p.kind==='prose'&&p.target_id===subplotSelection.element.scene_id&&p.payload.message_id):[];const lastAssistant=[...messages].reverse().find(m=>m.role==='assistant'&&m.turn_id);failedTurn=lastAssistant?.retry_structure?lastAssistant.turn_id:'';card=null;children=[];ancestors=[];links=[];versions=[];
  if(cardId){if(key!==routeKey||version!==loadVersion)return;card=detail.card;children=detail.children;ancestors=detail.ancestors;[links,versions]=await Promise.all([api(`/cards/${cardId}/links`),api(`/cards/${cardId}/versions`)]);if(reading){const result=await api(`/cards/${cardId}/read`);reader=Array.isArray(result)?result:result.scenes;readNext=result.next??null;}}
  if(card?.type==='chapter'){const descendants:any[]=[...children];for(const child of children){const d=await api(`/cards/${child.id}`);descendants.push(...d.children);}const descendantLinks=await Promise.all(descendants.map(c=>api(`/cards/${c.id}/links`)));descendantThreads=descendantLinks.flatMap((ls,i)=>ls.filter((l:any)=>threadLabels.includes(l.label)).map((l:any)=>({...l,inTitle:descendants[i].title})));}else descendantThreads=[];
  if(sectionKey==='flags'){const flags=await api(`/novels/${novelId}/suggestions?status=pending`);suggestions=flags.filter((s:any)=>s.action==='flag_issue');cards=(await Promise.all([...new Set(suggestions.map(s=>s.target_card_id).filter(Boolean))].map(id=>api(`/cards/${id}`).catch(()=>null)))).filter(Boolean).map(d=>d.card);}
  if(sectionKey==='plots')subplotCards=await api(`/novels/${novelId}/subplots`);else subplotCards=[];
  if(sectionKey==='styles')cards=cards.slice().sort((a,b)=>Number(b.subtype==='book')-Number(a.subtype==='book')||a.title.localeCompare(b.title));
  await refreshStylePreview();
  await tick();
  if(key===routeKey&&chatThread)chatThread.scrollTop=chatPositions[conversationScope]??chatThread.scrollHeight;document.querySelector('.scene-nav[aria-current="page"]')?.scrollIntoView({block:'nearest'});
 }catch(e:any){error=e.message;}finally{loading=false;}}
 onMount(()=>{mounted=true;chatWidth=Math.max(300,Math.min(700,Number(localStorage.getItem('reef-chat-width'))||420));return()=>{clearTimeout(pendingToggle);source?.close();};});
 function show(kind:string){dialogKind=kind;error='';dialog.showModal();}
 function createDialog(t=section.types[0],parent:string|null=null){type=t;parentId=parent;title='';premise='';newCardGroupId='';subtype=t==='style'?'preset':'';show('card');}
 async function create(){await safely(async()=>{if(dialogKind==='novel'){const result=await api('/novels','POST',{title:title||'Untitled novel',premise});dialog.close();await goto(`/n/${result.novel?.id||result.id}/premise`);}else{const body=['character','group'].includes(type)?premise.trim():'';const result=await api(`/novels/${novelId}/cards`,'POST',{type,title:title||`Untitled ${type}`,subtype,body,parentId});const created=result.card||result;if(['character','group'].includes(type)&&newCardGroupId&&created?.id){await api('/links','POST',{fromId:created.id,toId:newCardGroupId,label:MEMBERSHIP_LABEL});}dialog.close();openCard(created);}notify('Created');});}
 let inlinePanels:Record<string,InlineSuggest>={};
 function suggestShortcut(event:KeyboardEvent,field:string){if(event.altKey&&event.key==='/'){event.preventDefault();void inlinePanels[field]?.toggle();}}
 async function refreshInline(){const id=card?.id;if(!id)return;const rows=await api('/novels/'+novelId+'/suggestions?cardId='+id+'&status=pending');if(card?.id===id)suggestions=rows;}
 async function applyFieldChange(result:any){const next=result.card;if(!next||next.id!==card?.id)return;card=next;const id=next.id;const rows=await api('/cards/'+id+'/versions');if(card?.id===id)versions=rows;if(result.suggestion?.origin==='inline')notify('Updated '+result.suggestion.payload.heading+(result.suggestion.payload.kind==='breaks'?' · now breaks from '+result.suggestion.payload.group_title:''));}
 $: inlineSuggestions=suggestions.filter(s=>s.origin==='inline');
 $: chatSuggestions=suggestions.filter(s=>s.origin!=='inline');
 async function saveCard(patch:any){if(!card)return;const id=card.id;await safely(async()=>{const result=await mutations.save(id,patch);drafts={...drafts,[id]:clearSavedDrafts(drafts[id],patch)};if(card?.id===id){card=result.card||result;versions=await api(`/cards/${id}/versions`);}notify('Saved');if(['character','group','setting','object','secret'].includes(card?.type)&&patch.body!==undefined){const rows=await api(`/cards/${id}/impact`);if(rows.length)notify('Saved · review affected passages in Appears in');}});}
 async function move(c:any,d:number){await safely(async()=>{if(c.type==='chapter'){
   const target=numbered[numberOf(c.id)-1+d];
   if(!numberOf(c.id)||!target)return;
   await api('/chapters/'+c.id+'/reorder','POST',{target:target.id});
  }else await api(`/cards/${c.id}/move`,'POST',{direction:d});await reload();});}
 function confirm(text:string,action:()=>Promise<void>){confirmText=text;confirmAction=action;show('confirm');}
 async function removeCard(){if(card.type==='style'&&card.subtype==='book')return;const usages=card.type==='style'?await api(`/style/${card.id}/usage`):[];confirm(`Delete “${card.title}”${children.length?` and its ${children.length} children`:''}${usages.length?` (used by ${usages.length} chapters or scenes; they will inherit again)`:''}? Deleted cards cannot be recovered.${['chapter','scene'].includes(card.type)?' Beats placed on the lane grid or linked to a turning point are kept as loose beats.':''} Chats will remain in the chat archive.`,async()=>{await api(`/cards/${card.id}`,'DELETE');await goto(`/n/${novelId}/${sectionKey}`);notify('Deleted');});}
 async function resolveSuggestion(s:any,accept:boolean,force=false,edits?:string,fix?:string){await safely(async()=>{try{await api(`/suggestions/${s.id}/${accept?'accept':'reject'}`,'POST',accept?{force,fix,...(edits!==undefined?{edits}:{})}:{});await reload();notify(accept?'Suggestion accepted':'Dismissed');}catch(e:any){if(e.status===409&&accept){s.status='stale';suggestions=[...suggestions];notify('This card changed since the suggestion was made');}else throw e;}});}
 async function run(flow:string,text?:string){if(running||suggesting)return;phase='Preparing context…';await safely(async()=>{await profileView?.flush();if(card){await mutations.flush(card.id);if(card.type==='scene')await proseEditor?.flush();else if(card.type==='chapter')await planner?.flushProse();const pending=drafts[card.id];if(pending&&Object.keys(pending).length){const patch:any={};for(const [k,v] of Object.entries(pending)){if(k.startsWith('fields.')){patch.fields||={};patch.fields[k.slice(7)]=v;}else patch[k]=v;}await saveCard(patch);if(drafts[card.id]&&Object.keys(drafts[card.id]).length)throw new Error('Save your edits before sending.');}}// Work on the whole chapter belongs in the chapter's chat.
 const about=chatScene&&['card_chat','brainstorm','ask'].includes(flow)?chatScene.id:scope;if(chatScene&&about===scope)await reload(scope);const result=await api(`/novels/${novelId}/turns`,'POST',{scope:about,conversationScope:conversationScope||scope,flow,text,contextCardIds:(contextDrafts[attachmentKey]||[]).map(card=>card.id),attachments:pendingAttachments.map(({name,data})=>({name,data})),includeCardContext,onlyCurrentCard:onlyCurrentCard&&!!card,styleExclusions});styleExclusions=[];failedTurn='';composer='';running=true;activeTurnScope=`${novelId}/${conversationScope}`;phase='Writing…';streamed='';if(text)messages=[...messages,{role:'user',text,attachments:JSON.stringify(pendingAttachments)}];attachmentDrafts={...attachmentDrafts,[attachmentKey]:[]};contextDrafts={...contextDrafts,[attachmentKey]:[]};source?.close();source=new EventSource(`/api/turns/${result.turnId}/stream`);
 const decode=(event:MessageEvent)=>{try{return JSON.parse(event.data);}catch{return event.data;}};
 source.addEventListener('context',(e)=>{const value=decode(e as MessageEvent);const items=Array.isArray(value)?value:value.manifest||[];
 if(items[0]?.historyWarning)notify(items[0].historyWarning);
 });
 source.addEventListener('text',(e)=>{const v=decode(e as MessageEvent);streamed+=typeof v==='string'?v:v.delta||v.text||'';});
 source.addEventListener('phase',(e)=>{const v=decode(e as MessageEvent);const p=typeof v==='string'?v:v.phase;phase=p==='structuring'?'Structuring into cards…':p;});
 source.addEventListener('progress',(e)=>{const v=decode(e as MessageEvent);phase=v.message||`Checking ${v.current||v.completed} of ${v.total} passages…`;});
 source.addEventListener('suggestions',(e)=>{const v=decode(e as MessageEvent);const count=Array.isArray(v)?v.length:(v.suggestions?.length||v.count||0);phase=`${count} suggestions ready for review`;notify(`${count} suggestions in Details`);});
 source.addEventListener('done',(e)=>{const value=decode(e as MessageEvent);source.close();running=false;reload().then(()=>{if(value?.error){failedTurn=result.turnId;error=value.error;notify(error);}});});
 source.addEventListener('error',(e:any)=>{const v=e.data?decode(e):null;source.close();running=false;error=typeof v==='string'?v:v?.message||v?.error||'The connection ended. Try again.';notify(error);void reload();});});}
 async function suggestCards(){if(suggesting||running)return;const requestedNovel=novelId,requestedScope=conversationScope||scope;suggesting=true;await safely(async()=>{const result=await api(`/novels/${requestedNovel}/suggestions/generate`,'POST',{scope:requestedScope,instruction:suggestionInstruction});if(novelId===requestedNovel&&conversationScope===requestedScope){await reload();tab='suggestions';detailsOpen=true;}notify(result.suggestions.length?`${result.suggestions.length} suggestions ready in Details`:'No new card suggestions from this conversation.');});suggesting=false;}
 async function send(){if(composer.trim()||pendingAttachments.length||contextDrafts[attachmentKey]?.length)await run(sectionKey==='flags'?'ask':card||subplotActive?'card_chat':'capture',composer.trim()||(pendingAttachments.length?'Please review the attached files.':'Please review the selected context cards.'));}
 function openSettings(){goto(`/settings?returnTo=${encodeURIComponent($page.url.pathname+$page.url.search)}`);}
 let linkQuery='',linkMode:'card'|'character'|'thread'='card';
 const threadLabels=['opens','advances','resolves','explores'];
 $: linkChoices=allCards.filter(c=>c.id!==card?.id &&
  (linkMode!=='character'||c.type==='character') &&
  (linkMode!=='thread'||['plot','question','secret','theme','arc'].includes(c.type)) &&
  [c.title,c.type,...(c.aliases||[])].join(' ').toLowerCase().includes(linkQuery.trim().toLowerCase()));
 function linkDialog(){return chooseLink('card');}
 function chooseLink(mode:typeof linkMode){
  return safely(async()=>{
   const id=card.id;
   const choices=await api(`/novels/${novelId}/cards`);
   if(card?.id!==id)return;
   allCards=choices;linkMode=mode;linkTarget='';linkQuery='';linkDirection='out';
   linkLabel=mode==='character'?'features':mode==='thread'?'advances':'';
   show('link');
  });
 }
 async function addLink(){await safely(async()=>{await flushEdits();await api('/links','POST',{fromId:linkDirection==='out'?card.id:linkTarget,toId:linkDirection==='out'?linkTarget:card.id,label:linkLabel});dialog.close();await reload();notify('Link added');});}
 async function loadReadMore(){if(readNext==null||loading)return;loading=true;try{const d=await api(`/cards/${cardId}/read?cursor=${encodeURIComponent(readNext)}&offset=${encodeURIComponent(readNext)}`);const appended=[...reader];for(const piece of d.scenes){const last=appended[appended.length-1];if(piece.continued&&last?.sceneId===piece.sceneId)appended[appended.length-1]={...last,prose:last.prose+piece.prose};else appended.push(piece);}reader=appended;readNext=d.next??null;}catch(e:any){error=e.message;}finally{loading=false;}}
 $: if(readerSentinel){observer?.disconnect();observer=new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting))loadReadMore();});observer.observe(readerSentinel);}
 async function downloadManuscript(format:string){
  if(exporting)return;exporting=true;
  await safely(async()=>{
   const id=novelId;
   if(card?.type==='scene')await proseEditor?.flush();
   const draft=drafts[card?.id];
   if(card&&draft&&Object.keys(draft).length){
    const patch:any={};for(const [key,value] of Object.entries(draft)){if(key.startsWith('fields.')){patch.fields ||= {};patch.fields[key.slice(7)]=value;}else patch[key]=value;}
    const result=await mutations.save(card.id,patch);drafts={...drafts,[card.id]:clearSavedDrafts(draft,patch)};card=result.card||result;
   }
   const response=await fetch(`/api/novels/${id}/export?format=${format}${format==='pdf'?'&pageSize='+encodeURIComponent(pdfPageSize):''}`);
   if(!response.ok){const data=await response.json().catch(()=>({}));throw new Error(data.error||'Export failed. Try again.');}
   const blob=await response.blob();const url=URL.createObjectURL(blob);const link=document.createElement('a');
   const encoded=response.headers.get('content-disposition')?.match(/filename\*=UTF-8''([^;]+)/)?.[1];
   link.href=url;link.download=encoded?decodeURIComponent(encoded):`manuscript.${format}`;document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
   dialog.close();notify('Manuscript exported');
  });exporting=false;
 }

 async function openLibrary(save=false){await mutations.flush(card.id);const pending=drafts[card.id];if(pending&&Object.keys(pending).length){const patch:any={};for(const [k,v] of Object.entries(pending)){if(k.startsWith('fields.')){patch.fields||={};patch.fields[k.slice(7)]=v;}else patch[k]=v;}await saveCard(patch);if(Object.keys(drafts[card.id]||{}).length)return;}saveLibrarySource=save;show('library');}
 async function refreshStylePreview(){stylePreview=await api(`/novels/${novelId}/style/resolve?scope=${encodeURIComponent(chatScene?.id||scope)}&onlyCurrentCard=${includeCardContext&&onlyCurrentCard&&card?'1':'0'}`);styleExclusions=[];}
 const chips=(c:any):[string,string][]=>c.type==='premise'?[['Expand to a paragraph','expand']]:c.type==='outline'?[['Expand this','expand']]:c.type==='character'?[['Flesh out backstory','flesh'],['Want vs. need','wantneed']]:c.type==='arc'?[['Map the turning points','flesh']]:c.type==='plot'?[['Add complications','flesh']]:[['Flesh out','flesh']];
</script>

<svelte:window on:pointerdown={dismissRailMenus} on:keydown={escapeRailMenus}/>
<svelte:head><title>{novel?.title?novel.title+' · Reefnote':'Reefnote'}</title></svelte:head>
{#if !novelId}
 <main class="library"><h1>Reefnote</h1><p class="note">A place for your story to take shape.</p><button class="btn" on:click={()=>{title='Untitled novel';premise='';show('novel');}}>Start a new novel</button>{#if error}<p role="alert">{error}</p>{/if}</main>
{:else}
<div class="app" class:workspace class:details-open={detailsOpen} class:nav-collapsed={navCollapsed} class:chat-collapsed={chatCollapsed} class:main-collapsed={mainCollapsed} data-mob={mobile} style:--chat-width={`${chatWidth}px`}>
 <aside class="rail" aria-label="Story contents">
 <div class="book">
  <button class="switch" aria-label={`Switch novel: ${novel?.title||'Opening'}`} aria-haspopup="true" aria-expanded={menu} bind:this={bookTrigger} on:click={()=>menu=!menu}><h1 title={novel?.title}>{novel?.title||'Opening…'}</h1><span class="caret"><NavIcon name="chevron" size={14}/></span></button>
  {#if novel?.tagline&&novel.tagline!=='a novel in progress'}<p>{novel.tagline}</p>{/if}
  {#if menu}<div class="menu">{#each tabs as key}<button disabled={running||suggesting} on:click={enter[key]}>{places[key].name}</button>{/each}<button disabled={running||suggesting} on:click={enterTheatre}>Director’s Theatre</button><hr/>{#each novels as n}<button class:cur={n.id===novelId} on:click={()=>{menu=false;api(`/novels/${n.id}/open`,'POST');goto(`/n/${n.id}/chapters`);mobile='main';}}>{n.title}<small>{n.id===novelId?'open now':n.tagline}</small></button>{/each}<hr/><button class="add" on:click={()=>{menu=false;title='Untitled novel';premise='';show('novel');}}>+ New novel</button><button class="add" on:click={()=>{menu=false;title=novel.title;premise=novel.tagline;show('editNovel');}}>Edit novel</button></div>{/if}
 </div>
 <div class="workspace-navigation">
 {#if card||subplotActive}
  <div class="rail-section-nav">
   <button class="back-to-section" on:click={()=>openSection(sectionKey)}><NavIcon name="back" size={14}/><span>All {section.name.toLowerCase()}</span></button>
   <button class="rail-sections-toggle" aria-label="Book sections" aria-expanded={bookNavigation} bind:this={sectionTrigger} on:click={()=>bookNavigation=!bookNavigation}><NavIcon name="sections" size={14}/><span>Sections</span></button>
   {#if bookNavigation}<nav class="section-menu" aria-label="Book sections"><div class="toc-h">Book sections</div>{#each sections as s}<button class="step" class:on={sectionKey===s.key} aria-current={sectionKey===s.key?'page':undefined} on:click={()=>{bookNavigation=false;openSection(s.key);}}><span>{s.name}</span>{#if sectionKey===s.key}<NavIcon name="check" size={14}/>{/if}</button>{/each}{#each tabs as key}<div class="place-row"><button class="step lane-entry" disabled={running||suggesting} on:click={enter[key]}>{places[key].name}</button><HelpTip info term={places[key].name} text={places[key].about}/></div>{/each}<button class="step lane-entry" disabled={running||suggesting} on:click={enterTheatre}>Director’s Theatre</button><button class="step lane-entry" on:click={()=>{bookNavigation=false;void goto(`/n/${novelId}/lanes`);}}>Lane grid</button></nav>{/if}
  </div>
 {/if}
 {#if subplotActive}<div class="subplot-navigation-host" bind:this={subplotNavigation}></div>
 {:else if card}<div class="rail-card-picker"><label for="card-switch">{navigatorLabel}</label><div class="rail-select"><select id="card-switch" aria-label={chapter?'Chapter':'Switch card'} value={rootCard?.id||''} on:change={(e)=>openCard(cards.find(c=>c.id===e.currentTarget.value)||{id:e.currentTarget.value,type:rootCard.type})}>{#each cards as c}<option value={c.id}>{numberOf(c.id)?numberOf(c.id)+'. ':''}{c.title}</option>{/each}</select><NavIcon name="chevron" size={14}/></div>
 <div class="rail-view-buttons"><button aria-label={chapter?'Chapter overview':'Overview'} aria-current={card.id===rootCard?.id&&!reading?'page':undefined} class:active={card.id===rootCard?.id&&!reading} on:click={()=>openCard(rootCard)}><NavIcon name="overview"/>Overview</button>{#if chapter}<button aria-label="Read chapter" class:active={reading} aria-current={reading?'page':undefined} disabled={!sceneList.length} on:click={()=>goto(`/n/${novelId}/chapters/${chapter.id}?read=1`)}><NavIcon name="read"/>Read</button>{/if}</div></div>
 {#if chapter}<div class="rail-scene-heading"><h2>Scenes <span>{sceneList.length}</span></h2><button class="rail-add" aria-label="Add scene" title="Add scene" on:click={()=>createDialog('scene',chapter.id)}><NavIcon name="add"/></button></div>{#if sceneList.length>5}<input type="search" aria-label="Filter scenes" placeholder="Find a scene…" bind:value={sceneFilter}/>{/if}{/if}
 <nav class="scene-list" aria-label={chapter?'Chapter scenes':'Card contents'}>{#each (chapter?filteredScenes:navigatorItems) as child,i}<div class="scene-nav-row" class:selected={cardId===child.id}><button class="scene-nav" aria-current={cardId===child.id?'page':undefined} on:click={()=>openCard(child)}><span>{i+1}.</span><span>{child.title}</span>{#if child.pendingCount}<span class="count">{child.pendingCount}</span>{/if}</button>{#if chapter}<div class="scene-reorder"><button aria-label={'Move '+child.title+' up'} disabled={i===0} on:click={()=>move(child,-1)}>↑</button><button aria-label={'Move '+child.title+' down'} disabled={i===sceneList.length-1} on:click={()=>move(child,1)}>↓</button></div>{/if}</div>{/each}
 {#if chapter}
  <details class="chapter-rail"><summary>Beats · {chapterBeats.length}</summary>
   {#each chapterBeats as beat}
    <button class="scene-nav" on:click={()=>openCard(beat.parent_id?{id:beat.parent_id,type:'scene'}:chapter)}><span>{beat.lane||'Beat'} · {beat.title}</span></button>
   {/each}
  </details>
  <button class="step rail-card-tool" on:click={()=>{tab='history';detailsOpen=true;mobile='side';}}><NavIcon name="history"/>Review & history</button>
 {/if}
 {#if !chapter}{#each [['links','Links/relationships'],['history','History'],...(['character','style'].includes(card.type)?[['style','Voice & style']]:[])] as [tool,label]}<button class="step rail-card-tool" on:click={()=>{tab=tool;detailsOpen=true;mobile='side';}}><NavIcon name={tool==='history'?'history':tool==='style'?'read':'sections'}/>{label}</button>{/each}{/if}</nav>
 {#if chapter&&!sceneList.length}<p class="rail-empty-note">No scenes yet. Use + to add your first scene.</p>{:else if card.type==='setting'}<button class="chip" on:click={()=>createDialog('setting',card.id)}>+ Add location</button>{/if}
 {:else}<nav class="path" aria-label="Book sections"><div class="toc-h">{places.bible.name} <HelpTip info term={places.bible.name} text={places.bible.about}/></div>{#each sections as s}{@const count=overview.sections?.find((x:any)=>x.key===s.key)}<button class="step" class:on={sectionKey===s.key} on:click={()=>openSection(s.key)}><span class="txt"><span class="nm">{s.name}</span><span class="lead"></span><span class="pg">{ready?(count?.count||0):''}</span></span>{#if count?.pending}<span class="count">{count.pending}</span>{/if}</button>{/each}<div class="toc-h lane-heading">Views</div>{#each tabs as key}<div class="place-row"><button class="step lane-entry" disabled={running||suggesting} on:click={enter[key]}>{places[key].name}</button><HelpTip info term={places[key].name} text={places[key].about}/></div>{/each}<button class="step lane-entry" disabled={running||suggesting} on:click={enterTheatre}>Director’s Theatre</button><button class="step lane-entry" on:click={()=>void goto(`/n/${novelId}/lanes`)}><span class="txt"><span class="nm">Lane grid</span><span class="lead"></span><span class="pg"></span></span></button></nav>{/if}
 </div>
 <div class="railfoot">
  <button class="flags" class:has-issues={ready&&overview.flagsPending} on:click={()=>openSection('flags')}><span class="continuity-icon"><NavIcon name="check"/></span><span class="continuity-copy"><b>Continuity check</b><span>{!ready?'Checking…':overview.flagsPending?`${overview.flagsPending} ${overview.flagsPending===1?'issue':'issues'} to review`:'All clear'}</span></span>{#if ready&&overview.flagsPending}<span class="count">{overview.flagsPending}</span>{/if}</button>
  <nav class="rail-links" aria-label="Book tools">
   <button aria-label="Chat archive" on:click={openChatArchive}><NavIcon name="archive" size={14}/><span>Chats</span></button>
   <button class="export-manuscript" on:click={()=>show('export')}><NavIcon name="export" size={14}/><span>Export</span></button>
   <div class="rail-options"><button aria-label="Book options" title="Book options" aria-expanded={railOptions} bind:this={optionsTrigger} on:click={()=>railOptions=!railOptions}><NavIcon name="settings" size={16}/></button>{#if railOptions}<div class="rail-options-menu"><button on:click={()=>{railOptions=false;openSettings();}}><NavIcon name="settings"/>Settings</button><button on:click={()=>{railOptions=false;setMode($mode==='dark'?'light':'dark');}}><NavIcon name="theme"/>Light / dark</button></div>{/if}</div>
  </nav>
 </div></aside>
 <main class="main">{#if workspace}<div class="workspace-toolbar"><button class="chip toggle" aria-pressed={!navCollapsed} on:click={()=>navCollapsed=!navCollapsed}>Contents</button><button class="chip toggle" aria-pressed={!mainCollapsed} title="Double-click to show only Main area" on:click={(event)=>clickPane(event,'main')}>Main area</button><button class="chip toggle" aria-pressed={!chatCollapsed} title="Double-click to show only Chat" on:click={(event)=>clickPane(event,'chat')}>Chat</button><span class="tb-sep" aria-hidden="true"></span>{#if subplotActive}<button class="chip" disabled={subplotSelection.busy} on:click={()=>safely(()=>subplotEditor?.showWork()||Promise.resolve())}>Review & history</button>{/if}{#each (card?['suggestions','links','history','style']:['suggestions']) as tool}<button class="chip toggle" aria-pressed={detailsOpen&&tab===tool} on:click={()=>{detailsOpen=!(detailsOpen&&tab===tool);tab=tool;mobile=detailsOpen?'side':'main';}}>{tool==='suggestions'?`Suggestions · ${suggestions.length}`:tool==='links'?'Links/relationships':tool[0].toUpperCase()+tool.slice(1)}</button>{/each}</div>{/if}<div class="editor-pane"><div class="card-search" role="search"><input type="search" aria-label="Search all cards" placeholder="Search all cards…" bind:value={searchQuery} on:keydown={(e)=>{if(e.key==='Escape')searchQuery='';}}/>{#if searchQuery}<button class="chip" on:click={()=>searchQuery=''}>Clear</button>{/if}</div>{#if ready&&!settings.modelWrite}<div class="banner">Add an AI provider in <button class="plain" on:click={openSettings}>Settings</button> to use the co-writer.</div>{/if}
 {#if subplotActive}<header class="head"><div class="crumbs"><button on:click={()=>openSection('plots')}>← All plots</button>{#if subplotSelection.element}<span>/</span><button on:click={()=>safely(()=>subplotEditor?.openOverview()||Promise.resolve())}>{subplotSelection.subplot?.title}</button>{/if}</div><input class="titlein" aria-label="Card title" title={selectedTitle} value={selectedTitle} disabled={subplotSelection.busy} on:change={(ev)=>{const value=ev.currentTarget.value;void safely(()=>subplotEditor?.rename(value)||Promise.resolve());}}/></header>{:else}<header class="head">{#if card}<div class="crumbs"><button on:click={()=>openSection(sectionKey)}>← All {section.name.toLowerCase()}</button>{#each ancestors as a}<span>/</span><button on:click={()=>openCard(a)}>{numberOf(a.id)?'Chapter '+numberOf(a.id)+' · ':''}{a.title}</button>{/each}{#if card.type==='chapter'&&numberOf(card.id)}<span>/</span><span>Chapter {numberOf(card.id)}</span>{/if}{#if chapter}<span>/</span><button on:click={()=>safely(async()=>{await flushEdits();await goto('/n/'+novelId+'/lanes');})}>Lane grid</button>{/if}</div><div class="kindpill">{numberOf(card.id)?'Chapter '+numberOf(card.id):card.type}{card.subtype?', '+card.subtype:''}</div><input class="titlein" aria-label="Card title" value={fieldValue('title')} on:input={(e)=>editField('title',e.currentTarget.value)} on:blur={(e)=>{if(e.currentTarget.value!==card.title)saveCard({title:e.currentTarget.value});}}/><div class="toolbar"><button class="chip" disabled={running||suggesting} on:click={enterDesk}>Open in {places.desk.name}</button><button class="chip" on:click={()=>{subtype=card.subtype;premise=(card.aliases||[]).join(', ');show('metadata');}}>Type & aliases</button>{#if !(card.type==='style'&&card.subtype==='book')}<button class="chip danger" on:click={()=>safely(removeCard)}>Delete card</button>{/if}</div>{:else}<div class="crumbs">{sectionKey==='flags'?'Continuity':'Your story'}</div><h2>{sectionKey==='flags'?'Story issues':section.name}</h2><div class="sub">{sectionKey==='flags'?'Review loose ends and keep your story consistent.':section.desc}</div>{/if}</header>{/if}
 <div class="scroll" aria-busy={!ready}>{#if error}<p role="alert" class="banner">{error}</p>{/if}{#if !ready&&!error}<p class="empty" role="status">Opening your novel…</p>{:else}
 {#if subplotActive}<SubplotEditor bind:this={subplotEditor} navigationTarget={subplotNavigation} onSelection={onSubplotSelection} onValidateTurningPoints={validateTurningPoints} onDraftScene={draftSceneInChat} chatBusy={running||suggesting}/>{:else}
 {#if review}<section class="review-editor"><h2>Review before applying</h2><p>Replace text in the selected scene. The previous version stays in History.</p><label for="review-destination">Destination scene</label><select id="review-destination" bind:value={reviewDestination} disabled={!!review.suggestion} on:change={()=>safely(destinationPreview)}><SceneOptions scenes={sceneList} novel={novelId}/></select><label for="review-field">Field</label><select id="review-field" bind:value={reviewField} disabled={!!review.suggestion} on:change={()=>safely(destinationPreview)}><option value="prose">Prose</option><option value="body">Scene plan</option></select><div class="review-columns"><div><h3>Current text</h3><pre>{reviewBefore||'Empty'}</pre></div><div><ExpandableEditor label="Proposed scene text"><h3 slot="label" class="editor-label">Proposed text · editable</h3><textarea aria-label="Proposed scene text" bind:value={reviewText}></textarea></ExpandableEditor></div></div><div class="actions"><button class="btn" disabled={!reviewDestination||reviewLoading} on:click={applyReview}>Accept replacement</button>{#if review.suggestion}<button class="chip" on:click={async()=>{await resolveSuggestion(review.suggestion,false);review=null;}}>Dismiss suggestion</button>{/if}<button class="chip" on:click={()=>review=null}>Cancel</button></div></section>{/if}
 {#if searchQuery.trim()}
 <section aria-label="Search results"><h2>Search results</h2><p class="note" role="status">{searchBusy?'Searching…':searchError?searchError:`${searchResults.length} ${searchResults.length===1?'card':'cards'} found across this novel`}</p><div class="grid">{#each searchResults as result}<button class="card" on:click={()=>{searchQuery='';openCard(result);}}><span class="kind">{result.type}{result.subtype?' · '+result.subtype:''}</span><span class="ttl">{result.title}</span><div class="snip">{result.snippet}</div></button>{/each}</div>{#if !searchBusy&&!searchError&&!searchResults.length}<p>No cards contain “{searchQuery.trim()}”.</p>{/if}</section>
 {:else if card && reading}<div class="actions"><button class="chip" on:click={()=>goto($page.url.pathname)}>← Chapter overview</button></div><article class="reading">{#each reader as scene}<section class="reader-scene"><h3>{scene.title}<button on:click={()=>openCard({id:scene.sceneId,type:'scene'})}>Edit</button></h3>{#if scene.prose}{#each scene.prose.split(/\n\s*\n/) as paragraph}<p>{@html renderProse(paragraph)}</p>{/each}{:else}<p class="gap">Not drafted yet.</p>{/if}</section>{/each}{#if readNext!=null}<div bind:this={readerSentinel}><button class="chip" on:click={loadReadMore}>Load more scenes</button></div>{/if}</article>
 {:else if card}
 {#if workspace&&card.type==='scene'}<div class="editor-tabs" role="tablist" aria-label="Scene editor"><button role="tab" aria-selected={editorTab==='plan'} on:click={()=>editorTab='plan'}>Plan</button><button role="tab" aria-selected={editorTab==='prose'} on:click={()=>editorTab='prose'}>Prose</button></div>{/if}<div hidden={workspace&&card.type==='scene'&&editorTab!=='plan'}>
  {#if card.type==='chapter'}
   <div class="actions" aria-label="Chapter links">
    <strong>Chapter links</strong>
    <button class="chip" on:click={()=>chooseLink('character')}>+ Link character</button>
    <button class="chip" on:click={linkDialog}>+ Link card</button>
   </div>
   {#if links.length}<div class="who">{#each links as link}
    <button class="tag" on:click={()=>openCard(link.other)}>{link.other.title}<small>{link.direction==='in'?'←':'→'} {link.label||link.other.type}</small></button>
   {/each}</div>{/if}
   {#key card.id+proseGeneration}<ChapterPlanner bind:this={planner} chapter={card} beats={chapterBeats} scenes={sceneList} flush={flushEdits} refresh={reload} open={scene=>{editorTab='prose';openCard(scene);}} add={()=>createDialog('scene',card.id)} chatBusy={running||suggesting}/>{/key}
   <section class="block"><h3>Chapter plan</h3><p class="note">Outline what should change in this chapter, how it starts and where it leaves the reader.</p>{#each [['purpose','Purpose: what this chapter does'],['opens','Opens on: the hook that pulls readers in'],['closes','Closes on: the hook that makes them turn the page']] as [field,label]}<div class="fld"><MarkdownField id={field} label={label} class="sm" value={fieldValue('fields.'+field)} onInput={(text)=>editField('fields.'+field,text)} onKeyDown={(event)=>suggestShortcut(event,'fields.'+field)} onBlur={(text)=>{if(text!==(card.fields?.[field]||''))saveCard({fields:{[field]:text}});}}><span slot="label" class="editor-label">{label}</span></MarkdownField>
  {#key card.id}<InlineSuggest bind:this={inlinePanels['fields.'+field]} cardId={card.id} field={'fields.'+field} value={fieldValue('fields.'+field)} pending={inlineSuggestions} beforeAction={flushEdits} onApplied={applyFieldChange} onPendingChange={refreshInline}/>{/key}</div>{/each}<div class="actions">{#each [['Sharpen the hooks','hooks'],['Brainstorm scenes','scenes'],['Suggest threads','threads']] as [label,flow]}<button class="chip" disabled={running} on:click={()=>run(flow,label)}>{label}</button>{/each}</div></section>
  {:else if card.type==='beat'}<section class="block"><h3>Beat type <HelpTip term="Beat type" text="The kind of story movement this scene provides, such as an action or a reaction. Helps describe its role in the chapter."/></h3><div class="bt">{#each beats as b}<button aria-pressed={card.subtype===b} on:click={()=>saveCard({subtype:b})}>{b}</button>{/each}</div></section>{#if card.subtype==='trap-and-escape'}<section class="block"><h3>Trap and escape <HelpTip term="Trap and escape" text="Plan the pressure or obstacle that closes in on the characters and how they respond or find a way through."/></h3>{#each [['corner','The corner'],['fails','Exits that fail'],['way','The unexpected way out']] as [field,label]}<div class="fld"><MarkdownField id={field} label={label} class="sm" value={fieldValue('fields.'+field)} onInput={(text)=>editField('fields.'+field,text)} onKeyDown={(event)=>suggestShortcut(event,'fields.'+field)} onBlur={(text)=>{if(text!==(card.fields?.[field]||''))saveCard({fields:{[field]:text}});}}><span slot="label" class="editor-label">{label}</span></MarkdownField>
  {#key card.id}<InlineSuggest bind:this={inlinePanels['fields.'+field]} cardId={card.id} field={'fields.'+field} value={fieldValue('fields.'+field)} pending={inlineSuggestions} beforeAction={flushEdits} onApplied={applyFieldChange} onPendingChange={refreshInline}/>{/key}</div>{/each}<div class="actions"><button class="chip" on:click={()=>run('escapes','Brainstorm other escapes')}>Brainstorm other escapes</button><button class="chip" on:click={()=>run('earned','Is the escape earned?')}>Is the escape earned?</button></div></section>{/if}
  {/if}
  {#if card.type==='chapter'}<section class="block"><p class="note">Use chapter notes for research, reminders and revision ideas. Only scene prose appears in the manuscript.</p><MarkdownField label="Chapter notes" value={fieldValue('body')} onInput={(text)=>editField('body',text)} onBlur={(text)=>{if(text!==card.body)saveCard({body:text});}}><h3 slot="label" class="editor-label">Chapter notes</h3></MarkdownField></section>{/if}
  {#if card.type==='rule'}
   {@const target=card.fields.ruleScope||''}
   <section class="block">
    <h3><label for="rule-scope">Where this rule applies</label></h3>
    <select id="rule-scope" style="width:100%" value={target} on:change={e=>saveCard({fields:{ruleScope:e.currentTarget.value}})}>
     <option value="">Linked cards only</option>
     <option value="general">General · All worlds</option>
     {#if target&&target!=='general'&&!ruleWorlds.some(world=>world.id===target)}
      <option value={target} disabled>Deleted world · Choose another</option>
     {/if}
     {#each ['setting','group'] as kind}
      <optgroup label={kind==='setting'?'Settings':'Groups'}>
       {#each ruleWorlds.filter(world=>world.type===kind) as world}
        <option value={world.id}>{world.title}</option>
       {/each}
      </optgroup>
     {/each}
    </select>
    <p class="note">Scene and chapter chats and drafts use general rules and rules for settings or groups reached through links and lanes. Settings include their sublocations.</p>
   </section>
  {/if}
  {#if card.type!=='chapter'&&!(card.type==='beat'&&card.subtype==='trap-and-escape')}<section class="block">{#key card.id}
  {#if ['character','group'].includes(card.type)}
   <h3>{card.type==='character'?'Character profile':'Group profile'}</h3>
   <ProfileView bind:this={profileView} {card} {cards} value={fieldValue('body')} pending={inlineSuggestions} onInput={(text)=>editField('body',text)} onSave={(text)=>saveCard({body:text})} beforeAction={flushEdits} onApplied={applyFieldChange} onPendingChange={refreshInline} onOpenCard={openCard}/>
  {:else}
   <MarkdownField label={card.type==='scene'?'Scene plan':card.type==='beat'?'What happens':'Notes'} value={fieldValue('body')} onInput={(text)=>editField('body',text)} onKeyDown={(event)=>suggestShortcut(event,'body')} onBlur={(text)=>{if(text!==card.body)saveCard({body:text});}}><h3 slot="label" class="editor-label">{card.type==='scene'?'Scene plan':card.type==='beat'?'What happens':'Notes'}</h3></MarkdownField>
   {#if ['scene','beat'].includes(card.type)}<InlineSuggest bind:this={inlinePanels.body} cardId={card.id} field="body" value={fieldValue('body')} pending={inlineSuggestions} beforeAction={flushEdits} onApplied={applyFieldChange} onPendingChange={refreshInline}/>{/if}
  {/if}
  {/key}<div class="actions">{#if card.type==='scene'}<button class="chip" on:click={()=>run('beats','Suggest beats')}>Suggest beats</button><button class="chip" on:click={()=>run('flesh','Strengthen the plan')}>Strengthen the plan</button>{:else if card.type==='beat'}<button class="chip" on:click={()=>run('flesh','Sharpen this beat')}>Sharpen this beat</button>{:else}{#each chips(card) as [label,flow]}<button class="chip" on:click={()=>run(flow,label)}>{label}</button>{/each}{/if}<button class="chip" on:click={()=>run('links','Suggest links')}>Suggest links</button></div></section>{/if}
  {#if card.type==='scene'}<section class="block"><h3>In this scene</h3><div class="who">{#each links.filter(l=>['POV','present','set in','features'].includes(l.label)) as l}<button class="tag" on:click={()=>openCard(l.other)}>{l.other.title}<small>{l.label}</small></button>{/each}</div><div class="actions"><button class="chip" on:click={()=>run('who','Suggest who and where')}>Suggest who and where</button><button class="chip" on:click={linkDialog}>Add a link</button></div></section>{/if}
  {#if ['chapter','scene','plot','secret','theme','question','beat'].includes(card.type)}<section class="block"><h3>{card.type==='beat'?'Setup and payoff':card.type==='scene'?'Threads this scene moves':card.type==='chapter'?'Threads in this chapter':'Where it shows up'}</h3>{#if card.type==='chapter'}<p class="note">A thread is a storyline, question or theme that can span chapters. Links here show where this chapter, its scenes or their beats open, advance, resolve or explore it.</p>{/if}{#each [...links,...(card.type==='chapter'?descendantThreads:[])].filter(l=>card.type==='beat'?['pays off','uses'].includes(l.label):threadLabels.includes(l.label)) as l}<div class="thr"><button on:click={()=>openCard(l.other)}>{l.other.title}</button><span class="lab {l.label}">{l.direction==='in'&&l.label==='pays off'?'paid off by':l.label}</span>{#if l.inTitle}<small>in {l.inTitle}</small>{/if}</div>{/each}<div class="actions"><button class="chip" on:click={()=>card.type==='chapter'?chooseLink('thread'):linkDialog()}>{card.type==='chapter'?'Link thread':'Add a link'}</button>{#if ['chapter','scene'].includes(card.type)}<button class="chip" on:click={()=>run('threads','Suggest threads')}>Suggest threads</button>{/if}{#if card.type==='beat'&&card.subtype==='setup'}<button class="chip" on:click={()=>run('payoff','Find a payoff')}>Find a payoff</button>{/if}</div></section>{/if}
  {#if ['chapter','scene','setting'].includes(card.type)&&!(workspace&&card.type==='chapter')}<section class="block"><h3>{card.type==='chapter'?'Scenes':card.type==='scene'?'Beats':'Places within this setting'}</h3>{#each children as child,i}<div class="row"><div class="mv"><button aria-label={'Move '+child.title+' up'} disabled={i===0} on:click={()=>move(child,-1)}>↑</button><button aria-label={'Move '+child.title+' down'} disabled={i===children.length-1} on:click={()=>move(child,1)}>↓</button></div><button class="card" on:click={()=>openCard(child)}><span class="kind">{child.subtype}</span><span class="ttl">{child.title}</span><div class="snip"><Markdown interactive={false} text={child.body||''}/></div>{#if child.pendingCount}<span class="meta"><span class="count">{child.pendingCount}</span></span>{/if}</button></div>{/each}{#if !children.length}<p class="note">No {card.type==='chapter'?'scenes':card.type==='scene'?'beats':'places'} yet. Add one or brainstorm with the co-writer.</p>{/if}<div class="actions"><button class="chip" on:click={()=>createDialog(card.type==='chapter'?'scene':card.type==='scene'?'beat':'setting',card.id)}>+ New {card.type==='chapter'?'scene':card.type==='scene'?'beat':'setting'}</button>{#if card.type==='chapter'}<button class="chip" disabled={running||!children.length} on:click={()=>run('chapter_draft','Draft the complete chapter from its scenes, following their plans, optional beats and linked characters.')}>Draft chapter</button><button class="chip" on:click={()=>goto($page.url.pathname+'?read=1')}>Read whole chapter</button><button class="chip" on:click={()=>run('check','Check chapter continuity')}>Check chapter continuity</button><p class="note">Draft chapter follows scene order, plans, linked characters and any beats. Review and accept each scene’s prose in Details, then Read whole chapter. Accepting replaces that scene’s existing prose; earlier versions remain in History.</p>{/if}</div></section>{/if}
  </div>{#if workspace&&card.type==='chapter'}<div class="actions"><button class="chip" disabled={running||!sceneList.length} on:click={()=>run('chapter_draft','Draft the complete chapter from its scenes.')}>Draft chapter</button><button class="chip" on:click={()=>goto($page.url.pathname+'?read=1')}>Read chapter</button><button class="chip" on:click={()=>run('check','Check chapter continuity')}>Check chapter continuity</button></div>{/if}
  {#if card.type==='scene'}<section class="block" hidden={workspace&&editorTab!=='prose'}><h3>Prose</h3>
   {#if chapter&&children.length}<details class="chapter-rail" open><summary>Scene beats · {children.length}</summary>{#each children as beat}<p>{beat.title}</p>{/each}</details>{/if}
   <button class="chip style-summary" on:click={async()=>{tab='style';detailsOpen=true;mobile='side';await tick();document.getElementById('effective-style')?.setAttribute('open','');}}>{'Style: '+(stylePreview.filter(l=>l.kind!=='dialogue_voice'&&l.kind!=='pov_interior').map(l=>l.kind==='book'?'Book voice':l.kind==='preset'?l.sourceTitle:l.kind.replaceAll('_',' ')).join(' + ')||'No rules')+' · POV: '+(links.find(l=>l.label==='POV'&&l.direction==='out')?.other.title||'None')}</button>{#key card.id+proseGeneration}<ProseEditor bind:this={proseEditor} sceneId={card.id} onSaved={()=>{const id=card.id;api(`/cards/${id}/versions`).then(v=>{if(card?.id===id)versions=v;});api(`/cards/${id}`).then(d=>{if(card?.id===id)card=d.card;});}}/>{/key}<div class="actions">{#each [['Draft this scene','draft'],['Write the dialogue','dialogue'],['Check continuity','check']] as [label,flow]}<button class="chip" on:click={()=>run(flow,label)}>{label}</button>{/each}</div></section>{/if}
 {:else}
  {#if sectionKey==='flags'}<button class="chip" on:click={()=>safely(async()=>{await api(`/novels/${novelId}/checks/run`,'POST');await reload();notify('Checks complete');})}>Run story checks</button>{#if !cards.length}<p class="empty">All clear. Keep writing.</p>{/if}<div class="grid">{#each cards as c}<button class="card" on:click={()=>openCard(c)}><span class="kind">{c.type}</span><span class="ttl">{c.title}</span><div class="snip"><Markdown interactive={false} text={c.body||''}/></div></button>{/each}</div>
  {:else}{#if sectionKey==='plots'}<div class="section-heading"><h3 class="groupname">Plots</h3><button class="chip" on:click={()=>{title='';premise='';show('subplot');}}>+ New plot</button></div><div class="grid">{#each subplotCards as subplot}<button class="card" on:click={()=>safely(()=>openSubplot(subplot.id))}><span class="kind">Plot · {subplot.status.replaceAll('_',' ')}</span><span class="ttl">{subplot.title}</span><div class="snip"><Markdown interactive={false} text={subplot.premise}/></div></button>{/each}</div>{/if}{#if sectionKey==='styles'}<div class="actions"><button class="chip" on:click={()=>run('style_presets','Suggest reusable named presets for this book.')}>Suggest presets</button><button class="chip" on:click={()=>run('recommend_style','Recommend three library book voices based on the premise and outline.')}>Recommend a style</button></div>{/if}{#each section.types.filter(t=>t!=='plot'&&(t!=='relationship'||cards.some(c=>c.type===t))) as t}{#if section.types.length>1}<h3 class="groupname">{names[t]||t}</h3>{/if}<div class="grid">{#each cards.filter(c=>c.type===t) as c}<div class="row" style={t==='chapter'?'':'display:contents'}>{#if t==='chapter'&&numberOf(c.id)}<div class="mv"><button disabled={numberOf(c.id)===1} aria-label={'Move '+c.title+' up'} on:click={()=>move(c,-1)}>↑</button><button disabled={numberOf(c.id)===numbered.length} aria-label={'Move '+c.title+' down'} on:click={()=>move(c,1)}>↓</button></div>{/if}<button class="card" on:click={()=>openCard(c)}><span class="kind"><span>{c.subtype||'notes'}</span><span>{numberOf(c.id)&&c.title!=='Untitled chapter'?'Chapter '+numberOf(c.id):c.type}</span></span><span class="ttl">{numberOf(c.id)&&c.title==='Untitled chapter'?'Chapter '+numberOf(c.id):c.title}</span><div class="snip"><Markdown interactive={false} text={(c.type==='chapter'?c.fields?.purpose||c.fields?.opens:c.body)||'A blank card, ready for your ideas.'}/></div><span class="meta">{#if c.childCount}<span>{c.childCount} {c.type==='chapter'?'scenes':'children'}</span>{/if}{#each c.groupTitles||[] as group}<span class="tag">{group}</span>{/each}{#if c.type==='group'}<span>{c.memberCount||0} {c.memberCount===1?'member':'members'}</span>{/if}{#if c.linkCount}<span>{c.linkCount} links</span>{/if}{#if c.pendingCount}<span class="count">{c.pendingCount}</span>{/if}</span></button></div>{/each}<button class="card new" on:click={()=>createDialog(t)}>+ New {t==='chapter'?'chapter':t==='style'?'preset':'card'}</button></div>{/each}{/if}
 {/if}
 {/if}
 {/if}
 </div>
 </div>{#if !reading||workspace}<div class="dock" class:chat-expanded={chatExpanded} class:chat-resized={chatResized} class:resizing={resizingChat} style:height={chatResized?`${chatHeight}%`:undefined}>{#if workspace}<div class="workspace-chat-divider" role="slider" aria-label="Resize chat width" aria-orientation="horizontal" aria-valuemin="300" aria-valuemax="700" aria-valuenow={chatWidth} tabindex="0" on:pointerdown={resizeWorkspaceChat} on:keydown={(e)=>{if(e.key==='ArrowLeft')chatWidth=Math.min(700,chatWidth+30);if(e.key==='ArrowRight')chatWidth=Math.max(300,chatWidth-30);}}></div><div class="workspace-chat-heading"><b>Co-writer</b><span class="head-actions">{#if pinned.length}<button class="chip" title="Pinned responses in this chat" aria-expanded={showPins} on:click={()=>showPins=!showPins}>Pinned · {pinned.length}</button>{/if}{#key novelId+conversationScope}<ChatHistory {novelId} scope={conversationScope||scope} others={chatChoices.filter(c=>c.scope!==conversationScope)} onOpen={switchConversation} disabled={running||suggesting} onResume={async()=>{suggestionInstruction='';contextDrafts[attachmentKey]=[];await reload();await tick();if(chatThread)chatThread.scrollTop=chatThread.scrollHeight;notify('Chat reopened. Continue the conversation below.');}}/>{/key}<button class="chip" disabled={running||suggesting} on:click={startNewChat}>+ New chat</button></span></div><div class="conversation-heading">{#if chatChoices.length}<select class="chat-picker" aria-label="Which chat to show" disabled={running||suggesting} value={conversationScope} on:change={(e)=>switchConversation(e.currentTarget.value)}>{#each chatChoices as choice}<option value={choice.scope}>{choice.label}</option>{/each}</select>{#if chatChoices.some(c=>c.scene&&c.scope===conversationScope)}<small>This is the same chat you see in Write.</small>{/if}{:else}<span>{subplotActive&&subplotSelection.turningPoint?subplotSelection.subplot?.turning_points.find((tp:any)=>tp.id===subplotSelection.turningPoint)?.text:selectedTitle} conversation</span>{/if}<small>Context: {includeCardContext?(chapter&&(chatScene||chapter.id!==card?.id)?`Chapter “${chapter.title}” + ${chatScene?'scene':card?.type} “${chatScene?.title||card?.title}”`:selectedTitle):'Conversation + style'}</small></div>{#if showPins}<section transition:panelMotion={'pins'} class="pinned-reference"  aria-label="Pinned references"><select aria-label="Pinned response" bind:value={activePin}><option value="">Choose a pinned response</option>{#each pinned as pin}<option value={pin.id}>{pin.text.slice(0,90)}</option>{/each}</select>{#each pinned.filter(p=>p.id===activePin) as pin}<div class="pinned-text"><Markdown text={pin.text}/></div><div class="actions">{#if card?.type==='scene'||sceneList.length}<button class="chip" on:click={()=>reviewResponse(pin)}>Apply to scene…</button>{/if}<button class="plain" on:click={()=>pinResponse(pin)}>Unpin</button></div>{/each}</section>{/if}{/if}<div class="chat-divider" role="slider" tabindex="0" aria-label="Resize chat area" aria-orientation="vertical" aria-valuemin="20" aria-valuemax="70" aria-valuenow={chatHeight} on:pointerdown={resizeChat} on:keydown={resizeChatKey}></div><div class="chat-mobile-toolbar"><span>Co-writer</span><button class="chip" aria-expanded={chatExpanded} on:click={()=>chatExpanded=!chatExpanded}>{chatExpanded?'Back to writing':'Expand chat'}</button></div><div class="thread" bind:this={chatThread} on:scroll={()=>{if(conversationScope&&chatThread)chatPositions[conversationScope]=chatThread.scrollTop;}}>{#each messages as m}<div class="msg" class:me={m.role==='user'} class:ai={m.role==='assistant'}>{#if m.role==='assistant'}{#if m.history_warning}<p class="history-warning" role="note"><strong>Incomplete chat history</strong> · {m.history_warning}</p>{/if}{#if m.note}<p class="note">{m.note}</p><details><summary>Read this version</summary><Markdown text={m.text}/></details>{:else}<Markdown text={m.text}/>{/if}{#if workspace&&m.id}<div class="actions"><button class="chip" aria-pressed={pinned.some(p=>p.id===m.id)} on:click={()=>pinResponse(m)}>{pinned.some(p=>p.id===m.id)?'Unpin':'Pin response'}</button>{#if card?.type==='scene'||sceneList.length}<button class="chip" on:click={()=>reviewResponse(m)}>Apply to scene…</button>{/if}{#if subplotActive&&subplotSelection.element}<button class="chip" disabled={running||suggesting} on:click={()=>prepareSceneDraft(m)}>Prepare scene draft</button>{/if}</div>{/if}{#if m.turn_id}{#key m.turn_id}<ResponseContext turnId={m.turn_id} {openCard}/>{/key}{:else}<p class="note">Context unavailable for this response.</p>{/if}{:else}{m.text}<ChatAttachments readonly files={JSON.parse(m.attachments||'[]')}/>{/if}</div>{/each}{#if running}<div class="msg ai"><Markdown text={streamed}/><div class="pass" aria-live="polite">{phase}</div></div>{/if}{#each sceneDraftCards as p}<article class="sug scene-draft-card"><strong>Scene draft · {subplotSelection.element?.title}</strong><p class="note">Review or edit this complete draft. Accepting replaces this scene’s prose.</p><ExpandableEditor label="Final scene draft"><textarea aria-label="Final scene draft" rows="14" value={draftCardEdits[p.id]??p.payload.text} on:input={(e)=>draftCardEdits={...draftCardEdits,[p.id]:e.currentTarget.value}}></textarea></ExpandableEditor><div class="actions"><button class="btn" disabled={running||suggesting||!(draftCardEdits[p.id]??p.payload.text).trim()} on:click={()=>resolveSceneDraft(p,true)}>Accept into scene prose</button><button class="chip" disabled={running||suggesting} on:click={()=>resolveSceneDraft(p,false)}>Dismiss</button></div></article>{/each}</div>{#if failedTurn}<div class="hint"><button class="chip" on:click={()=>safely(async()=>{await api(`/turns/${failedTurn}/retry-structure`,'POST');failedTurn='';await reload();notify('Suggestions ready for review');})}>Retry turning response into cards</button></div>{/if}{#if !messages.length}<div class="hint starter-prompts"><button class="chip" disabled={running} on:click={()=>run('brainstorm',`Brainstorm ${chatScene?.title||(card?card.title:section.name.toLowerCase())}`)}>Brainstorm {card?'ideas':'some '+section.name.toLowerCase()}</button><button class="chip" on:click={()=>{composer='What might be missing from this part of the story?';}}>What might be missing?</button></div>{/if}{#key attachmentKey}<CoWriterComposer {novelId} bind:text={composer} bind:files={attachmentDrafts[attachmentKey]} bind:references={contextDrafts[attachmentKey]} {running} {suggesting} contextLabel={includeCardContext?'Story context on':'Conversation + style'} placeholder={sectionKey==='flags'?'Ask about your story…':`Message about ${chatScene?.title||(card?card.title:section.name.toLowerCase())}… Type @ to add a card`} onSend={send} onStop={stopTurn} onError={(message)=>error=message}><svelte:fragment slot="tools"><div class="card-suggestion-controls"><div class="card-suggestion-heading"><button class="chip" disabled={running||suggesting||!messages.length} on:click={suggestCards}>{suggesting?'Suggesting cards…':'Suggest cards'}</button><span>From this whole chat · latest decisions</span></div><details class="card-suggestion-options"><summary>Add instructions (optional)</summary><ExpandableEditor label="Card suggestion instructions"><textarea aria-label="Card suggestion instructions (optional)" placeholder="For example: Extract only characters as cards" rows="2" bind:value={suggestionInstruction} disabled={suggesting}></textarea></ExpandableEditor></details></div><details class="chat-context-options"><summary>Chat context <HelpTip term="Chat context" text="Story information supplied alongside your message. Its scope depends on the selected plot, scene, or card. Review Context sent to AI where available to see the actual request."/></summary><div class="chat-context"><label><input type="checkbox" bind:checked={includeCardContext} on:change={()=>safely(refreshStylePreview)} disabled={running}/> Send card context <HelpTip term="Send card context" text="Include automatic story information from the selected plot, scene, or card. Cards explicitly selected with @ are included even when this is off."/></label><label><input type="checkbox" bind:checked={onlyCurrentCard} on:change={()=>safely(refreshStylePreview)} disabled={running||!includeCardContext||!card}/> Send only current card <HelpTip term="Send only current card" text="Restrict automatic context to the current card instead of related cards and wider story context. Cards explicitly selected with @ are still included."/></label><span>{includeCardContext&&onlyCurrentCard&&card?'Automatic context is limited to this card.':includeCardContext?'Cards inform chat responses.':'Conversation and writing style inform chat responses.'}</span></div>{#if stylePreview.length}<div class="style-context"><h4>Style · next send</h4>{#each stylePreview as layer}<details><summary><label><input type="checkbox" checked={!styleExclusions.includes(layer.id)} disabled={running} on:change={(e)=>{styleExclusions=e.currentTarget.checked?styleExclusions.filter(id=>id!==layer.id):[...styleExclusions,layer.id];}}/>{layer.kind.replaceAll('_',' ')} · {layer.sourceTitle}</label></summary><Markdown text={layer.text}/></details>{/each}<p class="note">Unchecked layers are excluded for one send.</p></div>{/if}</details><p class="note">Use @ to add any card to your next message. Selected cards are included in addition to your automatic context settings.</p><p class="note">Attachments: photos, images, MD, TXT, DOCX · 5 MB each · 10 MB total. Images need a vision model.</p></svelte:fragment></CoWriterComposer>{/key}</div>{/if}</main>
 <aside class="side" aria-label="Details">{#if workspace}<button class="chip drawer-close" on:click={()=>{detailsOpen=false;mobile='main';}}>Close details</button>{/if}<div class="scope">{card?'Selected card':'Showing everything in'}<b>{card?.title|| (sectionKey==='flags'?'Story issues':section.name)}</b></div><div class="dtabs" role="tablist" aria-label="Card details">{#each card?(workspace?['suggestions','links','history','style']:['suggestions','links','history']):['suggestions'] as t}<button role="tab" aria-selected={tab===t} on:click={()=>tab=t}>{t==='links'?'Links/relationships':t[0].toUpperCase()+t.slice(1)}{t==='suggestions'&&suggestions.length?' · '+suggestions.length:''}</button>{/each}</div><div class="dbody">{#if card&&(!workspace||tab==='style')&&['style','chapter','scene','character'].includes(card.type)}<StyleControls {card} onChanged={reload} onLibrary={openLibrary} onRun={run} onOpen={openCard}/>{/if}
 {#if card&&['character','group','setting','object','secret'].includes(card.type)}<CardAppearances {card}/>{/if}
 {#if tab==='suggestions'||!card}{#if inlineSuggestions.length}<details><summary>Inline ideas ({inlineSuggestions.length})</summary>{#each inlineSuggestions as idea}<article class="sug"><strong>{idea.payload.heading}</strong><Markdown text={idea.payload.text}/><p>{idea.why}</p><div class="actions"><button class="chip" on:click={()=>safely(async()=>{await flushEdits();await applyFieldChange(await api('/suggestions/'+idea.id+'/accept','POST',{mode:'replace'}));await refreshInline();})}>Use</button><button class="chip" on:click={()=>safely(async()=>{await api('/suggestions/'+idea.id+'/reject','POST',{});await refreshInline();})}>Not this</button></div></article>{/each}</details>{/if}{#if !suggestions.length}<p class="note">No suggestions waiting. Use Suggest cards in chat when your ideas are ready.</p>{/if}{#each chatSuggestions as s}<article class="sug"><span class="suggestion-operation">{suggestionOperation(s)}</span><time class="suggestion-time" datetime={new Date(s.created_at).toISOString()} title={new Date(s.created_at).toLocaleString()}>{new Date(s.created_at).toLocaleString(undefined,{year:'numeric',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})}</time><div class="suggestion-target"><span class="suggestion-type">{s.action==='create_card'?s.payload?.type:s.target_type||'Unavailable card'}</span><strong>{s.action==='create_card'?s.payload?.title:s.target_title||'Card no longer available'}</strong></div><div class="what"><Markdown text={s.what||''}/></div><div class="why"><span class="suggestion-reason-label">Reason</span><Markdown text={s.why||'No reason was provided for this suggestion.'}/></div>{#if s.preview}<div class="preview"><Markdown text={s.preview}/></div>{/if}{#if s.status==='stale'}<p class="help">This card changed since the suggestion was made.</p>{/if}<div class="acts"><button class="btn sm ok" on:click={()=>workspace&&suggestionChange(s)?.field==='prose'?reviewProseSuggestion(s):resolveSuggestion(s,true,s.status==='stale')}>{workspace&&suggestionChange(s)?.field==='prose'?'Review in editor':s.status==='stale'?'Apply anyway':s.action==='flag_issue'?(s.payload?.fix?.field?.startsWith('section:')?'Align with group':s.payload?.fix?'Apply fix':'Mark reviewed'):'Accept'}</button>{#if s.payload?.group_break}<button class="btn sm ok" on:click={()=>resolveSuggestion(s,true,s.status==='stale',undefined,'break')}>Mark as Breaks from</button>{/if}<button class="btn sm ghost" on:click={()=>resolveSuggestion(s,false)}>{s.action==='flag_issue'?"It's intentional":'Dismiss'}</button>{#if ['create_card','update_card'].includes(s.action)}<button class="btn sm ghost" on:click={()=>{editSuggestion=s;editText=s.payload?.text||s.payload?.body||s.preview;show('suggestion');}}>Edit</button>{/if}</div></article>{/each}
 {:else if tab==='links'}<button class="chip" on:click={linkDialog}>+ Add link/relationship</button>{#if !links.length}<p class="note">No links/relationships yet. Connect this card to your story.</p>{/if}{#each links as l}<div class="ver"><button class="lnk" on:click={()=>openCard(l.other)}><span>{l.other.title}<small>{l.direction==='in'?'←':'→'} {l.label||'linked'}</small></span></button><button class="plain danger" aria-label={'Remove link to '+l.other.title} on:click={()=>safely(async()=>{await api(`/links/${l.id}`,'DELETE');await reload();})}>×</button></div>{/each}
 {:else if tab==='history'}<VersionHistory {versions} onRestore={(v)=>confirm('Restore this version? Your current text will be saved in history.',async()=>{await api(`/versions/${v.id}/restore`,'POST');await reload();proseGeneration++;notify('Version restored');})}/>{/if}</div></aside>
 <nav class="mob" aria-label="Mobile navigation">{#each (workspace?[['rail','Story'],['main','Editor'],['chat','Chat'],['side','Details']]:[['rail','Story'],['main','Write'],['side','Details']]) as [key,label]}<button aria-pressed={mobile===key} on:click={()=>{mobile=key;if(key==='side')detailsOpen=true;}}>{label}{key==='side'&&suggestions.length?' · '+suggestions.length:''}</button>{/each}</nav>
</div>
{/if}
<dialog class:style-library-dialog={dialogKind==='library'} bind:this={dialog} on:close={()=>dialogKind=''}><div class="dlg">
{#if dialogKind==='subplot'}<h2>New plot</h2><label for="subplot-title">Title</label><input id="subplot-title" bind:value={title}/><ExpandableEditor label="Premise"><label slot="label" class="editor-label" for="subplot-premise">Premise</label><textarea id="subplot-premise" bind:value={premise}></textarea></ExpandableEditor><div class="foot"><button class="btn ghost" on:click={()=>dialog.close()}>Cancel</button><button class="btn" disabled={!title.trim()} on:click={()=>safely(async()=>{const p=await api(`/novels/${novelId}/subplots`,'POST',{title,premise});dialog.close();await openSubplot(p.id);})}>Create plot</button></div>
{:else if dialogKind==='novel'||dialogKind==='card'}<h2>{dialogKind==='novel'?'Start a new novel':type==='character'?'New character':type==='group'?'New group':'A blank card'}</h2><p class="lead">{dialogKind==='card'&&type==='character'?'Start with a name and a quick hook—add details as you go.':dialogKind==='card'&&type==='group'?'Name the group and what defines it.':'Start wherever your story starts.'}</p><label for="newtitle">{dialogKind==='novel'?'Working title':['character','group'].includes(type)?'Name':'Title'}</label><input id="newtitle" placeholder={dialogKind==='card'&&type==='character'?'e.g. Mara Vance':dialogKind==='card'&&type==='group'?'e.g. Harbor Guild':''} bind:value={title}/>{#if dialogKind==='novel'}<ExpandableEditor label="Premise"><label slot="label" class="editor-label" for="premise">Premise in a sentence (optional)</label><textarea id="premise" bind:value={premise}></textarea></ExpandableEditor>{:else}{#if !parentId}<label for="cardtype">Card type</label><select id="cardtype" bind:value={type}>{#each section.types.filter(t=>t!=='plot'&&t!=='relationship') as t}<option value={t}>{t}</option>{/each}</select>{/if}{#if ['character','group'].includes(type)}<ExpandableEditor label={type==='character'?'Character summary':'Group summary'}><label slot="label" class="editor-label" for="card-summary">One-line summary (optional)</label><textarea id="card-summary" rows="2" placeholder={type==='character'?'Role, vibe, or first impression…':'What defines or unites them…'} bind:value={premise}></textarea></ExpandableEditor>{#if cards.some(c=>c.type==='group')}<label for="card-group">{type==='group'?'Part of group (optional)':'Group (optional)'}</label><select id="card-group" bind:value={newCardGroupId}><option value="">None</option>{#each cards.filter(c=>c.type==='group') as group}<option value={group.id}>{group.title}</option>{/each}</select>{/if}{:else}<label for="subtype">Subtype (optional)</label><input id="subtype" bind:value={subtype}/>{/if}{/if}<div class="foot"><button class="btn ghost" on:click={()=>dialog.close()}>Cancel</button><button class="btn" on:click={create}>{dialogKind==='novel'?'Create novel':type==='character'?'Create character':type==='group'?'Create group':'Create card'}</button></div>
{:else if dialogKind==='library'}<StyleLibrary {card} saveSource={saveLibrarySource} onApplied={async()=>{dialog.close();await reload();notify('Style applied');}} onMerge={async(text)=>{dialog.close();await run('style_merge','Merge the following library style into this card, preserving unrelated content. Return the complete proposed body for approval.\n\n'+text);}}/><div class="foot"><button class="btn ghost" on:click={()=>dialog.close()}>Close</button></div>
{:else if dialogKind==='export'}<h2>Export manuscript</h2><p class="help">Download all chapters and scene prose in story order, with breaks between scenes. Story notes and suggestions stay in Reefnote.</p><label for="pdf-page-size">PDF page size</label><select id="pdf-page-size" bind:value={pdfPageSize} disabled={exporting}>{#each PDF_SIZES as size}<option value={size.id}>{size.label}</option>{/each}</select><p class="help">Applies to PDF exports only.</p><div class="actions"><button class="btn" disabled={exporting} on:click={()=>downloadManuscript('epub')}>EPUB</button><button class="btn" disabled={exporting} on:click={()=>downloadManuscript('pdf')}>PDF</button><button class="btn" disabled={exporting} on:click={()=>downloadManuscript('md')}>Markdown (.md)</button></div>{#if exporting}<p class="help" role="status">Preparing your manuscript…</p>{/if}<div class="foot"><button class="btn ghost" disabled={exporting} on:click={()=>dialog.close()}>Close</button></div>
{:else if dialogKind==='confirm'}<h2>Confirm</h2><p>{confirmText}</p><div class="foot"><button class="btn ghost" on:click={()=>dialog.close()}>Cancel</button><button class="btn" on:click={()=>safely(async()=>{await confirmAction();dialog.close();})}>Confirm</button></div>
{:else if dialogKind==='link'}<h2>{linkMode==='character'?'Link character':linkMode==='thread'?'Link thread':'Add a link/relationship'}</h2><p class="help">Read from top to bottom to describe the relationship.</p>
<div class="link-sentence">
 {#each ['from','to'] as end,i}
  {#if i===1}<div class="link-predicate"><label for="linklabel">Relationship</label>{#if linkMode==='thread'}<select id="linklabel" bind:value={linkLabel}>{#each threadLabels as label}<option>{label}</option>{/each}</select>{:else}<input id="linklabel" bind:value={linkLabel} list="labels" placeholder="e.g. married to, father of, features"/>{/if}<button class="chip" aria-label="Swap cards" title="Swap the two cards" on:click={()=>linkDirection=linkDirection==='out'?'in':'out'}>⇅ Swap cards</button></div>{/if}
  <div class="link-endpoint">
   {#if (end==='from')===(linkDirection==='out')}
    <span class="link-card-kind">{card.type}{card.subtype?' · '+card.subtype:''}</span><strong class="link-card-title">{card.title}</strong>
   {:else}
    {@const chosen=linkChoices.find(c=>c.id===linkTarget)}
    <input type="search" aria-label="Filter cards" placeholder="Search by name or alias" bind:value={linkQuery} on:input={()=>linkTarget=''}/>
    <label class="link-card-kind" for="linktarget">{chosen?chosen.type+(chosen.subtype?' · '+chosen.subtype:''):'Linked card'}</label><select id="linktarget" bind:value={linkTarget}><option value="">{linkChoices.length?'Choose a card':'No matching cards'}</option><CardLinkOptions cards={linkChoices}/></select>
   {/if}
  </div>
 {/each}
</div>
<datalist id="labels">{#each ['applies to','POV','present','set in','features','opens','advances','resolves','explores','pays off','uses','arc of','between','because of','touches'] as l}<option value={l}></option>{/each}</datalist><div class="foot"><button class="btn ghost" on:click={()=>dialog.close()}>Cancel</button><button class="btn" disabled={!linkTarget} on:click={addLink}>Add link</button></div>
{:else if dialogKind==='metadata'}<h2>Type & aliases</h2><label for="meta-subtype">Subtype</label><input id="meta-subtype" disabled={card.type==='style'} bind:value={subtype} list={card.type==='beat'?'beat-types':undefined}/><datalist id="beat-types">{#each beats as b}<option value={b}></option>{/each}</datalist><label for="aliases">Aliases (comma separated)</label><input id="aliases" bind:value={premise}/><div class="foot"><button class="btn ghost" on:click={()=>dialog.close()}>Cancel</button><button class="btn" on:click={async()=>{await saveCard({subtype,aliases:premise.split(',').map(x=>x.trim()).filter(Boolean)});dialog.close();}}>Save</button></div>
{:else if dialogKind==='suggestion'}<h2>Edit suggestion</h2><p class="lead">Make it yours before accepting.</p><MarkdownField label="Suggestion text" style="min-height:240px" bind:value={editText}/><div class="foot"><button class="btn ghost" on:click={()=>dialog.close()}>Cancel</button><button class="btn" on:click={async()=>{await resolveSuggestion(editSuggestion,true,false,editText);dialog.close();}}>Accept edited text</button></div>
{:else if dialogKind==='editNovel'}<h2>Edit novel</h2><label for="noveltitle">Working title</label><input id="noveltitle" bind:value={title}/><label for="tagline">Tagline</label><input id="tagline" bind:value={premise}/><div class="foot"><button class="btn ghost danger" on:click={()=>{dialog.close();confirm('Delete this novel and every card? This cannot be undone.',async()=>{await api(`/novels/${novelId}`,'DELETE');await goto('/');});}}>Delete novel</button><button class="btn ghost" on:click={()=>dialog.close()}>Cancel</button><button class="btn" on:click={()=>safely(async()=>{await api(`/novels/${novelId}`,'PATCH',{title,tagline:premise});dialog.close();await reload();})}>Save</button></div>
{/if}{#if error}<p role="alert" class="help danger">{error}</p>{/if}</div></dialog>
{#if toast}<div class="toast on" role="status">{toast}</div>{/if}

<style>
 .chapter-rail{padding:12px 8px;overflow-wrap:anywhere}.chapter-rail summary{cursor:pointer;color:var(--accent);font-weight:600}.chapter-rail p{margin:6px 0}
 .history-warning { border-inline-start: 3px solid currentColor; padding: .5rem .85rem; font: 500 .95rem/1.5 system-ui, sans-serif; }
 .place-row{display:flex;align-items:center;gap:4px;padding-right:8px}.place-row .step{flex:1;min-width:0}
</style>
