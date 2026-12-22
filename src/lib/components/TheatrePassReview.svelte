<script lang="ts">
 import {wordDiff} from '$lib/subplot-diff';
 export let pass:any;
 export let busy:boolean;
 export let send:(action:string,extra?:object)=>Promise<void>;
 export let openCard:(id:string)=>void;
 let editing='',text='';
 const kinds=[{kind:'style',title:'Style'},{kind:'fact',title:'Factual corrections'}];
 const labels:Record<string,string>={pending:'Undecided',accepted:'Accepted',excluded:'Left out'};
 $: edits=pass.scenes.flatMap((s:any)=>s.edits);
 $: undecided=edits.filter((e:any)=>e.decision==='pending');
 $: accepted=edits.filter((e:any)=>e.decision==='accepted');
 $: changedScenes=pass.scenes.filter((s:any)=>s.edits.some((e:any)=>e.decision==='accepted')).length;
 $: changed=pass.scenes.filter((s:any)=>(s.changed||s.missing)&&s.edits.some((e:any)=>e.decision!=='excluded'));
 $: later=edits.filter((e:any)=>e.rewritten);
 $: restorable=pass.scenes.filter((s:any)=>!s.missing).flatMap((s:any)=>s.edits).filter((e:any)=>e.decision==='accepted'&&!e.rewritten).length;
 $: issues=pass.check?.finished?[
  {title:'Conflicts found',items:pass.check.issues.filter((i:any)=>!i.inferred)},
  {title:'Possible, but assumed',items:pass.check.issues.filter((i:any)=>i.inferred)}].filter(g=>g.items.length):[];
 $: unfinished=pass.scenes.filter((s:any)=>s.status!=='ready');
 $: open=pass.status==='ready';
 const passage=(ref:string)=>edits.find((e:any)=>e.ref===ref);
 const refs=(list:any[])=>list.map(e=>e.ref);
 const count=(n:number,word:string)=>n+' '+word+(n===1?'':'s');
 async function revise(edit:string){
  await send('revise',{edit,text});
  if(pass.scenes.some((s:any)=>s.edits.some((e:any)=>e.ref===edit&&e.replace===text.trim())))editing='';
 }
