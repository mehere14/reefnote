<script lang="ts">
 import {onMount} from 'svelte';
 import {api} from '$lib/api';
 import TheatrePassReview from './TheatrePassReview.svelte';
 import {wordDiff} from '$lib/subplot-diff';
 import type {Card} from '$lib/theatre';
 export let novel:string;
 export let cards:Card[];
 export let openCard:(id:string)=>void;
 /** Called with the scenes whose saved prose changed. */
 export let onsaved:(scenes:string[])=>void;
 /** A change to start from, offered after a scene was rewritten. */
 export let suggested:string|null=null;
 let pass:any=null,loaded=false,busy=false,error='',change='',card='',note='',protect='',keepDialogue=false,starting=false;
 const path='/novels/'+novel+'/pass';
 $: if(suggested!==null){change=suggested;starting=true}
 $: working=!!pass&&['queued','running'].includes(pass.status);
 $: subjects=cards.filter(c=>!['chapter','scene','beat'].includes(c.type));
 async function send(action?:string,extra:object={}){
  if(busy)return;
  busy=true;error='';
  try{
   pass=(await api(path,action?'POST':'GET',action&&{branch:'main',action,...(action==='start'?{}:{id:pass.id,rev:pass.rev}),...extra})).pass;
   loaded=true;
   if(action==='save'||action==='restore')onsaved(pass.scenes.map((s:any)=>s.scene));
  }catch(e){
   error=(e as Error).message;
   // A refusal usually means the book moved on. Show what changed and what can be done.
   if(action)try{pass=(await api(path)).pass}catch{ /* Keep the original error. */ }
  }
  finally{busy=false}
 }
 async function restart(){
  const {change:text,card:id}=pass;
  await send('close');
  if(!error){change=text;card=id||'';starting=true}
 }
 function choose(scene:string,on:boolean){
  const scenes=on?[...pass.selected,scene]:pass.selected.filter((id:string)=>id!==scene);
  void send('narrow',{scenes});
 }
 const progress=(p:any)=>p.phase==='reading'?'Reading '+p.done+(p.total?' of '+p.total:'')+' parts…':p.phase==='drafting'?'Preparing scene '+(p.scenes.filter((s:any)=>s.status!=='waiting').length+1)+' of '+p.scenes.length+'…':p.phase==='checking'?'Rechecking '+(p.check.done+1)+(p.check.total?' of '+p.check.total:'')+' parts…':'Writing one sample…';
 onMount(()=>{
  void send();
  const timer=setInterval(async()=>{
   if(!working||busy)return;
   const old=pass;
   try{const next=(await api(path)).pass;if(pass===old)pass=next}catch{ /* Retry on the next poll. */ }
  },1500);
  return ()=>clearInterval(timer);
 });
