<script lang="ts">
 import {onMount} from 'svelte';
 import {api} from '$lib/api';
 import TheatrePaths from './TheatrePaths.svelte';
 import {wordDiff} from '$lib/subplot-diff';
 import type {Card,Proposal} from '$lib/theatre';
 export let novel:string;
 export let cards:Card[];
 export let openCard:(id:string)=>void;
 /** The open scene. A practice is followed into scenes after it. */
 export let scene='';
 export let onexplore:(text:string)=>void;
 export let onprepared:(suggestion:Proposal)=>void;
 let trace:any=null,loaded=false,busy=false,error='',card='',text='',rev=0,editing=false,place='',practice='',following=false;
 const path='/novels/'+novel+'/trace';
 $: working=!!trace&&['queued','running'].includes(trace.status);
 $: options=cards.filter(c=>!['style','plot'].includes(c.type));
 $: places=options.filter(c=>!['chapter','scene','beat'].includes(c.type));
 $: groups=trace?.consequences?[
  {title:'Established by the text',note:'Every step is quoted from the book. Check the reasoning before relying on it.',items:trace.consequences.filter((c:any)=>!c.inferred&&c.effect!=='holds')},
  {title:'Possible, but assumed',note:'These depend on something the book does not say.',items:trace.consequences.filter((c:any)=>c.inferred)},
  {title:'Checked and still works',note:'',items:trace.consequences.filter((c:any)=>!c.inferred&&c.effect==='holds')}
 ].filter(g=>g.items.length):[];
 const fact=(ref:string)=>trace.facts.find((f:any)=>f.ref===ref);
 const effects:Record<string,string>={contradicts:'Contradiction',shifts:'Needs to change',holds:'Still true'};
 async function send(action?:string,extra:object={}){
  if(busy)return;
  busy=true;error='';
  try{
   const result=await api(path,action?'POST':'GET',action&&{branch:'main',action,...(['start','follow'].includes(action)?{}:{id:trace.id,rev:trace.rev}),...extra});
   trace=result.trace;loaded=true;
   if(result.suggestion)onprepared(result.suggestion);
  }catch(e){error=(e as Error).message}
  finally{busy=false}
 }
 /** Start from the saved text, not a copy that may be out of date on this page. */
 async function choose(){
  const id=card;error='';text='';
  if(!id)return;
  try{const saved=(await api('/cards/'+id)).card;if(card===id){text=saved.body;rev=saved.rev}}
  catch(e){error=(e as Error).message}
 }
 async function revise(){
  const {card:id,after,practice:kept}=trace;
  await send('close');
  if(error)return;
  if(kept){place=id;practice=kept;following=true;return}
  card=id;await choose();
  // Keep the author’s working copy, checked against the current revision.
  if(!error){text=after;editing=true}
 }
 onMount(()=>{
  void send();
  const timer=setInterval(async()=>{
   if(!working||busy)return;
   const old=trace;
   try{const next=(await api(path)).trace;if(trace===old)trace=next}catch{ /* Retry on the next poll. */ }
  },1500);
  return ()=>clearInterval(timer);
 });
