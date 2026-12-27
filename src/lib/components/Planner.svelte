<script lang="ts">
 import {createEventDispatcher,onDestroy,onMount} from 'svelte';
 import {goto} from '$app/navigation';
 import {api} from '$lib/api';
 import {cardLink,type Tab} from '$lib/places';
 import {keepUnsent} from '$lib/unsent';
 import type {Planned,PlanState} from '$lib/planner';
 import EditSet from './EditSet.svelte';
 import Markdown from './Markdown.svelte';
 /** Sits above the message box in every tab. It says where a message went and why, and holds answers and changes that need no tab of their own. */
 export let novel:string;
 export let at:Tab;
 /** Write keeps one of these for each scene. */
 export let scene='';
 /** The tab itself is at work. */
 export let busy=false;
 /** The planner is reading, looking something up, or working out changes. */
 export let working=false;
 /** What it is doing, for the tab's own status line, so that the bar does not jump for a moment's reading. */
 export let note='';
 const send=createEventDispatcher<{change:void;scene:string;here:string;words:string}>();
 let plan:PlanState|undefined,problem='',acting='',open=false,topic='',decided='',still='',seen='',dead=false,timer:ReturnType<typeof setTimeout>|undefined,run=0;
 $: trip=plan?.trip;
 $: brief=trip?.brief;
 $: carried=!!brief&&!!(brief.topic||brief.decided.length||brief.open.length||brief.cards.length||brief.scenes.length);
 $: working=!!plan?.working||!!acting;
 $: note=plan?.working?'':acting;
 $: if(trip?.id!==seen){seen=trip?.id||'';open=false}
 const path='/novels/'+novel+'/plan';
 async function load(){
  const mine=++run,was=plan?.working,next:PlanState=await api(path+'?at='+at+'&scene='+encodeURIComponent(scene));
  if(dead||mine!==run)return;
  plan=next;clearTimeout(timer);
  if(next.working)timer=setTimeout(again,900);
  else if(was){problem=next.error;send('change')}
 }
 const again=()=>void load().catch(()=>{if(!dead)timer=setTimeout(again,2500)});
 /** Says what came of the message. Only `here` leaves anything for the tab to do. */
 export async function ask(text:string):Promise<Planned>{
  problem='';acting='Reading what you said…';
  try{
   const answer:Planned=await api(path,'POST',{action:'ask',at,scene,text});
   if(answer.do!=='go')await settle(answer);
   else void go(answer);
   return answer;
  }finally{acting=''}
 }
 /** Work can fail before this has first asked how it is going, so its error is looked for here too. */
 async function settle(answer:Planned){await load();if(answer.do==='wait'&&plan&&!plan.working){problem=plan.error;send('change')}}
 async function go(answer:Extract<Planned,{do:'go'}>){
  if(answer.said&&answer.at!=='bible'&&answer.at!==at)keepUnsent(novel,answer.at,answer.said);
  if(answer.at===at){send('scene',answer.scene);if(answer.said)send('words',answer.said);return}
  await goto(answer.url);
 }
 async function act(body:object){
  if(acting)return;
  acting='One moment…';problem='';
  try{
   const answer=await api(path,'POST',body) as Planned&{ok?:boolean};
   if(answer.do==='go')return await go(answer);
   await settle(answer);
   if(answer.do==='here'&&answer.said)send('here',answer.said);
   else if(answer.do!=='wait')send('change');
  }catch(e){problem=(e as Error).message;await load().catch(()=>{})}finally{acting=''}
 }
 function look(){open=!open;topic=brief?.topic||'';decided=(brief?.decided||[]).join('\n');still=(brief?.open||[]).join('\n')}
 const lines=(text:string)=>text.split('\n').map(l=>l.replace(/^[-*]\s*/,'').trim()).filter(Boolean);
 async function correct(again:boolean){await act({action:'brief',id:trip!.id,brief:{topic:topic.trim(),decided:lines(decided),open:lines(still)},again});if(!problem)open=false}
 const short=(text:string)=>text.length>90?text.slice(0,88).trimEnd()+'…':text;
 let shown:string|undefined;
 $: if(shown!==undefined&&scene!==shown){shown=scene;plan=undefined;problem='';void load().catch(()=>{})}
 onMount(()=>{shown=scene;void load().catch(()=>{})});
 onDestroy(()=>{dead=true;clearTimeout(timer)});
