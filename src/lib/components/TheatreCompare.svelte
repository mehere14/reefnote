<script lang="ts">
 import {onMount} from 'svelte';
 import {api} from '$lib/api';
 import {wordDiff} from '$lib/subplot-diff';
 export let novel:string;
 export let scene:string;
 /** Revision of the saved prose this page has open. */
 export let rev:number;
 export let draft:string;
 /** Beats written so far, for a draft that stopped early. */
 export let completed:number|undefined=undefined;
 export let openCard:(id:string)=>void;
 /** Puts the repair in the working copy, where the usual review and save follow. */
 export let onrepair:(text:string)=>void;
 let found:any=null,loaded=false,busy=false,error='',chosen:string[]=[];
 const path='/novels/'+novel+'/compare';
 $: working=!!found&&['queued','running'].includes(found.status);
 $: report=found?.report;
 $: repair=found?.repair;
 $: current=!!found&&!found.stale&&found.draft===draft;
 $: applied=!!repair&&repair.text===draft;
 $: canRepair=current&&!working&&report.checked&&found.completed===null;
 $: lost=report?report.dialogue.filter((d:any)=>d.status==='lost'):[];
 $: reworded=report?report.dialogue.filter((d:any)=>d.status==='reworded'):[];
 $: beats=(...statuses:string[])=>report?report.beats.filter((b:any)=>statuses.includes(b.status)):[];
 $: clear=report?.checked&&!report.dialogue.length&&!beats('lost','neither').length&&!report.knowledge.length;
 const kinds:Record<string,string>={beat:'Beat',plan:'From the plan',event:'In the saved scene'};
 function name(ref:string){
  const d=report.dialogue.find((x:any)=>x.ref===ref);
  return d?.line||report.beats.find((x:any)=>x.ref===ref)?.text||report.knowledge.find((x:any)=>x.ref===ref)?.text||ref;
 }
 async function send(action?:string,extra:object={}){
  if(busy)return;
  busy=true;error='';
  try{
   found=(await api(action?path:path+'?scene='+scene,action?'POST':'GET',action&&{branch:'main',action,...(action==='start'?{scene,rev,draft,...(completed?{completed}:{})}:{id:found.id,rev:found.rev}),...extra})).comparison;
   loaded=true;
   if(action!=='resume')chosen=[];
  }catch(e){error=(e as Error).message}
  finally{busy=false}
 }
 onMount(()=>{
  void send();
  const timer=setInterval(async()=>{
   if(!working||busy)return;
   const old=found;
   try{const next=(await api(path+'?scene='+scene)).comparison;if(found===old)found=next}catch{ /* Retry on the next poll. */ }
  },1500);
  return ()=>clearInterval(timer);
 });