</script>
{#if loaded||error}
<section class="trace">
 {#if error}<p role="alert">{error}</p>{/if}
 {#if !trace}
 {#if loaded}<details bind:open={editing}><summary>Try a change</summary>
 <p>Edit a working copy, such as a character’s age, and see what it would affect. The Co-writer reads every card and scene, which can take several model requests. The saved card stays as it is.</p>
 <label>Card<select bind:value={card} on:change={choose}><option value="">Choose a card</option>{#each options as c}<option value={c.id}>{c.title} · {c.type}</option>{/each}</select></label>
 {#if card}<label>Working copy<textarea rows="8" bind:value={text}></textarea></label>
 <button class="primary" disabled={busy||!text.trim()} on:click={()=>send('start',{card,rev,text})}>Trace the consequences</button>{/if}
 </details>
 <details bind:open={following}><summary>Follow a practice</summary>
 <p>See how a local custom could reach a household, a relationship and a later scene. The Co-writer reads every card and scene, which can take several model requests. Nobody is assumed to follow it without a passage that says so.</p>
 <label>Belongs to<select bind:value={place}><option value="">Choose a place, group or card</option>{#each places as c}<option value={c.id}>{c.title} · {c.type}</option>{/each}</select></label>
 <label>Practice<textarea rows="3" bind:value={practice} placeholder="After dusk the youngest tends the lamp and may not leave it."></textarea></label>
 {#if scene}<p><small>Looks for scenes after the one you have open.</small></p>{/if}
 <button class="primary" disabled={busy||!place||!practice.trim()} on:click={()=>send('follow',{card:place,practice,...(scene?{scene}:{})})}>Follow this practice</button>
 </details>
 {:else}<button on:click={()=>send()}>Try again</button>{/if}
 {:else}
 <b>✦　{trace.practice?'Following a practice of':'Trying a change to'} {trace.title}</b>
 {#if trace.practice}<article>{trace.practice}</article>{:else}
 <article>{#each wordDiff(trace.before,trace.after) as [kind,part]}{#if kind===1}<ins>{part}</ins>{:else if kind===-1}<del>{part}</del>{:else}{part}{/if}{/each}</article>{/if}
 <p><small>{trace.practice?'':trace.saved?'This version is now saved on the card.':'Working copy only. The saved card is unchanged.'} Checked against {trace.coverage.cards} cards, {trace.coverage.scenes} written {trace.coverage.scenes===1?'scene':'scenes'} and {trace.coverage.decisions} chosen {trace.coverage.decisions===1?'decision':'decisions'}. Chats were not read.</small></p>
 {#if trace.stale}<p role="status">{trace.practice?'The card this practice belongs to was removed.':'The card has changed since this trace began. Start again to check the current version.'}</p>{/if}
 {#if working}<p role="status">{trace.phase==='reading'?'Reading '+trace.done+(trace.total?' of '+trace.total:'')+' parts…':'Following the consequences…'} You can keep writing.</p>
 <button disabled={busy} on:click={()=>send('pause')}>Pause</button>
 {:else if ['paused','failed'].includes(trace.status)}
 <p role="status">{trace.status==='paused'?'Paused':trace.error}</p><button disabled={busy} on:click={()=>send('resume')}>{trace.status==='paused'?'Resume':'Retry'}</button>
 {:else}
 {#if trace.practice}<TheatrePaths {trace} {busy} {onexplore} open={openCard} onkeep={path=>send('keep',{path})}/>{:else}
 {#each groups as group}
 <h3>{group.title}</h3>{#if group.note}<p><small>{group.note}</small></p>{/if}
 {#each group.items as c}
 <section><small>{effects[c.effect]} · {c.category}</small>
 <p>{c.text}</p><p><small>{c.why}</small></p>
 {#if c.assumptions.length}<p>Assumes · {c.assumptions.join(' · ')}</p>{/if}
 <details><summary>{c.facts.length} {c.facts.length===1?'passage':'passages'}</summary>
 {#each c.facts.map(fact) as f}<blockquote>{f.quote}<br/><small>{f.title} · {f.form}{f.current?'':' · wording changed since this trace'}</small>
 {#if f.card}<button on:click={()=>openCard(f.card)}>Open {f.title}</button>{/if}</blockquote>{/each}</details></section>
 {/each}
 {:else}<p role="status">No consequences found in the material read.</p>{/each}
 {/if}
 {#if trace.unused.length}<details><summary>{trace.unused.length} related {trace.unused.length===1?'fact':'facts'} with no conclusion</summary><ul>{#each trace.unused.map(fact) as f}<li>{f.quote} <small>{f.title}</small></li>{/each}</ul></details>{/if}
 {#if trace.unverified.length}<h3>Set aside without a matching quotation</h3><ul>{#each trace.unverified as item}<li>{item}</li>{/each}</ul>{/if}
 {#if !trace.practice&&!trace.saved&&!trace.stale}<button class="primary" disabled={busy} on:click={()=>send('prepare')}>Prepare this change for review</button>{/if}
 {/if}
 <div class="row"><button disabled={busy} on:click={revise}>{trace.practice?'Change the practice':'Revise the working copy'}</button>
 <button disabled={busy} on:click={()=>send('close')}>Discard trace</button></div>
 {/if}
</section>
{/if}
<style>
 .trace{border-top:1px solid var(--line);margin-top:20px;padding:12px 0;overflow-wrap:anywhere}
 .trace section{border-top:1px solid var(--line);padding:12px 0}
 b{color:var(--copper)}h3{font:600 15px/1.4 inherit;margin:20px 0 6px}
 label{display:block;margin:10px 0}
 article{white-space:pre-wrap;font:16px/1.6 var(--serif);margin:12px 0;max-height:40vh;overflow:auto}
 ins{background:color-mix(in srgb,var(--copper) 18%,transparent)}
 textarea,select{display:block;box-sizing:border-box;width:100%;margin-top:5px;font:inherit;font-size:16px;color:inherit;background:var(--soft);border:1px solid var(--line);border-radius:10px;padding:10px 12px;min-height:44px}
 button{font:inherit;line-height:1.4;color:inherit;background:var(--soft);border:1px solid var(--line);border-radius:10px;padding:10px 14px;min-height:44px;cursor:pointer;margin:6px 0}
 .primary{background:var(--ink);color:var(--paper)}
 button:disabled{opacity:.65;cursor:default}
 summary{cursor:pointer;padding:9px 0;font-size:14px;color:var(--dim)}
 small{color:var(--dim)}p{margin:6px 0}
 blockquote{margin:8px 0;padding-left:12px;border-left:2px solid var(--line);font:16px/1.6 var(--serif)}
 blockquote button{display:block;font:14px/1.4 var(--ui)}
 .row{display:flex;flex-wrap:wrap;gap:8px}
 [role=alert]{color:var(--danger)}
</style>
