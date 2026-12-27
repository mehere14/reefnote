<script lang="ts">
 import type {Edit,Slip} from '$lib/desk';
 import Markdown from './Markdown.svelte';
 /** Changes to cards, waiting for a yes. Nothing here is in the book until Keep is pressed, and Undo takes a Keep back whole. */
 export let slip:Slip;
 export let busy=false;
 /** The AI is at work, so nothing can be kept just now. */
 export let working=false;
 /** Once kept, show only a line and Undo, for a page that already shows what was kept. */
 export let brief=false;
 export let act:(body:object,done?:string)=>Promise<unknown>;
 let editing=-1,words='',sure=false;
 /** These take a card out of the book, so pressing Keep asks once more. */
 $: leaving=on.filter(e=>e.part==='delete'||e.part==='merge');
 $: if(!leaving.length)sure=false;
 const fixed=(e:Edit)=>['link','unlink','merge','delete'].includes(e.part);
 const about=(e:Edit)=>many&&!['card','merge','delete','link','unlink'].includes(e.part);
 $: edits=slip.edits||[];
 $: kept=slip.status==='kept';
 $: on=edits.filter(e=>!e.off);
 $: many=new Set(edits.map(e=>e.card)).size>1;
 const takesPlace=(e:Edit)=>e.how==='replace'&&!!e.was.trim();
 const name=(e:Edit)=>e.part==='card'?e.title:e.part==='delete'?'Delete “'+e.title+'”':e.part==='merge'?'Merge “'+e.title+'” into “'+e.text+'”':e.heading||'Opening text';
 const keep=()=>{if(leaving.length&&!sure){sure=true;return}sure=false;void act({action:'edit-keep',id:slip.id},'In your book.')};
 const start=(i:number)=>{editing=i;words=edits[i].text};
 async function save(i:number){const text=words.trim();editing=-1;if(text&&text!==edits[i].text)await act({action:'edit-text',id:slip.id,index:i,text},'Changed.')}
