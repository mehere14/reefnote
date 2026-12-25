<script lang="ts">
 export let novel:string;
 import HelpTip from './HelpTip.svelte';
 import {places,tabs,type Tab} from '$lib/places';
 import {onMount} from 'svelte';
 import {api} from '$lib/api';
 export let at:Tab;
 /** The book that is open, shown until the list of books arrives. */
 export let title='';
 /** Write opens the story bible on the scene it is showing. */
 export let cards='/n/'+novel+'/chapters';
 let open=false,books:{id:string;title:string}[]=[];
 $: choices=books.some(b=>b.id===novel)?books:[{id:novel,title:title||'Your book'},...books];
 onMount(()=>{void api('/novels').then(r=>{books=r}).catch(()=>{})});
 /** A whole new page, so nothing from this book can carry over into the next. Work under way goes on in the server. */
 async function change(select:HTMLSelectElement){
  const id=select.value;if(id===novel)return;
  await api('/novels/'+id+'/open','POST').catch(()=>{});
  location.assign('/n/'+id+'/'+at);
  // If they choose to stay, the list must still name the book they are in.
  select.value=novel;
 }
</script>
<svelte:window on:scroll={()=>open=false} on:keydown={e=>{if(e.key==='Escape')open=false}}/>
<nav aria-label="Places" class:open>
 <button class="toggle" aria-expanded={open} on:click={()=>open=!open}>Menu</button>
 <div class="panel">{#if $$slots.default}<div class="tools"><slot/></div>{/if}
 <div class="places">{#each [...tabs,'bible'] as const as key}{@const {name,about}=places[key]}<div class="tab" class:on={key===at}>{#if key===at}<span aria-current="page">{name}</span>{:else}<a href={key==='bible'?cards:'/n/'+novel+'/'+key}>{name}</a>{/if}<HelpTip info term={name} text={about}/></div>{/each}</div></div>
</nav>
<select class="book" aria-label="Change novel" value={novel} on:change={e=>change(e.currentTarget)}>{#each choices as b (b.id)}<option value={b.id}>{b.title}</option>{/each}</select>
<style>
 nav,div{display:flex;gap:8px;flex-wrap:wrap}nav{flex:1 1 0;min-width:0}
 @media(min-width:1000px){.tools{order:1}}@media(min-width:1500px){nav{flex:0 1 auto;margin-right:auto}}
 .book{order:2;align-self:flex-start;flex:0 1 auto;width:auto;max-width:230px;min-width:0;min-height:44px;margin:0;border-radius:22px;border:1px solid var(--desk-line);background-color:var(--desk-fill);color:var(--desk-text);padding:0 14px;font:italic 500 17px var(--serif);text-overflow:ellipsis}.book option{color:var(--ink);background:var(--paper)}
 nav>button,.tools :global(button),.tools :global(a),.tab{min-height:44px;border-radius:22px;border:1px solid var(--desk-line);background:var(--desk-fill);color:var(--desk-text);padding:0 14px;font:600 15px var(--ui);text-decoration:none;display:inline-flex;align-items:center;justify-content:center;white-space:nowrap}
 nav>button:hover,.tools :global(button:hover:not(:disabled)),.tools :global(a:hover),.tab:hover{border-color:var(--desk-gold)}
 .tab{padding:0 12px 0 0;gap:0;flex-wrap:nowrap}.tab>a,.tab>span{display:inline-flex;align-items:center;min-height:42px;padding:0 8px 0 14px;color:inherit;font:inherit;text-decoration:none}
 .tab.on{background:var(--paper);border-color:var(--paper);color:var(--ink)}
 nav .toggle{display:none}
 @media(max-width:999px){
  .book{max-width:calc(100% - 100px)}nav .toggle{display:inline-flex}
  .panel{display:none}
  nav.open .panel{display:flex;position:absolute;top:100%;left:calc(-1*var(--gutter,12px));right:calc(-1*var(--gutter,12px));flex-direction:column;gap:16px;padding:8px 12px 20px;background:var(--desk-bar);box-shadow:var(--shadow-lg)}
  .panel>div{display:grid;grid-template-columns:1fr 1fr}.panel .tab{justify-content:space-between}.panel .tab>a,.panel .tab>span{flex:1}
 }
</style>
