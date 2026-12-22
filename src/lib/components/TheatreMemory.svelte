<script lang="ts">
 import {api} from '$lib/api';
 type Decision={id:string;rev:number;status:string;statement:string;rationale:string;appliesTo:string;dependencies:string[];replaces:string|null;
  written:boolean;archived:boolean;source?:{title:string;stamp:number;role:string};references:{id:string;form:string}[];history:{status:string;at:number;reason:string}[]};
 export let novel:string;
 export let scene='';
 /** The latest message in the open chat, kept as the source of a new entry. */
 export let message='';
 export let cardName:(id:string)=>string;
 let decisions:Decision[]|undefined,filter='current',busy=false,error='';
 let statement='',rationale='',appliesTo='',status='chosen',replaces='',quote:Record<string,string>={};
 const names:Record<string,string>={open:'Unresolved',imagined:'Imagined',chosen:'Chosen',rejected:'Set aside',superseded:'Replaced'};
 $: shown=(decisions||[]).filter(d=>filter==='all'||(filter==='current'?!['rejected','superseded'].includes(d.status):d.status===filter));
 function nameOf(id:string){return decisions?.find(d=>d.id===id)?.statement.slice(0,80)||cardName(id)}
 async function send(body?:object){
  if(busy)return false;
  busy=true;error='';
  try{decisions=(await api('/novels/'+novel+'/memory',body?'POST':'GET',body&&{branch:'main',...body})).decisions;return true}
  catch(e){error=(e as Error).message;return false}
  finally{busy=false}
 }
 async function record(){
  if(await send({action:'record',status,statement,rationale,appliesTo,...(message?{message}:{}),...(replaces?{replaces}:{})})){statement=rationale=appliesTo=replaces='';status='chosen'}
 }
 const mark=(d:Decision,next:string)=>send({action:'status',id:d.id,rev:d.rev,status:next});
</script>
<details class="panel" on:toggle={e=>{if((e.currentTarget as HTMLDetailsElement).open)void send()}}>
 <summary>Decisions</summary>
 {#if error}<p role="alert">{error}</p>{/if}
 <fieldset disabled={busy}>
 <label>Remember<textarea rows="2" placeholder="Petra learns the truth before the storm" bind:value={statement}></textarea></label>
 <label>As<select bind:value={status}>{#each ['chosen','imagined','open','rejected'] as value}<option {value}>{names[value]}</option>{/each}</select></label>
 <details><summary>Reason, scope and earlier decision</summary>
 <label>Why<textarea rows="2" bind:value={rationale}></textarea></label>
 <label>Applies to<input placeholder="The whole book, or only the harbour" bind:value={appliesTo}/></label>
 <label>Replaces<select bind:value={replaces}><option value="">Nothing</option>{#each (decisions||[]).filter(d=>d.status!=='superseded') as d}<option value={d.id}>{d.statement.slice(0,80)}</option>{/each}</select></label>
 </details>
 <button disabled={!statement.trim()} on:click={record}>Remember this</button>
 <p><small>{message?'Linked to the latest message in this chat.':''} Cards and manuscript stay unchanged.</small></p>
 {#if decisions}
 <label>Show<select bind:value={filter}><option value="current">Current</option><option value="all">All, including replaced</option>{#each Object.entries(names) as [value,name]}<option {value}>{name}</option>{/each}</select></label>
 {#each shown as d (d.id)}
 <section>
 <small>{names[d.status]}{d.status==='chosen'?(d.written?' · In the manuscript':' · Not yet located in the manuscript'):''}</small>
 <p class="statement">{d.statement}</p>
 <details><summary>Source and history</summary>
 {#if d.source}<p>From {d.source.title} · {new Date(d.source.stamp).toLocaleString()}{d.archived?' · archived chat':''}</p>{:else}<p>Recorded without a source message.</p>{/if}
 {#if d.rationale}<p>Why · {d.rationale}</p>{/if}
 {#if d.appliesTo}<p>Applies to · {d.appliesTo}</p>{/if}
 {#if d.dependencies.length}<p>Depends on · {d.dependencies.map(nameOf).join(', ')}</p>{/if}
 {#if d.references.length}<p>Context at the time · {[...new Set(d.references.map(r=>r.id.includes(':')?'recalled passage':nameOf(r.id)))].join(', ')}</p>{/if}
 {#each d.history as h}<p>{new Date(h.at).toLocaleString()} · {names[h.status]}{h.reason?' · '+h.reason:''}</p>{/each}
 {#if scene&&d.status==='chosen'&&!d.written}
 <label>Exact passage in this scene<textarea rows="2" bind:value={quote[d.id]}></textarea></label>
 <button disabled={(quote[d.id]||'').trim().length<8} on:click={()=>send({action:'written',id:d.id,rev:d.rev,scene,quote:quote[d.id]})}>Mark as written here</button>
 {/if}
 </details>
 {#if d.status!=='superseded'}<div class="row">
 {#if d.status!=='chosen'}<button on:click={()=>mark(d,'chosen')}>Choose</button>{/if}
 {#if d.status!=='open'}<button on:click={()=>mark(d,'open')}>Reopen</button>{/if}
 {#if d.status!=='rejected'}<button on:click={()=>mark(d,'rejected')}>Set aside</button>{/if}
 </div>{/if}
 </section>
 {:else}<p>No decisions here yet. Approved card changes appear automatically.</p>{/each}
 {/if}
 </fieldset>
</details>
<style>
 fieldset{border:0;padding:0;margin:0;min-width:0}
 label{display:block;margin:10px 0}
 textarea,input,select{display:block;box-sizing:border-box;width:100%;margin-top:5px;font:inherit;font-size:16px;color:inherit;background:var(--soft);border:1px solid var(--line);border-radius:10px;padding:10px 12px;min-height:44px}
 button{font:inherit;line-height:1.4;color:inherit;background:var(--soft);border:1px solid var(--line);border-radius:10px;padding:10px 14px;min-height:44px;cursor:pointer}
 button:disabled{opacity:.65;cursor:default}
 summary{cursor:pointer;padding:9px 0;font-size:14px;color:var(--dim)}
 section{border-top:1px solid var(--line);padding:12px 0}
 small{color:var(--dim)}
 .statement{font:17px/1.6 var(--serif);margin:6px 0;white-space:pre-wrap;overflow-wrap:anywhere}
 .row{display:flex;flex-wrap:wrap;gap:8px}
 [role=alert]{color:var(--danger)}
</style>
