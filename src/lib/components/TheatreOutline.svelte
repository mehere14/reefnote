<script lang="ts">
 import {onMount} from 'svelte';
 import {api} from '$lib/api';
 export let novel:string;
 export let onapplied:()=>void=()=>{};
 let outline:any=null,loaded=false,busy=false,error='',keep:string[]=[],picked:string[]=[],confirming=false,seen='';
 const path='/novels/'+novel+'/plot-outline';
 $: working=!!outline&&['queued','running'].includes(outline.status);
 $: structure=outline?.structure;
 $: applied=outline?.applied||{};
 $: titles=structure?Object.fromEntries([...structure.subplots.flatMap((p:any)=>[[p.ref,p.title],...p.turningPoints.map((t:any)=>[t.ref,t.text])]),...structure.chapters.flatMap((c:any)=>[[c.ref,c.title],...c.scenes.map((s:any)=>[s.ref,s.title])])]):{};
 const source=(ref:string)=>outline.commitments.find((c:any)=>c.ref===ref);
 function receive(next:any){
  outline=next;loaded=true;
  // Choices belong to one prepared result. Start clean when a new one arrives.
  const key=next?[next.id,next.phase,next.status==='ready'].join():'';
  if(key!==seen){seen=key;confirming=false;picked=[];keep=next?.keep.length?next.keep:next?.outline?.threads.map((t:any)=>t.ref)||[]}
 }
 async function send(action?:string,extra:object={}){
  if(busy)return;
  busy=true;error='';
  try{
   receive((await api(path,action?'POST':'GET',action&&{branch:'main',action,...(action==='start'?{}:{id:outline.id,rev:outline.rev}),...extra})).outline);
   if(action==='apply'){picked=[];confirming=false;onapplied()}
  }catch(e){error=(e as Error).message}
  finally{busy=false}
 }
 onMount(()=>{
  void send();
  const timer=setInterval(async()=>{
   if(!working||busy)return;
   const old=outline;
   try{const next=(await api(path)).outline;if(outline===old)receive(next)}catch{ /* Retry on the next poll. */ }
  },1500);
  return ()=>clearInterval(timer);
 });
 function toggle(ref:string,parents:string[],children:string[]=[]){
  if(picked.includes(ref)){picked=picked.filter(x=>x!==ref&&!children.includes(x))}
  else picked=[...new Set([...picked,...parents.filter(p=>!applied[p]),ref])];
  confirming=false;
 }
 function selectAll(){picked=Object.keys(titles).filter(ref=>!applied[ref]&&!structure.chapters.some((c:any)=>c.ref===ref&&c.existing))}
