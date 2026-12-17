<script lang="ts">
 import ExpandableEditor from '$lib/components/ExpandableEditor.svelte';
 import {onDestroy,tick} from 'svelte';
 import {api} from '../api';
 import Markdown from './Markdown.svelte';
 import type {Profile} from '../groups';

 export let cardId:string;
 export let field:string;
 export let value='';
 export let beforeAction:()=>Promise<void>=async()=>{};
 export let onApplied:(result:{card:any;profile?:Profile})=>void|Promise<void>=()=>{};
 export let pending:any[]|undefined=undefined;
 export let onPendingChange:()=>void|Promise<void>=()=>{};
 export let hideTrigger=false;
 export let open=false;

 let busy=false,steer='',error='',notice='',active=0,editId='',edits='',reason='',panel:HTMLElement;
 let options:any[]=[],preview:any[]=[];
 let controller:AbortController|undefined;
 $: if(pending&&!busy&&options.some(option=>!pending!.some(item=>item.id===option.id)))options=options.filter(option=>pending!.some(item=>item.id===option.id));
 $: waiting=pending?.filter(s=>s.target_card_id===cardId&&s.payload.field===field).length??options.length;
 onDestroy(()=>controller?.abort());

 export async function toggle(){
  if(open){open=false;return;}
  open=true;error='';
  await tick();panel?.focus();
  try{
   options=await api('/cards/'+cardId+'/suggest-field?field='+encodeURIComponent(field));
   if(!options.length&&open&&!busy)await generate(false);
  }catch(e:any){error=e.message;}
 }
 async function generate(more:boolean){
  if(busy)return;
  busy=true;error='';notice='';preview=[];editId='';
  controller=new AbortController();
  try{
   await beforeAction();
   const response=await fetch('/api/cards/'+cardId+'/suggest-field',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({field,steer,more}),signal:controller.signal});
   if(!response.ok)throw new Error((await response.json()).error||'Could not get ideas');
   const reader=response.body!.getReader(), decoder=new TextDecoder();
   let buffer='';
   try{
    while(true){
     const chunk=await reader.read();
     buffer+=decoder.decode(chunk.value,{stream:!chunk.done});
     let newline:number;
     while((newline=buffer.indexOf('\n'))>=0){
      const {event,data}=JSON.parse(buffer.slice(0,newline));
      buffer=buffer.slice(newline+1);
      if(event==='preview')preview=data;
      if(event==='error')throw new Error(data);
      if(event==='done'){
       options=[...data.suggestions,...options];active=0;
       if(!data.suggestions.length)notice='No new ideas came back. Try a different direction.';
       await onPendingChange();
      }
     }
     if(chunk.done)break;
    }
   }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
  }catch(e:any){if(e.name!=='AbortError')error=e.message;}
  finally{busy=false;preview=[];controller=undefined;}
 }
 async function resolve(option:any,mode:'replace'|'append'|'reject'){
  if(busy)return;
  busy=true;error='';notice='';
  try{
   if(mode!=='reject')await beforeAction();
   const result=await api('/suggestions/'+option.id+'/'+(mode==='reject'?'reject':'accept'),'POST',
    mode==='reject'?{}:{mode,...(editId===option.id?{edits,...(option.payload.kind==='breaks'?{stanceWhy:reason}:{})}:{})});
   options=options.filter(item=>mode==='reject'?item.id!==option.id:item.payload.batch_id!==option.payload.batch_id);
   editId='';active=Math.min(active,Math.max(0,options.length-1));
   if(mode!=='reject'){
    notice='Updated '+option.payload.heading+(option.payload.kind==='breaks'?' · now breaks from '+option.payload.group_title:'');
    await onApplied(result);
   }
   await onPendingChange();
  }catch(e:any){
   error=e.message;
   if(e.data?.reason==='changed'){options=options.filter(item=>item.id!==option.id);await onPendingChange();}
  }finally{busy=false;}
 }
 function keys(event:KeyboardEvent){
  if(event.key==='Escape'){open=false;event.stopPropagation();return;}
  if(event.target instanceof HTMLElement&&event.target.closest('input,textarea,button,a'))return;
  if(!options.length)return;
  if(event.key==='ArrowDown'||event.key==='ArrowUp'){
   active=(active+(event.key==='ArrowDown'?1:options.length-1))%options.length;
   panel.querySelectorAll('article')[active]?.scrollIntoView({block:'nearest'});
  }else if(event.key==='Enter')void resolve(options[active],event.shiftKey?'append':'replace');
  else return;
  event.preventDefault();
 }
</script>

{#if !hideTrigger}<button type="button" class="chip suggest-toggle" aria-expanded={open} on:click={toggle}>✦ {value.trim()?'Alternatives':'Suggest'}{waiting? ' · '+waiting+' waiting':''}</button>{/if}
{#if open}
 <!-- svelte-ignore a11y_no_noninteractive_element_interactions (the panel receives focus for arrow-key shortcuts) -->
 <div class="inline-suggest" role="group" aria-label="Field suggestions" tabindex="-1" bind:this={panel} on:keydown={keys}>
  <form on:submit|preventDefault={()=>generate(true)}>
   <input aria-label="Steer suggestions" placeholder="Steer the ideas…" bind:value={steer}/>
   <button class="chip" disabled={busy}>More</button>
   <button type="button" class="chip" on:click={()=>open=false}>Close</button>
  </form>
  {#if error}<p role="alert">{error}</p>{/if}
  {#if notice}<p role="status">{notice}</p>{/if}
  {#if busy}<p role="status">Working…</p>{/if}
  {#each preview as option}<article><div class="option-text"><Markdown text={option.text}/></div><small>{option.why}</small></article>{/each}
  {#each options as option,i (option.id)}
   <article class:active={active===i}>
    <small>{option.payload.kind==='fresh'?'Fresh':(option.payload.kind==='fits'?'Fits ':'Breaks from ')+(option.payload.group_title||'group')}</small>
    {#if editId===option.id}
     <ExpandableEditor label="Edit suggestion"><textarea class="ta" aria-label="Edit suggestion" bind:value={edits}></textarea></ExpandableEditor>
     {#if option.payload.kind==='breaks'}<input aria-label="Why they break from the group" bind:value={reason}/>{/if}
    {:else}<div class="option-text"><Markdown text={option.payload.text}/></div>{/if}
    {#if option.why}<small>{option.why}</small>{/if}
    <div class="option-actions">
     <button type="button" class="chip" disabled={busy} on:click={()=>resolve(option,'replace')}>Use</button>
     <button type="button" class="chip" disabled={busy} on:click={()=>resolve(option,'append')}>Add</button>
     <button type="button" class="chip" disabled={busy} on:click={()=>{editId=option.id;edits=option.payload.text;reason=option.why;}}>Edit</button>
     <button type="button" class="chip" disabled={busy} on:click={()=>resolve(option,'reject')}>Not this</button>
    </div>
   </article>
  {/each}
 </div>
{/if}

<style>
 .suggest-toggle{margin-top:6px}
 .inline-suggest{display:grid;gap:8px;margin-top:8px;padding:10px;border:1px solid var(--line);border-radius:var(--radius);background:var(--paper)}
 form,.option-actions{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
 input{min-width:0;flex:1}
 article{border:1px solid var(--line);padding:8px;border-radius:var(--radius)}
 article.active{border-color:var(--accent)}
 .option-text{max-height:12em;overflow:auto;font-family:var(--serif)}
 small{display:block;margin-bottom:5px;color:var(--dim)}
</style>
