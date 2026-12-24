<script lang="ts">
 import {onMount} from 'svelte';
 import {api} from '$lib/api';
 import {byPlot,type PlotScenes} from '$lib/desk';
 /** The options of any scene picker, under the plot each scene belongs to. */
 type Scene={id:string;title:string};
 export let scenes:Scene[];
 export let name=(s:any):string=>s.title;
 /** Give the plots, or the book to look them up in. */
 export let plots:PlotScenes[]=[];
 export let novel='';
 onMount(()=>{if(novel)void api('/novels/'+novel+'/scene-plots').then(p=>{plots=p}).catch(()=>{})});
 $: groups=byPlot(scenes,plots);
</script>
{#each groups as g}{#if g.title}<optgroup label={g.title}>{#each g.scenes as s (s.id)}<option value={s.id}>{name(s)}{s.also.length?' (also in '+s.also.join(', ')+')':''}</option>{/each}</optgroup>{:else}{#each g.scenes as s (s.id)}<option value={s.id}>{name(s)}</option>{/each}{/if}{/each}
