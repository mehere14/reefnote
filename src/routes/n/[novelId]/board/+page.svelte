<script lang="ts">
 import {onDestroy,onMount} from 'svelte';
 import {page} from '$app/stores';
 import {api} from '$lib/api';
 import {deskBars} from '$lib/desk-bars';
 import {quietDesk} from '$lib/appearance';
 import type {BoardBeat,PlotScenes,PulledPlot,Slip} from '$lib/desk';
 import DeskRoom from '$lib/components/DeskRoom.svelte';
 import SceneOptions from '$lib/components/SceneOptions.svelte';
 import DeskNav from '$lib/components/DeskNav.svelte';
 import {places} from '$lib/places';
 import {keepUnsent,unsent} from '$lib/unsent';
 import Planner from '$lib/components/Planner.svelte';

 type State={novel:{id:string;title:string};ready:boolean;working:{status:string;said:string}|null;error:string;reply:string;chapters:{id:string;title:string;number:number;pencil:boolean}[];
  lanes:{id:string;title:string}[];candidates:{id:string;type:string;title:string}[];beats:BoardBeat[];plots:PlotScenes[];scenes:{id:string;title:string;chapter:string;inside:string}[];review:{id:string;body:string;changed:boolean}|null;aside:Slip[];lastKept:string;next:{scene:string;title:string}|null;chats:number;plot:(PulledPlot&{id:string;status:string;title:string})|null};
 const novel=$page.params.novelId!,path='/novels/'+novel;
 let planner:Planner|undefined,planning=false,reading='';
 let state:State|undefined,said='',sent='',busy='',problem='',status='',open='',moving='',lane='',chapter='',scene='',dragging='',over='',lit:number[]=[],calm=false,dead=false,timer:ReturnType<typeof setTimeout>|undefined;
 $: pencil=state?.beats.filter(b=>b.pencil)||[];
 $: loose=state?.beats.some(b=>!b.chapter)||false;
 $: columns=[...(state?.chapters||[]),...(loose?[{id:'',title:'Not in a chapter yet',number:0,pencil:false}]:[])];
 $: rows=[...(state?.lanes||[]),...(state?.beats.some(b=>!b.lane)?[{id:'',title:'No lane yet'}]:[])];
 $: cell=(l:string,c:string)=>state?.beats.filter(b=>(b.lane||'')===l&&b.chapter===c)||[];
 $: working=!!state?.working;

 async function load(){
  const data:State=await api(path+'/board');
  if(dead)return;
  const was=state?.working;state=data;
  clearTimeout(timer);
  if(data.working)timer=setTimeout(()=>void load().catch(()=>{status='Lost the connection. It is still working, and this page will catch up';timer=setTimeout(retry,2500)}),900);
  else if(was){status=data.error?'':'Done.';if(data.error){problem=data.error;said||=sent}sent=''}
 }
 const retry=()=>void load().catch(()=>{if(!dead)timer=setTimeout(retry,2500)});
 async function run(words:string,fn:()=>Promise<unknown>){
  if(busy)return;
  busy=words;problem='';status='';
  try{await fn();await load()}catch(e){problem=(e as Error).message}finally{busy=''}
 }
 const act=(body:object,done='')=>run('One moment…',async()=>{await api(path+'/board','POST',body);status=done});
 const settle=(action:string,id:string,done:string)=>run('Saving…',async()=>{await api(path+'/desk','POST',{action,id});status=done});
 async function send(here=false){const text=said.trim();if(!text||working||busy||planning)return;
  if(!here&&planner)try{if((await planner.ask(text)).do!=='here'){if(said.trim()===text)said='';problem=status='';await load();if(state?.working)sent=text;else if(state?.error&&!said)problem=state.error;return}}catch(e){problem=(e as Error).message;return}
  await run('One moment…',async()=>{await api(path+'/board','POST',{action:'ask',text});sent=text;said=''})}
 const keep=(ids:string[])=>act({action:'keep',ids},ids.length===1?'Kept. It has its chapter and scene.':'Kept. Each beat has its chapter and scene.');
 const place=(id:string,l:string,c:string)=>{moving='';over='';dragging='';const b=state?.beats.find(x=>x.id===id);if(!b||(b.lane||'')===l&&b.chapter===c)return;void act({action:'move',id,lane:l||null,chapter:c},'Moved.')};
 function startMove(b:BoardBeat){moving=moving===b.id?'':b.id;lane=b.lane||'';chapter=b.chapter;scene=b.scene?.id||(b.pencil?'':'own')}
 // A scene belongs to its chapter, so choosing another chapter lets go of it.
 const leave=(b:BoardBeat)=>{scene=chapter===b.chapter?b.scene?.id||(b.pencil?'':'own'):b.pencil&&!b.scene?.id?'':'own'};
 /** And choosing a scene from anywhere in the book takes the beat to that scene's chapter. */
 const follow=()=>{const to=state?.scenes.find(s=>s.id===scene);if(to)chapter=to.chapter};
 /** The pickers can open below the window, behind the bar. */
 const reveal=(node:HTMLElement)=>node.scrollIntoView({block:'nearest'});
 $: picked=state?.scenes.find(s=>s.id===scene);
 const moveTo=(b:BoardBeat)=>{moving='';void act({action:'move',id:b.id,lane:lane||null,chapter,...(scene?{scene}:{})},'Moved.')};
 const newChat=()=>run('Writing a page of notes from this chat…',async()=>{const r=await api(path+'/desk','POST',{action:'new-chat',scene:'board'});status=r.notes?'New chat. It starts from a page of notes, and the board stays as it is.':r.problem||'This chat is already fresh.'});
 const day=(at:number)=>new Date(at).toLocaleDateString(undefined,{day:'numeric',month:'short',year:'numeric'});
 said=unsent(novel,'board');
 $: keepUnsent(novel,'board',said);
 onMount(()=>{
  const motion=matchMedia('(prefers-reduced-motion:reduce)'),fit=()=>{calm=motion.matches};fit();motion.addEventListener('change',fit);
  void load().catch(e=>{problem=e.message});
  return()=>motion.removeEventListener('change',fit);
 });
 onDestroy(()=>{dead=true;clearTimeout(timer)});
