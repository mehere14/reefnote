<script lang="ts">
 import {onMount} from 'svelte';
 import {api} from '$lib/api';
 import Markdown from './Markdown.svelte';
 export let novel:string;
 let list:any[]=[],alternate:any=null,loaded=false,busy=false,error='';
 let title='',premise='',question='',selected:string[]=[];
 let card='',item:any=null,part:'notes'|'prose'='notes',draft='';
 const path='/novels/'+novel+'/alternates';
 const open=(id:string)=>path+'?id='+encodeURIComponent(id);
 $: last=alternate?.steps.at(-1);
 $: saved=item?(part==='prose'?item.prose:item.notes)||'':'';
 $: original=item?.before?(part==='prose'?item.before.prose:item.before.notes)||'':'';
 $: dirty=!!item&&draft!==saved;
 $: marked=alternate?[...alternate.cards.filter((c:any)=>c.mark),...alternate.cards.filter((c:any)=>!c.mark)]:[];
 const date=(at:number)=>new Date(at).toLocaleDateString(undefined,{day:'numeric',month:'long'});
 const kinds:Record<string,string>={edit:'Change',card:'New card',link:'New relationship',new_plot:'New plot',plot:'Plot',point:'Turning point'};
 const parts:Record<string,string>={notes:'notes',prose:'prose',premise:'premise',start:'beginning',end:'ending'};
 async function run(work:()=>Promise<void>){
  if(busy)return false;
  busy=true;error='';
  try{await work();return true}catch(e){error=(e as Error).message;return false}finally{busy=false}
 }
 const refresh=async()=>{list=(await api(path)).alternates;loaded=true};
 const send=(action:string,extra:object={})=>run(async()=>{
  alternate=(await api(path,'POST',{action,...(action==='start'?{}:{id:alternate.id,rev:alternate.rev}),...extra})).alternate;
 });
 const show=(id:string)=>run(async()=>{alternate=(await api(open(id))).alternate;reset()});
 function reset(){selected=[];question='';card='';item=null;draft=''}
 function leave(){
  if(dirty&&!confirm('Leave without saving your wording in this alternate?'))return;
  alternate=null;reset();void run(refresh);
 }
 async function start(){if(await send('start',{title,premise})){title=premise='';reset()}}
 async function ask(){if(await send('ask',{text:question})){question='';selected=[]}}
 async function keep(){if(await send('keep',{step:last.id,items:selected})){selected=[];if(!dirty)await load()}}
 async function load(){
  if(!card){item=null;draft='';return}
  await run(async()=>{
   item=(await api(open(alternate.id)+'&item='+encodeURIComponent(card))).item;
   if(item.prose===null)part='notes';
   draft=(part==='prose'?item.prose:item.notes)||'';
  });
 }
 function choose(e:Event){
  const next=(e.target as HTMLSelectElement).value;
  if(dirty&&!confirm('Discard your unsaved wording?')){(e.target as HTMLSelectElement).value=card;return}
  card=next;part='notes';void load();
 }
 function turn(next:'notes'|'prose'){
  if(dirty&&!confirm('Discard your unsaved wording?'))return;
  part=next;draft=(next==='prose'?item.prose:item.notes)||'';
 }
 async function write(){if(await send('write',{item:card,part,text:draft}))await load()}
 onMount(()=>{
  void run(refresh);
  const timer=setInterval(async()=>{
   if(!alternate?.working||busy)return;
   const old=alternate;
   try{const next=(await api(open(old.id))).alternate;if(alternate===old)alternate=next}catch{ /* Retry on the next poll. */ }
  },1500);
  return ()=>clearInterval(timer);
 });