</script>
{#if plan?.working||problem||trip}<section class="planner" aria-label="Where this went">
 {#if plan?.working}<p role="status">{plan.working}<button type="button" on:click={()=>api(path,'POST',{action:'stop'}).then(load).catch(()=>{})}>Stop</button></p>{/if}
 {#if problem}<p class="problem" role="alert">{problem}</p>{/if}
 {#if trip&&!(working&&trip.kind==='changes'&&!trip.slip)}
  {#if trip.kind==='moved'}<p><b>Moved here from {trip.from}.</b> {trip.why}</p>
  {:else if trip.kind==='offer'}<p><b>This may belong in {trip.to}.</b> {trip.why}</p>
  {:else if trip.kind==='found'}<div class="paper"><h2>{trip.said}</h2><Markdown text={trip.answer}/>
   {#if trip.sources.length}<h3>Where it says so</h3><ul>{#each trip.sources as s}<li>“{s.quote}” {#if s.card}<a href={cardLink(novel,{id:s.card,type:s.type})}>{s.title}</a>{:else}<small>{s.title}</small>{/if}</li>{/each}</ul>{:else}<p class="none">I could not point to a line in your book for this.</p>{/if}</div>
  {:else if trip.kind==='changes'&&trip.slip}<EditSet slip={trip.slip} {busy} working={!!acting} {act}/>{/if}
  {#if open}<div class="paper brief"><label>What this is about<textarea rows="2" bind:value={topic}></textarea></label><label>Decided, one on each line<textarea rows="3" bind:value={decided}></textarea></label><label>Still open, one on each line<textarea rows="3" bind:value={still}></textarea></label>
   {#if brief?.cards.length}<p>Cards: {brief.cards.join(', ')}</p>{/if}{#if brief?.scenes.length}<p>Scenes: {brief.scenes.join(', ')}</p>{/if}
   <div class="row"><button type="button" class="yes" disabled={!!acting||busy} on:click={()=>correct(true)}>Save and ask again</button><button type="button" disabled={!!acting} on:click={()=>correct(false)}>Only save</button></div></div>{/if}
  <div class="row">
   {#if trip.kind==='offer'}<button type="button" class="yes" disabled={!!acting||busy} on:click={()=>act({action:'go',id:trip?.id})}>Take it there</button><button type="button" disabled={!!acting||busy} on:click={()=>act({action:'stay',id:trip?.id})}>Do it here</button>{/if}
   {#if trip.next}<button type="button" class="yes" disabled={!!acting||busy} on:click={()=>act({action:'next',id:trip?.id})}>Next: {short(trip.next)}</button>{/if}
   {#if trip.kind==='moved'}<button type="button" disabled={!!acting} on:click={()=>act({action:'back',id:trip?.id})}>Go back</button>{#if carried}<button type="button" aria-expanded={open} on:click={look}>What I brought</button>{/if}{/if}
   {#if trip.slip?.status!=='slip'}<button type="button" disabled={!!acting} on:click={()=>act({action:'close',id:trip?.id})}>{trip.slip?'Done':'Hide this'}</button>{/if}
  </div>
 {/if}
</section>{/if}
<style>
 /* It shares the bar with the message box, so it scrolls inside itself and never pushes the box off the screen. */
 .planner{grid-column:1/-1;min-width:0;max-height:min(52vh,560px);overflow-y:auto;overscroll-behavior:contain;color:var(--desk-text);font:16px/1.5 var(--ui);border-bottom:1px solid var(--desk-line);padding:0 2px 8px;margin-bottom:4px;overflow-wrap:anywhere}
 p{margin:0 0 4px;color:var(--desk-text)}.problem{background:var(--pending-bg);color:var(--pending-ink);padding:8px 14px;border-radius:var(--radius-s)}
 .paper{background:var(--paper);color:var(--ink);border-radius:var(--radius);padding:14px 18px;margin:0 0 6px}.paper p{color:inherit}.paper :global(.markdown p){font:17px/1.55 var(--serif);margin:0 0 8px}
 h2{font:600 19px/1.35 var(--serif);margin:0 0 6px}h3{font:600 15px var(--ui);margin:8px 0 2px;color:var(--dim)}ul{margin:0;padding-left:18px;font:16px/1.55 var(--serif)}small,.none{color:var(--dim)}.paper a{color:var(--accent)}
 .row{display:flex;flex-wrap:wrap;gap:4px 8px;align-items:center}.row button,p button{min-height:44px;border:1px solid var(--desk-line);background:none;color:var(--desk-text);border-radius:22px;padding:0 16px;font:600 15px var(--ui)}p button{margin-left:10px}
 .row .yes{background:var(--desk-gold);border-color:var(--desk-gold);color:var(--desk-gold-ink);text-align:left}button:disabled{opacity:.55}
 .brief label{display:block;font:600 15px var(--ui);margin:0 0 8px}.brief textarea{display:block;box-sizing:border-box;width:100%;margin-top:4px;border:1px solid var(--line);border-radius:var(--radius-s);background:var(--paper);color:var(--ink);caret-color:var(--ink);padding:10px;font:16px/1.5 var(--serif);field-sizing:content;max-height:30vh}.brief .row button:not(.yes){color:var(--accent);border-color:var(--line)}
</style>