</script>

<svelte:head><title>{places.board.name} · {state?.novel.title||'Reefnote'}</title></svelte:head>
<DeskRoom mood="calm" quiet={calm||$quietDesk}/>
<main class="desk-page desk-scroll" class:quiet={calm||$quietDesk} use:deskBars>
 <DeskNav {novel} at="board" title={state?.novel.title||''}><button disabled={!state||!!busy||working} on:click={newChat}>New chat</button><a href="/n/{novel}/lanes">Full lanes</a></DeskNav>
 <section class="ask" aria-label="What to do">
  <button disabled={!state?.ready||!!busy||working} on:click={()=>act({action:'beats'})}>Suggest beats</button>
  <button disabled={!state?.ready||!!busy||working||(state?.beats.length||0)<2} on:click={()=>act({action:'review'})}>Judge the structure</button>
  <button disabled={!state?.ready||!!busy||working||!state?.chats} on:click={()=>act({action:'plot'})}>Pull the plot from {state?.chats||'no'} old {state?.chats===1?'chat':'chats'}</button>
  {#if state?.next}<a href="/n/{novel}/desk?scene={state.next.scene}">Write the next one: {state.next.title}</a>{/if}
 </section>
 {#if state?.reply&&!working}<p class="reply">{state.reply}</p>{/if}
 {#if state?.review}<section class="paper review" aria-label="The structure"><h2>The structure</h2><p>{state.review.body}</p><p class="small">{state.review.changed?'The board has changed since this was written.':'Nothing was changed.'} Faint beats are the weak ones, and beats with a gold edge are strong. Open one to see why.</p><button disabled={!!busy} on:click={()=>act({action:'drop',id:state?.review?.id},'Cleared.')}>Clear this</button></section>{/if}
 {#if pencil.length}<div class="keepbar"><span>{pencil.length} {pencil.length===1?'beat':'beats'} in pencil</span><button class="yes" disabled={!!busy||working} on:click={()=>keep(pencil.map(b=>b.id))}>Keep all</button></div>{/if}
 {#if state&&!state.beats.length&&!working}<p class="reply">The board is empty. Suggest beats, or say what happens in your story and it will break it down.</p>{/if}
 {#if state?.beats.length}
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <div class="lanes" role="region" aria-label="Beats by chapter and lane" tabindex="0"><div class="grid" class:judged={!!state.review} style="--n:{columns.length}">
   <span class="corner"></span>{#each columns as c,ci}<h2 class="chapter" class:pencil={c.pencil} style="--o:{ci*1000}">{#if c.number}<small>{c.pencil?'New chapter':'Chapter '+c.number}</small>{/if}{c.title}</h2>{/each}
   {#each rows as l,ri}<h3 class="lane">{l.title}</h3>{#each columns as c,ci}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="cell" style="--o:{ci*1000+ri+1}" class:empty={!cell(l.id,c.id).length} class:over={over===l.id+'|'+c.id} on:dragover={e=>{if(dragging&&c.id){e.preventDefault();over=l.id+'|'+c.id}}} on:dragleave={()=>over=''} on:drop|preventDefault={()=>place(dragging,l.id,c.id)}>
     {#each cell(l.id,c.id) as b (b.id)}<article class="beat in" class:pencil={b.pencil} class:weak={b.note?.verdict==='weak'} class:strong={b.note?.verdict==='strong'} draggable={!busy&&!working} on:dragstart={e=>{dragging=b.id;e.dataTransfer?.setData('text/plain',b.id)}} on:dragend={()=>{dragging='';over=''}}>
      <button class="title" aria-expanded={open===b.id} on:click={()=>open=open===b.id?'':b.id}>{b.title}{#if b.kind}<span class="kindof">{b.kind[0].toUpperCase()+b.kind.slice(1).replaceAll('-',' ')}</span>{/if}{#if b.note}<span class="mark">{b.note.verdict==='weak'?'Weak':'Strong'}</span>{/if}</button>
      <small class="phone-lane">{l.title}</small>
      {#if open===b.id}<p>{b.body}</p>{#if b.scene}<p class="small">Scene: {b.scene.title}{b.written?', written':''}</p>{/if}
       {#if b.note}<p class="why"><b>{b.note.verdict==='weak'?'Why it is weak':'Why it works'}</b> {b.note.why}{#if b.note.fix}<br/><b>Try</b> {b.note.fix}{/if}</p>{/if}
       <div class="row">{#if b.pencil}<button class="yes" disabled={!!busy||working} aria-label="Keep {b.title}" on:click={()=>keep([b.id])}>Keep</button><button disabled={!!busy} aria-label="Set aside {b.title}" on:click={()=>act({action:'drop',id:b.id},'Set aside. It is at the bottom if you want it back.')}>Set aside</button>{:else if b.scene?.id}<a href="/n/{novel}/desk?scene={b.scene.id}">{b.written?'Open the scene':'Write it'}</a>{/if}<button aria-expanded={moving===b.id} aria-label="Move {b.title}" on:click={()=>startMove(b)}>Move</button></div>
       {#if moving===b.id}<div class="move" use:reveal><label>Lane <select bind:value={lane}>{#if b.pencil||!b.lane}<option value="">No lane yet</option>{/if}{#each state.candidates as x}<option value={x.id}>{x.title}</option>{/each}</select></label><label>Chapter <select bind:value={chapter} on:change={()=>leave(b)}>{#if !chapter}<option value="">Not in a chapter yet</option>{/if}{#each state.chapters.filter(x=>b.pencil||!x.pencil) as x}<option value={x.id}>{x.title}</option>{/each}</select></label><label>Scene <select bind:value={scene} on:change={follow}>{#if b.pencil&&!b.scene?.id}<option value="">New: {b.scene?.title||b.title}</option>{/if}{#if !b.pencil||b.scene?.id||b.scene&&b.scene.title!==b.title}<option value="own">A scene of its own</option>{/if}<SceneOptions scenes={state.scenes} plots={state.plots} name={s=>s.title+(s.inside?' · '+s.inside:'')}/></select></label>{#if picked&&!picked.chapter}<p class="small">This scene is not in a chapter yet, so the beat will wait with it.</p>{/if}<button class="yes" disabled={!!busy||!chapter&&!picked||!b.pencil&&!lane} on:click={()=>moveTo(b)}>Move it here</button></div>{/if}{/if}
     </article>{/each}
    </div>{/each}{/each}
  </div></div>{/if}
 {#if state?.plot}<section class="paper plot" aria-label="The plot from your old chats"><h2>{state.plot.title}</h2>
  <p class="small">Tap a paragraph to light what it came from.{#if state.plot.unread} The oldest talk was too long to read in one go, so {state.plot.unread} {state.plot.unread===1?'part':'parts'} of it were not read.{/if}</p>
  <div class="two"><ol class="points">{#each state.plot.points as p,i}<li class:lit={lit.includes(i+1)}><b>{p.text}</b> <q>{p.quote}</q> <small>{p.chat}, {day(p.date)}</small></li>{/each}</ol>
   <div>{#each state.plot.paragraphs as p}<button class="para" aria-pressed={lit===p.from} on:click={()=>lit=lit===p.from?[]:p.from}>{p.text} <small>{p.from.length?'From '+p.from.join(', '):'No chat says this'}</small></button>{/each}
    {#if state.plot.left.length}<h3>Left out</h3><ul>{#each state.plot.left as x}<li>{state.plot.points[x.point-1].text} <small>{x.why}</small></li>{/each}</ul>{/if}</div></div>
  <div class="row">{#if state.plot.status==='pending'}<button class="yes" disabled={!!busy} on:click={()=>settle('keep',state!.plot!.id,'Kept as a new plot card. Nothing else was changed.')}>Keep as a plot</button><button disabled={!!busy} on:click={()=>settle('return',state!.plot!.id,'Handed back.')}>Hand back</button>{:else}<span>In your book.</span><button disabled={!!busy} on:click={()=>settle('undo',state!.plot!.id,'Undone.')}>Undo the plot</button>{/if}</div></section>{/if}
 {#if state?.aside.length}<details><summary>Set aside ({state.aside.length})</summary><ul>{#each state.aside as s}<li><b>{s.title}</b> {s.body} <button disabled={!!busy} aria-label="Bring back {s.title}" on:click={()=>act({action:'restore',id:s.id},'Back on the board.')}>Bring it back</button></li>{/each}</ul></details>{/if}
 <form on:submit|preventDefault={()=>send()}>
  <Planner bind:this={planner} bind:working={planning} bind:note={reading} {novel} at="board" busy={!!busy||working} on:change={retry} on:here={e=>{said=e.detail;void send(true)}}/>
  <p role="status">{state?.working?.status||busy||reading||status||(state&&!state.ready?'Add an AI provider in Settings to use the board.':'')}{#if state?.lastKept&&status.startsWith('Kept. ')&&!busy} <button type="button" on:click={()=>act({action:'undo-keep',batch:state?.lastKept},'Undone. The beats are back in pencil.')}>Undo</button>{/if}</p>
  {#if problem}<p class="problem" role="alert">{problem}</p>{/if}
  <textarea rows="1" bind:value={said} aria-label="Talk about the plot" placeholder="Say what happens, or what feels thin" on:keydown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();void send()}}}></textarea>
  {#if working}<button type="button" on:click={()=>act({action:'stop'})}>Stop</button>{:else}<button class="go" disabled={!said.trim()||!!busy||planning||!state?.ready}>Send</button>{/if}
 </form>
</main>

<style>
 .move{scroll-margin:70px 0 150px}
 main{position:relative;z-index:1;display:flex;flex-direction:column;color:var(--desk-text);font-size:16px;padding:0 var(--gutter)}
 .ask>*{min-height:44px;border-radius:22px;border:1px solid var(--desk-line);background:var(--desk-fill);color:var(--desk-text);padding:0 16px;font:600 15px var(--ui);text-decoration:none;display:inline-flex;align-items:center}
 main :focus-visible{outline:3px solid var(--desk-gold);outline-offset:2px}
 .ask{display:flex;flex-wrap:wrap;gap:8px;margin:18px 0}.ask a{border-color:var(--desk-gold);color:var(--desk-gold)}
 .reply{white-space:pre-line;color:var(--desk-text);max-width:46em;margin:6px 0 18px;font:18px/1.55 var(--serif)}
 .paper{background:var(--paper);color:var(--ink);border-radius:var(--radius);padding:20px 24px;margin:0 0 20px;box-shadow:var(--shadow-lg)}.paper h2{font:600 22px/1.3 var(--serif);margin:0 0 6px}.paper p{font:17px/1.55 var(--serif);margin:0 0 8px}.review{max-width:760px}
 .small,.paper .small,.beat .small,small{font:14px/1.45 var(--ui);color:var(--dim)}
 .keepbar{display:flex;align-items:center;gap:14px;margin-bottom:12px}
 .yes,.review button,.row button,.row a,.move button{min-height:44px;border:0;border-radius:22px;padding:0 14px;font:600 15px var(--ui);background:none;color:var(--accent);display:inline-flex;align-items:center;text-decoration:none}.review button{padding:0}
 .yes,.row .yes,.move .yes{background:var(--accent);color:var(--accent-ink);padding:0 20px}.keepbar .yes{background:var(--desk-gold);color:var(--desk-gold-ink)}
 .lanes{overflow-x:auto;padding-bottom:16px;margin:0 -24px 20px;padding-left:24px;padding-right:24px}
 .grid{display:grid;grid-template-columns:130px repeat(var(--n),minmax(230px,1fr));gap:10px 14px;min-width:min-content}
 .chapter{font:600 17px/1.3 var(--serif);margin:0;padding-bottom:6px;border-bottom:1px solid var(--desk-line)}.chapter small{display:block;color:var(--desk-dim)}.chapter.pencil{border-bottom-style:dashed}
 .lane{font:600 15px/1.35 var(--ui);margin:0;padding:14px 8px 0 0;color:var(--desk-dim);overflow-wrap:anywhere}
 .cell{border-radius:var(--radius);min-height:64px;display:flex;flex-direction:column;gap:8px;padding:4px;border:1px solid transparent}.cell.empty{border-color:var(--desk-line);opacity:.5}.cell.over{border:2px solid var(--desk-gold);opacity:1}
 .beat{background:var(--paper);color:var(--ink);border-radius:var(--radius-s);padding:4px 14px;box-shadow:var(--shadow-lg);cursor:grab}.beat.pencil{outline:1.5px dashed var(--accent);outline-offset:-5px}
 .beat .title{display:flex;justify-content:space-between;align-items:center;gap:8px;width:100%;min-height:48px;text-align:left;border:0;background:none;padding:0;color:inherit;font:600 17px/1.3 var(--serif)}.beat p{white-space:pre-line;font:16px/1.5 var(--serif);margin:0 0 8px}.phone-lane{display:none}
 .kindof{display:block;font:500 13px var(--ui);color:var(--dim)}
 .mark{font:600 13px var(--ui)}.weak .mark{color:var(--pending-ink)}.strong .mark{color:var(--accent)}
 .judged .beat.weak:not(:focus-within):not(:hover){background:color-mix(in srgb,var(--paper) 72%,transparent);box-shadow:none}.judged .beat.strong{box-shadow:0 0 0 3px var(--desk-gold),0 0 26px var(--desk-gold-soft)}
 .why{border-left:3px solid var(--desk-gold);padding-left:10px}.row{display:flex;flex-wrap:wrap;gap:4px;align-items:center;margin:0 -8px 6px}.move{display:grid;gap:8px;padding-bottom:10px}.move label{font:14px var(--ui)}.move select{display:block;width:100%;min-height:44px;margin-top:3px;background:var(--paper);color:var(--ink);border:1px solid var(--line);border-radius:var(--radius-s)}
 .two{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,3fr);gap:28px}.points{margin:0;padding-left:26px;font:15px/1.5 var(--ui)}.points li{padding:6px 8px;border-radius:var(--radius-s);margin-bottom:4px}.points li.lit{background:var(--desk-gold-soft)}.points q{display:block;font-family:var(--serif)}
 .para{display:block;width:100%;text-align:left;border:0;border-left:3px solid transparent;background:none;color:inherit;font:18px/1.6 var(--serif);padding:6px 12px;margin-bottom:8px}.para[aria-pressed=true]{border-color:var(--desk-gold);background:var(--soft)}
 details{border-top:1px solid var(--desk-line);margin-bottom:20px}summary{min-height:44px;line-height:44px;color:var(--desk-dim)}details button,form p button{border:0;background:none;color:var(--desk-gold);font-weight:600;min-height:36px}
 form{position:sticky;bottom:0;z-index:3;margin:auto calc(-1*var(--gutter)) 0;display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px 10px;align-items:end;padding:10px var(--gutter) max(14px,env(safe-area-inset-bottom));background:var(--desk-bar)}
 form p{grid-column:1/-1;margin:0;color:var(--desk-dim);min-height:22px}form .problem{background:var(--pending-bg);color:var(--pending-ink);padding:8px 14px;border-radius:var(--radius-s)}
 textarea{min-height:50px;max-height:34vh;field-sizing:content;resize:none;border-radius:25px;border:1px solid var(--desk-line);background:var(--desk-fill);color:var(--desk-text);caret-color:var(--desk-text);padding:12px 20px;font:17px/1.45 var(--serif)}textarea::placeholder{color:var(--desk-dim);opacity:1}
 form>button{min-height:50px;border-radius:25px;padding:0 26px;font-weight:600;font-size:16px;border:1px solid var(--desk-line);background:none;color:var(--desk-text)}form .go{background:var(--desk-gold);border-color:var(--desk-gold);color:var(--desk-gold-ink)}
 @media(max-width:760px){
  .ask{margin:12px 0}.ask>*{flex:1 0 45%;justify-content:center;text-align:center;font-size:14px;padding:6px 10px}
  .lanes{margin:0 0 20px;padding:0;overflow:visible}.grid{display:flex;flex-direction:column;min-width:0}.chapter,.cell{order:var(--o)}.corner,.lane,.cell.empty{display:none}.phone-lane{display:block;margin:-8px 0 8px}.chapter{margin-top:12px}.two{grid-template-columns:minmax(0,1fr)}.two>div{order:-1}
 }
 @media(prefers-reduced-motion:no-preference){main:not(.quiet) .in{animation:drop .5s cubic-bezier(.2,.8,.3,1) both}@keyframes drop{from{opacity:0;transform:translateY(-18px)}}}
</style>
