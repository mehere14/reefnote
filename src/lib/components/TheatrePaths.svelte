<script lang="ts">
 /** Where a local practice leads. Quoted steps, assumptions and possible motives stay apart. */
 export let trace:any;
 export let busy=false;
 export let open:(card:string)=>void;
 export let onkeep:(path:string)=>void;
 export let onexplore:(text:string)=>void;
 const fact=(ref:string)=>trace.facts.find((f:any)=>f.ref===ref);
 const stages:Record<string,string>={household:'In the household',relationship:'Between people',scene:'In a scene'};
 $: groups=[
  {title:'Supported by the text',items:trace.paths.filter((p:any)=>!p.inferred)},
  {title:'Possible, but assumed',items:trace.paths.filter((p:any)=>p.inferred)}
 ].filter(g=>g.items.length);
</script>
{#each groups as group}
<h3>{group.title}</h3>
{#each group.items as path (path.ref)}
<section>
 <strong>{path.title}</strong>
 {#each path.steps as step}
 <p><small>{stages[step.stage]}</small><br/>{step.text}</p>
 <details><summary>{step.facts.length} {step.facts.length===1?'passage':'passages'}</summary>
 {#each step.facts.map(fact) as f}<blockquote>{f.quote}<br/><small>{f.title} · {f.form}{f.current?'':' · wording changed since this trace'}</small>
 {#if f.card}<button on:click={()=>open(f.card)}>Open {f.title}</button>{/if}</blockquote>{/each}</details>
 {/each}
 {#if path.people.some((p:any)=>p.established)}<p><small>Shown to follow it · {path.people.filter((p:any)=>p.established).map((p:any)=>p.name).join(', ')}</small></p>{/if}
 {#if path.assumptions.length}<p>Assumes · {path.assumptions.join(' · ')}</p>{/if}
 {#if path.gaps.length}<p><small>No evidence found for · {path.gaps.join(', ')}</small></p>{/if}
 <p class="offer"><small>What could happen{path.scene?' · '+path.scene.title+(path.scene.later?'':', which is not a later scene'):''}</small><br/>{path.offer}</p>
 {#each path.motives as motive}<p>Open question · {motive}</p>{/each}
 <div class="row"><button on:click={()=>onexplore('Explore this possibility without treating it as fact. '+path.offer)}>Explore this</button>
 {#if trace.kept.includes(path.ref)}<small>Kept under Decisions</small>{:else}<button disabled={busy} on:click={()=>onkeep(path.ref)}>Keep as a possibility</button>{/if}</div>
</section>
{/each}
{:else}<p role="status">No path from this practice into the story was found in the material read.</p>{/each}
{#if trace.exceptions.length}<h3>Who does things differently</h3>
<ul>{#each trace.exceptions as e}<li>{e.text}{#if e.people.length}&nbsp;<small>{e.people.join(', ')}</small>{/if}<blockquote>{#each e.facts.map(fact) as f}{f.quote} <small>{f.title}</small><br/>{/each}</blockquote></li>{/each}</ul>{/if}
<style>
 h3{font:600 15px/1.4 inherit;margin:20px 0 6px}section{border-top:1px solid var(--line);padding:12px 0}
 p{margin:8px 0}small{color:var(--dim)}summary{cursor:pointer;padding:9px 0;font-size:14px;color:var(--dim)}
 blockquote{margin:8px 0;padding-left:12px;border-left:2px solid var(--line);font:16px/1.6 var(--serif)}
 .offer{font:17px/1.6 var(--serif)}
 button{font:14px/1.4 var(--ui);color:inherit;background:var(--soft);border:1px solid var(--line);border-radius:10px;padding:10px 14px;min-height:44px;cursor:pointer;margin:6px 0}
 blockquote button{display:block}button:disabled{opacity:.65;cursor:default}
 .row{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
</style>
