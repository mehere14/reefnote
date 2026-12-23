<script lang="ts">
 import type {WebAnswer} from '$lib/desk';
 export let answer:WebAnswer;
 // Google's suggestions come as a page fragment with its own styles. It runs no scripts and opens links in a new tab.
 $: frame='<base target="_blank"><style>body{margin:0}</style>'+answer.suggestions;
</script>
<div class="web"><p>{#each answer.parts as part}{part.text}{#each part.sources as n}<sup><a href={answer.sources[n-1].url} target="_blank" rel="noreferrer noopener" aria-label="Source {n}, {answer.sources[n-1].title}">{n}</a></sup>{/each}{/each}</p>
 <ol>{#each answer.sources as s}<li><a href={s.url} target="_blank" rel="noreferrer noopener">{s.title}</a></li>{/each}</ol>
 {#if answer.suggestions}<iframe title="Google Search suggestions" sandbox="allow-popups allow-popups-to-escape-sandbox" srcdoc={frame}></iframe>{/if}</div>
<style>
 p{white-space:pre-line;font:17px/1.6 var(--serif);margin:0 0 8px}sup a{padding:4px;font:600 12px var(--ui)}a{color:var(--accent)}ol{margin:0 0 10px;padding-left:22px}li{margin-bottom:4px;overflow-wrap:anywhere}iframe{display:block;width:100%;height:66px;border:0}
</style>
