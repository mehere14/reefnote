<script lang="ts">
 import {api} from '$lib/api';
 /** Choose discoveries from an alternate, settle conflicts, preview and bring them into the book. */
 export let path:string;
 export let alternate:any;
 export let busy=false;
 export let onmerged:(alternate:any)=>void;
 let list:any[]|null=null,selected:string[]=[],choice:Record<string,string>={},own:Record<string,string>={},preview:any=null,error='';
 const names:Record<string,string>={notes:'Notes',prose:'Prose',card:'New card',link:'New link/relationship',new_plot:'New plot',premise:'Plot',start:'Plot',end:'Plot',point:'Turning point'};
 $: open=(list||[]).filter(d=>d.state==='ready'||d.state==='changed');
 $: rest=(list||[]).filter(d=>d.state==='same'||d.state==='blocked');
 $: unsettled=open.filter(d=>selected.includes(d.key)&&d.state==='changed'&&!choice[d.key]);
 const items=()=>selected.map(key=>({key,...(choice[key]==='own'?{text:own[key]}:choice[key]?{use:choice[key]}:{})}));
 async function run(work:()=>Promise<void>){
  if(busy)return;
  busy=true;error='';
  try{await work()}catch(e){error=(e as Error).message}finally{busy=false}
 }
 const send=(action:string,extra:object)=>api(path,'POST',{action,id:alternate.id,rev:alternate.rev,...extra});
 async function load(){list=(await api(path+'?id='+encodeURIComponent(alternate.id)+'&view=discoveries')).discoveries;selected=selected.filter(k=>list!.some(d=>d.key===k&&['ready','changed'].includes(d.state)));preview=null}
 const look=()=>run(load);
 const check=()=>run(async()=>{preview=(await send('preview',{items:items()})).preview});
 const save=()=>run(async()=>{
  const next=(await send('merge',{items:items(),token:preview.token,confirmed:true})).alternate;
  selected=[];choice={};own={};preview=null;list=null;onmerged(next);
 });
 const undo=(merge:string)=>run(async()=>{const next=(await send('restore',{merge,confirmed:true})).alternate;list=null;preview=null;onmerged(next)});
 function choose(d:any,value:string){choice={...choice,[d.key]:value};if(value==='own'&&own[d.key]===undefined)own={...own,[d.key]:d.combined??d.alternate}}
 let asking='';
</script>
{#if error}<p role="alert">{error}</p>{/if}
{#if alternate.merges.length}<h4>Brought into your book</h4>
{#each alternate.merges as m (m.id)}<div class="merged"><p>{m.titles.join(' · ')}{#if m.restored}<small> · undone</small>{/if}</p>
{#if !m.restored}{#if asking===m.id}<p>Take these back out of your book?</p><button class="primary" disabled={busy} on:click={()=>{asking='';void undo(m.id)}}>Yes, undo this</button> <button on:click={()=>asking=''}>Keep them</button>
{:else}<button disabled={busy} on:click={()=>asking=m.id}>Undo</button>{/if}{/if}</div>{/each}{/if}
{#if !alternate.archived}
{#if preview}
<h4>This is what will change in your book</h4>
{#each preview.changes as c}<div class="item"><small>{names[c.kind]}</small><b>{c.title}</b>
{#if c.before}<del>{c.before}</del>{/if}{#if c.kind!=='link'}<ins>{c.after||'Empty'}</ins>{/if}</div>{/each}
<button class="primary" disabled={busy} on:click={save}>Bring {preview.changes.length} into my book</button>
<button disabled={busy} on:click={()=>preview=null}>Back</button>
{:else if !list}
<p>Pick what you discovered here and add only that to your real book. You see the exact change first.</p>
<button disabled={busy} on:click={look}>Choose discoveries</button>
{:else}
{#each open as d (d.key)}<div class="item">
<label class="check"><input type="checkbox" value={d.key} bind:group={selected}/><span><small>{names[d.kind]}</small>{d.title}</span></label>
{#if d.reason}<p class="note">{d.reason}</p>{/if}
{#if d.needs.length}<p><small>Needs {d.needs.join(' and ')}</small></p>{/if}
{#if d.kind!=='link'}<details open={(d.start||'').length+d.alternate.length<700}><summary>Wording</summary>
{#if d.start}<small>Where it started</small><p class="plain dim">{d.start}</p>{/if}
{#if d.state==='changed'}<small>Your book now</small><p class="plain">{d.book||'Empty'}</p>{/if}
<small>In this alternate</small><p class="plain">{d.alternate||'Empty'}</p>
{#if d.combined}<small>Both changes together</small><p class="plain">{d.combined}</p>{/if}</details>
{#if selected.includes(d.key)}<label>Wording to use<select value={choice[d.key]||''} on:change={e=>choose(d,e.currentTarget.value)}>
{#if d.state==='changed'}<option value="">Choose one</option>{:else}<option value="">From this alternate</option>{/if}
{#if d.state==='changed'}<option value="alternate">{d.kind==='card'||d.kind==='new_plot'?'Add a second one':'Replace mine with the alternate'}</option>{/if}
{#if d.combined}<option value="combined">Both changes together</option>{/if}<option value="own">Write my own</option></select></label>
{#if choice[d.key]==='own'}<label>Your wording<textarea rows="6" bind:value={own[d.key]}></textarea></label>{/if}{/if}{/if}
</div>{:else}<p>Nothing here differs from your book.</p>{/each}
{#if rest.length}<details><summary>Not offered · {rest.length}</summary><ul>{#each rest as d}<li>{d.title} · {d.state==='same'?'already in your book':d.reason}</li>{/each}</ul></details>{/if}
{#if open.length}<button class="primary" disabled={busy||!selected.length||!!unsettled.length} on:click={check}>Preview {selected.length} selected</button>
{#if unsettled.length}<p class="note">Choose the wording for {unsettled.map(d=>d.title).join(' and ')} first.</p>{/if}{/if}
<button disabled={busy} on:click={look}>Reload</button>
{/if}{/if}
<style>
 h4{font:600 14px/1.4 var(--ui);margin:18px 0 4px}
 .item,.merged{border-left:2px solid var(--line);padding:2px 0 2px 12px;margin:14px 0}
 .item>small,.item>b,.check small{display:block}.item>b{font-weight:600}
 .check{display:flex;align-items:center;gap:10px;min-height:44px;margin:0}.check input{width:19px;height:19px;flex:none;margin:0}
 .plain{white-space:pre-wrap;color:var(--ink);font-weight:400;margin:2px 0 10px}.dim{color:var(--dim)}.note{color:var(--copper)}
 del,ins{display:block;white-space:pre-wrap;margin:6px 0;text-decoration:none}del{color:var(--dim);text-decoration:line-through}
 label{display:block;margin:10px 0}
 textarea,select{display:block;box-sizing:border-box;width:100%;margin-top:5px;font:inherit;font-size:16px;color:inherit;background:var(--soft);border:1px solid var(--line);border-radius:10px;padding:10px 12px;min-height:44px}
 button{font:inherit;line-height:1.4;color:inherit;background:var(--soft);border:1px solid var(--line);border-radius:10px;padding:10px 14px;min-height:44px;cursor:pointer;margin:6px 0}
 .primary{background:var(--ink);color:var(--paper)}button:disabled{opacity:.65;cursor:default}
 summary{cursor:pointer;padding:9px 0;font-size:14px;color:var(--dim)}
 small{color:var(--dim)}p{margin:6px 0}[role=alert]{color:var(--danger)}
</style>
