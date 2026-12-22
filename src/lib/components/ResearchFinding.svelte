<script lang="ts">
 /** One finding with the words that support it and any card it repeats or contradicts. */
 export let finding:any;
 export let openCard:(id:string)=>void;
</script>
<div class="finding">
 <p>{finding.text}</p>
 {#each finding.matches as m}
 <blockquote class:conflict={m.relation==='conflicts'}><small>{m.relation==='conflicts'?'Conflicts with':'Already in'} {m.title}{m.current?'':' · wording changed since this was read'}</small><br/>{m.quote}
 {#if m.why}<br/><small>{m.why}</small>{/if}
 <button on:click={()=>openCard(m.card)}>Open {m.title}</button></blockquote>
 {/each}
 <details><summary>{finding.quotes.length} {finding.quotes.length===1?'source':'sources'}</summary>
 {#each finding.quotes as q}<blockquote>{q.quote}<br/><small>{#if q.url}<a href={q.url} target="_blank" rel="noopener noreferrer">{q.title}</a>{:else}{q.title}{/if} · {q.form}</small></blockquote>{/each}</details>
</div>
<style>
 .finding{padding:6px 0 10px;border-bottom:1px dashed var(--line)}
 p{margin:6px 0}small,summary{color:var(--dim)}
 summary{cursor:pointer;padding:9px 0;font-size:14px}
 blockquote{margin:8px 0;padding-left:12px;border-left:2px solid var(--line);font:16px/1.6 var(--serif)}
 a{color:var(--copper)}
 .conflict{border-color:var(--copper)}
 button{display:block;font:14px/1.4 var(--ui);color:inherit;background:var(--soft);border:1px solid var(--line);border-radius:10px;padding:10px 14px;min-height:44px;cursor:pointer;margin:6px 0}
</style>