</script>
{#if loaded||error}
<section class="outline">
 {#if error}<p role="alert">{error}</p>{/if}
 {#if !outline}
 {#if loaded}<details><summary>Reconstruct the plot</summary>
 <p>Read every conversation in this novel, including archived ones, and gather what you committed to. This can take several model requests. Nothing changes until you approve it.</p>
 <button disabled={busy} on:click={()=>send('start')}>Read all conversations</button></details>
 {:else}<button on:click={()=>send()}>Try again</button>{/if}
 {:else}
 <b>✦　Plot reconstruction</b>
 <p><small>{outline.coverage.messages} messages across {outline.coverage.chats} chats, {outline.coverage.archived} archived.{outline.coverage.drafts?' '+outline.coverage.drafts+' generated prose drafts were not read as plans.':''}</small></p>
 {#if working}<p role="status">{outline.phase==='reading'?'Reading '+outline.done+(outline.total?' of '+outline.total:'')+' parts…':outline.phase==='connecting'?'Connecting the threads…':'Preparing chapters and scenes…'} You can keep writing.</p>
 <button disabled={busy} on:click={()=>send('pause')}>Pause</button>
 {:else if ['paused','failed'].includes(outline.status)}
 <p role="status">{outline.status==='paused'?'Paused':outline.error}</p><button disabled={busy} on:click={()=>send('resume')}>{outline.status==='paused'?'Resume':'Retry'}</button>
 {:else if structure}
 <h3>Proposed structure</h3>
 {#each structure.trace as t}<p>{t.title} · {t.payoff.length?'Pays off in '+t.payoff.map((r:string)=>titles[r]).join(', '):t.scenes.length?'No payoff yet':'Not used in any scene'}</p>{/each}
 {#each structure.subplots as p}
 <label class="pick"><input type="checkbox" disabled={busy||!!applied[p.ref]} checked={!!applied[p.ref]||picked.includes(p.ref)} on:change={()=>toggle(p.ref,[],p.turningPoints.map((t:any)=>t.ref))}/><span><strong>Subplot · {p.title}</strong><br/>{p.premise}</span></label>
 {#each p.turningPoints as t}<label class="pick inset"><input type="checkbox" disabled={busy||!!applied[t.ref]} checked={!!applied[t.ref]||picked.includes(t.ref)} on:change={()=>toggle(t.ref,[p.ref])}/><span>Turning point · {t.text}</span></label>{/each}
 {/each}
 {#each structure.chapters as c}
 {#if c.existing}<p><strong>Existing chapter · {c.title}</strong></p>
 {:else}<label class="pick"><input type="checkbox" disabled={busy||!!applied[c.ref]} checked={!!applied[c.ref]||picked.includes(c.ref)} on:change={()=>toggle(c.ref,[],c.scenes.map((s:any)=>s.ref))}/><span><strong>Chapter · {c.title}</strong><br/>{c.notes}</span></label>{/if}
 {#each c.scenes as s}
 <label class="pick inset"><input type="checkbox" disabled={busy||!!applied[s.ref]} checked={!!applied[s.ref]||picked.includes(s.ref)} on:change={()=>toggle(s.ref,c.existing?[]:[c.ref])}/><span>Scene · {s.title}<br/><small>{s.purpose} Viewpoint · {s.viewpoint}{s.subplot?' · '+titles[s.subplot]:''}</small></span></label>
 <ol class="inset">{#each s.beats as beat}<li>{beat}</li>{/each}</ol>
 {/each}{/each}
 <div class="row"><button disabled={busy} on:click={selectAll}>Select all</button>
 {#if confirming}<button class="primary" disabled={busy||!picked.length} on:click={()=>send('apply',{items:picked,confirmed:true})}>Confirm and add {picked.length}</button>
 {:else}<button class="primary" disabled={busy||!picked.length} on:click={()=>confirming=true}>Add {picked.length} selected…</button>{/if}</div>
 {#if confirming}<p role="status">Adding {picked.map(r=>titles[r]).join(' · ')}. Existing cards and prose stay unchanged. A scene joins its subplot only when that subplot is included.</p>{/if}
 {:else if outline.outline}
 <p role="status">{outline.complete?'Every commitment is accounted for.':'Provisional outline. Review the open points below.'}</p>
 {#each outline.outline.threads as t}
 <label class="pick"><input type="checkbox" value={t.ref} bind:group={keep}/><span><strong>{t.title}</strong><br/>{t.summary}</span></label>
 <details class="inset"><summary>{t.sources.length} sources</summary>{#each t.sources.map(source) as c}<blockquote>{c.quote}<br/><small>{c.chat} · {new Date(c.stamp).toLocaleDateString()}{c.archived?' · archived':''} · {c.kind}</small></blockquote>{/each}</details>
 {/each}
 {#each [['Missing connections',outline.outline.missing],['Conflicts',outline.outline.conflicts.map((c:any)=>c.text+' — '+c.sources.map((r:string)=>source(r).text).join(' / '))],['Provisional assumptions',outline.outline.assumptions],['Commitments left out of the outline',outline.outline.omitted.map((r:string)=>source(r).text)],['Statements without a matching quotation',outline.unverified],['Replaced by later decisions',outline.outline.superseded.map((s:any)=>source(s.source).text+' → '+source(s.by).text)]] as [title,items]}
 {#if items.length}<h3>{title}</h3><ul>{#each items as item}<li>{item}</li>{/each}</ul>{/if}{/each}
 <button class="primary" disabled={busy||!keep.length} on:click={()=>send('structure',{threads:keep})}>Prepare structure from {keep.length} threads</button>
 {/if}
 <button disabled={busy} on:click={()=>send('close')}>Close reconstruction</button>
 {/if}
</section>
{/if}
<style>
 .outline{border-top:1px solid var(--line);margin-top:20px;padding:12px 0;overflow-wrap:anywhere}
 b{color:var(--copper)}h3{font:600 15px/1.4 inherit;margin:20px 0 6px}
 button{font:inherit;color:inherit;background:var(--soft);border:1px solid var(--line);border-radius:10px;padding:10px 14px;min-height:44px;cursor:pointer;margin:6px 0}
 .primary{background:var(--ink);color:var(--paper)}
 button:disabled{opacity:.65;cursor:default}
 summary{cursor:pointer;padding:9px 0;font-size:14px;color:var(--dim)}
 small{color:var(--dim)}
 .pick{display:flex;gap:10px;align-items:flex-start;margin:12px 0;line-height:1.5}
 .pick input{flex:none;width:19px;height:19px;margin-top:3px}
 .inset{margin-left:28px}
 blockquote{margin:8px 0;padding-left:12px;border-left:2px solid var(--line);font:16px/1.6 var(--serif)}
 .row{display:flex;flex-wrap:wrap;gap:8px}
 [role=alert]{color:var(--danger)}
</style>