</script>
<section class="compare">
 <b>✦　Check against the saved scene</b>
 {#if error}<p role="alert">{error}</p>{/if}
 {#if !loaded}{#if error}<button on:click={()=>send()}>Try again</button>{/if}
 {:else if !found||found.stale}
 <p>{found?'The saved scene changed after the last comparison.':'Look for lost dialogue, missing beats and characters who know too much or too little. Nothing is saved.'}</p>
 <button disabled={busy||!draft.trim()} on:click={()=>send('start')}>Compare the two versions</button>
 {:else}
 {#if applied}<p role="status">This repair is in your working copy. Review it before saving.</p>
 {:else if !current}<p role="status">Your draft has changed since this comparison.</p>
 <button disabled={busy||!draft.trim()} on:click={()=>send('start')}>Compare again</button>{/if}
 {#if working}<p role="status">{found.phase==='comparing'?'Reading both versions…':found.phase==='repairing'?'Preparing a repair…':'Checking the repair against both versions…'} You can keep writing.</p>
 {:else if found.status==='failed'}<p role="status">{found.error}</p><button disabled={busy} on:click={()=>send('resume')}>Retry</button>{/if}
 {#if report.gaps.length}<h3>Not checked</h3><ul class="gaps">{#each report.gaps as gap}<li>{gap}</li>{/each}</ul>{/if}
 {#if !report.checked}<p><small>So far, only exact dialogue has been compared.</small></p>{/if}
 {#if report.sameNarration}<p><small>The narration is identical. Only dialogue changed.</small></p>{/if}
 {#if lost.length}<h3>Lost dialogue</h3>
 {#each lost as d}<label class="row">{#if canRepair}<input type="checkbox" value={d.ref} bind:group={chosen}/>{/if}<q>{d.line}</q></label>{/each}{/if}
 {#if beats('lost').length}<h3>Dropped from the scene</h3>
 {#each beats('lost') as b}<label class="row">{#if canRepair}<input type="checkbox" value={b.ref} bind:group={chosen}/>{/if}<span>{b.text}<small>{kinds[b.kind]}</small></span></label>
 <blockquote>{b.saved}</blockquote>{/each}{/if}
 {#if beats('neither').length}<h3>Planned, but in neither version</h3>
 {#each beats('neither') as b}<label class="row">{#if canRepair}<input type="checkbox" value={b.ref} bind:group={chosen}/>{/if}<span>{b.text}</span></label>{/each}{/if}
 {#if report.knowledge.length}<h3>Inconsistent knowledge</h3>
 {#each report.knowledge as k}<label class="row">{#if canRepair}<input type="checkbox" value={k.ref} bind:group={chosen}/>{/if}<span>{k.text}<small>{k.who}{k.existing?' · already in the saved scene':''}</small></span></label>
 <blockquote>{k.quote}<small>Revised draft</small></blockquote>
 <blockquote>{k.against.quote}<small>{k.against.title} · {k.against.form}</small>{#if k.against.card&&k.against.card!==scene}<button on:click={()=>openCard(k.against.card)}>Open {k.against.title}</button>{/if}</blockquote>{/each}{/if}
 {#if clear}<p role="status">No lost dialogue, missing beats or knowledge conflicts found in what was checked.</p>{/if}
 {#if reworded.length}<details><summary>{reworded.length} reworded {reworded.length===1?'line':'lines'}</summary>
 {#each reworded as d}<label class="row">{#if canRepair}<input type="checkbox" value={d.ref} bind:group={chosen}/>{/if}<span><q>{d.line}</q><small>Now · {d.now}</small></span></label>{/each}</details>{/if}
 {#if beats('undrafted').length}<details><summary>{beats('undrafted').length} beats not written yet</summary><ul>{#each beats('undrafted') as b}<li>{b.text}</li>{/each}</ul></details>{/if}
 {#if beats('unverified').length||report.unverified.length}<details><summary>Set aside without a matching quotation</summary><ul>{#each [...beats('unverified').map((b:any)=>b.text),...report.unverified] as item}<li>{item}</li>{/each}</ul></details>{/if}
 {#if canRepair&&!clear}<button class:primary={!repair} disabled={busy||!chosen.length} on:click={()=>send('repair',{refs:chosen})}>Suggest a repair for {chosen.length} selected</button>{/if}

 {#if repair&&!applied}
 <h3>Suggested repair</h3>
 <p><small>Removed text is struck through. Underlined text is new.</small></p>
 {#each repair.edits as e}<article>{#each wordDiff(e.find,e.replace) as [kind,part]}{#if kind===1}<ins>{part}</ins>{:else if kind===-1}<del>{part}</del>{:else}{part}{/if}{/each}</article>{/each}
 {#if repair.checked}
 <p role="status">{repair.verified?'Checked against the saved scene and your draft. No new problems found.':'The check found problems with this repair.'}</p>
 <ul>{#each repair.outcomes as o}<li>{o.status==='resolved'?'Fixed':'Still open'} · {name(o.ref)}</li>{/each}
 {#each repair.changedLines as line}<li>Changes dialogue in your draft · {line}</li>{/each}
 {#each repair.added.dialogue as d}{#if !repair.changedLines.includes(d.line)}<li>New loss · {d.line}</li>{/if}{/each}
 {#each repair.added.beats as b}<li>{b.status==='unverified'?'Could not confirm':'New loss'} · {b.text}</li>{/each}
 {#each repair.added.knowledge as k}<li>New conflict · {k.text}</li>{/each}
 {#each repair.gaps.filter((g:string)=>!report.gaps.includes(g)) as gap}<li>Not checked · {gap}</li>{/each}</ul>
 {:else if !working}<p role="status">This repair has not been checked.</p>{/if}
 {#if repair.checked}<button class:primary={repair.verified} disabled={busy||!current} on:click={()=>onrepair(repair.text)}>Use this repair in my draft</button>{/if}
 {/if}
 <button disabled={busy} on:click={()=>send('close')}>Close comparison</button>
 {/if}
</section>
<style>
 .compare{border-top:1px solid var(--line);margin:20px 0;padding:12px 0;overflow-wrap:anywhere}
 b{color:var(--copper)}h3{font:600 15px/1.4 inherit;margin:20px 0 6px}
 p{margin:8px 0}small{color:var(--dim);font-size:14px}
 label small,blockquote small{display:block;margin-top:3px;font-family:var(--ui)}
 .row{display:flex;gap:10px;align-items:flex-start;margin:10px 0;min-height:30px}
 .row span,.row q{min-width:0}
 q{font:16px/1.6 var(--serif);quotes:none}
 input[type=checkbox]{width:19px;height:19px;flex:none;margin:3px 0 0}
 blockquote,article{margin:8px 0 12px;padding-left:12px;border-left:2px solid var(--line);font:16px/1.6 var(--serif);white-space:pre-wrap}
 ins{background:var(--ins-bg)}del{background:var(--del-bg)}
 ul{padding-left:20px;margin:6px 0}li{margin:5px 0}
 summary{cursor:pointer;padding:9px 0;font-size:14px;color:var(--dim)}
 button{font:inherit;line-height:1.4;color:inherit;background:var(--soft);border:1px solid var(--line);border-radius:10px;padding:10px 14px;min-height:44px;cursor:pointer;margin:6px 6px 6px 0}
 blockquote button{display:block;font:14px/1.4 var(--ui)}
 .primary{background:var(--ink);color:var(--paper)}
 button:disabled{opacity:.65;cursor:default}
 [role=alert]{color:var(--danger)}
</style>