</script>
<article class="set" class:kept aria-label={slip.title}>
 <h2>{slip.title}</h2>
 <p class="state">{kept?'In your book.':slip.choice?'Not in your book yet. Choose one, or none.':'Not in your book yet. Untick anything you do not want.'}{#if slip.body}{' '}{slip.body}{/if}</p>
 {#each edits as e,i}{#if !kept||!e.off&&!brief}<section class:off={e.off&&!slip.choice} aria-label={name(e)}>
  {#if kept}<h3>{name(e)}</h3>{:else}<label class="tick"><input type={slip.choice?'radio':'checkbox'} name={slip.id} checked={!e.off} disabled={busy} aria-label="{slip.choice?'Choose option '+(i+1)+', ':'Include '}{name(e)}" on:change={x=>act({action:'edit-tick',id:slip.id,index:i,off:!x.currentTarget.checked})}/><h3>{slip.choice&&e.part!=='card'?'Option '+(i+1):name(e)}</h3></label>{/if}
  {#if many&&e.type==='chapter'}<small>On the chapter “{e.title}”</small>{:else if about(e)}<small>On “{e.title}”</small>{/if}{#if !kept&&!e.yours&&!slip.choice}<em>My suggestion</em>{/if}
  {#if editing===i}<textarea aria-label="Words for {name(e)}" bind:value={words}></textarea><div class="row"><button type="button" class="yes" disabled={busy||!words.trim()} on:click={()=>save(i)}>Use these words</button><button type="button" on:click={()=>editing=-1}>Leave it as it was</button></div>
  {:else}{#if e.part==='link'&&e.label&&!slip.target||e.part==='unlink'}<p>{e.title} {e.label||'is linked to'} {e.text}</p>{:else if e.part==='title'}<p>“{e.was}” becomes “{e.text}”</p>{:else if e.part==='merge'}<p>Everything on “{e.title}” goes on to “{e.text}”, and “{e.title}” becomes another name for it.</p>{:else if e.part==='words'&&!e.text}<p><del>{e.was}</del></p>{:else}<Markdown text={e.text}/>{/if}{#if e.why}<p class="why">{e.why}</p>{/if}
   {#if takesPlace(e)&&!kept&&!slip.choice&&e.part!=='title'&&e.text}<details><summary>Takes the place of what is there now</summary><Markdown text={e.was}/></details>{/if}
   {#if !kept&&!fixed(e)&&(e.part!=='words'||e.text)}<button type="button" class="plain" disabled={busy} aria-label="Change the words of {slip.choice?'option '+(i+1):name(e)}" on:click={()=>start(i)}>Change the words</button>{/if}{/if}
 </section>{/if}{/each}
 {#if slip.choice&&!kept&&edits[0]&&takesPlace(edits[0])}<details><summary>What is there now</summary><Markdown text={edits[0].was}/></details>{/if}
 {#if sure&&!kept}<p class="sure" role="alert">{leaving.map(e=>'“'+e.title+'”').join(', ')} will no longer be {leaving.length===1?'a card of its own':'cards of their own'}. Are you sure?</p>{/if}
 <div class="row">{#if kept}<button type="button" disabled={busy||working} aria-label="Undo {slip.title}" on:click={()=>act({action:'edit-undo',id:slip.id},'Undone. It is waiting here again.')}>Undo</button>
  {:else}<button type="button" class="yes" disabled={busy||working||!on.length||editing>=0} aria-label="Keep {slip.title}" on:click={keep}>{sure?(leaving.some(e=>e.part==='delete')?'Yes, delete and keep':'Yes, merge and keep'):slip.choice?'Keep this one':'Keep what is ticked'}</button><button type="button" disabled={busy} aria-label="Set aside {slip.title}" on:click={()=>act({action:'drop',id:slip.id},'Set aside.')}>Set aside</button>{/if}<slot/></div>
</article>
<style>
 .set{background:var(--paper);color:var(--ink);border-radius:var(--radius);padding:20px 22px 14px;box-shadow:var(--shadow-lg);min-width:0;outline:1.5px dashed var(--accent);outline-offset:-6px;overflow-wrap:anywhere}.set.kept{outline:2px solid var(--accent);outline-offset:-2px}
 h2{font:600 21px/1.3 var(--serif);margin:0 0 6px}h3{display:inline;font:600 17px/1.4 var(--ui);margin:0}
 .state,small{color:var(--dim);font:15px/1.5 var(--ui);margin:0 0 8px}small{display:block}
 section{border-top:1px solid var(--line);padding:8px 0;margin-top:6px}section.off{color:var(--dim);text-decoration:line-through}
 section :global(.markdown p),section :global(p){font:17px/1.55 var(--serif);margin:0 0 8px}section .why{font:15px/1.5 var(--ui);color:var(--dim)}
 .tick{display:inline-flex;gap:10px;align-items:center;min-height:44px;margin:0;cursor:pointer;vertical-align:middle}.tick input{width:20px;height:20px;flex:none;margin:0;accent-color:var(--accent)}
 .sure{background:var(--pending-bg);color:var(--pending-ink);border-radius:var(--radius-s);padding:10px 14px;font:16px/1.5 var(--ui);margin:10px 0 0}
 em{vertical-align:middle;font:italic 14px var(--ui);color:var(--pending-ink);margin-left:10px}
 .row{display:flex;flex-wrap:wrap;gap:4px 6px;margin-top:8px;align-items:center}button{min-height:44px;border:0;background:none;border-radius:22px;padding:0 12px;font:600 15px var(--ui);color:var(--accent)}.plain{padding:0}.row .yes{background:var(--accent);color:var(--accent-ink);padding:0 18px}
 textarea{box-sizing:border-box;width:100%;min-height:120px;max-height:50vh;field-sizing:content;border:1px solid var(--line);border-radius:var(--radius-s);background:var(--paper);color:var(--ink);caret-color:var(--ink);padding:12px;font:17px/1.55 var(--serif)}
 summary{min-height:44px;line-height:44px;color:var(--dim);font:500 15px/44px var(--ui)}
</style>
