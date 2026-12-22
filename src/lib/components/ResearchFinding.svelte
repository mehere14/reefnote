<script lang="ts">
 /** One finding with the words that support it and any card it repeats or contradicts. */
 export let finding:any;
 export let selected:string[];
 export let busy=false;
 export let openCard:(id:string)=>void;
 export let onclassify:(basis:string)=>void;
 export let onexcept:(canon:string,reason:string)=>void;
 let reason='';
</script>
<div class="finding">
 <label class="pick"><input type="checkbox" value={finding.ref} bind:group={selected}/><span>{finding.text}</span></label>
 {#each finding.matches as m}
 <blockquote class:conflict={m.relation==='conflicts'&&!m.exception}><small>{m.exception?'Kept on purpose in':m.relation==='conflicts'?'Conflicts with':'Already in'} {m.title}{m.current?'':' · wording changed since this was read'}</small><br/>{m.quote}
 {#if m.why}<br/><small>{m.why}</small>{/if}
 <button on:click={()=>openCard(m.card)}>Open {m.title}</button>
 {#if m.exception}<small>Reopen this under Decisions to change it.</small>
 {:else if m.relation==='conflicts'&&m.current}
 <details><summary>Keep my version</summary>
 <label class="field">Why it is different, if you want to note it<input bind:value={reason}/></label>
 <button disabled={busy} on:click={()=>onexcept(m.ref,reason)}>Keep as a deliberate exception</button></details>
 {/if}</blockquote>
 {/each}
 <details><summary>{finding.quotes.length} {finding.quotes.length===1?'source':'sources'}</summary>
 {#each finding.quotes as q}<blockquote>{q.quote}<br/><small>{#if q.url}<a href={q.url} target="_blank" rel="noopener noreferrer">{q.title}</a>{:else}{q.title}{/if} · {q.form}</small></blockquote>{/each}
 <label class="field">Treat as<select disabled={busy} value={finding.basis} on:change={e=>onclassify(e.currentTarget.value)}>
 <option value="evidence">Evidence</option><option value="extrapolation">Extrapolation</option><option value="fiction">Fictional assumption</option></select></label></details>
</div>
<style>
 .finding{padding:6px 0 10px;border-bottom:1px dashed var(--line)}
 .pick{display:flex;align-items:flex-start;gap:10px;min-height:44px;padding:8px 0}
 .pick input{width:19px;height:19px;flex:none;margin:2px 0 0}
 .field{display:block;margin:10px 0;font:14px/1.4 var(--ui)}
 .field input,select{display:block;box-sizing:border-box;width:100%;margin-top:5px;font:inherit;font-size:16px;color:inherit;background:var(--soft);border:1px solid var(--line);border-radius:10px;padding:10px 12px;min-height:44px}
 small,summary{color:var(--dim)}
 summary{cursor:pointer;padding:9px 0;font:14px/1.4 var(--ui)}
 blockquote{margin:8px 0;padding-left:12px;border-left:2px solid var(--line);font:16px/1.6 var(--serif)}
 a{color:var(--copper)}
 .conflict{border-color:var(--copper)}
 button{display:block;font:14px/1.4 var(--ui);color:inherit;background:var(--soft);border:1px solid var(--line);border-radius:10px;padding:10px 14px;min-height:44px;cursor:pointer;margin:6px 0}
</style>
