<script lang="ts">
 import {onDestroy,onMount,tick} from 'svelte';
 import {goto} from '$app/navigation';
 import {page} from '$app/stores';
 import {api} from '$lib/api';
 import {deskBars} from '$lib/desk-bars';
 import {quietDesk} from '$lib/appearance';
 import type {Bond,DeskChange,Person,Slip} from '$lib/desk';
 import DeskRoom from '$lib/components/DeskRoom.svelte';
 import DeskNav from '$lib/components/DeskNav.svelte';
 import {places} from '$lib/places';
 import {keepUnsent,unsent} from '$lib/unsent';
 import Planner from '$lib/components/Planner.svelte';
 import EditSet from '$lib/components/EditSet.svelte';
 import WebFact from '$lib/components/WebFact.svelte';
 import Markdown from '$lib/components/Markdown.svelte';

 type State={novel:{id:string;title:string};ready:boolean;web:string|null;empty:boolean;working:{status:string;said:string}|null;error:string;question:string;reply:string;
  slips:Slip[];aside:Slip[];changes:DeskChange[];notes:string;cards:{id:string;type:string;title:string}[];types:string[];builds:{id:string;type:string;title:string;headings:{name:string;empty:boolean}[]}[]};
 const novel=$page.params.novelId!,path='/novels/'+novel;
 let tool:''|'build'|'style'='',card='',heading='',wish='',target='book',sample='';
 let planner:Planner|undefined,planning=false,reading='';
 let state:State|undefined,said='',busy='',problem='',status='',about='',joining='',over='',carding='',naming='',whose='',calm=false,dead=false,timer:ReturnType<typeof setTimeout>|undefined,box:HTMLTextAreaElement|undefined;
 $: ideas=(state?.slips.filter(s=>s.kind==='idea')||[]).reverse();
 // Whatever came last sits nearest the question.
 $: groups=(['edits','people','ideas','names','rest'] as const).slice().sort((a,b)=>latest(state,b)-latest(state,a));
 $: names=state?.slips.filter(s=>s.kind==='name')||[];
 $: edits=(state?.slips.filter(s=>s.kind==='edits')||[]).slice().reverse();
 $: building=state?.builds.find(b=>b.id===card);
 $: if(building&&heading&&!building.headings.some(h=>h.name===heading))heading='';
 $: byType=[...new Set(state?.builds.map(b=>b.type)||[])];
 $: told=(state?.slips.filter(s=>s.kind==='people')||[]).slice().reverse();
 $: rest=(state?.slips.filter(s=>['answer','search'].includes(s.kind)||s.kind==='fact'&&!ideas.some(i=>i.id===s.about))||[]).slice().reverse();
 $: hanging=(id:string)=>state?.slips.filter(s=>s.kind==='fact'&&s.about===id)||[];
 $: aboutSlip=[...ideas,...told].find(i=>i.id===about);
 // A link needs both its people. One whose new person is left out goes with them.
 const lost=(s:Slip,b:Bond)=>[[b.from,b.fromCard],[b.to,b.toCard]].some(([name,card])=>!card&&!s.people?.some(p=>p.name===name&&!p.off));
 const include=(id:string,where:object,on:boolean)=>act({action:'tick',id,off:!on,...where});
 const madeCard=(s:Slip,p:Person)=>p.card||s.saved?.cards.find(c=>c.title===p.name)?.id;
 $: asked=state?.working?.said||state?.question||(state?.empty?'What is it about?':'What are you turning over?');
 const latest=(data:State|undefined,group:string)=>data?.slips.findLastIndex(s=>group==='ideas'?s.kind==='idea':group==='names'?s.kind==='name':group==='people'?s.kind==='people':group==='edits'?s.kind==='edits':!['idea','name','people','edits'].includes(s.kind)&&!(s.kind==='fact'&&data.slips.some(i=>i.id===s.about&&i.kind==='idea')))??-1;
 const label=(type:string)=>({style:'Voice',object:'Object',setting:'Place'} as Record<string,string>)[type]||type[0].toUpperCase()+type.slice(1);

 async function load(){
  const data:State=await api(path+'/night');
  if(dead)return;
  const was=state?.working;state=data;
  clearTimeout(timer);
  // The work goes on without this page, so the page only asks how it is going.
  if(data.working)timer=setTimeout(()=>void load().catch(()=>{status='Lost the connection. It is still working, and this page will catch up';timer=setTimeout(retry,2500)}),900);
  else if(was){status=data.error?'':'Done.';if(data.error)problem=data.error}
 }
 const retry=()=>void load().catch(()=>{if(!dead)timer=setTimeout(retry,2500)});
 async function run(words:string,fn:()=>Promise<unknown>){
  if(busy)return;
  busy=words;problem='';status='';
  try{await fn();await load()}catch(e){problem=(e as Error).message}finally{busy=''}
 }
 const act=(body:object,done='')=>run('One moment…',async()=>{await api(path+'/night','POST',body);status=done});
 /** Work can fail before the page has first asked how it is going, so its error is looked for here too. */
 const failedAtOnce=()=>{if(!problem&&state&&!state.working&&state.error)problem=state.error};
 /** What was asked is kept until the work has started, so a refusal loses nothing. */
 const use=(body:object)=>run('One moment…',async()=>{await api(path+'/night','POST',body);tool='';wish='';sample=''}).then(failedAtOnce);
 const settle=(action:string,id:string,done:string)=>run('Saving…',async()=>{await api(path+'/desk','POST',{action,id});status=done});
 async function send(here=false){
  const words=said.trim();
  if(!words||state?.working||busy||planning)return;
  // Something about one idea stays with that idea.
  if(!about&&!here&&planner)try{if((await planner.ask(words)).do!=='here'){if(said.trim()===words)said='';problem=status='';await load();failedAtOnce();return}}catch(e){problem=(e as Error).message;return}
  await run('One moment…',async()=>{await api(path+'/night','POST',{action:'think',text:words,...(about?{about}:{})});said='';about=''});
  failedAtOnce();
 }
 const join=(a:string,b:string)=>{joining='';over='';if(a&&a!==b)void act({action:'join',ids:[a,b]})};
 function pick(id:string){if(joining)join(joining,joining===id?'':id);else joining=id}
 async function talkAbout(id:string){about=about===id?'':id;await tick();if(about)box?.focus()}
 const newChat=()=>run('Writing a page of notes from this chat…',async()=>{const r=await api(path+'/desk','POST',{action:'new-chat',scene:'night'});status=r.notes?'New chat. It starts from a page of notes, and your ideas are set aside below.':r.problem||'This chat is already fresh.'});
 said=unsent(novel,'night');
 $: keepUnsent(novel,'night',said);
 onMount(()=>{
  const motion=matchMedia('(prefers-reduced-motion:reduce)'),fit=()=>{calm=motion.matches};fit();motion.addEventListener('change',fit);
  void load().catch(e=>{problem=e.message});
  return()=>motion.removeEventListener('change',fit);
 });
 onDestroy(()=>{dead=true;clearTimeout(timer)});
