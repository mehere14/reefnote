<script lang="ts">
 import {api} from '$lib/api';
 /** Two alternates side by side, and what each one leads to. */
 export let path:string;
 export let alternate:any;
 export let others:{id:string;title:string}[];
 let other='',found:any=null,contrast:any=null,busy=false,error='';
 const names:Record<string,string>={notes:'Notes',prose:'Prose',card:'Card',link:'Link/relationship',new_plot:'Plot',premise:'Plot',start:'Plot',end:'Plot',point:'Turning point'};
 async function run(work:()=>Promise<void>){
  if(busy)return;
  busy=true;error='';
  try{await work()}catch(e){error=(e as Error).message}finally{busy=false}
 }
 const compare=()=>run(async()=>{contrast=null;found=(await api(path+'?id='+encodeURIComponent(alternate.id)+'&with='+encodeURIComponent(other))).comparison});
 const follow=()=>run(async()=>{contrast=(await api(path,'POST',{action:'contrast',id:alternate.id,rev:alternate.rev,with:other})).contrast});
</script>
<label>Compare with<select bind:value={other} on:change={()=>{found=contrast=null}}><option value="">Choose an alternate</option>{#each others as o (o.id)}<option value={o.id}>{o.title}</option>{/each}</select></label>
{#if error}<p role="alert">{error}</p>{/if}
{#if other&&!found}<button disabled={busy} on:click={compare}>Show the differences</button>{/if}
{#if found}
{#if !found.sameStart}<p class="note">These began from different moments in your book, so some differences may come from your own edits.</p>{/if}
{#if contrast}
<h4>Where they lead</h4>
{#each contrast.outcomes as o}<div class="item"><b>{o.about}</b>
<small>{contrast.left}</small><p>{o.left}</p><blockquote>{o.leftQuote}</blockquote>
<small>{contrast.right}</small><p>{o.right}</p><blockquote>{o.rightQuote}</blockquote></div>{:else}<p>No supported difference found.</p>{/each}
{#if contrast.shared.length}<h4>True in both</h4><ul>{#each contrast.shared as s}<li>{s}</li>{/each}</ul>{/if}
{#if contrast.unverified.length}<p><small>Set aside without a matching quotation · {contrast.unverified.join(' · ')}</small></p>{/if}
{#if contrast.skipped}<p><small>{contrast.skipped} earlier replies did not fit.</small></p>{/if}
{:else}<button disabled={busy} on:click={follow}>{busy?'Reading both…':'Ask where each one leads'}</button>{/if}
<h4>What differs · {found.items.length}</h4>
{#each found.items as i}<div class="item"><small>{names[i.kind]}</small><b>{i.title}</b>
{#if i.kind==='link'||i.left===null||i.right===null}<p>Only in {i.left===null?found.right:found.left}</p>{#if i.kind!=='link'}<p class="plain">{(i.left??i.right)||'Empty'}</p>{/if}
{:else}<small>{found.left}</small><p class="plain">{i.left||'Empty'}</p><small>{found.right}</small><p class="plain">{i.right||'Empty'}</p>{/if}</div>{:else}<p>They are the same.</p>{/each}
{/if}
<style>
 h4{font:600 14px/1.4 var(--ui);margin:18px 0 4px}
 .item{border-left:2px solid var(--line);padding:2px 0 2px 12px;margin:14px 0}.item small,.item b{display:block}.item b{font-weight:600}
 .plain{white-space:pre-wrap}.note{color:var(--copper)}p{margin:4px 0 10px;color:var(--ink);font-weight:400}
 blockquote{margin:4px 0 12px;padding-left:10px;border-left:2px solid var(--copper);color:var(--dim)}
 label{display:block;margin:10px 0}
 select{display:block;box-sizing:border-box;width:100%;margin-top:5px;font:inherit;font-size:16px;color:inherit;background:var(--soft);border:1px solid var(--line);border-radius:10px;padding:10px 12px;min-height:44px}
 button{font:inherit;line-height:1.4;color:inherit;background:var(--soft);border:1px solid var(--line);border-radius:10px;padding:10px 14px;min-height:44px;cursor:pointer;margin:6px 0}
 button:disabled{opacity:.65;cursor:default}small{color:var(--dim)}[role=alert]{color:var(--danger)}
</style>
