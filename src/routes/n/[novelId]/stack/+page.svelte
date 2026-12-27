<script lang="ts">
 import {onDestroy,onMount} from 'svelte';
 import {page} from '$app/stores';
 import {api} from '$lib/api';
 import {deskBars} from '$lib/desk-bars';
 import {quietDesk} from '$lib/appearance';
 import {byPlot,paragraphs,sentences,type FoundLine,type LooseEnd,type PlotScenes,type Swap} from '$lib/desk';
 import DeskRoom from '$lib/components/DeskRoom.svelte';
 import SceneOptions from '$lib/components/SceneOptions.svelte';
 import DeskNav from '$lib/components/DeskNav.svelte';
 import {places} from '$lib/places';
 import {keepUnsent,unsent} from '$lib/unsent';
 import Planner from '$lib/components/Planner.svelte';

 type Change={id:string;status:string;title:string;type:string;target:string;whole:boolean;before:string;after:string;swaps:Swap[];stale:boolean};
 type State={novel:{id:string;title:string};ready:boolean;working:{status:string;said:string}|null;error:string;reply:string;plots:PlotScenes[];scenes:{id:string;title:string;chapter:string;words:number}[];titles:{id:string;title:string}[];
  head:{id:string;kind:'found'|'voice'|'loose';title:string;body:string;batch:string;found:FoundLine[];ends:LooseEnd[];clash:boolean;decision:boolean;left:number}|null;set:Change[];
  scene:{id:string;title:string;text:string}|null;versions:{id:string;note:string;at:number;lost:number}[];earlier:{id:string;text:string;lost:{paragraph:number;text:string}[]}|null};
 const novel=$page.params.novelId!,path='/novels/'+novel;
 const jobs=[['check','Check a fact','Such as: how old is she in each scene?'],['carry','Carry a decision','Such as: she is 41, not 38.'],['clash','Find contradictions',''],['loose','Loose ends','Anything to look for? You can leave this empty'],['voice','Rewrite many scenes','Describe the new voice'],['back','Bring back lines','']] as const;
 let planner:Planner|undefined,planning=false,reading='';
 let state:State|undefined,job:typeof jobs[number][0]='check',said='',busy='',problem='',status='',chosen:string[]=[],scene='',version='',lines:number[]=[],restored='',calm=false,dead=false,timer:ReturnType<typeof setTimeout>|undefined;
 $: working=!!state?.working;
 $: head=state?.head||null;
 $: open=state?.set.filter(s=>s.status==='slip')||[];
 $: kept=state?.set.filter(s=>s.status==='kept')||[];
 $: hits=[...new Map((head?.found||[]).map(l=>[l.card,l])).values()].map(l=>({...l,lines:head!.found.filter(x=>x.card===l.card)}));
 $: picking=job==='voice'||job==='clash';
 $: chapters=[...new Set(state?.scenes.map(s=>s.chapter).filter(Boolean)||[])];
 $: loose=(head?.ends||[]).map((e,i)=>({...e,i}));
 $: looseGroups=[{name:'Still open',list:loose.filter(e=>e.state!=='paid')},{name:'Paid off',list:loose.filter(e=>e.state==='paid')}];
 const kinds={setup:'Set up',question:'A question',escape:'An escape'};
 $: lost=new Set((state?.earlier?.lost||[]).map(l=>l.paragraph+'|'+l.text));
 $: lostAt=(p:number,t:string)=>state?.earlier?.lost.findIndex(l=>l.paragraph===p&&l.text===t)??-1;
 $: hint=jobs.find(j=>j[0]===job)![2];

 async function load(){
  const q=job==='back'&&scene?'?scene='+scene+(version?'&version='+version:''):'';
  const data:State=await api(path+'/stack'+q);
  if(dead)return;
  const was=state?.working;state=data;
  clearTimeout(timer);
  if(data.working)timer=setTimeout(()=>void load().catch(()=>{status='Lost the connection. It is still working, and this page will catch up';timer=setTimeout(retry,2500)}),900);
  else if(was){status=data.error?'':'Done.';if(data.error)problem=data.error}
 }
 const retry=()=>void load().catch(()=>{if(!dead)timer=setTimeout(retry,2500)});
 async function run(words:string,fn:()=>Promise<unknown>){
  if(busy)return;
  busy=words;problem='';status='';
  try{await fn();await load()}catch(e){problem=(e as Error).message;await load().catch(()=>{})}finally{busy=''}
 }
 const act=(body:object,done='')=>run('One moment…',async()=>{const r=await api(path+'/stack','POST',body);if(r.batch)restored=r.batch;status=done});
 /** Work can fail before the page has first asked how it is going, so its error is looked for here too. */
 const failedAtOnce=()=>{if(!problem&&state&&!state.working&&state.error)problem=state.error};
 async function send(here=false){
  const text=said.trim();
  if(working||busy||planning||job==='back'||picking&&!chosen.length||!text&&job!=='clash'&&job!=='loose')return;
  // Choosing one of the other jobs says plainly what is wanted, so only the first one is read by the planner.
  if(job==='check'&&!here&&planner)try{if((await planner.ask(text)).do!=='here'){if(said.trim()===text)said='';problem=status='';await load();failedAtOnce();return}}catch(e){problem=(e as Error).message;return}
  await run('One moment…',async()=>{await api(path+'/stack','POST',{action:job,...(job==='clash'?{}:{text}),...(picking?{scenes:state!.scenes.map(s=>s.id).filter(s=>chosen.includes(s))}:{})});said=''});
  failedAtOnce();
 }
 const see=()=>{lines=[];restored='';void run('Opening…',async()=>{})};
 const toggle=(i:number)=>{lines=lines.includes(i)?lines.filter(x=>x!==i):[...lines,i]};
 const when=(at:number)=>new Date(at).toLocaleString(undefined,{day:'numeric',month:'short',hour:'numeric',minute:'2-digit'});
 $: sceneName=(id:string)=>state?.titles.find(t=>t.id===id)?.title||'a scene that has gone';
 const many=(n:number,one:string)=>n+' '+one+(n===1?'':'s');
 said=unsent(novel,'stack');
 $: keepUnsent(novel,'stack',said);
 onMount(()=>{
  const motion=matchMedia('(prefers-reduced-motion:reduce)'),fit=()=>{calm=motion.matches};fit();motion.addEventListener('change',fit);
  void load().then(()=>{
   // Write sends a scene here to be checked.
   const wanted=$page.url.searchParams.get('scene');
   if(wanted&&state?.scenes.some(s=>s.id===wanted)){job='clash';chosen=[wanted]}
  }).catch(e=>{problem=e.message});
  return()=>motion.removeEventListener('change',fit);
 });
 onDestroy(()=>{dead=true;clearTimeout(timer)});
