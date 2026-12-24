<script lang="ts">
 export let novel:string;
 export let at:'desk'|'board'|'night'|'stack';
 /** The desk opens All cards on the scene it is showing. */
 export let cards='/n/'+novel+'/chapters';
 // Every place lists every other, from this one list.
 const places=[['desk','The page'],['board','Board'],['night','Night table'],['stack','Stack']] as const;
</script>
<nav aria-label="Places">
 {#if $$slots.default}<div><slot/></div>{/if}
 <div class="places">{#each places as [key,name]}{#if key===at}<span aria-current="page">{name}</span>{:else}<a href="/n/{novel}/{key}">{name}</a>{/if}{/each}<a href={cards}>All cards</a></div>
</nav>
<style>
 nav,div{display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end}
 nav :global(button),nav :global(a),span{min-height:44px;border-radius:22px;border:1px solid var(--desk-line);background:var(--desk-fill);color:var(--desk-text);padding:0 14px;font:600 15px var(--ui);text-decoration:none;display:inline-flex;align-items:center;justify-content:center;white-space:nowrap}
 nav :global(button:hover:not(:disabled)),nav :global(a:hover){border-color:var(--desk-gold)}
 span{background:var(--paper);border-color:var(--paper);color:var(--ink)}
 @media(max-width:760px){nav,div{width:100%}nav :global(button),nav :global(a),span{flex:1 0 auto;padding:0 6px;font-size:14px}.places{gap:4px;flex-wrap:nowrap}.places a,.places span{font-size:13px;padding:0 5px}}
</style>