</script>
{#if loaded||error}
<section class="alternate">
 {#if error}<p role="alert">{error}</p>{/if}
 {#if !alternate}
 {#if loaded}<details><summary>Try an alternate story{list.filter(a=>!a.archived).length?' · '+list.filter(a=>!a.archived).length+' open':''}</summary>
 <p>Start from a copy of your book as it is now and follow a different explanation. Your book stays as it is. Come back whenever you like.</p>
 {#each list.filter(a=>!a.archived) as a (a.id)}
 <button class="choice" disabled={busy} on:click={()=>show(a.id)}><span>{a.title}<small>{a.premise}</small><small>{a.kept?a.kept+' kept · ':''}{date(a.updated)}</small></span><b>→</b></button>{/each}
 <label>Name<input bind:value={title} maxlength="200" placeholder="Petra stopped the clock"/></label>
 <label>What is different?<textarea rows="3" maxlength="3000" bind:value={premise} placeholder="Petra stopped the tower clock herself, to make the night last."></textarea></label>
 <button class="primary" disabled={busy||!title.trim()||!premise.trim()} on:click={start}>Start this alternate</button>
 {#if list.some(a=>a.archived)}<details><summary>Set aside</summary>{#each list.filter(a=>a.archived) as a (a.id)}
 <button class="choice" disabled={busy} on:click={()=>show(a.id)}><span>{a.title}<small>{a.premise}</small></span><b>→</b></button>{/each}</details>{/if}
 </details>
 {:else}<button on:click={()=>run(refresh)}>Try again</button>{/if}
 {:else}
 <b>✦　Alternate story</b>
 <h3>{alternate.title}</h3>
 <p>{alternate.premise}</p>
 <p><small>Started from your book on {date(alternate.started)}. Nothing here changes your book.</small></p>
 {#if alternate.moved?.length}<details><summary>Your book has changed since · {alternate.moved.length}</summary>
 <p><small>This alternate keeps the earlier wording.</small></p>
 <ul>{#each alternate.moved as m}<li>{m.title} · {m.change}</li>{/each}</ul></details>{/if}
 {#each alternate.steps as s (s.id)}
 <section>
 <p class="asked">{s.request}</p>
 {#if s.reply}<Markdown text={s.reply}/>{/if}
 {#if ['queued','running'].includes(s.status)}<p role="status">Exploring this version… You can keep writing.</p><button disabled={busy} on:click={()=>send('stop')}>Stop</button>
 {:else if ['failed','stopped'].includes(s.status)}<p role="status">{s.status==='failed'?s.error:'Stopped'}</p>
 {#if s===last&&!alternate.archived}<button disabled={busy} on:click={()=>send('retry')}>Try again</button>{/if}{/if}
 {#each s.changes as c (c.ref)}
 <div class="change">
 {#if c.kept}<small class="kept">✓ Kept in this alternate</small>{/if}
 <label class="check">{#if !c.kept&&s===last&&!alternate.archived}<input type="checkbox" value={c.ref} bind:group={selected}/>{/if}
 <span><small>{kinds[c.kind]}{c.part?' · '+parts[c.part]:''}{c.type?' · '+c.type:''}</small>{c.about}</span></label>
 {#if c.before}<del>{c.before}</del>{/if}
 {#if c.text}<ins>{c.text}</ins>{:else if c.kind==='edit'}<p><small>Removes this wording</small></p>{/if}
 {#if c.why}<p><small>{c.why}</small></p>{/if}
 </div>{/each}
 {#if s===last&&s.changes.some((c:any)=>!c.kept)&&!alternate.archived}<button class="primary" disabled={busy||!selected.length} on:click={keep}>Keep {selected.length} in this alternate</button>{/if}
 {#if s.blocked.length}<details><summary>Could not be used · {s.blocked.length}</summary><ul>{#each s.blocked as x}<li>{x.about} · {x.reason}</li>{/each}</ul></details>{/if}
 {#if s.unread.length}<details><summary>Not read for lack of space · {s.unread.length}</summary><p><small>{s.unread.join(' · ')}</small></p></details>{/if}
 </section>{/each}
 {#if !alternate.archived}
 <label>Ask about this alternate<textarea rows="3" maxlength="10000" bind:value={question} placeholder="What would Petra avoid now?"></textarea></label>
 <button class="primary" disabled={busy||alternate.working||!question.trim()} on:click={ask}>Explore →</button>{/if}
 <details><summary>Read this version of the book</summary>
 <label>Card or scene<select value={card} on:change={choose}><option value="">Choose one</option>{#each marked as c (c.id)}<option value={c.id}>{c.title} · {c.type}{c.mark?' · '+c.mark:''}</option>{/each}</select></label>
 {#if item}
 {#if item.prose!==null}<div class="row"><button aria-pressed={part==='notes'} on:click={()=>turn('notes')}>Notes</button><button aria-pressed={part==='prose'} on:click={()=>turn('prose')}>Prose</button></div>{/if}
 {#if item.details}<p class="plain"><small>{item.details}</small></p>{/if}
 <label>{part==='prose'?'Prose':'Notes'} in this alternate<textarea class="page" rows="10" bind:value={draft} readonly={alternate.archived}></textarea></label>
 {#if !alternate.archived}<button class="primary" disabled={busy||!dirty} on:click={write}>Save in this alternate</button>{/if}
 {#if item.before&&original!==saved}<details><summary>Where it started</summary><p class="plain">{original||'Empty'}</p></details>{/if}
 {/if}
 {#each alternate.plots as p (p.id)}<h4>{p.title}{p.mark?' · '+p.mark:''}</h4>
 <p class="plain">{p.premise}</p>{#if p.start}<p><small>Begins</small> {p.start}</p>{/if}
 {#if p.points.length}<ol>{#each p.points as x}<li>{x}</li>{/each}</ol>{/if}{#if p.end}<p><small>Ends</small> {p.end}</p>{/if}{/each}
 {#if alternate.newLinks.length}<h4>New relationships</h4><ul>{#each alternate.newLinks as l}<li>{l.from} → {l.label} → {l.to}</li>{/each}</ul>{/if}
 </details>
 <div class="row"><button disabled={busy} on:click={leave}>All alternates</button>
 <button disabled={busy} on:click={()=>send(alternate.archived?'reopen':'archive')}>{alternate.archived?'Reopen':'Set aside'}</button></div>
 {/if}
</section>
{/if}
<style>
 .alternate{border-top:1px solid var(--line);margin-top:20px;padding:12px 0;overflow-wrap:anywhere}
 .alternate section{border-top:1px solid var(--line);padding:12px 0}
 b{color:var(--copper)}h3{font:600 17px/1.4 inherit;margin:14px 0 6px}h4{font:600 14px/1.4 var(--ui);margin:18px 0 4px}
 label{display:block;margin:10px 0}
 .asked{font-weight:600}.plain{white-space:pre-wrap;color:var(--ink);font-weight:400}
 .change{border-left:2px solid var(--line);padding:2px 0 2px 12px;margin:14px 0}
 .check{display:flex;align-items:center;gap:10px;min-height:44px;margin:0}.check input{width:19px;height:19px;flex:none;margin:0}
 .check small,.choice small{display:block}
 .kept{color:var(--copper)}
 del,ins{display:block;white-space:pre-wrap;margin:6px 0;text-decoration:none}del{color:var(--dim);text-decoration:line-through}
 textarea,select,input:not([type=checkbox]){display:block;box-sizing:border-box;width:100%;margin-top:5px;font:inherit;font-size:16px;color:inherit;background:var(--soft);border:1px solid var(--line);border-radius:10px;padding:10px 12px;min-height:44px}
 .page{font-size:17px;line-height:1.6}
 button{font:inherit;line-height:1.4;color:inherit;background:var(--soft);border:1px solid var(--line);border-radius:10px;padding:10px 14px;min-height:44px;cursor:pointer;margin:6px 0}
 .choice{display:flex;justify-content:space-between;align-items:center;gap:12px;width:100%;text-align:left}
 .row{display:flex;flex-wrap:wrap;gap:8px}
 .primary,[aria-pressed=true]{background:var(--ink);color:var(--paper)}
 button:disabled{opacity:.65;cursor:default}
 summary{cursor:pointer;padding:9px 0;font-size:14px;color:var(--dim)}
 small{color:var(--dim)}p{margin:6px 0}
 [role=alert]{color:var(--danger)}
</style>
