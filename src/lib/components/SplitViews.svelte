<script lang="ts">
 import type {SplitView} from '$lib/split';
 export let view:SplitView;
 /** What the page beside the chat is called here. */
 export let page='Page';
 export let wide=true;
 export let onChoose:(view:SplitView)=>void;
 $: choices=([['page',page],...(wide?[['both','Both']]:[]),['chat','Chat']]) as [SplitView,string][];
</script>
<div class="views" role="group" aria-label="What to show">{#each choices as [key,name] (key)}<button type="button" aria-pressed={view===key} on:click={()=>onChoose(key)}>{name}</button>{/each}</div>
<style>
 .views{display:inline-flex;border:1px solid var(--desk-line);border-radius:22px;padding:3px;gap:2px}
 button{min-height:38px;border:0;border-radius:19px;background:none;color:var(--desk-text);padding:0 14px;font:600 14px var(--ui)}
 button:hover{background:var(--desk-fill)}button[aria-pressed=true]{background:var(--paper);color:var(--ink)}
</style>
