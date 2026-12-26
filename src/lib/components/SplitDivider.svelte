<script lang="ts">
 import {chatWidth} from '$lib/split';
 /** The width of the chat in pixels. 0 leaves it to the page's own default. */
 export let width=0;
 export let onDone:(width:number)=>void=()=>{};
 let bar:HTMLElement,held=false,shown=0,most=0;
 const measure=()=>{most=Math.max(chatWidth.least,innerWidth-chatWidth.page);shown=bar?Math.round(innerWidth-bar.getBoundingClientRect().right):0};
 const fit=(w:number)=>Math.round(Math.min(most,Math.max(chatWidth.least,w)));
 function set(w:number){width=shown=fit(w)}
 function start(e:PointerEvent){if(e.button)return;e.preventDefault();measure();held=true;bar.setPointerCapture(e.pointerId);bar.focus()}
 function move(e:PointerEvent){if(held)set(innerWidth-e.clientX-bar.offsetWidth/2)}
 function end(){if(held){held=false;onDone(width)}}
 function key(e:KeyboardEvent){
  measure();
  const to=({ArrowLeft:shown+32,ArrowRight:shown-32,Home:most,End:chatWidth.least} as Record<string,number>)[e.key];
  if(to===undefined)return;
  e.preventDefault();set(to);onDone(width);
 }
 /** A double click goes back to the usual width. */
 function reset(){width=0;onDone(0);requestAnimationFrame(measure)}
</script>
<svelte:window on:resize={measure}/>
<!-- svelte-ignore a11y-no-noninteractive-tabindex a11y-no-noninteractive-element-interactions -->
<div class="divider" class:held bind:this={bar} role="separator" aria-label="Chat width" aria-orientation="vertical" aria-valuemin={chatWidth.least} aria-valuemax={most} aria-valuenow={shown} tabindex="0" title="Drag to resize. Double-click to reset" on:focus={measure} on:pointerdown={start} on:pointermove={move} on:pointerup={end} on:pointercancel={end} on:lostpointercapture={end} on:keydown={key} on:dblclick={reset}><span></span></div>
<style>
 .divider{width:14px;cursor:col-resize;touch-action:none;display:grid;place-items:center;background:var(--desk-bar);user-select:none}
 span{width:4px;height:56px;border-radius:2px;background:var(--desk-line);transition:background .2s,height .2s}
 /* The bar turning gold is the focus mark. A ring would run off the bottom of the window. */
 .divider.divider:focus-visible{outline:none}
 .divider:hover span,.held span,.divider:focus-visible span{background:var(--desk-gold);height:96px}
</style>