</script>

<svelte:head><title>{places.stack.name} · {state?.novel.title||'Reefnote'}</title></svelte:head>
<DeskRoom mood="cold" quiet={calm||$quietDesk}/>
<main class="desk-page desk-scroll" class:quiet={calm||$quietDesk} use:deskBars>
 <DeskNav {novel} at="stack" title={state?.novel.title||''}/>
 <div class="jobs" role="group" aria-label="What to do across the book">{#each jobs as [key,name]}<button aria-pressed={job===key} on:click={()=>{job=key;if(key==='back'&&scene)see()}}>{name}</button>{/each}</div>
 {#if state&&!state.scenes.length}<p class="reply">There are no written scenes yet. This works on scenes you have kept.</p>{/if}
 {#if picking&&state?.scenes.length}<fieldset class="paper pick"><legend>Which scenes?</legend><button type="button" on:click={()=>chosen=chosen.length===state?.scenes.length?[]:state!.scenes.map(s=>s.id)}>{chosen.length===state.scenes.length?'Choose none':'Choose all'}</button>{#if job==='clash'&&chapters.length}<label class="whole">Or a whole chapter <select on:change={e=>{const c=e.currentTarget.value;if(c)chosen=state!.scenes.filter(s=>s.chapter===c).map(s=>s.id)}}><option value="">Choose a chapter</option>{#each chapters as c}<option value={c}>{c}</option>{/each}</select></label>{/if}{#each byPlot(state.scenes,state.plots) as g}{#if g.title}<h3>{g.title}</h3>{/if}{#each g.scenes as s}<label><input type="checkbox" bind:group={chosen} value={s.id}/> <b>{s.title}</b> <small>{s.chapter}{s.chapter?', ':''}{many(s.words,'word')}{s.also.length?', also in '+s.also.join(', '):''}</small></label>{/each}{/each}</fieldset>{/if}
 {#if job==='back'}<section class="paper" aria-label="Bring back lines">
  <div class="pickrow"><label>Scene <select bind:value={scene} on:change={()=>{version='';see()}}><option value="">Choose a scene</option><SceneOptions scenes={state?.scenes||[]} plots={state?.plots||[]} name={s=>s.title+(s.chapter?' · '+s.chapter:'')}/></select></label>
   {#if scene&&state?.versions.length}<label>Earlier version <select bind:value={version} on:change={see}><option value="">Choose a version</option>{#each state.versions as v}<option value={v.id}>{when(v.at)}, {v.lost?many(v.lost,'line')+' lost since':'nothing lost'}</option>{/each}</select></label>{/if}</div>
  {#if scene&&state?.scene&&!state.versions.length&&!busy}<p>There is no earlier version of this scene with different words.</p>{/if}
  {#if state?.scene&&state.earlier}<p class="small">{state.earlier.lost.length?'Lit lines are not in the scene now. Choose the ones you want back.':'Everything in this version is still in the scene.'}</p>
   <div class="two"><div class="slide in"><h2>Then</h2>{#each paragraphs(state.earlier.text) as p,pi}<p>{#each sentences(p) as s}{@const t=s.text.trim()}{#if lost.has(pi+'|'+t)}<button class="lost" aria-pressed={lines.includes(lostAt(pi,t))} on:click={()=>toggle(lostAt(pi,t))}>{t}</button>{' '}{:else}{s.text}{s.gap}{/if}{/each}</p>{/each}</div>
    <div><h2>Now</h2>{#each paragraphs(state.scene.text) as p}<p>{p}</p>{/each}</div></div>{/if}
  <div class="row">{#if lines.length}<button class="yes" disabled={!!busy} on:click={()=>{const l=lines;lines=[];void act({action:'back',scene,version,lines:l},'Brought back.')}}>Bring back {many(lines.length,'line')}</button>{/if}{#if restored}<button disabled={!!busy} on:click={()=>{const b=restored;restored='';void act({action:'undo',batch:b},'Undone.')}}>Undo</button>{/if}</div>
 </section>
 {:else if head}
  <section class="result" aria-label="Result">
   <div class="paper centre in"><h2>{head.title}</h2>{#if head.kind!=='voice'}<p>{head.body}</p>{:else}<p>{head.left?'One scene is ready as a sample. '+many(head.left,'scene')+' still to go.':'Every chosen scene is ready.'}</p>{/if}
    {#if head.kind==='voice'&&head.left&&state?.set.length!==1}<p class="small">{many(state?.set.length||0,'scene')} ready so far.</p>{/if}
    <div class="row">{#if head.kind==='voice'&&head.left&&!kept.length}<button class="yes" disabled={!!busy||working} on:click={()=>act({action:'go-on',id:head?.id})}>{state?.set.length?'Yes, do the rest':'Try again'}</button>{/if}
     {#if open.length}<button class:yes={!(head.kind==='voice'&&head.left)} disabled={!!busy||working} on:click={()=>act({action:'keep',batch:head?.batch},'Kept, as one change.')}>Keep {open.length===1?'this change':'all '+open.length+' changes'}</button>{/if}
     {#if kept.length}<span>{many(kept.length,'change')} in your book.</span><button disabled={!!busy||working} on:click={()=>act({action:'undo',batch:head?.batch},'Undone. Everything is as it was.')}>Undo all of it</button>{/if}
     <button disabled={!!busy||working} on:click={()=>act({action:'drop',id:head?.id},'Set aside.')}>Clear this</button></div></div>
   {#each state?.set||[] as s (s.id)}<article class="paper in" class:kept={s.status==='kept'}><h3>{s.title} <small>{s.status==='kept'?'Kept':s.type==='scene'?'Scene':'Card'}</small></h3>
    {#if s.stale}<p class="warn">This has changed since. Set it aside, or run it again.</p>{/if}
    {#if s.whole}<div class="two"><div><h4>New</h4>{#each paragraphs(s.after) as p}<p>{p}</p>{/each}</div><div class="was"><h4>As it is</h4>{#each paragraphs(s.before) as p}<p>{p}</p>{/each}</div></div>
    {:else}{#each s.swaps as x,i}<div class="swap" class:off={x.off}><p><del>{x.find}</del></p><p><ins>{x.replace}</ins></p>{#if x.why}<small>{x.why}</small>{/if}{#if s.status==='slip'}<button disabled={!!busy||working} aria-label="{x.off?'Change this line in':'Leave this line in'} {s.title}" on:click={()=>act({action:'swap',id:s.id,index:i,off:!x.off})}>{x.off?'Change it after all':'Leave this line'}</button>{/if}</div>{/each}{/if}
    {#if s.status==='slip'&&(state?.set.length||0)>1&&(s.whole||s.stale||s.swaps.length>1)}<div class="row"><button disabled={!!busy||working} aria-label="Set aside {s.title}" on:click={()=>act({action:'drop',id:s.id},'Set aside.')}>Leave this {s.type==='scene'?'scene':'card'} out</button></div>{/if}</article>{/each}
   {#each looseGroups as g}{#if g.list.length}<h2 class="part">{g.name}</h2>{#each g.list as end (end.i)}<article class="paper in end"><h3>{end.title} <small>{end.state==='unearned'?'An escape nothing set up':kinds[end.kind]}</small></h3><p>“{end.quote}”</p>{#if end.why}<p class="small">{end.why}</p>{/if}
    {#each end.ideas as x,j}<div class="swap"><p><b>{x.title}.</b> {x.what}</p><small>In {sceneName(x.scene)}</small>{#if x.pinned}<p class="small">In pencil on the <a href="/n/{novel}/board">Board</a>.</p>{:else}<button disabled={!!busy||working} aria-label="Pencil {x.title} on the Board" on:click={()=>act({action:'pin',id:head?.id,end:end.i,idea:j},'It is on the Board, in pencil.')}>Pencil it on the Board</button>{/if}</div>{/each}</article>{/each}{/if}{/each}
   {#if hits.length}<h2 class="part">{head.clash?'What does not fit':'Every line about it'}</h2><div class="pile">{#each hits as h}<article class="paper hit in"><h3>{h.title}</h3>{#each h.lines as l}<p class:odd={l.odd}>{l.quote}{#if l.odd} <small>{head.decision?'No longer true':'Does not fit'}</small>{/if}</p>{#if l.against}<p class="small">{l.says} {l.against.title} says: “{l.against.quote}”</p>{/if}{/each}</article>{/each}</div>{/if}
  </section>
 {:else if state?.reply&&!working}<p class="reply">{state.reply}</p>{/if}
 {#if working&&state?.scenes.length}<div class="deck" aria-hidden="true">{#each state.scenes.slice(0,5) as s,i}<span style="--i:{i}">{s.title}</span>{/each}</div>{/if}
 <form on:submit|preventDefault={()=>send()}>
  <Planner bind:this={planner} bind:working={planning} bind:note={reading} {novel} at="stack" busy={!!busy||working} on:change={retry} on:here={e=>{said=e.detail;void send(true)}}/>
  <p role="status">{state?.working?.status||busy||reading||status||(state&&!state.ready?'Add an AI provider in Settings to use this.':job==='clash'?'This checks your saved scenes against your cards and the scenes before.':job==='check'||job==='carry'||job==='loose'?'This reads every scene and card with the lighter AI.':job==='voice'?'One sample scene comes first. The rest wait for your yes.':'')}</p>
  {#if problem}<p class="problem" role="alert">{problem}</p>{/if}
  {#if job!=='back'&&job!=='clash'}<textarea rows="1" bind:value={said} aria-label={jobs.find(j=>j[0]===job)?.[1]} placeholder={hint} on:keydown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();void send()}}}></textarea>{/if}
  {#if working}<button type="button" on:click={()=>act({action:'stop'})}>Stop</button>{:else if job!=='back'}<button class="go" disabled={!said.trim()&&job!=='clash'&&job!=='loose'||!!busy||planning||!state?.ready||job!=='check'&&!state?.scenes.length||picking&&!chosen.length}>{job==='check'||job==='clash'?'Check':job==='loose'?'Find them':job==='carry'?'Carry it':'Try one'}</button>{/if}
 </form>
</main>

<style>
 main{position:relative;z-index:1;display:flex;flex-direction:column;color:var(--desk-text);font-size:16px;padding:0 var(--gutter)}
 .jobs{display:flex;gap:8px;flex-wrap:wrap}.jobs button{min-height:44px;border-radius:22px;border:1px solid var(--desk-line);background:var(--desk-fill);color:var(--desk-text);padding:0 16px;font:600 15px var(--ui);text-decoration:none;display:inline-flex;align-items:center}
 main :focus-visible{outline:3px solid var(--desk-gold);outline-offset:2px}
 .jobs{justify-content:center;margin:20px 0 26px}.jobs button[aria-pressed=true]{background:var(--paper);color:var(--ink);border-color:var(--paper)}
 .reply{text-align:center;max-width:44em;margin:10px auto 24px;font:19px/1.55 var(--serif)}
 .result{max-width:1000px;width:100%;margin:0 auto 30px}
 .paper{background:var(--paper);color:var(--ink);border-radius:var(--radius);padding:20px 24px;margin:0 auto 18px;box-shadow:var(--shadow-lg);width:100%;max-width:1000px;min-width:0}
 .paper h2{font:600 22px/1.3 var(--serif);margin:0 0 8px}.paper h3{font:600 19px/1.3 var(--serif);margin:0 0 10px}.paper h4{font:600 14px var(--ui);color:var(--dim);margin:0 0 6px}.paper p{font:18px/1.6 var(--serif);margin:0 0 10px;overflow-wrap:anywhere}.paper .small,small{font:14px/1.45 var(--ui);color:var(--dim)}
 .centre{box-shadow:0 0 0 2px var(--desk-gold),var(--shadow-lg)}.kept{outline:2px solid var(--accent);outline-offset:-2px}.warn{color:var(--pending-ink)}
 .row{display:flex;flex-wrap:wrap;gap:6px;align-items:center}.row button,.pick button,.swap button{min-height:44px;border:0;border-radius:22px;padding:0 14px;font:600 15px var(--ui);background:none;color:var(--accent)}.row .yes{background:var(--accent);color:var(--accent-ink);padding:0 20px}
 .swap{border-left:3px solid var(--desk-gold);padding-left:14px;margin-bottom:14px}.swap p{margin-bottom:4px}.swap button{display:block;padding:0}del{color:var(--dim)}ins{text-decoration:none;background:var(--soft)}.swap.off ins{text-decoration:line-through;color:var(--dim);background:none}.swap.off del{text-decoration:none;color:inherit}
 .two{display:grid;grid-template-columns:1fr 1fr;gap:34px}.two>*{min-width:0}.was p{color:var(--dim)}
 .part{font:500 18px var(--ui);color:var(--desk-dim);margin:30px 0 12px}.pile{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(300px,100%),1fr));gap:14px;align-items:start}.hit{margin:0}.hit p{font-size:17px}.odd{background:var(--desk-gold-soft);border-radius:var(--radius-s);padding:4px 8px}.odd small{color:var(--pending-ink)}
 .pick{border:0}.pick legend{float:left;font:600 20px var(--serif);margin-right:12px;padding:8px 0}.pick label{display:flex;gap:10px;align-items:center;min-height:44px;clear:both;flex-wrap:wrap}.pick h3{clear:both;font:600 15px var(--ui);color:var(--dim);margin:0;padding:14px 0 2px}.pick input{width:20px;height:20px;accent-color:var(--accent)}.whole select{font:16px var(--ui);width:auto;max-width:100%;margin:0}.end a{color:var(--accent)}
 .pickrow{display:flex;gap:16px;flex-wrap:wrap;margin-bottom:14px}.pickrow label{flex:1 1 240px;font:14px var(--ui)}select{display:block;width:100%;min-height:44px;margin-top:4px;background:var(--paper);color:var(--ink);border:1px solid var(--line);border-radius:var(--radius-s)}
 .lost{display:inline;border:0;padding:2px 4px;border-radius:4px;background:var(--desk-gold-soft);color:inherit;font:inherit;text-align:left}.lost[aria-pressed=true]{background:var(--accent);color:var(--accent-ink)}
 .deck{position:relative;height:170px;max-width:420px;width:100%;margin:20px auto}.deck span{position:absolute;inset:calc(var(--i)*12px) calc(var(--i)*10px) auto;height:110px;z-index:calc(5 - var(--i));background:var(--paper);color:var(--ink);border-radius:var(--radius);box-shadow:var(--shadow-lg);padding:18px 22px;font:600 19px var(--serif);opacity:calc(1 - var(--i)*.14)}
 form{position:sticky;bottom:0;z-index:6;margin:auto calc(-1*var(--gutter)) 0;display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px 10px;align-items:end;padding:10px max(var(--gutter),calc((100vw - 1000px)/2)) max(14px,env(safe-area-inset-bottom));background:var(--desk-bar)}
 form p{grid-column:1/-1;margin:0;color:var(--desk-dim);min-height:22px}form .problem{background:var(--pending-bg);color:var(--pending-ink);padding:8px 14px;border-radius:var(--radius-s)}
 textarea{min-height:50px;max-height:34vh;field-sizing:content;resize:none;border-radius:25px;border:1px solid var(--desk-line);background:var(--desk-fill);color:var(--desk-text);caret-color:var(--desk-text);padding:12px 20px;font:17px/1.45 var(--serif)}textarea::placeholder{color:var(--desk-dim);opacity:1}
 form>button{grid-column:2;min-height:50px;border-radius:25px;padding:0 26px;font-weight:600;font-size:16px;border:1px solid var(--desk-line);background:none;color:var(--desk-text)}form .go{background:var(--desk-gold);border-color:var(--desk-gold);color:var(--desk-gold-ink)}
 @media(max-width:760px){.jobs{margin:12px 0 18px}.jobs button{flex:1 0 45%;justify-content:center;padding:4px 8px;font-size:14px}.paper{padding:16px}.two{grid-template-columns:minmax(0,1fr);gap:16px}}
 @media(prefers-reduced-motion:no-preference){main:not(.quiet) .in{animation:up .5s cubic-bezier(.2,.8,.3,1) both}main:not(.quiet) .slide{animation-name:side}main:not(.quiet) .deck span:first-child{animation:flip 1.4s ease-in-out infinite}@keyframes up{from{opacity:0;transform:translateY(22px)}}@keyframes side{from{opacity:0;transform:translateX(-40px)}}@keyframes flip{60%,100%{transform:translateX(46%) rotate(9deg);opacity:0}}}
</style>
