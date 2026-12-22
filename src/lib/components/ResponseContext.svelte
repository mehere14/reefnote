<script lang="ts">
 import {api} from '$lib/api';
 import type {StyleLayer} from '$lib/style';
 import Markdown from './Markdown.svelte';
 import SceneRequestContext from './SceneRequestContext.svelte';

 export let turnId:string;
 export let openCard:(card:{id:string;type:string})=>void;
 let cards:any[]|undefined;
 let styles:StyleLayer[]=[];
 let snapshot:any;
 let loading=false;
 let failed=false;

 async function load(){
  if(loading||cards)return;
  loading=true;
  failed=false;
  try{
   const turn=await api('/turns/'+turnId);
   const entries=turn.context_manifest||[];
   cards=entries.filter((item:any)=>!item.request&&!item.historyWarning);
   snapshot=entries.find((item:any)=>item.request)?.request;
   styles=turn.style_context||[];
  }catch{failed=true;}
  finally{loading=false;}
 }
 function toggle(event:Event){
  if((event.currentTarget as HTMLDetailsElement).open)void load();
 }
</script>

<details class="message-style" on:toggle={toggle}>
 <summary>Context used{#if cards} · {cards.length} {cards.length===1?'card':'cards'}{/if}</summary>
 {#if failed}
  <button class="chip" on:click={load}>Retry loading context</button>
 {:else if cards}
  {#each cards as item}
   <div class="context-entry">
    <div><strong>{item.title||'Deleted card'}</strong> · {(item.type||'Card').replaceAll('_',' ').replace(/^./, (letter:string)=>letter.toUpperCase())} · {item.form} · {item.tokens} tokens</div>
    {#if item.reason}<div class="context-reason">{item.reason}</div>{/if}
   </div>
  {:else}
   <p class="note">No card context was recorded for this response.</p>
  {/each}
  {#if snapshot}
   <details><summary>Saved request · {snapshot.model}</summary><SceneRequestContext request={snapshot}/></details>
  {/if}
 {:else}<p class="note">Loading…</p>{/if}
</details>
<details class="message-style" on:toggle={toggle}>
 <summary>Style used for this response</summary>
 {#if failed}
  <button class="chip" on:click={load}>Retry loading style</button>
 {:else if cards}
  {#each styles as layer}
   <details>
    <summary>{layer.kind.replaceAll('_',' ')} · {layer.sourceTitle} · revision {layer.sourceRev}{layer.truncated?' · Samples shortened':''}</summary>
    <button class="plain" on:click={()=>openCard({id:layer.sourceCardId,type:layer.kind==='group_dialogue'?'group':layer.kind==='dialogue_voice'||layer.kind==='pov_interior'?'character':layer.kind==='chapter_notes'?'chapter':layer.kind==='scene_notes'?'scene':'style'})}>Open source</button>
    <Markdown text={layer.text}/>
   </details>
  {:else}<p class="note">No style layers were recorded for this response.</p>{/each}
 {:else}<p class="note">Loading…</p>{/if}
</details>