</script>

<svelte:head><title>{places.night.name} · {state?.novel.title||'Reefnote'}</title></svelte:head>
<DeskRoom mood="night" quiet={calm||$quietDesk}/>
<main class="desk-page desk-scroll" class:quiet={calm||$quietDesk} use:deskBars>
 <DeskNav {novel} at="night" title={state?.novel.title||''}><button disabled={!state||!!busy||!!state.working} on:click={newChat}>New chat</button></DeskNav>
 <section class="table" aria-label="Ideas and answers" aria-busy={!!state?.working}>
  <h1>{asked}</h1>
  {#if state}<div class="tools" role="group" aria-label="More to do here">{#if state.builds.length}<button aria-expanded={tool==='build'} on:click={()=>tool=tool==='build'?'':'build'}>Build up a card</button>{/if}<button aria-expanded={tool==='style'} on:click={()=>tool=tool==='style'?'':'style'}>Voice and style</button></div>
   {#if tool==='build'}<section class="slip wide tool" aria-label="Build up a card"><p>Choose a card you already have. One heading gives you three ways to go. The whole card fills in what is missing.</p>
    <label>Card <select aria-label="Card" bind:value={card} on:change={()=>heading=''}><option value="">Choose a card</option>{#each byType as t}<optgroup label={label(t)}>{#each state.builds.filter(b=>b.type===t) as b (b.id)}<option value={b.id}>{b.title}</option>{/each}</optgroup>{/each}</select></label>
    {#if building}<label>What to work on <select aria-label="What to work on" bind:value={heading}><option value="">The whole card</option>{#each building.headings as h}<option value={h.name}>{h.name}{h.empty?' (empty)':''}</option>{/each}</select></label>{/if}
    <label>What do you want? You can leave this empty.<textarea rows="2" bind:value={wish} placeholder="Such as: something to do with a sibling"></textarea></label>
    <button class="yes" disabled={!building||!!busy||!!state.working||!state.ready} on:click={()=>use({action:'build',card,heading,text:wish.trim()})}>{heading?'Show me three':'Build it up'}</button></section>
   {:else if tool==='style'}<section class="slip wide tool" aria-label="Voice and style"><p>Paste a passage you like the sound of to get rules from it. Or describe what you want and choose from three.</p>
    <label>For <select aria-label="For" bind:value={target}><option value="book">The whole book</option><option value="preset">A new scene style</option>{#if state.builds.some(b=>b.type==='character')}<optgroup label="One character’s voice">{#each state.builds.filter(b=>b.type==='character') as b (b.id)}<option value={b.id}>{b.title}</option>{/each}</optgroup>{/if}</select></label>
    <label>A passage to learn from<textarea rows="3" bind:value={sample} placeholder="Leave this empty to get three ideas"></textarea></label>
    <label>What do you want?<textarea rows="2" bind:value={wish} placeholder="Such as: colder, with shorter sentences"></textarea></label>
    <button class="yes" disabled={!!busy||!!state.working||!state.ready} on:click={()=>use({action:'style',for:target,sample:sample.trim(),text:wish.trim()})}>{sample.trim()?'Find its rules':'Show me three'}</button></section>{/if}{/if}
  {#if state?.reply&&!state.working}<p class="reply">{state.reply}</p>{/if}
  {#if joining}<p class="hint">Choose the idea to join it with, or press Join again to leave it. </p>{/if}
  {#each groups as group (group)}{#if group==='edits'}{#each edits as s (s.id)}<div class="wide in"><EditSet slip={s} busy={!!busy} working={!!state?.working} act={(body,done)=>act(body,done)}/></div>{/each}{:else if group==='ideas'}{#if ideas.length}<div class="slips">{#each ideas as s (s.id)}
   <article class="slip in" class:over={over===s.id} class:on={joining===s.id||about===s.id} draggable={!busy&&!state?.working}
    on:dragstart={e=>{joining=s.id;e.dataTransfer?.setData('text/plain',s.id)}} on:dragend={()=>{joining='';over=''}} on:dragover={e=>{if(joining&&joining!==s.id){e.preventDefault();over=s.id}}} on:dragleave={()=>over=''} on:drop|preventDefault={()=>join(joining,s.id)}>
    <h2>{s.title}</h2><p>{s.body}</p>
    {#each hanging(s.id) as f (f.id)}<div class="facts">{#if f.web}<WebFact answer={f.web}/>{/if}{#if f.body}<p>{f.body}</p>{/if}<ul>{#each f.facts||[] as x}<li class={x.effect}><b>{x.effect==='supports'?'Holds':'Against'}</b> {x.claim} <a href={x.url} target="_blank" rel="noreferrer noopener">{x.source}</a></li>{/each}</ul>{#if f.fixes?.length}<p>Ways to make it hold:</p><ul>{#each f.fixes as x}<li>{x}</li>{/each}</ul>{/if}</div>{/each}
    <div class="row">
     {#if ideas.length>1}<button disabled={!!busy||!!state?.working} aria-pressed={joining===s.id} aria-label={joining&&joining!==s.id?'Join with '+s.title:'Join '+s.title} on:click={()=>pick(s.id)}>{joining&&joining!==s.id?'Join with this':'Join'}</button>{/if}
     <button aria-pressed={about===s.id} aria-label="Talk about {s.title}" on:click={()=>talkAbout(s.id)}>Talk</button>
     <button aria-expanded={carding===s.id} aria-label="Make a card from {s.title}" on:click={()=>carding=carding===s.id?'':s.id}>Make a card</button>
     {#if s.from}<button disabled={!!busy} aria-label="Take {s.title} apart" on:click={()=>act({action:'restore',id:s.id},'Taken apart.')}>Take apart</button>{/if}
     <button disabled={!!busy} aria-label="Set aside {s.title}" on:click={()=>act({action:'drop',id:s.id},'Set aside. It is at the bottom if you want it back.')}>Set aside</button>
    </div>
    {#if carding===s.id}<div class="row" role="group" aria-label="What kind of card?">{#each state?.types||[] as t}<button class="kind" disabled={!!busy||!!state?.working} on:click={()=>{carding='';void act({action:'card',id:s.id,type:t})}}>{label(t)}</button>{/each}</div>{/if}
   </article>{/each}</div>{/if}
  {:else if group==='names'}{#if names.length}<div class="names" role="group" aria-label="Names">{#each names as s (s.id)}<article class="slip in" class:used={!!s.chosen}>
   <h2>{s.title}</h2><p>{s.body}</p>{#if s.clash}<p class="clash">Close to {s.clash}</p>{/if}
   <div class="row">{#if s.chosen}<span>In use.</span><button disabled={!!busy} on:click={()=>act({action:'unname',id:s.id},'Undone.')}>Undo</button>{:else}<button aria-expanded={naming===s.id} aria-label="Use {s.title}" on:click={()=>{naming=naming===s.id?'':s.id;whose=''}}>Use it</button><button disabled={!!busy} aria-label="Set aside {s.title}" on:click={()=>act({action:'drop',id:s.id})}>Set aside</button>{/if}</div>
   {#if naming===s.id}<label>Whose name is it? <select bind:value={whose}><option value="">Choose a card</option>{#each state?.cards||[] as c}<option value={c.id}>{c.title} ({label(c.type).toLowerCase()})</option>{/each}</select></label><button class="yes" disabled={!whose||!!busy} on:click={()=>{naming='';void act({action:'name',id:s.id,card:whose},'“'+s.title+'” is on the card. The old name is still in scenes you have written.')}}>Rename the card</button>{/if}
  </article>{/each}</div>{/if}
  {:else if group==='people'}{#each told as s (s.id)}{@const kept=s.status==='kept'}<article class="slip wide people in" class:pencil={!kept} class:used={kept} class:on={about===s.id}>
   <h2>{s.title}</h2><small>{kept?'In your book':'Not in your book yet. Untick anything that is wrong.'}</small>
   {#each s.people||[] as p,i}{#if !kept||!p.off}<section class:off={p.off} aria-label={p.name}>
    <h3>{#if kept}{#if madeCard(s,p)}<a href="/n/{novel}/characters/{madeCard(s,p)}">{p.name}</a>{:else}{p.name}{/if}{:else}<label class="tick"><input type="checkbox" checked={!p.off} disabled={!!busy} aria-label="Include {p.name}" on:change={e=>include(s.id,{person:i},e.currentTarget.checked)}/><span>{p.name}</span></label>{/if} <small>{p.card?'Added to the card you have':'New '+p.type}</small></h3>
    {#if !p.off}{#each p.parts as x,j}{#if !kept||!x.off}<div class="part-line" class:off={x.off}>{#if kept}<b>{x.heading||'Summary'}</b>{:else}<label class="tick"><input type="checkbox" checked={!x.off} disabled={!!busy} aria-label="Include {x.heading||'Summary'} for {p.name}" on:change={e=>include(s.id,{person:i,part:j},e.currentTarget.checked)}/><b>{x.heading||'Summary'}</b></label>{/if}{#if !x.yours&&!kept}<em>My suggestion</em>{/if}<Markdown text={x.text}/></div>{/if}{:else}<p class="quiet">Only the name so far.</p>{/each}{/if}
   </section>{/if}{/each}
   {#if s.bonds?.length}<section aria-label="Links and relationships"><h3>Links/relationships</h3><ul class="bonds">{#each s.bonds as b,i}{#if !kept||!b.off&&!lost(s,b)}<li class:off={b.off||lost(s,b)}>{#if kept}{b.from} <i>{b.label}</i> {b.to}{:else}<label class="tick"><input type="checkbox" checked={!b.off&&!lost(s,b)} disabled={!!busy||lost(s,b)} on:change={e=>include(s.id,{bond:i},e.currentTarget.checked)}/><span>{b.from} <i>{b.label}</i> {b.to}</span></label>{/if}{#if !b.yours&&!kept}<em>I worked this out. Check it.</em>{/if}</li>{/if}{/each}</ul></section>{/if}
   {#if s.already?.length&&!kept}<p class="quiet">Already linked: {s.already.join('; ')}.</p>{/if}
   <div class="row">{#if kept}<button disabled={!!busy} aria-label="Undo {s.title}" on:click={()=>act({action:'undo-people',id:s.id},'Undone. It is back in pencil.')}>Undo</button>{:else}<button class="yes" disabled={!!busy||!!state?.working} aria-label="Keep {s.title}" on:click={()=>act({action:'keep-people',id:s.id},'In your book.')}>Keep what is ticked</button><button aria-pressed={about===s.id} aria-label="Change {s.title}" on:click={()=>talkAbout(s.id)}>Change it</button><button disabled={!!busy} aria-label="Set aside {s.title}" on:click={()=>act({action:'drop',id:s.id},'Set aside. It is at the bottom if you want it back.')}>Set aside</button>{/if}</div>
  </article>{/each}
  {:else}{#each rest as s (s.id)}<article class="slip wide in">
   {#if s.kind==='search'}<h2>Look this up?</h2><p>{s.body}</p><small>Only this question is sent{state?.web?' to '+state.web:''}. Nothing from your book goes with it.</small><div class="row"><button class="yes" disabled={!!busy||!!state?.working||!state?.web} on:click={()=>act({action:'search',id:s.id})}>Search</button><button disabled={!!busy} on:click={()=>act({action:'drop',id:s.id})}>Leave it</button></div>
   {:else}<h2>{s.title}</h2>{#if s.body}<p>{s.body}</p>{/if}
    {#if s.kind==='answer'}{#if s.sources?.length}<h3>Where it says so</h3><ul>{#each s.sources as x}<li>“{x.quote}” <a href="/n/{novel}/{['scene','chapter','beat'].includes(x.type)?'chapters':x.type==='premise'?'premise':x.type==='outline'?'outline':['character','group','relationship'].includes(x.type)?'characters':x.type==='arc'?'arcs':['setting','rule','object','event'].includes(x.type)?'world':x.type==='style'?'styles':'plots'}/{x.card}">{x.title}</a></li>{/each}</ul>{:else}<p class="clash">I could not point to a line in your book for this.</p>{/if}
    {:else if s.web}<WebFact answer={s.web}/>{:else}<ul>{#each s.facts||[] as x}<li class={x.effect}><b>{x.effect==='supports'?'Holds':'Against'}</b> {x.claim} <a href={x.url} target="_blank" rel="noreferrer noopener">{x.source}</a></li>{/each}{#each s.fixes||[] as x}<li>{x}</li>{/each}</ul>{/if}
    <div class="row"><button disabled={!!busy} aria-label="Clear {s.title}" on:click={()=>act({action:'drop',id:s.id})}>Clear it</button></div>{/if}
  </article>{/each}{/if}{/each}
  {#if state?.changes.length}<h2 class="part">Waiting for your book</h2><div class="slips">{#each state.changes as c (c.id)}<article class="slip pencil in" class:used={c.status==='accepted'}>
   <h2>{c.title}</h2><small>{c.status==='accepted'?'In your book':c.status==='rejected'?'Handed back':c.kind==='new'?'New '+label(c.type).toLowerCase():'One line added'}</small><Markdown text={c.line}/>
   {#if c.status==='stale'}<p class="clash">This card changed since. Add the line there, or hand this back.</p>{/if}
   <div class="row">{#if c.status==='pending'}<button class="yes" disabled={!!busy} aria-label="Keep {c.title}" on:click={()=>settle('keep',c.id,'“'+c.title+'” is in your book.')}>Keep</button>{/if}{#if ['pending','stale'].includes(c.status)}<button disabled={!!busy} aria-label="Hand back {c.title}" on:click={()=>settle('return',c.id,'Handed back.')}>Hand back</button>{:else}<button disabled={!!busy} aria-label="Undo {c.title}" on:click={()=>settle('undo',c.id,'Undone.')}>Undo</button>{/if}</div>
  </article>{/each}</div>{/if}
  {#if state?.question}<button class="quiet-link" disabled={!!busy||!!state.working} on:click={()=>act({action:'file'})}>File what we decided</button>{/if}
  {#if state?.notes}<details><summary>Notes from the last chat</summary><div class="paper"><Markdown text={state.notes}/></div></details>{/if}
  {#if state?.aside.length}<details><summary>Set aside ({state.aside.length})</summary><ul class="aside">{#each state.aside as s}<li><b>{s.title}</b> {s.body} <button disabled={!!busy} aria-label="Bring back {s.title}" on:click={()=>act({action:'restore',id:s.id},'Back with the rest.')}>Bring it back</button></li>{/each}</ul></details>{/if}
 </section>
 <form on:submit|preventDefault={()=>send()}>
  <Planner bind:this={planner} bind:working={planning} bind:note={reading} {novel} at="night" busy={!!busy||!!state?.working} on:change={retry} on:here={e=>{said=e.detail;void send(true)}}/>
  <p role="status">{state?.working?.status||busy||reading||status||(state&&!state.ready?'Add an AI provider in Settings to brainstorm here.':'')}</p>
  {#if problem}<p class="problem" role="alert">{problem}</p>{/if}
  {#if aboutSlip}<p class="aboutline">About “{aboutSlip.title}” <button type="button" on:click={()=>about=''}>Not about that</button></p>{/if}
  <textarea rows="1" bind:this={box} bind:value={said} aria-label="Think out loud" placeholder={state?.empty?'A sentence is enough to start':'Think out loud, or ask about your book'} on:keydown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();void send()}}}></textarea>
  {#if state?.working}<button type="button" on:click={()=>act({action:'stop'})}>Stop</button>{:else}<button class="go" disabled={!said.trim()||!!busy||planning||!state?.ready}>Send</button>{/if}
 </form>
</main>

<style>
 main{position:relative;z-index:1;display:flex;flex-direction:column;color:var(--desk-text);font-size:16px;padding:0 var(--gutter)}
 main :focus-visible{outline:3px solid var(--desk-gold);outline-offset:2px}
 .table{flex:1;max-width:1100px;width:100%;margin:0 auto;padding:clamp(24px,6vh,70px) 0 40px}
 h1{font:italic 500 clamp(26px,3.4vw,42px)/1.25 var(--serif);text-align:center;text-wrap:balance;max-width:22em;margin:0 auto 34px;overflow-wrap:anywhere;color:var(--desk-text)}
 .reply,.hint{text-align:center;max-width:44em;margin:0 auto 24px;color:var(--desk-dim)}
 .slips{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(290px,100%),1fr));gap:18px;align-items:start}
 .names{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(200px,100%),1fr));gap:14px;align-items:start;margin:18px 0}
 .slips>:only-child{width:100%;max-width:760px;margin:0 auto}
 .slip{background:var(--paper);color:var(--ink);border-radius:var(--radius);padding:20px 22px 14px;box-shadow:var(--shadow-lg);min-width:0}
 .slip[draggable=true]{cursor:grab}.slip.on{box-shadow:0 0 0 3px var(--desk-gold)}.slip.over{box-shadow:0 0 0 6px var(--desk-gold)}.slip.pencil{outline:1.5px dashed var(--accent);outline-offset:-6px}.slip.used{outline:2px solid var(--accent);outline-offset:-2px}
 .slip h2{font:600 21px/1.3 var(--serif);margin:0 0 6px}.slip h3{font:600 15px var(--ui);margin:14px 0 4px}.slip p{font:17px/1.55 var(--serif);margin:0 0 8px}.slip small{color:var(--dim);font-size:14px}.slip a{color:var(--accent)}.slip ul{padding-left:20px;margin:6px 0}.slip li{margin-bottom:6px;overflow-wrap:anywhere}
 .wide{max-width:760px;margin:18px auto 0}.facts{border-left:3px solid var(--desk-gold);padding-left:14px;margin:12px 0}.supports b{color:var(--accent)}.weakens b,.clash{color:var(--pending-ink)!important}
 .row{display:flex;flex-wrap:wrap;gap:4px 6px;margin:8px 0 0 -10px;align-items:center}.row button,.slip>button{min-height:44px;border:0;background:none;border-radius:22px;padding:0 10px;font-weight:600;font-size:15px;color:var(--accent)}.row button[aria-pressed=true],.row button[aria-expanded=true]{background:var(--soft)}.row span{padding-left:10px}
 .row .kind{border:1px solid var(--line)}.row .yes,.slip>.yes{background:var(--accent);color:var(--accent-ink);padding:0 18px}.slip label{display:block;margin:10px 0}.slip select{display:block;width:100%;min-height:44px;margin-top:4px;background:var(--paper);color:var(--ink);border:1px solid var(--line);border-radius:var(--radius-s)}
 .people{margin-bottom:18px}.people section{border-top:1px solid var(--line);padding:10px 0 6px;margin-top:10px}.people h3{font:600 18px/1.4 var(--serif);margin:0;display:flex;flex-wrap:wrap;gap:0 10px;align-items:center}.people .tick{display:inline-flex;gap:10px;align-items:center;min-height:44px;margin:0;cursor:pointer}.people .tick input{width:20px;height:20px;flex:none;margin:0;accent-color:var(--accent)}.people em{font:italic 14px var(--ui);color:var(--pending-ink);margin-left:10px}.people .off{color:var(--dim)}.people .off span{text-decoration:line-through}.part-line :global(p){margin:0 0 6px}.part-line b{font:600 15px var(--ui)}.bonds{list-style:none;padding:0!important}.bonds li{font:17px/1.45 var(--serif);margin:0!important}.people .quiet{color:var(--dim);font:15px var(--ui)}
 .tools{display:flex;flex-wrap:wrap;justify-content:center;gap:8px;margin:-14px 0 26px}.tools button{min-height:44px;border:1px solid var(--desk-line);border-radius:22px;background:var(--desk-fill);color:var(--desk-text);padding:0 16px;font:600 15px var(--ui)}.tools [aria-expanded=true]{background:var(--paper);color:var(--ink)}.tool{margin-bottom:26px}.tool textarea{box-sizing:border-box;display:block;width:100%;min-height:0;margin-top:4px;border:1px solid var(--line);border-radius:var(--radius-s);background:var(--paper);color:var(--ink);caret-color:var(--ink);padding:10px 12px}.tool textarea::placeholder{color:var(--dim)}.tool select{font:16px var(--ui)}.tool .yes{border:0;font:600 15px var(--ui);min-height:44px;border-radius:22px}
 .part{font:500 18px var(--ui);color:var(--desk-dim);margin:36px 0 12px}
 .quiet-link{display:block;margin:28px auto 8px;min-height:44px;border:1px solid var(--desk-line);border-radius:22px;background:var(--desk-fill);color:var(--desk-text);padding:0 20px;font-weight:600}
 details{max-width:760px;margin:10px auto 0;border-top:1px solid var(--desk-line)}summary{min-height:44px;line-height:44px;color:var(--desk-dim);font-size:15px}summary:hover{color:var(--desk-text)}.paper{background:var(--paper);color:var(--ink);border-radius:var(--radius);padding:16px 20px}.aside{list-style:none;padding:0}.aside li{padding:8px 0;border-bottom:1px solid var(--desk-line)}.aside button,.aboutline button{border:0;background:none;color:var(--desk-gold);font-weight:600;min-height:36px}
 form{position:sticky;bottom:0;z-index:3;display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px 10px;align-items:end;margin:0 calc(-1*var(--gutter));padding:10px max(var(--gutter),calc((100vw - 1100px)/2)) max(14px,env(safe-area-inset-bottom));background:var(--desk-bar)}
 form p{grid-column:1/-1;margin:0;color:var(--desk-dim);min-height:22px}form .problem{background:var(--pending-bg);color:var(--pending-ink);padding:8px 14px;border-radius:var(--radius-s)}
 textarea{min-height:50px;max-height:34vh;field-sizing:content;resize:none;border-radius:25px;border:1px solid var(--desk-line);background:var(--desk-fill);color:var(--desk-text);caret-color:var(--desk-text);padding:12px 20px;font:17px/1.45 var(--serif)}textarea::placeholder{color:var(--desk-dim);opacity:1}
 form>button{min-height:50px;border-radius:25px;padding:0 26px;font-weight:600;font-size:16px;border:1px solid var(--desk-line);background:none;color:var(--desk-text)}form .go{background:var(--desk-gold);border-color:var(--desk-gold);color:var(--desk-gold-ink)}
 @media(max-width:600px){h1{margin-bottom:22px}.tools{margin-top:0}}
 @media(prefers-reduced-motion:no-preference){main:not(.quiet) .in{animation:land .55s cubic-bezier(.2,.8,.3,1) both}@keyframes land{from{opacity:0;transform:translateY(26px) rotate(-1.5deg)}}}
</style>
