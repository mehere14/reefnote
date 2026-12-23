<script lang="ts">
 import {onDestroy,onMount,tick} from 'svelte';
 import {goto,replaceState} from '$app/navigation';
 import {page} from '$app/stores';
 import {api} from '$lib/api';
 import {quietDesk} from '$lib/appearance';
 import {renderProse} from '$lib/markdown';
 import {nameTies,paragraphs,quoteTie,sentences,type DeskCard,type DeskChange,type Mood,type Tie} from '$lib/desk';
 import DeskRoom from '$lib/components/DeskRoom.svelte';
 import DeskReader from '$lib/components/DeskReader.svelte';
 import Markdown from '$lib/components/Markdown.svelte';

 type Draft={id:string;turn:string;status:string;text:string;mood?:Mood;undoable:boolean};
 type State={novel:{id:string;title:string};ready:boolean;scenes:{id:string;title:string;chapter:string|null;words:number;pencil:boolean}[];
  scene:{id:string;title:string;body:string;chapter:string|null;beats:{id:string;title:string;body:string}[];prose:string;words:number}|null;
  turn?:{id:string;status:string;error:string|null}|null;draft?:Draft|null;changes?:DeskChange[];read?:DeskCard[];chat?:{messages:number;notes:string}};

 const novel=$page.params.novelId!,path='/novels/'+novel+'/desk',shown=5;
 let state:State|undefined,problem='',status='',busy='',said='',writing=false,text='',base='';
 let read:DeskCard[]=[],arrived=0,mood:Mood='calm',log:string[]=[];
 let brought:{id:string;type:string;title:string;line:string}[]=[];
 let lit='',flash='',saved=false,clash='',reading=false,opened:any=null,openedDialog:HTMLDialogElement|undefined,chats:any[]|null=null;
 let source:EventSource|undefined,sheet:HTMLElement|undefined,desk:HTMLElement|undefined,sideL:HTMLElement|undefined,sideR:HTMLElement|undefined;
 let follow=true,threads:{id:string;d:string}[]=[],wide=true,calm=false,dead=false,timers:ReturnType<typeof setTimeout>[]=[],flashTimer:ReturnType<typeof setTimeout>|undefined;

 $: scene=state?.scene;
 $: draft=state?.draft;
 $: changes=writing?[]:state?.changes||[];
 $: pencil=!!draft&&['pending','stale'].includes(draft.status);
 $: partial=!writing&&draft?.status==='drafting';
 $: kept=!!draft&&draft.status==='accepted'&&draft.undoable;
 $: onPage=writing?text:saved||!draft||!(pencil||partial)?scene?.prose||'':draft.text;
 $: blocks=paragraphs(onPage.replace(/^\s*## Draft\s*/i,'')).map(p=>sentences(p));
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
  state=data;clash='';
  if(data.draft?.mood)mood=data.draft.mood;
  const live=data.turn&&['writing','structuring'].includes(data.turn.status);
  if(live)watch(data.turn!.id);
  else{writing=false;arrive(data.read||[],false)}
  await tick();place();
 }
 async function open(id:string){
  stop();text='';log=[];status='';problem='';saved=false;follow=true;mood='calm';known=new Set();chats=null;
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
  else if(partial||state.draft?.status==='drafting')status='The finished part is safe. Try again picks up from the last whole beat.';
  else if(pencil||state.draft&&['pending','stale'].includes(state.draft.status))status='This scene is in pencil. Nothing in your book has changed yet.';
  else if(state.scene.prose.trim())status='This is your saved scene. Ask for a new version and it will stay until you keep the new one.';
  else status='Say how you want this scene, or just press Write.';
 }
 async function run(label:string,fn:()=>Promise<unknown>){
  if(busy)return;
  busy=label;problem='';
  try{await fn()}catch(e){problem=(e as Error).message}finally{busy=''}
 }
 function stop(){source?.close();source=undefined;timers.forEach(clearTimeout);timers=[]}

 function watch(id:string){
  stop();writing=true;saved=false;
  const es=source=new EventSource('/api/turns/'+id+'/stream');
  const on=(name:string,fn:(data:any)=>void)=>es.addEventListener(name,e=>{if(source!==es)return;const raw=(e as MessageEvent).data;fn(raw===undefined?undefined:JSON.parse(raw))});
  // Joining, or joining again after a lost connection, replays the job from its start.
  es.onopen=()=>{text='';base='';log=[];known=new Set();status='Gathering what this scene needs'};
  on('read',cards=>{arrive(cards,!text);log=[...log,'Read '+cards.map((c:DeskCard)=>c.title).join(', ')]});
  on('progress',d=>{if(d?.message){status=d.message;log=[...log,d.message]}});
  on('text',delta=>{text+=delta;if(follow)void tick().then(toEnd)});
  on('checkpoint',c=>{text=base=c.text});
  on('restart',()=>{text=base});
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
  if(pencil)status='Done. Keep the scene if you like it, or ask for it another way.';else describe();
 }
 async function send(){
  if(!scene||writing||busy)return;
  const words=said.trim(),cards=brought.map(c=>c.id),target=scene.id;
  follow=true;
  await run('Getting ready…',async()=>{
   const {turnId}=await api(path,'POST',{action:'write',scene:target,text:words,cards});
   said='';text='';arrived=0;read=[];mood='calm';log=words?['You asked: '+words]:[];
   watch(turnId);
  });
 }
 const again=()=>run('Trying again…',async()=>{follow=true;const {turnId}=await api(path,'POST',{action:'again',turn:draft?.status==='drafting'?draft.turn:state?.turn?.id});watch(turnId)});
 const halt=()=>run('Stopping…',()=>api(path,'POST',{action:'stop',turn:state?.turn?.id&&source?new URL(source.url).pathname.split('/')[3]:''}));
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
 const toEnd=()=>{const s=scroller();if(s&&follow)s.scrollTop=s.scrollHeight};
 const toTop=()=>{const s=scroller();if(s)s.scrollTop=0};
 const tieFor=(id:string)=>sheet?.querySelector(`[data-tie~="${id}"]`);
 /** Threads run only between things that are both on screen. */
 function place(){
  if(!desk||!sheet||!wide){threads=[];return}
  const box=sheet.getBoundingClientRect(),origin=desk.getBoundingClientRect(),active=new Set([lit,flash].filter(Boolean));
  threads=[...active].flatMap(id=>{
   const card=document.getElementById('card-'+id)?.getBoundingClientRect(),line=tieFor(id)?.getClientRects()[0];
   const side=document.getElementById('card-'+id)?.closest('.edge')?.getBoundingClientRect();
   if(!card||!line||!side||line.top<box.top||line.bottom>box.bottom||card.top+24<side.top||card.top+24>side.bottom)return [];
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
  if(s&&writing)follow=s.scrollHeight-s.scrollTop-s.clientHeight<90;
  place();
 }
 $: if(left||changes)void tick().then(()=>{if(!dead)place()});
 const label=(type:string)=>({style:'Voice',object:'Object',setting:'Place'} as Record<string,string>)[type]||type[0].toUpperCase()+type.slice(1);

 onMount(()=>{
  const width=matchMedia('(min-width:1000px)'),motion=matchMedia('(prefers-reduced-motion:reduce)');
  const fit=()=>{wide=width.matches;calm=motion.matches;place()};
  fit();width.addEventListener('change',fit);motion.addEventListener('change',fit);
  const query=$page.url.searchParams;
  void run('Opening the desk…',async()=>{
   await load(query.get('scene'));
   if(!writing)describe();
   const card=query.get('card');
   if(card){const found=(await api('/cards/'+card)).card;if(found.novel_id===novel){brought=[{id:found.id,type:found.type,title:found.title,line:found.body.split('\n').find((l:string)=>l.trim()&&!l.startsWith('#'))||''}];status='“'+found.title+'” is on the desk and will be read with your next request.'}}
  });
  return()=>{width.removeEventListener('change',fit);motion.removeEventListener('change',fit)};
 });
 onDestroy(()=>{dead=true;stop();clearTimeout(flashTimer)});
</script>

<svelte:head><title>{scene?.title||'Living desk'} · {state?.novel.title||'Reefnote'}</title></svelte:head>
<svelte:window on:resize={place} on:scroll={scrolled}/>

<DeskRoom mood={room} {quiet}/>
<main class="desk" class:quiet bind:this={desk}>
 <header>
  <b>{state?.novel.title||''}</b>
  {#if state?.scenes.length}<label><span class="sr">Scene</span><select value={scene?.id} disabled={!!busy} on:change={e=>open(e.currentTarget.value)}>
   {#each state.scenes as s}<option value={s.id}>{s.chapter?s.chapter+' · ':''}{s.title}{s.pencil?' (in pencil)':s.words?'':' (not written)'}</option>{/each}
  </select></label>{/if}
  <nav aria-label="Desk">
   {#if scene}<button disabled={!!busy} on:click={newChat}>New chat</button>{/if}
   <button disabled={!state} on:click={()=>reading=true}>Read the book</button>
   <a href={scene?'/n/'+novel+'/chapters/'+scene.id:'/n/'+novel+'/chapters'}>All cards</a>
  </nav>
 </header>

 <aside class="edge" bind:this={sideL} on:scroll={place} aria-label="What it read">
  {#if brought.length||left.length}<h2>From your book</h2>{/if}
  {#each brought.filter(b=>!left.some(c=>c.id===b.id)) as c (c.id)}
   <article class="slip"><button class="face" on:click={()=>look(c.id)}><b>{c.title}</b><span>{c.line}</span><small>Brought by you</small></button><button class="link" on:click={()=>brought=brought.filter(b=>b.id!==c.id)}>Take off the desk</button></article>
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
   {#if saved}<p class="note">This is your saved scene. The new one is still in pencil.</p>{/if}
   <div class="prose" class:pencil={!saved&&(writing||pencil||partial)}>
    {#each blocks as block,p}<p>{#each block as s,i}{@const tie=tiedAt.get(p+':'+i)}{#if tie}<mark data-tie={tie.join(' ')} class:hot={tie.includes(lit)||tie.includes(flash)}>{@html renderProse(s.text)}</mark>{:else}{@html renderProse(s.text)}{/if}{s.gap}{/each}</p>{/each}
    {#if writing&&!text}<p class="note">The first lines are on their way.</p>{/if}
    {#if !writing&&!blocks.length}<p class="note">Nothing written yet.</p>{/if}
   </div>
   {#if !writing&&draft}
    <div class="verdict">
     {#if clash===draft.id||draft.status==='stale'}<p>You changed this scene after the draft began. Your saved words are untouched. Compare them, then choose.</p>{/if}
     {#if partial}<button class="yes" disabled={!!busy} on:click={again}>Try again</button><button disabled={!!busy} on:click={()=>saved=!saved}>{saved?'Show the unfinished one':'Show the saved scene'}</button>
     {:else if pencil}
      <button class="yes" disabled={!!busy} on:click={()=>settle('keep',draft.id,'Kept. It is part of your book now.',clash===draft.id||draft.status==='stale')}>{clash===draft.id||draft.status==='stale'?'Keep the new one anyway':'Keep this scene'}</button>
      <button disabled={!!busy} on:click={()=>settle('return',draft.id,'Handed back. Your saved scene is as it was.')}>Hand it back</button>
      {#if scene.prose.trim()}<button disabled={!!busy} on:click={()=>{saved=!saved;toTop()}}>{saved?'Show the new one':'Show the saved scene'}</button>{/if}
     {:else if draft.undoable}<span>{draft.status==='accepted'?'In your book.':'You handed the last version back.'}</span><button disabled={!!busy} on:click={()=>settle('undo',draft.id,draft.status==='accepted'?'Undone. Your earlier text is back, and this version is in pencil again.':'Back in pencil.')}>{draft.status==='accepted'?'Undo':'Bring it back'}</button>
      {#if draft.status==='accepted'&&next}<button class="yes" disabled={!!busy} on:click={()=>open(next.id)}>Next scene</button>{/if}{/if}
     <span class="words">{words.toLocaleString()} words</span>
    </div>
   {:else if !writing&&state?.turn?.status==='error'}<div class="verdict"><button class="yes" disabled={!!busy} on:click={again}>Try again</button></div>{/if}
   {#if state?.chat?.notes}<details><summary>Notes from the last chat</summary><Markdown text={state.chat.notes}/></details>{/if}
   {#if log.length}<details><summary>Everything it did</summary><ul>{#each log as line}<li>{line}</li>{/each}</ul></details>{/if}
   {#if chats}<div class="chats"><h2>Earlier chats about this scene</h2>{#each chats as c}<button disabled={writing||!!busy} on:click={()=>resume(c.id)}><span>{c.preview||'Notes only'}</span><small>{new Date(c.created_at).toLocaleDateString(undefined,{day:'numeric',month:'long',year:'numeric'})} · {c.message_count} messages</small></button>{:else}<p class="note">There are none yet.</p>{/each}</div>{/if}
   {#if !writing}<button class="link" disabled={!!busy} on:click={showChats}>{chats?'Hide earlier chats':'Earlier chats'}</button>{/if}
  {:else if state}
   <h1>Nothing to write yet</h1><p class="note">The desk writes scenes, and this book has none. Add a chapter and a scene, with a line about what happens, then come back.</p><a class="btn" href="/n/{novel}/chapters">Add a scene</a>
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

 <form on:submit|preventDefault={send}>
  <p class="status" role="status">{busy||status}</p>
  {#if problem}<p class="problem" role="alert">{problem}</p>{/if}
  <textarea rows="1" aria-label="Talk to the Co-writer" placeholder={writing?'It is writing. You can ask for changes when it finishes.':scene?.prose.trim()||pencil?'How should the next version be different?':'Say how you want this scene, or just press Write'} bind:value={said} disabled={!scene} on:keydown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();void send()}}}></textarea>
  {#if writing}<button type="button" class="alt" disabled={!!busy} on:click={halt}>Stop</button>{:else}<button class="go" disabled={!scene||!!busy||!state?.ready}>Write</button>{/if}
 </form>
 <svg class="threads" aria-hidden="true">{#each threads as t (t.id)}<path d={t.d} pathLength="1"/>{/each}</svg>
</main>

{#if reading&&state}<DeskReader {novel} title={state.novel.title} at={scene?.id} on:close={()=>reading=false}/>{/if}
{#if opened}<dialog class="open-card" bind:this={openedDialog} on:close={()=>opened=null} aria-label={opened.title}>
 <h2>{opened.title}</h2><small>{label(opened.type)}</small><Markdown text={opened.body||'This card has no notes yet.'}/>
 <div class="row"><button class="btn" on:click={()=>openedDialog?.close()}>Close</button><button class="btn ghost" on:click={()=>goto(link(opened))}>Open in All cards</button></div>
</dialog>{/if}

<style>
 .desk{position:relative;z-index:1;height:100dvh;color:var(--desk-text);display:grid;grid-template:auto minmax(0,1fr) auto/minmax(190px,260px) minmax(0,700px) minmax(190px,260px);justify-content:center;gap:0 32px;padding:0 20px;font-size:15px}
 .sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
 header{grid-column:1/-1;display:flex;align-items:center;gap:14px;padding:10px 0}
 header b{font:italic 500 18px var(--serif);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:260px}
 header label{flex:1;min-width:0}header nav{display:flex;gap:8px}
 header select,header nav>*{min-height:44px;border-radius:22px;border:1px solid var(--desk-line);background:var(--desk-fill);color:var(--desk-text);padding:0 16px;font:600 15px var(--ui);text-decoration:none;display:inline-flex;align-items:center;white-space:nowrap}
 header select{max-width:100%;font-weight:500}header option{color:var(--ink);background:var(--paper)}
 header nav>*:hover:not(:disabled){border-color:var(--desk-gold)}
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
 .sheet{background:var(--paper);color:var(--ink);border-radius:6px 6px 0 0;padding:clamp(26px,4.5vw,54px) clamp(20px,5vw,64px) 80px;overflow:auto;box-shadow:var(--shadow-lg);overflow-anchor:none}
 h1{font:600 clamp(28px,3vw,37px)/1.14 var(--serif);margin:0 0 18px;text-wrap:balance}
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
 form{grid-column:1/-1;margin:0;padding:10px 0 14px;background:var(--desk-bar);box-shadow:0 0 0 100vmax var(--desk-bar);clip-path:inset(0 -100vmax);display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px 10px;align-items:end;z-index:3}
 form p{grid-column:1/-1;margin:0}.status{color:var(--desk-dim);min-height:22px}.problem{background:var(--pending-bg);color:var(--pending-ink);padding:8px 14px;border-radius:var(--radius-s)}
 textarea{min-height:50px;max-height:34vh;field-sizing:content;resize:none;border-radius:25px;border:1px solid var(--desk-line);background:var(--desk-fill);color:var(--desk-text);caret-color:var(--desk-text);padding:12px 20px;font:17px/1.45 var(--serif)}
 textarea::placeholder{color:var(--desk-dim);opacity:1}
 form button{min-height:50px;border-radius:25px;padding:0 26px;font-weight:600;font-size:16px;border:1px solid var(--desk-line);background:none;color:var(--desk-text)}
 form .go{background:var(--desk-gold);border-color:var(--desk-gold);color:var(--desk-gold-ink)}
 .threads{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:2}
 .threads path{fill:none;stroke:var(--desk-gold);stroke-width:2;stroke-dasharray:1}
 .open-card{border:0;border-radius:var(--radius);background:var(--paper);color:var(--ink);padding:26px 30px;width:min(620px,calc(100vw - 32px));max-height:84dvh;overflow:auto;font:17px/1.6 var(--serif);box-shadow:var(--shadow-lg)}
 .open-card h2{font:600 27px/1.2 var(--serif);margin:0}.open-card small{color:var(--dim);font:14px var(--ui)}.open-card .btn{min-height:44px}
 .open-card::backdrop{background:var(--scrim)}
 @media(max-width:999px){
  .desk{display:flex;flex-direction:column;height:auto;min-height:100dvh;padding:0 10px}
  header{flex-wrap:wrap;gap:8px;padding:8px 0}header b{display:none}header label{flex-basis:100%}header select{width:100%}header nav{width:100%}header nav>*{flex:1;justify-content:center;padding:0 8px;font-size:14px}
  .edge{padding:4px 2px 10px;overflow:visible}.edge:not(:has(.slip)){display:none}
  .edge:not(.right){flex-direction:row;overflow-x:auto;scrollbar-width:none;align-items:flex-start}.edge:not(.right) h2{display:none}
  .edge:not(.right) .slip{width:170px;padding:9px 12px}.edge:not(.right) .slip b{border:0;margin:0;padding:0;font-size:15px}.edge:not(.right) .slip span,.edge:not(.right) .slip .link{display:none}.more{flex:none}
  .edge.right{padding:18px 2px 24px}
  .sheet{overflow:visible;flex:1 0 auto;border-radius:6px;padding-bottom:30px}
  form{position:sticky;bottom:0;padding:8px 0 max(10px,env(safe-area-inset-bottom))}.prose p{font-size:18px}.threads{display:none}
 }
 @media(prefers-reduced-motion:no-preference){
  .desk:not(.quiet) .in{animation:in .6s cubic-bezier(.2,.8,.3,1) both}@keyframes in{from{opacity:0;transform:translateY(30px) rotate(2deg)}}
  .desk:not(.quiet) .threads path{animation:draw .8s both}@keyframes draw{from{stroke-dashoffset:1}}
 }
</style>
