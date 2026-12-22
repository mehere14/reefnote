<script lang="ts">
 import {api} from '$lib/api';
 export let novel:string;
 /** The card that goes away, and the card that receives its details. */
 export let remove:string;
 export let into:string;
 /** What to keep for each field the two cards fill in differently. */
 export let resolve:Record<string,'kept'|'removed'|'both'>={};
 let found:any=null,busy=false,error='',turn=0;
 async function load(read=false){
  const mine=++turn;
  busy=true;error='';
  if(!read)found=null;
  try{const next=await api('/novels/'+novel+'/card-overlap','POST',{branch:'main',remove,into,read});if(mine===turn)found=next}
  catch(e){if(mine===turn)error=(e as Error).message}
  finally{if(mine===turn)busy=false}
 }
 $: if(remove&&into)void load();
 const outcomes:Record<string,string>={moves:'moves to the merged card',duplicate:'already on the merged card',ends:'ends, because both sides become one card'};
</script>
<section class="merge">
 {#if error}<p role="alert">{error}</p><button on:click={()=>load()}>Try again</button>{/if}
 {#if found}
 {#if found.blocked}<p role="alert">{found.removed} cannot be merged yet. {found.blocked}</p>{/if}
 {#if found.conflicts.length}<h3>Choose what to keep</h3>
 {#each found.conflicts as c}<label>{c.field}<select bind:value={resolve[c.field]}>
 <option value={undefined}>Choose…</option>
 <option value="kept">{c.kept} · {found.kept}</option>
 <option value="removed">{c.removed} · {found.removed}</option>
 {#if c.field!=='ruleScope'}<option value="both">Keep both</option>{/if}
 </select></label>{/each}{/if}
 <h3>In both cards</h3>
 <ul>{#each found.shared as f}<li>{#if f.section}<small>{f.section}</small>{/if} {f.text}</li>{:else}<li>No identical details.</li>{/each}</ul>
 <h3>Only in {found.removed} · will be added</h3>
 <ul>{#each found.onlyRemoved as f}<li>{#if f.section}<small>{f.section}</small>{/if} {f.text}</li>{:else}<li>Nothing extra.</li>{/each}</ul>
 <h3>Only in {found.kept} · stays</h3>
 <ul>{#each found.onlyKept as f}<li>{#if f.section}<small>{f.section}</small>{/if} {f.text}</li>{:else}<li>Nothing extra.</li>{/each}</ul>
 <h3>Links to {found.removed}</h3>
 <ul>{#each found.links as l}<li>{l.text}<br/><small>{outcomes[l.outcome]}</small></li>{:else}<li>No links.</li>{/each}
 {#if found.scenes.length}<li>Named in {found.scenes.map((s:any)=>s.title).join(', ')}<br/><small>the old name stays as an alias</small></li>{/if}</ul>
 {#if found.gap}<p role="status">{found.gap}</p>{/if}
 {#if found.read}
 <h3>Same fact, different words</h3>
 <ul>{#each found.alike as p}<li>{p.text}<blockquote>{p.removed}<small>{found.removed}</small></blockquote><blockquote>{p.kept}<small>{found.kept}</small></blockquote></li>{:else}<li>None found.</li>{/each}</ul>
 {#if found.alike.length}<p><small>Both wordings are kept. Trim the merged card afterwards if you like.</small></p>{/if}
 {#if found.disagree.length}<h3>May contradict each other</h3>
 <ul>{#each found.disagree as p}<li>{p.text}<blockquote>{p.removed}<small>{found.removed}</small></blockquote><blockquote>{p.kept}<small>{found.kept}</small></blockquote></li>{/each}</ul>{/if}
 {#if found.unverified.length}<details><summary>Set aside without a matching quotation</summary><ul>{#each found.unverified as item}<li>{item}</li>{/each}</ul></details>{/if}
 {:else}<button disabled={busy} on:click={()=>load(true)}>{busy?'Reading both cards…':'Look for facts worded differently'}</button>{/if}
 <p><small>Both cards stay as they are until you approve the preview.</small></p>
 {:else if busy}<p role="status">Comparing the cards…</p>{/if}
</section>
<style>
 .merge{border-top:1px solid var(--line);margin:12px 0;padding:8px 0;overflow-wrap:anywhere}
 h3{font:600 15px/1.4 inherit;margin:18px 0 6px}
 ul{padding-left:20px;margin:6px 0}li{margin:6px 0;line-height:1.5}
 small{color:var(--dim);font-size:14px}
 blockquote{margin:6px 0;padding-left:12px;border-left:2px solid var(--line);font:16px/1.6 var(--serif)}
 blockquote small{display:block;font-family:var(--ui)}
 label{display:block;margin:10px 0}
 select{display:block;width:100%;margin-top:5px;font:inherit;font-size:16px;color:inherit;background:var(--soft);border:1px solid var(--line);border-radius:10px;padding:10px 12px;min-height:44px}
 button{font:inherit;color:inherit;background:var(--soft);border:1px solid var(--line);border-radius:10px;padding:10px 14px;min-height:44px;cursor:pointer;margin:6px 0}
 button:disabled{opacity:.65;cursor:default}
 summary{cursor:pointer;padding:9px 0;font-size:14px;color:var(--dim)}
 [role=alert]{color:var(--danger)}
</style>
