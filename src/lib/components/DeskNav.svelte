<script lang="ts">
 export let novel:string;
 export let at:'desk'|'board'|'night'|'stack';
 /** The desk opens All cards on the scene it is showing. */
 export let cards='/n/'+novel+'/chapters';
 // Every place lists every other, from this one list.
 const places=[['desk','The page'],['board','Board'],['night','Night table'],['stack','Stack']] as const;
 let open=false;
</script>
<svelte:window on:scroll={()=>open=false} on:keydown={e=>{if(e.key==='Escape')open=false}}/>
<nav aria-label="Places" class:open>
 <button class="toggle" aria-expanded={open} on:click={()=>open=!open}>Menu</button>
 <div class="panel">{#if $$slots.default}<div class="tools"><slot/></div>{/if}
 <div class="places">{#each places as [key,name]}{#if key===at}<span aria-current="page">{name}</span>{:else}<a href="/n/{novel}/{key}">{name}</a>{/if}{/each}<a href={cards}>All cards</a></div></div>
</nav>
<style>
 nav,div{display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end}
 nav :global(button),nav :global(a),span{min-height:44px;border-radius:22px;border:1px solid var(--desk-line);background:var(--desk-fill);color:var(--desk-text);padding:0 14px;font:600 15px var(--ui);text-decoration:none;display:inline-flex;align-items:center;justify-content:center;white-space:nowrap}
 nav :global(button:hover:not(:disabled)),nav :global(a:hover){border-color:var(--desk-gold)}
 span{background:var(--paper);border-color:var(--paper);color:var(--ink)}
 nav .toggle{display:none}
 @media(max-width:999px){
  nav{margin-left:auto}nav .toggle{display:inline-flex}
  .panel{display:none}
  nav.open .panel{display:flex;position:absolute;top:100%;left:calc(-1*var(--gutter,12px));right:calc(-1*var(--gutter,12px));flex-direction:column;gap:16px;padding:8px 12px 20px;background:var(--desk-bar);box-shadow:var(--shadow-lg)}
  .panel div{display:grid;grid-template-columns:1fr 1fr}
 }
</style>
