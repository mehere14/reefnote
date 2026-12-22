<script lang="ts">
 /** An answer with the exact words behind each statement. */
 export let answer:any;
 export let fact:(ref:string)=>any;
 export let selected:string[];
 export let names:Record<string,string>;
 const web:Record<string,(w:any)=>string>={
  off:()=>'Answered only from your material.',
  used:w=>`Searched ${w.tool} · ${w.results} ${w.results===1?'result':'results'}.`,
  failed:w=>`${w.tool} could not be reached. Answered only from your material.`,
  unavailable:()=>'Web access is unavailable. Answered only from your material.'};
</script>
<section class="answer">
 <h3>{answer.question}</h3>
 <p><small>{web[answer.web.status](answer.web)}{answer.omitted?` ${answer.omitted} less relevant findings did not fit.`:''}</small></p>
 {#each answer.claims as claim}
 <label><input type="checkbox" value={claim.ref} bind:group={selected}/><span><small class="basis">{names[claim.basis]}</small><br/>{claim.text}</span></label>
 {#if claim.assumptions.length}<p><small>Assumes · {claim.assumptions.join(' · ')}</small></p>{/if}
 <details><summary>{claim.findings.length} {claim.findings.length===1?'citation':'citations'}</summary>
 {#each claim.findings.map(fact) as f}{#each f?.quotes||[] as q}<blockquote>{q.quote}<br/><small>{#if q.url}<a href={q.url} target="_blank" rel="noopener noreferrer">{q.title}</a>{:else}{q.title}{/if} · {q.form}</small></blockquote>{/each}{/each}</details>
 {:else}<p>The material does not answer this.</p>{/each}
 {#if answer.gaps.length}<p><strong>Still to find out</strong></p><ul>{#each answer.gaps as gap}<li>{gap}</li>{/each}</ul>{/if}
 {#if answer.unsupported.length}<details><summary>Set aside without a citation · {answer.unsupported.length}</summary><ul>{#each answer.unsupported as item}<li>{item}</li>{/each}</ul></details>{/if}
</section>
<style>
 .answer{border-top:1px solid var(--line);padding:12px 0}
 h3{font:600 15px/1.4 inherit;margin:12px 0 6px}
 label{display:flex;align-items:flex-start;gap:10px;min-height:44px;padding:8px 0}input{width:19px;height:19px;flex:none;margin:2px 0 0}
 p{margin:6px 0}small,summary{color:var(--dim)}a{color:var(--copper)}
 summary{cursor:pointer;padding:9px 0;font-size:14px}
 blockquote{margin:8px 0;padding-left:12px;border-left:2px solid var(--line);font:16px/1.6 var(--serif)}
</style>