</script>
{#if open&&undecided.length}<div class="row">
 {#each kinds as k}{@const group=undecided.filter((e:any)=>e.kind===k.kind)}{#if group.length}<button disabled={busy} on:click={()=>send('decide',{edits:refs(group),decision:'accepted'})}>Accept {k.kind==='style'?count(group.length,'style edit'):count(group.length,'correction')}</button>{/if}{/each}
 <button disabled={busy} on:click={()=>send('decide',{edits:refs(undecided),decision:'excluded'})}>Leave out the undecided</button>
</div>{/if}
{#each pass.scenes as s}
<section aria-label={s.title}>
 <h3>{s.title}</h3>
 {#if s.status==='failed'}<p role="status">{s.error} The other scenes are unaffected.</p>
 {:else if s.status==='waiting'}<p><small>Not prepared yet.</small></p>
 {:else if !s.edits.length}<p><small>No usable changes were suggested.</small></p>{/if}
 {#if s.missing}<p role="status">This scene was deleted.</p>
 {:else if open&&s.changed}<p role="status">You edited this scene after these passages were prepared. Your edit is safe and stays as it is. Prepare a fresh review to revise the current text.</p>{/if}
 {#if open&&(s.missing||s.changed)}<div class="row">{#if !s.missing}<button disabled={busy} on:click={()=>send('retry',{scene:s.scene})}>Review {s.title} again</button>{/if}<button disabled={busy} on:click={()=>send('leave',{scene:s.scene})}>Leave out {s.title}</button></div>
 {:else if open&&(s.status==='failed'||!s.edits.length)}<div class="row"><button disabled={busy} on:click={()=>send('retry',{scene:s.scene})}>Retry {s.title}</button><button disabled={busy} on:click={()=>send('leave',{scene:s.scene})}>Leave out {s.title}</button></div>{/if}
 {#each kinds as k}{@const group=s.edits.filter((e:any)=>e.kind===k.kind)}{#if group.length}
 <h4>{k.title}</h4>
 {#each group as e}
 <div class="passage" class:out={e.decision==='excluded'}>
 <article>{#each wordDiff(e.find,e.replace) as [kind,part]}{#if kind===1}<ins>{part}</ins>{:else if kind===-1}<del>{part}</del>{:else}{part}{/if}{/each}</article>
 <p><small>{labels[e.decision]}{e.revised?' · Your wording':''}{e.why?' · '+e.why:''}{e.rewritten?' · Rewritten since. Restoring leaves it as it is.':''}{e.relabeled?' · Offered as style, but it changes a number or a name.':''}</small></p>
 {#if open}
 {#if editing===e.ref}
 <label>Your wording<textarea rows="4" bind:value={text}></textarea></label>
 <div class="row"><button disabled={busy||!text.trim()} on:click={()=>revise(e.ref)}>Use this wording</button><button on:click={()=>editing=''}>Cancel</button></div>
 {:else}<div class="row">
 <button aria-pressed={e.decision==='accepted'} disabled={busy} on:click={()=>send('decide',{edits:[e.ref],decision:e.decision==='accepted'?'pending':'accepted'})}>Accept</button>
 <button disabled={busy} on:click={()=>{editing=e.ref;text=e.replace}}>Revise</button>
 <button aria-pressed={e.decision==='excluded'} disabled={busy} on:click={()=>send('decide',{edits:[e.ref],decision:e.decision==='excluded'?'pending':'excluded'})}>Leave out</button>
 </div>{/if}{/if}
 </div>{/each}{/if}{/each}
 {#if s.blocked.length}<details><summary>{count(s.blocked.length,'suggestion')} set aside</summary>{#each s.blocked as b}<blockquote>{b.find}<br/><small>{b.reason}</small></blockquote>{/each}</details>{/if}
 <button on:click={()=>openCard(s.scene)}>Open {s.title}</button>
</section>
{/each}
{#if open||pass.status==='saved'}{#each issues as group}
<h3>{group.title}</h3>
{#each group.items as i}<section><p>{i.text}</p><p><small>{i.why}</small></p>
 {#if i.assumptions.length}<p>Assumes · {i.assumptions.join(' · ')}</p>{/if}
 <blockquote>{i.quote}<br/><small>{i.title} · {i.form}</small></blockquote>
 {#if passage(i.edit)}<blockquote>{passage(i.edit).replace}<br/><small>Revised passage</small></blockquote>{/if}</section>{/each}
{/each}
{#if pass.check?.finished&&pass.check.unverified.length}<h3>Set aside without a matching quotation</h3><ul>{#each pass.check.unverified as u}<li>{u}</li>{/each}</ul>{/if}{/if}
{#if pass.status==='saved'}
 {#if later.length}<p role="status">{count(later.length,'passage')} rewritten since saving. Restoring keeps your later wording there.</p>{/if}
 {#if restorable}<button disabled={busy} on:click={()=>send('restore',{confirmed:true,keep:refs(later)})}>Restore {count(restorable,'passage')} to the earlier wording</button>
 <p><small>One action for the whole batch. Everything else you have written since stays.</small></p>{/if}
{/if}
{#if pass.left.length}<p><small>Left out · {pass.left.join(', ')}</small></p>{/if}
{#if open}
 {#if unfinished.length}<p role="status">Retry or leave out {unfinished.map((s:any)=>s.title).join(', ')} before saving.</p>
 {:else if changed.length}<p role="status">Review or leave out {changed.map((s:any)=>s.title).join(', ')} before saving.</p>
 {:else if undecided.length}<p role="status">{count(undecided.length,'passage')} left to decide. Nothing is saved yet.</p>
 {:else if accepted.length}
 <h3>Continuity</h3>
 {#if pass.check?.finished&&pass.check.current}<p role="status">{pass.check.issues.length?'Rechecked against the whole book.':'Rechecked against the whole book. No conflicts found.'}</p>
 {:else}<p><small>{pass.check?'Something has changed since the last recheck.':'The accepted passages have not been rechecked.'} A recheck reads every card and scene with them in place.</small></p>
 <button disabled={busy} on:click={()=>send('check')}>{pass.check?'Recheck again':'Recheck continuity'}</button>{/if}
 <button class="primary" disabled={busy} on:click={()=>send('save',{confirmed:true})}>Save {count(accepted.length,'passage')} in {count(changedScenes,'scene')}</button>
 {:else}<p role="status">Every passage is left out, so there is nothing to save.</p>{/if}
{/if}
<style>
 section{border-top:1px solid var(--line);padding:12px 0}
 h3{font:600 16px/1.4 inherit;margin:8px 0}h4{font:600 14px/1.4 inherit;color:var(--dim);margin:14px 0 4px}
 .passage{padding:4px 0 8px}.out article{opacity:.6}
 article{white-space:pre-wrap;font:16px/1.6 var(--serif);margin:8px 0}
 ins{background:color-mix(in srgb,var(--copper) 18%,transparent)}
 label{display:block;margin:10px 0}
 textarea{display:block;box-sizing:border-box;width:100%;margin-top:5px;font:16px/1.6 var(--serif);color:inherit;background:var(--soft);border:1px solid var(--line);border-radius:10px;padding:10px 12px}
 button{font:inherit;line-height:1.4;color:inherit;background:var(--soft);border:1px solid var(--line);border-radius:10px;padding:10px 14px;min-height:44px;cursor:pointer;margin:6px 0}
 .primary,button[aria-pressed=true]{background:var(--ink);color:var(--paper)}
 button:disabled{opacity:.65;cursor:default}
 summary{cursor:pointer;padding:9px 0;font-size:14px;color:var(--dim)}
 small{color:var(--dim)}p{margin:6px 0}
 blockquote{margin:8px 0;padding-left:12px;border-left:2px solid var(--line);font:16px/1.6 var(--serif)}
 .row{display:flex;flex-wrap:wrap;gap:8px}
</style>