</script>
{#if loaded||error}
<section class="pass">
 {#if error}<p role="alert">{error}</p>{/if}
 {#if !pass}
 {#if loaded}<details bind:open={starting}><summary>Carry a change through the book</summary>
 <p>Describe one change to a voice or a behavior. The Co-writer reads every written scene, shows which ones it affects and tries one passage. This can take several model requests. Nothing in the book changes.</p>
 <label>What changes<textarea rows="3" bind:value={change} placeholder="Tidefolk never sleep. They rest standing in salt water."></textarea></label>
 <label>Who or what it concerns<select bind:value={card}><option value="">The whole book</option>{#each subjects as c}<option value={c.id}>{c.title} · {c.type}</option>{/each}</select></label>
 <button class="primary" disabled={busy||!change.trim()} on:click={()=>send('start',{change,...(card?{card}:{})})}>Find the affected scenes</button>
 </details>
 {:else}<button on:click={()=>send()}>Try again</button>{/if}
 {:else}
 <b>✦　Carrying a change{pass.title?' to '+pass.title:''} through the book</b>
 <article>{pass.change}</article>
 {#if working}<p role="status">{progress(pass)} You can keep writing.</p>
 <button disabled={busy} on:click={()=>send('pause')}>Pause</button>
 {:else if ['paused','failed'].includes(pass.status)}
 <p role="status">{pass.status==='paused'?'Paused':pass.error}</p><button disabled={busy} on:click={()=>send('resume')}>{pass.status==='paused'?'Resume':'Retry'}</button>
 {#if pass.phase==='checking'}<button disabled={busy} on:click={()=>send('back')}>Return to the passages</button>{/if}
 {/if}
 {#if pass.phase!=='reading'}
 <p><small>Read {pass.coverage.scenes} written {pass.coverage.scenes===1?'scene':'scenes'}. {pass.matches.length} affected.{pass.unwritten.length?' Not written yet · '+pass.unwritten.join(', ')+'.':''}</small></p>
 {#if pass.phase==='scope'&&!working}
 {#if pass.sample}
 <h3>One sample · {pass.sample.title}</h3>
 <article class="sample">{#each wordDiff(pass.sample.find,pass.sample.replace) as [kind,part]}{#if kind===1}<ins>{part}</ins>{:else if kind===-1}<del>{part}</del>{:else}{part}{/if}{/each}</article>
 <p><small>{pass.sample.why} Not saved.</small></p>
 <label>Direction for the rest<textarea rows="2" bind:value={note} placeholder="Keep it dry. No explanations."></textarea></label>
 <button disabled={busy} on:click={()=>send('sample',{scene:pass.sample.scene,note})}>Try the sample again</button>
 {/if}
 <h3>{pass.matches.length?'Affected scenes':'No affected scenes found'}</h3>
 {#if pass.matches.length}<p><small>Leave out any scene you want to keep as it is.</small></p>{/if}
 {#each pass.matches as m}
 <section><label class="check"><input type="checkbox" checked={pass.selected.includes(m.scene)} disabled={busy||pass.selected.length===1&&pass.selected.includes(m.scene)} on:change={e=>choose(m.scene,e.currentTarget.checked)}/>{m.title}</label>
 {#each m.passages as p}<blockquote>{p.quote}<br/><small>{p.why}{p.current?'':' · Wording changed since this was read.'}</small></blockquote>{/each}
 <div class="row"><button on:click={()=>openCard(m.scene)}>Open {m.title}</button>
 {#if m.scene!==pass.sample?.scene}<button disabled={busy} on:click={()=>send('sample',{scene:m.scene,note})}>Sample this scene instead</button>{/if}</div></section>
 {/each}
 {/if}
 {#if pass.phase==='scope'&&!working&&pass.selected.length}
 <h3>Prepare the chosen scenes</h3>
 <label>Protected passages, one per line<textarea rows="3" bind:value={protect} placeholder="Copy any wording that must stay exactly as it is."></textarea></label>
 <label class="check"><input type="checkbox" bind:checked={keepDialogue}/>Keep all quoted dialogue</label>
 <button class="primary" disabled={busy||pass.status!=='ready'} on:click={()=>send('approve',{protect,keepDialogue})}>Prepare {pass.selected.length} {pass.selected.length===1?'scene':'scenes'}</button>
 <p><small>Uses one model request for each scene. You review every passage before anything is saved.</small></p>
 {/if}
 {#if pass.phase==='review'}
 {#if pass.status==='saved'}<p role="status">Saved. Earlier wording is in each scene’s version history.</p>{:else if pass.status==='restored'}<p role="status">Restored. The revised wording is in each scene’s version history.</p>{/if}
 <TheatrePassReview {pass} {busy} {send} {openCard}/>
 {/if}
 {#if pass.phase==='scope'&&pass.unverified.length}<h3>Set aside without a matching quotation</h3><ul>{#each pass.unverified as s}<li>{s.title} <small>{s.why}</small></li>{/each}</ul>{/if}
 {#if pass.phase==='scope'&&pass.excluded.length}<details><summary>{pass.excluded.length} {pass.excluded.length===1?'scene':'scenes'} not affected</summary><ul>{#each pass.excluded as s}<li>{s.title} <small>{s.why}</small></li>{/each}</ul></details>{/if}
 {/if}
 <div class="row">{#if ['saved','restored'].includes(pass.status)}<button disabled={busy} on:click={()=>send('close')}>Finish this pass</button>{:else}
 <button disabled={busy} on:click={restart}>Change the request</button>
 <button disabled={busy} on:click={()=>send('close')}>Discard pass</button>{/if}</div>
 {/if}
</section>
{/if}
<style>
 .pass{border-top:1px solid var(--line);margin-top:20px;padding:12px 0;overflow-wrap:anywhere}
 .pass section{border-top:1px solid var(--line);padding:12px 0}
 b{color:var(--copper)}h3{font:600 15px/1.4 inherit;margin:20px 0 6px}
 label{display:block;margin:10px 0}
 .check{display:flex;align-items:center;gap:12px;min-height:44px;margin:0;font-weight:600}
 .check input{width:22px;height:22px;flex:none;accent-color:var(--copper)}
 article{white-space:pre-wrap;font:16px/1.6 var(--serif);margin:12px 0;max-height:40vh;overflow:auto}
 ins{background:color-mix(in srgb,var(--copper) 18%,transparent)}
 textarea,select{display:block;box-sizing:border-box;width:100%;margin-top:5px;font:inherit;font-size:16px;color:inherit;background:var(--soft);border:1px solid var(--line);border-radius:10px;padding:10px 12px;min-height:44px}
 button{font:inherit;line-height:1.4;color:inherit;background:var(--soft);border:1px solid var(--line);border-radius:10px;padding:10px 14px;min-height:44px;cursor:pointer;margin:6px 0}
 .primary{background:var(--ink);color:var(--paper)}
 button:disabled{opacity:.65;cursor:default}
 summary{cursor:pointer;padding:9px 0;font-size:14px;color:var(--dim)}
 small{color:var(--dim)}p{margin:6px 0}
 blockquote{margin:8px 0;padding-left:12px;border-left:2px solid var(--line);font:16px/1.6 var(--serif)}
 .row{display:flex;flex-wrap:wrap;gap:8px}
 [role=alert]{color:var(--danger)}
</style>
