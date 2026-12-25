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
<header>
<nav aria-label="Places" class:open>
 <button class="toggle" aria-expanded={open} on:click={()=>open=!open}>Menu</button>
 <div class="panel">{#if $$slots.default}<div class="tools"><slot/></div>{/if}
 <div class="places">{#each [...tabs,'bible'] as const as key}{@const {name,about}=places[key]}<div class="tab" class:on={key===at}>{#if key===at}<span aria-current="page">{name}</span>{:else}<a href={key==='bible'?cards:'/n/'+novel+'/'+key}>{name}</a>{/if}<HelpTip info term={name} text={about}/></div>{/each}</div></div>
</nav>
{#if $$slots.pick}<div class="pick"><slot name="pick"/></div>{/if}
<select class="book" aria-label="Change novel" value={novel} on:change={e=>change(e.currentTarget)}>{#each choices as b (b.id)}<option value={b.id}>{b.title}</option>{/each}</select>
</header>
<style>
 /* The bar is the same on every tab: tabs on the left, the novel on the right, and what only one tab has goes between or below.
    It is as wide as the window, not the page inside it, so neither a page's own layout nor its scrollbar can move it. */
 header{box-sizing:border-box;width:100vw;margin:0 calc(-1*var(--gutter));padding:10px var(--gutter);display:grid;grid-template-columns:auto minmax(0,1fr) auto 230px;gap:8px 14px;align-items:center}
 nav,.panel{display:contents}
 .places,.tools{display:flex;gap:8px}.places{grid-area:1/1}
 .tools{grid-area:2/3/3/5;justify-self:end}.pick{grid-area:2/1/3/3;min-width:0}
 @media(min-width:1240px){.tools{grid-area:1/3}.pick{grid-area:2/1/3/5}}
 @media(min-width:1500px){.pick{grid-area:1/2;justify-self:end;max-width:100%}}
 .book{grid-area:1/4;box-sizing:border-box;width:100%;min-width:0;min-height:44px;margin:0;border-radius:22px;border:1px solid var(--desk-line);background-color:var(--desk-fill);color:var(--desk-text);padding:0 14px;font:italic 500 17px var(--serif);text-overflow:ellipsis}.book option{color:var(--ink);background:var(--paper)}
 nav>button,.tools :global(button),.tools :global(a),.tab{min-height:44px;border-radius:22px;border:1px solid var(--desk-line);background:var(--desk-fill);color:var(--desk-text);padding:0 14px;font:600 15px var(--ui);text-decoration:none;display:inline-flex;align-items:center;justify-content:center;white-space:nowrap}
 nav>button:hover,.tools :global(button:hover:not(:disabled)),.tools :global(a:hover),.tab:hover{border-color:var(--desk-gold)}
 .tab{padding:0 12px 0 0;gap:0;flex-wrap:nowrap}.tab>a,.tab>span{display:inline-flex;align-items:center;min-height:42px;padding:0 8px 0 14px;color:inherit;font:inherit;text-decoration:none}
 .tab.on{background:var(--paper);border-color:var(--paper);color:var(--ink)}
 nav .toggle{display:none}
 @media(max-width:999px){
  header{display:flex;gap:8px;padding:6px var(--gutter)}
  nav{display:block;flex:none}nav .toggle{display:inline-flex}
  .pick{flex:1 1 0}.book{flex:none;width:min(230px,40vw);margin-left:auto}
  .panel{display:none}
  nav.open .panel{display:flex;position:absolute;top:100%;left:0;right:0;flex-direction:column;gap:16px;padding:8px var(--gutter) 20px;background:var(--desk-bar);box-shadow:var(--shadow-lg)}
  .panel>div{display:grid;grid-template-columns:1fr 1fr}.panel .tools{order:1}.panel .tab{justify-content:space-between}.panel .tab>a,.panel .tab>span{flex:1}
 }
</style>
