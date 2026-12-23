<script lang="ts">
 import {onMount} from 'svelte';
 import type {Mood} from '$lib/desk';
 import {moods} from '$lib/desk';
 export let mood:Mood='calm';
 export let quiet=false;
 let canvas:HTMLCanvasElement,frame=0,draw:(()=>void)|undefined;
 // Dust, stars and snow are the only movement that does not report something the Co-writer did.
 const moving=['storm','night','cold'];
 const motes=Array.from({length:110},()=>({x:Math.random(),y:Math.random(),z:Math.random()}));
 function restart(..._:unknown[]){if(!draw)return;cancelAnimationFrame(frame);frame=0;draw()}
 $: restart(mood,quiet);
 onMount(()=>{
  const g=canvas.getContext('2d')!,style=getComputedStyle(document.documentElement);
  const dust=style.getPropertyValue('--desk-dust').trim(),white=style.getPropertyValue('--desk-text').trim();
  const size=()=>{canvas.width=innerWidth;canvas.height=innerHeight};
  draw=()=>{
   frame=0;g.clearRect(0,0,canvas.width,canvas.height);
   if(quiet||!moving.includes(mood)||document.hidden)return;
   const now=performance.now();g.fillStyle=mood==='storm'?dust:white;
   for(const m of motes){
    if(mood==='storm'){m.x+=.0008+m.z*.0024;g.globalAlpha=.12+m.z*.4;g.fillRect(m.x*canvas.width,(m.y+Math.sin(m.x*9+m.z*6)*.02)*canvas.height,3+m.z*16,1+m.z*1.6)}
    else if(mood==='night'){g.globalAlpha=.2+.6*Math.abs(Math.sin(now/1900+m.z*40));g.fillRect(m.x*canvas.width,m.y*canvas.height,1+m.z*1.8,1+m.z*1.8)}
    else{m.y+=.0004+m.z*.0007;g.globalAlpha=.15+m.z*.45;g.fillRect((m.x+Math.sin(now/3000+m.z*9)*.01)*canvas.width,m.y*canvas.height,1+m.z*2.4,1+m.z*2.4)}
    if(m.x>1.05)m.x=-.05;if(m.y>1.02)m.y=-.02;
   }
   frame=requestAnimationFrame(draw!);
  };
  const wake=()=>restart(),resize=()=>{size();restart()};
  size();restart();
  addEventListener('resize',resize);document.addEventListener('visibilitychange',wake);
  return()=>{cancelAnimationFrame(frame);draw=undefined;removeEventListener('resize',resize);document.removeEventListener('visibilitychange',wake)};
 });
</script>
<div class="room" class:quiet aria-hidden="true">
 {#each moods as m}<div class="sky" class:on={m===(quiet?'calm':mood)} style:background="var(--desk-{m})"></div>{/each}
 <canvas bind:this={canvas}></canvas>
</div>
<style>
 .room,.sky,canvas{position:fixed;inset:0}
 .sky{opacity:0;transition:opacity 2.6s}.sky.on{opacity:1}.quiet .sky{transition:none}
 canvas{width:100%;height:100%;pointer-events:none}
</style>
