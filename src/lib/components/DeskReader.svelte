<script lang="ts">
 import {createEventDispatcher,onMount} from 'svelte';
 import {api} from '$lib/api';
 import {paragraphs} from '$lib/desk';
 import {renderProse} from '$lib/markdown';
 export let novel:string;
 export let title:string;
 export let at='';
 const close=createEventDispatcher<{close:void}>();
 type Scene={id:string;title:string;text:string};
 let chapters:{id:string;title:string;scenes:Scene[]}[]=[],problem='',ready=false,dialog:HTMLDialogElement;
 onMount(()=>{
  dialog.showModal();
  let live=true;
  void(async()=>{
   try{
    const cards:any[]=await api('/novels/'+novel+'/cards');
    for(const chapter of cards.filter(c=>c.type==='chapter').sort((a,b)=>a.position-b.position)){
     const scenes=new Map<string,Scene>();
     let next:unknown=0;
     while(next!=null){
      const part=await api('/cards/'+chapter.id+'/read?cursor='+next);
      for(const s of part.scenes){const found=scenes.get(s.sceneId);if(found)found.text+=s.prose;else scenes.set(s.sceneId,{id:s.sceneId,title:s.title,text:s.prose})}
      next=part.next;
     }
     if(!live)return;
     chapters=[...chapters,{id:chapter.id,title:chapter.title,scenes:[...scenes.values()]}];
    }
    ready=true;
    setTimeout(()=>{if(at)document.getElementById('read-'+at)?.scrollIntoView({block:'start'})});
   }catch(e){problem=(e as Error).message}
  })();
  return()=>{live=false};
 });
 $: written=chapters.map(c=>({...c,scenes:c.scenes.filter(s=>s.text.trim())})).filter(c=>c.scenes.length);
 $: count=written.flatMap(c=>c.scenes).reduce((n,s)=>n+(s.text.match(/\S+/g)?.length||0),0);
</script>
<dialog bind:this={dialog} on:close={()=>close('close')} aria-label="Read the book">
 <header><span>{title}{#if count}{' · '}{count.toLocaleString()} words, about {Math.max(1,Math.round(count/250))} min{/if}</span><button class="btn" on:click={()=>dialog.close()}>Back to the desk</button></header>
 <div class="scroll">
  {#if problem}<p role="alert">{problem}</p>
  {:else if !ready}<p class="aside" role="status">Opening the book…</p>
  {:else if !written.length}<p class="aside">Nothing is kept yet. When you keep a scene at the desk, it appears here.</p>{/if}
  {#each written as chapter (chapter.id)}
   <h2>{chapter.title}</h2>
   {#each chapter.scenes as scene (scene.id)}
    <section id="read-{scene.id}"><h3>{scene.title}</h3>{#each paragraphs(scene.text) as text}<p>{@html renderProse(text)}</p>{/each}</section>
   {/each}
  {/each}
 </div>
</dialog>
<style>
 dialog{width:100vw;height:100dvh;max-width:none;max-height:none;margin:0;border:0;padding:0;background:var(--paper);color:var(--ink)}
 dialog[open]{display:flex;flex-direction:column}
 header{display:flex;align-items:center;gap:12px;padding:10px 20px;border-bottom:1px solid var(--line);color:var(--dim);font-size:15px}
 header span{flex:1}header button{min-height:44px;white-space:nowrap}
 .scroll{flex:1;overflow:auto;padding:36px 20px 90px}
 .scroll>*{max-width:640px;margin-inline:auto}
 h2{font:italic 500 20px var(--serif);color:var(--dim);margin-block:0 8px}
 h3{font:600 32px/1.15 var(--serif);margin:0 0 24px}
 section{margin-bottom:76px}section p{font:20px/1.75 var(--serif);margin:0 0 18px;white-space:pre-line}
 .aside{font-size:16px;color:var(--dim)}
</style>
