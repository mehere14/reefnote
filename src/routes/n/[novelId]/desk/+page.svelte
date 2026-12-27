<script lang="ts">
 import {onDestroy,onMount,tick} from 'svelte';
 import {beforeNavigate,goto,replaceState} from '$app/navigation';
 import {page} from '$app/stores';
 import {api} from '$lib/api';
 import {deskBars,phone} from '$lib/desk-bars';
 import {quietDesk} from '$lib/appearance';
 import {renderProse} from '$lib/markdown';
 import {nameTies,paragraphs,quoteTie,sentences,type DeskCard,type DeskChange,type Fork,type Mood,type PlotScenes,type Said,type Strike,type Tie,type Version} from '$lib/desk';
 import DeskRoom from '$lib/components/DeskRoom.svelte';
 import SceneOptions from '$lib/components/SceneOptions.svelte';
 import SceneSetup from '$lib/components/SceneSetup.svelte';
 import DeskNav from '$lib/components/DeskNav.svelte';
 import {places} from '$lib/places';
 import {keepUnsent,unsent} from '$lib/unsent';
 import Planner from '$lib/components/Planner.svelte';
 import {keepSplit,splitView,splitWidth,type SplitView} from '$lib/split';
 import SplitViews from '$lib/components/SplitViews.svelte';
 import SplitDivider from '$lib/components/SplitDivider.svelte';
 import DeskReader from '$lib/components/DeskReader.svelte';
 import Markdown from '$lib/components/Markdown.svelte';

 type Note={text:string;beat:number;used?:boolean};
 type Draft={id:string;turn:string;status:string;text:string;mood?:Mood;undoable:boolean;marks:string[];back:string;strikes:Strike[];notes:Note[];forks:Fork[];paused:boolean};
 type State={novel:{id:string;title:string};ready:boolean;plots:PlotScenes[];scenes:{id:string;title:string;chapter:string|null;words:number;pencil:boolean}[];
  scene:{id:string;title:string;body:string;chapter:string|null;beats:{id:string;title:string;body:string}[];prose:string;words:number}|null;
  turn?:{id:string;status:string;error:string|null}|null;draft?:Draft|null;changes?:DeskChange[];read?:DeskCard[];versions?:Version[];talking?:string|null;chat?:{messages:number;notes:string;said:Said[];open:boolean}};

 const novel=$page.params.novelId!,path='/novels/'+novel+'/desk',shown=5;
 let planner:Planner|undefined,planning=false,planNote='';
 let state:State|undefined,problem='',status='',busy='',said='',writing=false,text='',base='';
 let read:DeskCard[]=[],arrived=0,mood:Mood='calm',log:string[]=[];
 let brought:{id:string;type:string;title:string;line:string}[]=[];
 let lit='',flash='',saved=false,clash='',reading=false,opened:any=null,openedDialog:HTMLDialogElement|undefined,chats:any[]|null=null;
 let job='',forks:Fork[]=[],notes:Note[]=[],strikes:Strike[]=[],editing:string|null=null,at=-1,why='',whyOpen=false;
 let talking='',answer='',mine='',asked='',thread:HTMLElement|undefined,view:SplitView='both',chatWide=0,atEnd=true,resting:Partial<Record<'page'|'chat',number>>={};
 let source:EventSource|undefined,sheet:HTMLElement|undefined,desk:HTMLElement|undefined,sideL:HTMLElement|undefined,sideR:HTMLElement|undefined;
 let follow=true,threads:{id:string;d:string}[]=[],wide=true,calm=false,dead=false,timers:ReturnType<typeof setTimeout>[]=[],flashTimer:ReturnType<typeof setTimeout>|undefined;

 $: scene=state?.scene;
 $: draft=state?.draft;
 $: changes=writing?[]:state?.changes||[];
 $: pencil=!!draft&&['pending','stale'].includes(draft.status);
 $: partial=!writing&&draft?.status==='drafting';
 $: kept=!!draft&&draft.status==='accepted'&&draft.undoable;
 $: onPage=writing?text:saved||!draft||!(pencil||partial)?scene?.prose||'':draft.text;
 $: raw=paragraphs(onPage.replace(/^\s*## Draft\s*/i,''));
 $: blocks=raw.map(p=>sentences(p));
 $: written=pencil||!partial&&!!scene?.prose.trim();
 $: failed=!writing&&state?.turn?.status==='error';
 $: stopped=failed&&(draft?.paused||state?.turn?.error==='Stopped.');
 $: chat=state?.chat?.said||[];
 $: asking=writing?forks.find(f=>!f.answer):undefined;
 $: marks=new Set(!writing&&!saved&&pencil?draft?.marks:[]);
 $: struck=new Map((writing?strikes:[]).map(h=>[sentences(h.new)[0]?.text,h.line]));
 $: hits=writing?strikes:saved?[]:draft?.strikes||[];
 $: react=pencil&&!saved&&!writing&&editing===null;
 $: visibleRead=read.slice(0,arrived);
 $: ties=saved?[]:nameTies(onPage,visibleRead);
 $: quotes=saved?[]:changes.map(c=>quoteTie(onPage,c.id,c.quote)).filter((t):t is Tie=>!!t);
 $: tiedAt=[...ties,...quotes].reduce((all,t)=>{const at=t.paragraph+':'+t.sentence;return all.set(at,[...all.get(at)||[],t.card])},new Map<string,string[]>());
 $: used=new Set(ties.map(t=>t.card));
 // Cards the page has used come first, so a thread never ends at a hidden card.
 $: left=[...visibleRead.filter(c=>used.has(c.id)),...visibleRead.filter(c=>!used.has(c.id))];
 $: room=(partial||writing||pencil||kept?mood:'calm') as Mood;
 $: quiet=calm||$quietDesk;
 $: next=state?.scenes[state.scenes.findIndex(s=>s.id===scene?.id)+1];
 $: words=onPage.match(/\S+/g)?.length||0;
 $: waiting=changes.filter(c=>c.status==='pending').length;
 $: newest(ties);

 let known=new Set<string>();
 function newest(list:Tie[]){
  if(!writing)return;
  for(const t of list)if(!known.has(t.card)){
   known.add(t.card);flash=t.card;
   const title=read.find(c=>c.id===t.card)?.title;
   if(title){log=[...log,'Tied a line to '+title]}
   clearTimeout(flashTimer);flashTimer=setTimeout(()=>{flash='';place()},3200);
  }
  void tick().then(place);
 }
 const later=(fn:()=>void,ms:number)=>timers.push(setTimeout(()=>{if(!dead)fn()},ms));
 function arrive(cards:DeskCard[],animate:boolean){
  read=cards;
  if(!animate||quiet){arrived=cards.length;return}
  arrived=0;cards.forEach((_,i)=>later(()=>{arrived=Math.max(arrived,i+1);if(i<shown&&writing&&!text)status='Reading '+cards[i].title},300*Math.min(i,shown)));
 }

 async function load(id?:string|null){
  const data:State=await api(path+(id?'?scene='+encodeURIComponent(id):''));
  if(dead)return;
  // The finished answer comes with the chat, so the one still on screen goes in the same moment.
  if(!data.talking)talking=answer=mine='';
  state=data;clash=asked='';
  if(data.draft?.mood)mood=data.draft.mood;
  const live=data.turn&&['writing','structuring'].includes(data.turn.status);
  if(live)watch(data.turn!.id);
  else if(data.talking){writing=false;arrive(data.read||[],false);hear(data.talking)}
  else{writing=false;arrive(data.read||[],false)}
  await tick();place();bottom();
 }
 async function open(id:string){
  stop();talking=answer=mine=asked='';text='';log=[];editing=null;at=-1;status='';problem='';saved=false;follow=true;mood='calm';known=new Set();chats=null;
  await run('Opening the scene…',async()=>{
   await load(id);
   replaceState('?scene='+id,{});
   toTop();
   if(!writing)describe();
  });
 }
 function describe(){
  if(!state?.scene){status='';return}
  if(!state.ready)status='Add an AI provider in Settings to write here.';
  else if(partial||state.draft?.status==='drafting')status=draft?.paused?'Paused. Carry on picks up from the last sentence.':'The finished part is safe. Try again picks up from the last whole beat.';
  else if(pencil||state.draft&&['pending','stale'].includes(state.draft.status))status='In pencil. Your book has not changed yet.';
  else if(state.scene.prose.trim())status='Saved scene. A new one waits until you keep it.';
  else status='Say how you want this scene, or just press Write.';
 }
 async function run(label:string,fn:()=>Promise<unknown>){
  if(busy)return;
  busy=label;problem='';
  try{await fn()}catch(e){problem=(e as Error).message}finally{busy=''}
 }
 function stop(){source?.close();source=undefined;timers.forEach(clearTimeout);timers=[]}

 /** An answer in words. The page stays as it is while it comes in. */
 function hear(id:string){
  stop();talking=id;answer='';problem='';status='Thinking about your scene';
  if(view==='page')show(wide?'both':'chat');
  if(!mine)mine=[...state?.chat?.said||[]].reverse().find(m=>m.who==='you')?.text||'';
  if(state?.chat&&state.chat.said.at(-1)?.text===mine)state.chat.said=state.chat.said.slice(0,-1);
  const words=mine,es=source=new EventSource('/api/turns/'+id+'/stream');
  const on=(name:string,fn:(data:any)=>void)=>es.addEventListener(name,e=>{if(source!==es)return;const raw=(e as MessageEvent).data;fn(raw===undefined?undefined:JSON.parse(raw))});
  es.onopen=()=>{answer=''};
  on('text',delta=>{answer+=delta;void tick().then(()=>bottom(true))});
  const over=async(failed='')=>{
   if(source!==es)return;
   stop();
   try{await load(scene?.id)}catch(e){failed=(e as Error).message}
   talking=answer=mine='';
   if(failed&&failed!=='Stopped.'){problem=failed;if(!said.trim())said=words}
   describe();await tick();bottom();
  };
  on('done',()=>void over());
  on('error',d=>{if(d===undefined){status='Lost the connection. It is still answering, and this page will catch up';return}void over(d.message||'Something went wrong. Try again.')});
 }
 /** New words are followed, unless the writer has scrolled up to read. */
 function bottom(gently=false){
  const s=wide?thread:view==='chat'?document.scrollingElement:null;
  if(s&&(!gently||s.scrollHeight-s.scrollTop-s.clientHeight<(wide?140:280)))s.scrollTop=s.scrollHeight;
 }
 /** Shows the scene, the chat or both. Each side comes back where it was left. */
 function show(to:SplitView){
  if(to===view)return;
  const s=scroller();
  if(view!=='chat'&&s)resting.page=s.scrollTop;
  const fresh=view==='page';
  view=to;
  void tick().then(()=>{const back=scroller();if(to!=='chat'&&back&&resting.page!==undefined&&!(writing&&follow))back.scrollTop=resting.page;if(to!=='page'&&(fresh||!wide))bottom();place()});
 }
 /** Only what the writer picks is remembered, not a side that opened by itself. */
 function choose(to:SplitView){show(to);keepSplit('desk',wide?{view:to}:{small:to})}

 function watch(id:string){
  stop();talking=answer=mine='';writing=true;status='Gathering what this scene needs';saved=false;job=id;editing=null;at=-1;
  if(view==='chat')show(wide?'both':'page');
  const es=source=new EventSource('/api/turns/'+id+'/stream');
  const on=(name:string,fn:(data:any)=>void)=>es.addEventListener(name,e=>{if(source!==es)return;const raw=(e as MessageEvent).data;fn(raw===undefined?undefined:JSON.parse(raw))});
  // Joining, or joining again after a lost connection, replays the job from its start.
  es.onopen=()=>{text='';base='';log=[];known=new Set();forks=[];notes=[];strikes=[];status='Gathering what this scene needs'};
  on('read',cards=>{arrive(cards,!text);log=[...log,'Read '+cards.map((c:DeskCard)=>c.title).join(', ')]});
  on('progress',d=>{if(d?.message){status=d.message;log=[...log,d.message]}});
  on('text',delta=>{text+=delta;if(follow)void tick().then(toEnd)});
  on('checkpoint',c=>{text=base=c.text});
  on('restart',()=>{text=base});
  on('rule',d=>{log=[...log,'Learned a rule: '+d.rule]});
  on('note',n=>{notes=[...notes,n]});
  on('fork',f=>{
   forks=[...forks.filter(x=>x.id!==f.id),f];
   status=f.answer?'Going on with: '+f.answer:'It needs one choice from you before it goes on';
   if(!f.answer&&view==='chat')show(wide?'both':'page');
   if(!f.answer&&follow)void tick().then(toEnd);
  });
  on('strike',h=>{strikes=[...strikes,h];if(text.includes(h.line))text=text.replace(h.line,()=>h.new);status='Changed a line that broke a rule of yours';log=[...log,'Changed a line for your rule: '+h.rule]});
  on('mood',m=>{mood=m});
  on('written',()=>{status='The scene is done. Looking for anything new for your cards';log=[...log,'Finished the scene']});
  on('done',()=>finish(id));
  on('error',d=>{
   if(d===undefined){status='Lost the connection. It is still writing, and this page will catch up';return}
   problem=d.message==='Stopped.'?'':/output limit/i.test(d.message)?'The writing was cut off before the end, twice.':d.message||'Something went wrong. Try again.';
   void finish(id);
  });
 }
 async function finish(id:string){
  source?.close();source=undefined;
  const message=problem;
  try{await load(scene?.id)}catch(e){problem=(e as Error).message;writing=false;return}
  problem=message||(state?.turn?.id===id&&state.turn.status==='done'&&state.turn.error)||'';
  const count=state?.changes?.length||0;
  if(count)log=[...log,'Noticed '+count+(count===1?' card change':' card changes')];
  const late=notes.filter(n=>n.used===false).map(n=>n.text).join(' ');
  if(late&&pencil&&!said.trim()){said=late;status='Your last note came as the writing ended. Press Send to use it.'}
  else if(pencil)status='Done. Keep the scene if you like it, or ask for it another way.';else describe();
 }
 /** While it writes, words are a note or an answer. Once a scene is written, the server works out whether they are talk or a request. */
 /** Anything typed while it was reading stays in the box. */
 const sentNow=(words:string)=>{if(said.trim()===words)said=''};
 async function send(update=false,passage='',here=false){
  if(!scene||busy||talking||planning)return;
  const words=(passage?why:said).trim(),cards=brought.map(c=>c.id),target=scene.id;
  if(writing){if(words)await tellIt(words);return}
  if(written&&!words&&!update)return;
  let meant:string|undefined;
  // A choice of paragraph, or Update scene, says plainly what is wanted. Everything typed is read by the planner first.
  if(words&&!passage&&!update&&!here&&planner)try{
   if(written){mine=words;void tick().then(()=>bottom())}
   const plan=await planner.ask(words);
   if(plan.do!=='here'){mine='';sentNow(words);problem='';if(plan.do!=='go'&&scene?.id===target)await load(target);return}
   meant=plan.kind;
  }catch(e){mine='';problem=(e as Error).message;return}
  if(scene?.id!==target)return;
  if(written&&!passage&&!update){mine=words;void tick().then(()=>bottom())}
  await run(update?'Getting ready…':written?'Reading what you said…':'Getting ready…',async()=>{
   let sent;
   try{sent=await api(path,'POST',{action:update?'update':passage?'revise':written?'say':'write',scene:target,...(meant&&written?{kind:meant}:{}),...(update?{}:{text:words}),cards,...(passage?{passage}:{})})}catch(e){mine='';throw e}
   const {turnId,kind}=sent,change=!!passage||['change','update'].includes(kind);
   if(!passage&&!update)sentNow(words);
   if(kind==='chat'){hear(turnId);return}
   follow=!change;
   why='';whyOpen=false;text=change?onPage:'';arrived=0;read=[];mood='calm';log=update?[]:words?['You asked: '+words]:[];
   watch(turnId);
   asked=words||(update?'Update the scene from our chat.':'');void tick().then(()=>bottom());
  });
 }
 const tellIt=(words:string,fork?:string)=>run('Passing that on…',async()=>{
  const heard=await api(path,'POST',{action:'tell',turn:job,text:words,fork:fork||asking?.id});
  if(!fork)said='';
  if(heard.kind==='note')status=heard.used?'Noted. It is used from the next beat.':'Noted. This is the last beat, so you can use it when the scene is done.';
 });
 /** Reactions rework the pencil only, and each one can be taken back. */
 const rework=(label:string,body:object,done:string)=>run(label,async()=>{
  const result=await api(path,'POST',{id:draft?.id,...body});
  at=-1;editing=null;await load(scene?.id);
  status=done+(result.offered?' There is a rule for you to look at on the right.':'');
 });
 const again=()=>run('Trying again…',async()=>{follow=true;const {turnId}=await api(path,'POST',{action:'again',turn:state?.turn?.id});watch(turnId)});
 const halt=()=>run(talking?'Stopping…':'Pausing…',()=>api(path,'POST',{action:'stop',turn:talking||job}));
 async function settle(action:'keep'|'return'|'undo',id:string,done:string,force=false){
  await run('Saving…',async()=>{
   try{
    await api(path,'POST',{action,id,force});
    await load(scene?.id);status=done;
   }catch(e:any){
    if(e.data?.reason!=='changed'||action==='undo')throw e;
    await load(scene?.id);clash=id;
   }
  });
 }
 async function keepAll(){
  await run('Saving…',async()=>{
   const missed=[];
   for(const c of changes.filter(c=>c.status==='pending'))try{await api(path,'POST',{action:'keep',id:c.id})}catch{missed.push(c.title)}
   await load(scene?.id);
   if(missed.length)problem='These changed since and were left for you to check: '+missed.join(', ')+'.';else status='Kept. Each one still has its own Undo.';
  });
 }
 const newChat=()=>run('Writing a page of notes from this chat…',async()=>{
  const result=await api(path,'POST',{action:'new-chat',scene:scene?.id});
  chats=null;await load(scene?.id);
  status=result.notes?'New chat. It starts from a page of notes, and still knows your whole book.':result.problem||'This chat is already fresh.';
 });
 const showChats=()=>run('Finding earlier chats…',async()=>{chats=chats?null:await api('/novels/'+novel+'/chats?scope='+scene?.id)});
 const resume=(id:string)=>run('Opening that chat…',async()=>{await api('/novels/'+novel+'/chats/'+id+'/resume','POST');chats=null;await load(scene?.id);status='Carrying on that chat.'});

 const home=(card:{id:string;type:string})=>'/n/'+novel+'/'+({premise:'premise',outline:'outline',character:'characters',group:'characters',relationship:'characters',arc:'arcs',setting:'world',rule:'world',object:'world',event:'world',style:'styles',plot:'plots',secret:'plots',theme:'plots',question:'plots'} as Record<string,string>)[card.type]+'/'+card.id;
 const link=(card:{id:string;type:string})=>['chapter','scene','beat'].includes(card.type)?'/n/'+novel+'/chapters/'+card.id:home(card);
 async function look(id:string){
  await run('Opening the card…',async()=>{opened=(await api('/cards/'+id)).card;await tick();openedDialog?.showModal()});
 }

 /** Beside its cards the page scrolls by itself. On a phone everything scrolls together. */
 const scroller=()=>wide?sheet:document.scrollingElement as HTMLElement|null;
 const toEnd=()=>{const s=view==='chat'?null:scroller();if(s&&follow)s.scrollTop=s.scrollHeight};
 const toTop=()=>{const s=scroller();if(s)s.scrollTop=0};
 const tieFor=(id:string)=>sheet?.querySelector(`[data-tie~="${id}"]`);
 /** Threads run only between things that are both on screen. */
 function place(){
  if(!desk||!sheet||!wide||view==='chat'){threads=[];return}
  const box=sheet.getBoundingClientRect(),origin=desk.getBoundingClientRect(),active=new Set([lit,flash].filter(Boolean));
  threads=[...active].flatMap(id=>{
   const card=document.getElementById('card-'+id)?.getBoundingClientRect(),line=tieFor(id)?.getClientRects()[0];
   const side=document.getElementById('card-'+id)?.closest('.edge')?.getBoundingClientRect();
   if(!card||!line||!side||line.top<box.top||line.bottom>box.bottom)return [];
   // In a narrow window the cards sit above and below the page, so the thread runs down or up instead of across.
   const over=side.bottom<=box.top+1,under=side.top>=box.bottom-1;
   if(over||under){
    const x=card.left+Math.min(28,card.width/2);
    if(x<side.left||x>side.right)return [];
    const x1=x-origin.left,x2=line.left+Math.min(28,line.width/2)-origin.left,y1=(over?card.bottom:card.top)-origin.top,y2=(over?line.top:line.bottom)-origin.top,m=(y1+y2)/2;
    return [{id,d:`M${x1} ${y1}C${x1} ${m} ${x2} ${m} ${x2} ${y2}`}];
   }
   if(card.top+24<side.top||card.top+24>side.bottom)return [];
   const fromLeft=card.left<line.left;
   const x1=(fromLeft?card.right:card.left)-origin.left,x2=(fromLeft?line.left:line.right)-origin.left,y1=card.top+24-origin.top,y2=line.top+line.height/2-origin.top,m=(x1+x2)/2;
   return [{id,d:`M${x1} ${y1}C${m} ${y1} ${m} ${y2} ${x2} ${y2}`}];
  });
 }
 async function light(id:string){lit=id;await tick();place()}
 async function find(id:string){
  await light(id);
  follow=false;
  tieFor(id)?.scrollIntoView({block:'center',behavior:quiet?'auto':'smooth'});
 }
 function scrolled(){
  const s=scroller();
  if(s&&writing&&view!=='chat')follow=s.scrollHeight-s.scrollTop-s.clientHeight<90;
  place();
 }
 $: if(left||changes)void tick().then(()=>{if(!dead)place()});
 const label=(type:string)=>({style:'Voice',object:'Object',setting:'Place'} as Record<string,string>)[type]||type[0].toUpperCase()+type.slice(1);

 said=unsent(novel,'desk');
 $: keepUnsent(novel,'desk',said);
 onMount(()=>{
  const width=matchMedia(phone),motion=matchMedia('(prefers-reduced-motion:reduce)');
  const fit=()=>{const was=wide;wide=!width.matches;calm=motion.matches;if(was!==wide)view=splitView('desk',wide);place()};
  chatWide=splitWidth('desk');wide=!width.matches;view=splitView('desk',wide);fit();
  // Anything that changes the size of the page moves the threads: the divider, the window, or cards arriving.
  const sized=new ResizeObserver(()=>{place();if(wide&&atEnd)bottom()});if(sheet)sized.observe(sheet);if(thread)sized.observe(thread);
  width.addEventListener('change',fit);motion.addEventListener('change',fit);
  const query=$page.url.searchParams;
  void run('Opening your scene…',async()=>{
   await load(query.get('scene'));
   if(!writing)describe();
   const card=query.get('card');
   if(card){const found=(await api('/cards/'+card)).card;if(found.novel_id===novel){brought=[{id:found.id,type:found.type,title:found.title,line:found.body.split('\n').find((l:string)=>l.trim()&&!l.startsWith('#'))||''}];status='“'+found.title+'” will be read with your next request.'}}
  });
  return()=>{sized.disconnect();width.removeEventListener('change',fit);motion.removeEventListener('change',fit)};
 });
 // Words being edited in the pencil version live only on this page until Done editing.
 beforeNavigate(n=>{if(editing!==null&&editing!==(draft?.text||'')&&(n.type==='leave'||!confirm('Leave without saving your edits to this scene?')))n.cancel()});
 onDestroy(()=>{dead=true;stop();clearTimeout(flashTimer)});
</script>

<svelte:head><title>{scene?.title||places.desk.name} · {state?.novel.title||'Reefnote'}</title></svelte:head>
<svelte:window on:resize={place} on:scroll={scrolled}/>

<DeskRoom mood={room} {quiet}/>
<main class="desk desk-page show-{view}" class:quiet bind:this={desk} use:deskBars style:--chat-wide={chatWide?chatWide+'px':null}>
 <DeskNav {novel} at="desk" title={state?.novel.title||''} cards={scene?'/n/'+novel+'/chapters/'+scene.id:'/n/'+novel+'/chapters'}>{#if scene}<button disabled={!!busy} on:click={newChat}>New chat</button>{/if}<button disabled={!state} on:click={()=>reading=true}>Read the book</button>
  <svelte:fragment slot="pick">{#if state?.scenes.length}<label class="scene"><span class="sr">Scene</span><select value={scene?.id} disabled={!!busy} on:change={e=>open(e.currentTarget.value)}>
   <SceneOptions scenes={state.scenes} plots={state.plots} name={s=>(s.chapter?s.chapter+' · ':'')+s.title+(s.pencil?' (in pencil)':s.words?'':' (not written)')}/>
  </select></label>{/if}</svelte:fragment>
 </DeskNav>

 <div class="stage"><div class="spread">
 <aside class="edge" bind:this={sideL} on:scroll={place} aria-label="What it read">
  {#if brought.length||left.length}<h2>From your book</h2>{/if}
  {#each brought.filter(b=>!left.some(c=>c.id===b.id)) as c (c.id)}
   <article class="slip"><button class="face" on:click={()=>look(c.id)}><b>{c.title}</b><span>{c.line}</span><small>Brought by you</small></button><button class="link" on:click={()=>brought=brought.filter(b=>b.id!==c.id)}>Leave it out</button></article>
  {/each}
  {#each left.slice(0,shown) as c (c.id)}
   <article class="slip in" class:lit={lit===c.id||flash===c.id} id="card-{c.id}" on:mouseenter={()=>light(c.id)} on:mouseleave={()=>light('')}>
    <button class="face" title={c.reason} on:focus={()=>light(c.id)} on:blur={()=>light('')} on:click={()=>look(c.id)}><b>{c.title}</b>{#if c.line}<span>{@html renderProse(c.line)}</span>{/if}<small>{label(c.type)}</small></button>
    {#if used.has(c.id)&&!writing}<button class="link" on:click={()=>find(c.id)}>Find it in the scene</button>{/if}
   </article>
  {/each}
  {#if left.length>shown}<details class="more" on:toggle={place}><summary>and {left.length-shown} more</summary>{#each left.slice(shown) as c (c.id)}<button on:click={()=>look(c.id)}>{c.title} <small>{label(c.type)}</small></button>{/each}</details>{/if}
 </aside>

 <section class="sheet" bind:this={sheet} on:scroll={scrolled} aria-label="The page" aria-busy={writing}>
  {#if scene}
   <h1>{scene.title}</h1>
   {#if scene.body||scene.beats.length}<div class="plan">{#if scene.body}<Markdown text={scene.body}/>{/if}{#if scene.beats.length}<ol>{#each scene.beats as b}<li><b>{b.title}.</b>{#if b.body}{" "+b.body}{/if}</li>{/each}</ol>{/if}</div>{/if}
   {#if !writing&&editing===null}<SceneSetup {novel} scene={scene.id} written={!!scene.prose.trim()} changed={()=>void load(scene?.id).catch(e=>{problem=e.message})}/>{/if}
   {#if saved}<p class="note">This is your saved scene. The new one is still in pencil.</p>{/if}
   <div class="prose" class:pencil={!saved&&(writing||pencil||partial)}>
    {#if editing!==null}<label><span class="sr">Edit the scene</span><textarea class="edit" bind:value={editing}></textarea></label>{:else}
    {#each blocks as block,p}<div class="para" class:on={at===p}><p>{#each block as s,i}{@const tie=tiedAt.get(p+':'+i)}{@const old=struck.get(s.text)}{#if old}<del>{@html renderProse(old)}</del>{' '}{/if}{#if tie}<mark data-tie={tie.join(' ')} class:hot={tie.includes(lit)||tie.includes(flash)}>{@html renderProse(s.text)}</mark>{:else if old||marks.has(s.text)}<ins>{@html renderProse(s.text)}</ins>{:else}{@html renderProse(s.text)}{/if}{s.gap}{/each}</p>
     {#if react}<button class="dots" aria-label="React to paragraph {p+1}" aria-expanded={at===p} on:click={()=>{at=at===p?-1:p;whyOpen=false;why=''}}>⋯</button>
      {#if at===p}<div class="react">
       <button disabled={!!busy} on:click={()=>rework('Saving that as an example…',{action:'more',passage:raw[p]},'Saved. New scenes will learn from that passage.')}>More like this</button>
       <button disabled={!!busy} on:click={()=>rework('Cutting it…',{action:'cut',passage:raw[p]},'Cut.')}>Cut it</button>
       <button aria-expanded={whyOpen} on:click={()=>whyOpen=!whyOpen}>Tell it why</button>
       {#if whyOpen}<form class="why" on:submit|preventDefault={()=>send(false,raw[p])}><input aria-label="What is wrong with this paragraph?" placeholder="What is wrong with it?" bind:value={why}/><button class="yes" disabled={!!busy||!why.trim()}>Rewrite it</button></form>{/if}
      </div>{/if}{/if}</div>{/each}{/if}
    {#if asking}{@const q=asking}<div class="fork" role="group" aria-label="A choice for you"><b>{q.question}</b><div>{#each q.options as option}<button disabled={!!busy} on:click={()=>tellIt(option,q.id)}>{option}</button>{/each}</div><small>Or answer in your own words in the message box.</small></div>{/if}
    {#if writing}{#each notes as n}<p class="note pin">Your note: {n.text}</p>{/each}{/if}
    {#if writing&&!text&&!asking}<p class="note">The first lines are on their way.</p>{/if}
    {#if !writing&&!blocks.length&&editing===null}<p class="note">Nothing written yet.</p>{/if}
   </div>
   {#if hits.length&&!writing}<details open><summary>Lines it changed for your rules</summary><ul>{#each hits as h}<li><del>{h.line}</del> {h.new} <small>{h.rule}</small></li>{/each}</ul></details>{/if}
   {#if editing!==null&&draft}<div class="verdict"><button class="yes" disabled={!!busy||!editing.trim()} on:click={()=>rework('Saving your edits…',{action:'edit',from:draft?.text,text:editing},'Your edits are in the pencil version.')}>Done editing</button><button disabled={!!busy} on:click={()=>editing=null}>Leave it as it was</button></div>
   {:else if !writing&&draft}
    <div class="verdict">
     {#if clash===draft.id||draft.status==='stale'}<p>You changed this scene after the draft began. Your saved words are untouched. Compare them, then choose.</p>{/if}
     {#if partial}<button class="yes" disabled={!!busy} on:click={again}>{stopped?'Carry on':'Try again'}</button><button disabled={!!busy} on:click={()=>saved=!saved}>{saved?'Show the unfinished one':'Show the saved scene'}</button>
     {:else if pencil}
      <button class="yes" disabled={!!busy} on:click={()=>settle('keep',draft.id,'Kept. It is part of your book now.',clash===draft.id||draft.status==='stale')}>{clash===draft.id||draft.status==='stale'?'Keep the new one anyway':'Keep this scene'}</button>
      <button disabled={!!busy} on:click={()=>settle('return',draft.id,'Handed back. Your saved scene is as it was.')}>Hand it back</button>
      {#if scene.prose.trim()}<button disabled={!!busy} on:click={()=>{saved=!saved;toTop()}}>{saved?'Show the new one':'Show the saved scene'}</button>{/if}
     {:else if draft.undoable}<span>{draft.status==='accepted'?'In your book.':'You handed the last version back.'}</span><button disabled={!!busy} on:click={()=>settle('undo',draft.id,draft.status==='accepted'?'Undone. Your earlier text is back, and this version is in pencil again.':'Back in pencil.')}>{draft.status==='accepted'?'Undo':'Bring it back'}</button>
      {#if draft.status==='accepted'&&next}<button class="yes" disabled={!!busy} on:click={()=>open(next.id)}>Next scene</button>{/if}{/if}
     {#if react}<button disabled={!!busy} on:click={()=>{at=-1;editing=draft?.text||''}}>Edit the words</button>{#if draft.back}<button disabled={!!busy} on:click={()=>rework('Taking it back…',{action:'back'},'Taken back.')}>Take back: {draft.back.toLowerCase()}</button>{/if}{/if}
     {#if failed&&!partial}<button disabled={!!busy} on:click={again}>{stopped?'Carry on':'Try again'}</button>{/if}
     <span class="words">{words.toLocaleString()} words</span>
    </div>
   {:else if failed}<div class="verdict"><button class="yes" disabled={!!busy} on:click={again}>{stopped?'Carry on':'Try again'}</button></div>{/if}
   {#if !writing&&editing===null&&state?.versions?.length}<details class="versions"><summary>Earlier versions ({state.versions.length})</summary><p class="note">Use one to bring it back in pencil. The version on the page now joins this list, so you can switch back.</p>
    <ul>{#each state.versions as v (v.id)}<li><span>{v.asked||'An earlier draft'}<small>{new Date(v.at).toLocaleString(undefined,{day:'numeric',month:'short',hour:'numeric',minute:'2-digit'})} · {v.words.toLocaleString()} words{v.kept?' · You kept this one':''}</small></span><button disabled={!!busy||!!talking} aria-label="Use the version: {v.asked}" on:click={()=>rework('Bringing it back…',{action:'version',scene:scene?.id,id:v.id},'That version is back, in pencil.').then(toTop)}>Use this one</button></li>{/each}</ul></details>{/if}
   {#if state?.chat?.notes}<details><summary>Notes from the last chat</summary><Markdown text={state.chat.notes}/></details>{/if}
   {#if log.length}<details><summary>Everything it did</summary><ul>{#each log as line}<li>{line}</li>{/each}</ul></details>{/if}
   {#if chats}<div class="chats"><h2>Earlier chats about this scene</h2>{#each chats as c}<button disabled={writing||!!busy} on:click={()=>resume(c.id)}><span>{c.preview||'Notes only'}</span><small>{new Date(c.created_at).toLocaleDateString(undefined,{day:'numeric',month:'long',year:'numeric'})} · {c.message_count} messages</small></button>{:else}<p class="note">There are none yet.</p>{/each}</div>{/if}
   {#if !writing}<button class="link" disabled={!!busy} on:click={showChats}>{chats?'Hide earlier chats':'Earlier chats'}</button>{/if}
  {:else if state}
   <h1>Nothing to write yet</h1><p class="note">This is where scenes get written, and this book has none. Add a chapter and a scene, with a line about what happens, then come back.</p><a class="btn" href="/n/{novel}/chapters">Add a scene</a> <a class="btn ghost" href="/n/{novel}/night">Think it through first</a>
  {/if}
 </section>

 <aside class="edge right" bind:this={sideR} on:scroll={place} aria-label="What is changing">
  {#if changes.length}<h2>Changing in your book</h2>{/if}
  {#each changes as c (c.id)}
   <article class="slip in" class:lit={lit===c.id} class:gone={c.status==='rejected'} class:draft={c.status==='pending'||c.status==='stale'} id="card-{c.id}" on:mouseenter={()=>light(c.id)} on:mouseleave={()=>light('')}>
    <b>{c.title}</b><p class:new={c.status!=='accepted'}>{c.line}</p>
    <small>{c.status==='accepted'?'In your book':c.status==='rejected'?'Handed back':c.kind==='new'?'New '+label(c.type).toLowerCase():'One line added'}</small>
    {#if c.status==='stale'||clash===c.id}<p class="why">This card changed since. <a href={c.card?link({id:c.card,type:c.type}):'#'}>See it</a> and add the line there, or hand this back.</p>{/if}
    <div class="row">
     {#if c.status==='pending'}<button class="yes" disabled={!!busy} aria-label="Keep {c.title}" on:click={()=>settle('keep',c.id,'“'+c.title+'” is in your book.')}>Keep</button>{/if}
     {#if ['pending','stale'].includes(c.status)}<button disabled={!!busy} aria-label="Hand back {c.title}" on:click={()=>settle('return',c.id,'Handed back. It will not be suggested again.')}>Hand back</button>{/if}
     {#if ['accepted','rejected'].includes(c.status)}<button disabled={!!busy} aria-label="Undo {c.title}" on:click={()=>settle('undo',c.id,'Undone.')}>Undo</button>{/if}
     {#if quotes.some(q=>q.card===c.id)}<button aria-label="Show where {c.title} comes from" on:focus={()=>light(c.id)} on:click={()=>find(c.id)}>Where?</button>{/if}
    </div>
   </article>
  {/each}
  {#if waiting>3}<button class="all" disabled={!!busy} on:click={keepAll}>Keep all {waiting}</button>{/if}
 </aside>

 </div></div>

 {#if wide&&view==='both'}<SplitDivider bind:width={chatWide} onDone={w=>keepSplit('desk',{width:w})}/>{/if}
 <section class="chat" aria-label="Your chat about this scene">
  {#if wide}<header><h2>Chat</h2><SplitViews {view} page="Scene" onChoose={choose}/></header>{/if}
  <div class="thread" bind:this={thread} on:scroll={()=>{if(thread)atEnd=thread.scrollHeight-thread.scrollTop-thread.clientHeight<40}} role="log" tabindex="-1">
   {#each chat as m (m.id)}<div class="said {m.who}">{#if m.who==='reefnote'}<Markdown text={m.text}/>{:else}<p>{m.text}</p>{/if}{#if m.told}<ul>{#each m.told as t}<li>{t}</li>{/each}</ul>{/if}{#if m.problem&&m.problem!=='Stopped.'}<small>{m.problem}</small>{:else if m.problem}<small>You stopped this.</small>{/if}</div>{/each}
   {#if mine||asked}<div class="said you"><p>{mine||asked}</p></div>{/if}
   {#if talking&&answer}<div class="said reefnote"><Markdown text={answer}/></div>{/if}
   {#if state&&scene&&!chat.length&&!mine&&!asked&&!writing}<p class="empty">{written?'Ask about this scene, think an idea through, or say what to change. Talking never changes the scene. Update scene does, once you have decided.':'Say how you want this scene, or just press Write. Once it is written, you can talk about it here.'}</p>{/if}
  </div>
 </section>

 <form class="talk" on:submit|preventDefault={()=>send()}>
  {#if scene}<Planner bind:this={planner} bind:working={planning} bind:note={planNote} {novel} at="desk" scene={scene.id} busy={!!busy||writing||!!talking} on:change={()=>{if(!writing&&!talking&&scene)void load(scene.id).catch(e=>{problem=e.message})}} on:scene={e=>open(e.detail)} on:words={e=>{said=e.detail}} on:here={e=>{said=e.detail;void send(false,'',true)}}/>{/if}
  <div class="top"><p class="status" role="status">{busy||planNote||status}</p>{#if scene&&(!wide||view==='page')}<SplitViews {view} {wide} page="Scene" onChoose={choose}/>{/if}</div>
  {#if problem}<p class="problem" role="alert">{problem}</p>{/if}
  <textarea rows="1" aria-label="Talk to the Co-writer" placeholder={asking?'Or answer in your own words':writing?wide?'Add a note. It is used from the next beat':'Add a note':written?wide?'Ask, change something, or say “write it fresh”':'Ask, change, or “write it fresh”':wide?'Say how you want this scene, or just press Write':'How should it go?'} bind:value={said} disabled={!scene||editing!==null} on:keydown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();void send()}}}></textarea>
  <div class="acts">{#if writing}<button type="button" disabled={!!busy} on:click={halt}>Pause</button>{#if said.trim()}<button class="go" disabled={!!busy}>{asking?'Answer':'Add note'}</button>{/if}
  {:else if talking}<button type="button" disabled={!!busy} on:click={halt}>Stop</button>
  {:else}{#if written&&state?.chat?.open}<button type="button" disabled={!!busy||!state?.ready||editing!==null} on:click={()=>send(true)}>Update scene</button>{/if}<button class="go" disabled={!scene||!!busy||planning||!state?.ready||editing!==null||written&&!said.trim()}>{written?'Send':'Write'}</button>{/if}</div>
 </form>
 <svg class="threads" aria-hidden="true">{#each threads as t (t.id)}<path d={t.d} pathLength="1"/>{/each}</svg>
</main>

{#if reading&&state}<DeskReader {novel} title={state.novel.title} at={scene?.id} on:close={()=>reading=false}/>{/if}
{#if opened}<dialog class="open-card" bind:this={openedDialog} on:close={()=>opened=null} aria-label={opened.title}>
 <h2>{opened.title}</h2><small>{label(opened.type)}</small><Markdown text={opened.body||'This card has no notes yet.'}/>
 <div class="row"><button class="btn" on:click={()=>openedDialog?.close()}>Close</button><button class="btn ghost" on:click={()=>goto(link(opened))}>Open in the story bible</button></div>
</dialog>{/if}

<style>
 /* The page and the chat are places in one grid, so a view only says where each goes. The bar at the top is never part of it. */
 .desk{--chat:clamp(320px,var(--chat-wide,clamp(360px,36vw,580px)),calc(100vw - 420px));position:relative;z-index:1;height:100dvh;color:var(--desk-text);display:grid;grid-template:auto minmax(0,1fr) auto/minmax(0,1fr) auto;padding:0 var(--gutter);font-size:15px}
 .show-both{grid-template-columns:minmax(0,1fr) auto calc(var(--chat) - var(--gutter))}
 .stage{grid-area:2/1/3/-1;min-width:0;container-type:inline-size}.show-both .stage{grid-area:2/1/4/2;padding-right:12px}.show-chat .stage,.show-page .chat{display:none}
 .spread{height:100%;display:grid;grid-template:minmax(0,1fr)/minmax(190px,260px) minmax(0,700px) minmax(190px,260px);justify-content:center;gap:0 32px}
 .show-both>:global(.divider){grid-area:2/2/4/3}
 .chat{grid-area:2/1/3/-1;min-width:0;min-height:0;display:flex;flex-direction:column;background:var(--desk-bar);margin:0 calc(-1*var(--gutter));padding:0 var(--gutter)}
 .show-both .chat{grid-area:2/3;margin-left:0;padding-left:8px}.chat>header{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 0 10px}.chat h2{font:600 19px var(--serif);margin:0}
 .show-chat :is(.chat>header,.thread,.empty){width:100%;max-width:760px;margin-inline:auto}
 .sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
 .desk>:global(header){grid-area:1/1/2/-1;justify-self:center;margin:0}
 .scene{display:block;min-width:0}.scene select{width:100%;min-height:44px;border-radius:22px;border:1px solid var(--desk-line);background-color:var(--desk-fill);color:var(--desk-text);font:500 15px var(--ui)}.scene select :global(option),.scene select :global(optgroup){color:var(--ink);background:var(--paper)}
 .desk :focus-visible{outline:3px solid var(--desk-gold);outline-offset:2px}
 .edge{display:flex;flex-direction:column;gap:12px;overflow:auto;padding:22px 6px 20px;scrollbar-width:thin;scrollbar-color:var(--desk-line) transparent}
 .edge h2{font:500 15px var(--ui);margin:0;color:var(--desk-dim)}
 .slip{flex:none;background:var(--paper);color:var(--ink);border-radius:var(--radius);padding:12px 14px;box-shadow:var(--shadow);transition:box-shadow .4s,opacity .4s}
 .slip b{display:block;font:600 17px/1.3 var(--serif);padding-bottom:6px;margin-bottom:6px;border-bottom:1px solid var(--line)}
 .slip p,.slip .face span{display:block;margin:0;font:15px/1.45 var(--serif)}
 .slip small{display:block;margin-top:6px;font-size:13px;color:var(--dim)}
 .slip .face{display:block;width:100%;padding:0;border:0;background:none;text-align:left}
 .slip.lit{box-shadow:0 0 0 3px var(--desk-gold),0 0 30px var(--desk-gold-soft)}
 .slip.draft{outline:1.5px dashed var(--accent);outline-offset:-5px}
 .slip .new{color:var(--accent)}.slip.gone{opacity:.66}.slip.gone p{text-decoration:line-through}
 .slip .why{font:14px/1.45 var(--ui);color:var(--pending-ink);margin-top:8px}.slip .why a{color:inherit}
 .row{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
 .row button:not(.btn){min-height:40px;border:0;background:none;border-radius:20px;padding:0 12px;font-weight:600;font-size:14px;color:var(--accent)}
 .slip .row{gap:2px}.slip .row button{padding:0 9px!important}
 .row button.yes{background:var(--accent)!important;color:var(--accent-ink)!important}
 .link{border:0;background:none;color:var(--accent);font-weight:600;font-size:14px;min-height:36px;padding:0;text-align:left}.link:hover{text-decoration:underline}
 .more summary{color:var(--desk-dim);min-height:36px;font-size:14px}.more button{display:block;width:100%;text-align:left;border:0;background:none;color:var(--desk-text);min-height:36px;font:15px var(--serif)}.more small{color:var(--desk-dim);font:13px var(--ui)}
 .all{min-height:44px;border-radius:22px;border:1px solid var(--desk-line);background:var(--desk-fill);color:var(--desk-text);font-weight:600}
 .sheet{background:var(--paper);color:var(--ink);border-radius:6px 6px 0 0;padding:clamp(26px,6cqi,54px) clamp(20px,6.5cqi,64px) 80px;overflow:auto;box-shadow:var(--shadow-lg);overflow-anchor:none}
 h1{font:600 clamp(26px,4cqi,37px)/1.14 var(--serif);margin:0 0 18px;text-wrap:balance}
 .plan{font-size:15px;color:var(--dim);border-left:2px solid var(--line);padding-left:16px;margin-bottom:28px}
 .plan ol{margin:8px 0 0;padding-left:20px}.plan li{margin-bottom:4px}.plan b{color:var(--ink);font-weight:600}
 .prose p{font:19px/1.72 var(--serif);margin:0 0 17px;white-space:pre-line;overflow-wrap:break-word}
 .prose.pencil p{color:color-mix(in srgb,var(--ink) 82%,var(--accent))}
 .note{font:15px/1.55 var(--ui)!important;color:var(--dim)}
 mark{background:none;color:inherit;border-radius:3px;box-shadow:inset 0 -2px var(--desk-gold-soft);transition:background .5s}mark.hot{background:var(--desk-gold-soft)}
 .verdict{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin:30px 0 18px;padding-top:20px;border-top:1px solid var(--line)}
 .verdict p{flex-basis:100%;margin:0;color:var(--pending-ink)}.verdict .words{margin-left:auto;color:var(--dim)}
 .verdict button{min-height:46px;border-radius:23px;border:1px solid var(--line);background:none;padding:0 18px;font-weight:600;font-size:15px}
 .verdict button.yes{background:var(--accent);border-color:var(--accent);color:var(--accent-ink)}
 .sheet details{border-top:1px solid var(--line);padding:6px 0}.sheet summary{min-height:40px;line-height:40px;font-size:14px}.sheet details li{margin-bottom:5px;color:var(--dim)}
 .chats h2{font:600 17px var(--serif)}.chats button{display:block;width:100%;text-align:left;border:1px solid var(--line);background:none;border-radius:var(--radius);padding:12px 14px;margin-bottom:8px}.chats span{display:-webkit-box;-webkit-line-clamp:2;line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}.chats small{color:var(--dim)}
 .talk{grid-area:3/1/4/-1;margin:0 calc(-1*var(--gutter));padding:10px max(var(--gutter),calc(50% + var(--gutter) - 642px)) 14px;background:var(--desk-bar);display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px 10px;align-items:end;z-index:3}
 .show-both .talk{grid-area:3/3;margin-left:0;padding:8px var(--gutter) 14px 8px}.show-both .talk :is(textarea,.acts){grid-column:1/-1}.show-chat .talk{padding-inline:max(var(--gutter),calc(50% + var(--gutter) - 380px))}
 .talk p{grid-column:1/-1;margin:0}.top{grid-column:1/-1;display:flex;align-items:center;justify-content:space-between;gap:12px;min-width:0}.top>:global(.views){flex:none}.status{color:var(--desk-dim);min-height:22px}.problem{background:var(--pending-bg);color:var(--pending-ink);padding:8px 14px;border-radius:var(--radius-s)}
 .thread{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;display:flex;flex-direction:column;gap:14px;padding:6px 8px 12px 0;scrollbar-width:thin;scrollbar-color:var(--desk-line) transparent}
 /* A short chat sits next to the message box, where the next words go. */
 .thread>:global(:first-child){margin-top:auto}.empty{margin:auto 0 0;font:17px/1.55 var(--serif);color:var(--desk-dim)}
 .said{max-width:min(720px,88%);font:17px/1.55 var(--serif);overflow-wrap:break-word}.said p{margin:0;white-space:pre-line}
 .said :global(a){color:var(--desk-gold)}
 .said.you{align-self:flex-end;background:var(--desk-fill);border:1px solid var(--desk-line);border-radius:var(--radius);padding:8px 14px}
 .said.scene{font:15px/1.5 var(--ui);color:var(--desk-dim)}.said ul{margin:4px 0 0;padding-left:20px;color:var(--desk-text)}.said small{display:block;margin-top:4px;font:14px var(--ui);color:var(--desk-dim)}
 .versions ul{list-style:none;margin:0;padding:0}.versions li{display:flex;gap:12px;align-items:center;justify-content:space-between;padding:8px 0;border-top:1px solid var(--line)}.versions li span{color:var(--ink);min-width:0;overflow-wrap:anywhere}.versions small{display:block;color:var(--dim)}
 .versions button{flex:none;min-height:44px;border-radius:22px;border:1px solid var(--line);background:none;color:var(--accent);font-weight:600;padding:0 16px}
 textarea{min-height:50px;max-height:34vh;field-sizing:content;resize:none;border-radius:25px;border:1px solid var(--desk-line);background:var(--desk-fill);color:var(--desk-text);caret-color:var(--desk-text);padding:12px 20px;font:17px/1.45 var(--serif)}
 textarea::placeholder{color:var(--desk-dim);opacity:1}
 .talk button{min-height:50px;border-radius:25px;padding:0 26px;font-weight:600;font-size:16px;border:1px solid var(--desk-line);background:none;color:var(--desk-text)}
 .talk .go{background:var(--desk-gold);border-color:var(--desk-gold);color:var(--desk-gold-ink)}
 .acts{display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end}
 del{color:var(--dim);text-decoration-thickness:2px}ins{text-decoration:underline;text-decoration-color:var(--accent);text-decoration-thickness:2px;text-underline-offset:5px}
 .para{position:relative}.para.on p{background:var(--desk-gold-soft);box-shadow:0 0 0 8px var(--desk-gold-soft);border-radius:2px}
 .dots{position:absolute;right:-48px;top:-4px;width:40px;height:40px;border:0;border-radius:20px;background:none;color:var(--dim);font-size:20px;line-height:1}
 .dots:hover,.dots[aria-expanded=true]{background:var(--soft);color:var(--accent)}
 .react{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 20px}.react button,.fork button{min-height:44px;border:1px solid var(--line);border-radius:22px;background:var(--paper);color:var(--accent);padding:0 16px;font-weight:600;font-size:15px}
 .why{display:flex;gap:8px;flex:1 0 100%}.why input{flex:1;min-width:0;min-height:44px;border:1px solid var(--line);border-radius:22px;padding:0 16px;background:var(--paper);color:var(--ink);font:16px var(--ui)}.why .yes{background:var(--accent);color:var(--accent-ink)}
 .fork{border:2px solid var(--desk-gold);border-radius:var(--radius);padding:18px 20px;margin:24px 0}.fork b{font:600 21px/1.35 var(--serif)}.fork div{display:flex;flex-wrap:wrap;gap:8px;margin:14px 0 10px}.fork button{text-align:left;padding:8px 18px}.fork small{color:var(--dim);font-size:14px}
 .pin{border-left:3px solid var(--desk-gold);padding-left:14px}
 .edit{display:block;width:100%;min-height:60vh;field-sizing:content;max-height:none;border:1px solid var(--line);border-radius:var(--radius);background:var(--paper);color:var(--ink);caret-color:var(--ink);padding:18px;font:19px/1.72 var(--serif)}
 .threads{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:2}
 .threads path{fill:none;stroke:var(--desk-gold);stroke-width:2;stroke-dasharray:1}
 .open-card{border:0;border-radius:var(--radius);background:var(--paper);color:var(--ink);padding:26px 30px;width:min(620px,calc(100vw - 32px));max-height:84dvh;overflow:auto;font:17px/1.6 var(--serif);box-shadow:var(--shadow-lg)}
 .open-card h2{font:600 27px/1.2 var(--serif);margin:0}.open-card small{color:var(--dim);font:14px var(--ui)}.open-card .btn{min-height:44px}
 .open-card::backdrop{background:var(--scrim)}
 /* With less room both sets of cards share one column. With less still, they sit above and below the page. */
 @container (max-width:1019px){
  .spread{grid-template:minmax(0,1fr) auto/minmax(0,1fr) 220px;gap:0 20px}
  .sheet{grid-area:1/1/3/2}.edge{grid-area:1/2;padding:14px 4px 12px}.edge.right{grid-area:2/2;max-height:46vh}.edge.right:has(.slip){border-top:1px solid var(--desk-line)}
 }
 @container (max-width:699px){
  .spread{grid-template:auto minmax(0,1fr) auto/minmax(0,1fr);gap:0}
  .sheet{grid-area:2/1}.edge,.edge.right{flex-direction:row;align-items:flex-start;gap:10px;overflow:auto hidden;padding:6px 4px 12px;border:0;max-height:none}.edge{grid-area:1/1}.edge.right{grid-area:3/1;padding:12px 4px;max-height:230px;overflow:auto}
  .edge:not(:has(.slip)){display:none}.edge h2{flex:none;max-width:78px;padding-top:8px;font-size:14px}
  .edge:not(.right) .slip{max-width:210px;padding:4px 14px}.edge:not(.right) .slip b{border:0;margin:0;padding:0;font-size:15px;line-height:36px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.edge:not(.right) .slip :is(span,small){display:none}
  .edge.right .slip{width:270px}.more{flex:none}.edge .all{flex:none;padding:0 16px}
  .dots{position:static!important;display:block;margin:-18px 0 -6px auto}
 }
 @media(max-width:999px){
  .desk{display:flex;flex-direction:column;height:auto;padding:0 var(--gutter)}.show-page :is(.stage,.spread){display:contents}.desk>:global(header){justify-self:auto;margin:0 calc(-1*var(--gutter))}
  .edge{padding:4px 2px 10px;overflow:visible}.edge:not(:has(.slip)){display:none}
  .edge:not(.right){flex-direction:row;overflow-x:auto;scrollbar-width:none;align-items:flex-start}.edge:not(.right) h2{display:none}
  .edge:not(.right){gap:8px;padding-top:8px}.edge:not(.right) .slip{max-width:200px;padding:0 14px}.edge:not(.right) .face{min-height:44px}.edge:not(.right) .slip small{display:none}.edge:not(.right) .slip b{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.edge:not(.right) .slip b{border:0;margin:0;padding:0;font-size:15px}.edge:not(.right) .slip span,.edge:not(.right) .slip .link{display:none}.more{flex:none}
  .edge.right{padding:18px 2px 24px}
  .sheet{overflow:visible;flex:1 0 auto;border-radius:6px;padding-bottom:30px}
  .talk.talk{position:sticky;bottom:0;padding:6px var(--gutter) max(8px,env(safe-area-inset-bottom))}.show-chat .chat{flex:1 0 auto;margin:0 calc(-1*var(--gutter));padding:0 var(--gutter)}.thread{overflow:visible;padding:14px 0}.prose p{font-size:18px}.threads{display:none}
  .talk .status{font-size:14px;min-height:20px}.talk.talk{grid-template-columns:auto minmax(0,1fr);gap:6px 8px}.top{display:contents}.talk textarea{grid-column:1/-1;order:1}.top>:global(.views){order:2}.acts{order:3;flex-wrap:nowrap}.acts button{min-height:46px;padding:0 10px;font-size:15px;white-space:nowrap}.acts>*{flex:1}.dots{position:static;display:block;margin:-18px 0 -6px auto}
 }
 @media(prefers-reduced-motion:no-preference){
  .desk:not(.quiet) .in{animation:in .6s cubic-bezier(.2,.8,.3,1) both}@keyframes in{from{opacity:0;transform:translateY(30px) rotate(2deg)}}
  .desk:not(.quiet) .threads path{animation:draw .8s both}@keyframes draw{from{stroke-dashoffset:1}}
 }
</style>
