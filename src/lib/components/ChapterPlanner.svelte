<script lang="ts">
 import {api} from '$lib/api';
 import ProseEditor from './ProseEditor.svelte';
 const editors:Record<string,ProseEditor|null>={};
 export async function flushProse(){
  await Promise.all(Object.values(editors).map(editor=>editor?.flushChanges()));
 }
 export let chapter:any;
 export let beats:any[];
 export let scenes:any[];
 export let flush:()=>Promise<void>;
 export let refresh:()=>Promise<void>;
 export let open:(card:any)=>void;
 export let add:()=>void;
 export let chatBusy:boolean;
 let selected:string[]=[],title='',busy='',error='',notes='';
 type Proposal={title:string;body:string;sceneId?:string;beats:{id:string;rev:number}[]};
 let review:Proposal[]=[];
 $: loose=beats.filter(b=>!b.parent_id);
 $: chosen=loose.filter(b=>selected.includes(b.id)).map(({id,rev})=>({id,rev}));
 async function action(label:string,fn:()=>Promise<void>){
  if(busy)return;
  busy=label;error='';
  try{await flush();await fn();}catch(e:any){error=e.message;}finally{busy='';}
 }
 function suggest(){
  return action('Planning scenes…',async()=>{
   const result=await api('/chapters/'+chapter.id+'/breakdown','POST');
   review=result.scenes;notes=result.notes;selected=[];
   await refresh();
  });
 }
 function apply(plan:Proposal[]){
  return action('Saving scenes…',async()=>{
   await api('/chapters/'+chapter.id+'/plan','POST',{scenes:plan});
   selected=[];title='';review=[];notes='';
   await refresh();
  });
 }
 function move(index:number,d:number){
  const copy=review.slice();
  copy.splice(index+d,0,...copy.splice(index,1));review=copy;
 }
 function assign(index:number,beat:number,target:number){
  const [item]=review[index].beats.splice(beat,1);
  review[target].beats.push(item);review=review.filter(s=>s.beats.length);
 }
</script>

<section class="planner" aria-label="Chapter beats and scenes">
 <div class="bar"><h3>Scenes · {scenes.length}</h3><button class="chip" on:click={add}>+ Add scene</button></div>
 <p>Edit the manuscript directly below. Changes save automatically.</p>
 {#if loose.length || review.length || !scenes.length}
 <h3>Beats · {beats.length}</h3>
 <p>A beat is one story moment, like a discovery or a decision. Group beats into scenes.</p>
 {/if}
 {#if error}<p role="alert">{error}</p>{/if}
 {#if busy}<p role="status">{busy}</p>{/if}
 {#if review.length}
  <h4>Review scene breakdown</h4>
  <p>These scenes will follow the existing scenes. Your prose stays unchanged.</p>
  {#if notes}<p>{notes}</p>{/if}
  {#each review as item,i (item)}
   <article>
    <div class="bar"><b>Scene {scenes.length+i+1}</b>
     <button class="chip" disabled={!i} aria-label="Move proposed scene up" on:click={()=>move(i,-1)}>↑</button>
     <button class="chip" disabled={i===review.length-1} aria-label="Move proposed scene down" on:click={()=>move(i,1)}>↓</button>
    </div>
    <input aria-label="Proposed scene title" bind:value={item.title}/>
    <textarea rows="5" aria-label="Proposed scene plan" bind:value={item.body}></textarea>
    {#each item.beats as ref,k}
     <div class="bar"><span>{beats.find(b=>b.id===ref.id)?.title||'Beat moved or removed. Discard and try again.'}</span>
     {#if review.length>1}<select aria-label="Assign beat to proposed scene" value={i} on:change={e=>assign(i,k,Number(e.currentTarget.value))}>
      {#each review as _,j}<option value={j}>Scene {scenes.length+j+1}</option>{/each}
     </select>{/if}</div>
    {/each}
   </article>
  {/each}
  <div class="bar"><button class="btn" disabled={!!busy||review.some(s=>!s.title.trim())} on:click={()=>apply(review)}>Approve & create scenes</button>
   <button class="chip" disabled={!!busy} on:click={()=>{review=[];notes='';}}>Discard</button></div>
 {:else if loose.length}
  <p>{loose.length} awaiting a scene. Select beats to group them, or ask the co-writer to plan them all.</p>
  {#each loose as beat (beat.id)}
   <label class="beat"><input type="checkbox" bind:group={selected} value={beat.id}/><span><small>{beat.lane||'No lane'}</small>{beat.title}</span></label>
  {/each}
  {#if chosen.length}
   <div class="bar"><input placeholder="Scene title" aria-label="New scene title" bind:value={title}/>
    <button class="btn" disabled={!!busy} on:click={()=>apply([{title:title.trim()||'Scene '+(scenes.length+1),body:'',beats:chosen}])}>Create scene · {chosen.length}</button>
   </div>
  {/if}
  <button class="chip" disabled={!!busy||chatBusy} on:click={suggest}>Suggest scene breakdown</button>
 {:else if !scenes.length}
  <p>{beats.length?'All beats are in scenes.':'Add beats from the lane grid or start with a scene.'}</p>
 {/if}
 {#each scenes as scene,i (scene.id)}
  {@const assigned=beats.filter(b=>b.parent_id===scene.id)}
  <article>
   <div class="bar"><b>{i+1}. {scene.title}</b><button class="chip" on:click={()=>open(scene)}>Open scene →</button></div>
   {#if assigned.length}
    <details>
     <summary>Beats · {assigned.length}</summary>
     <p>Each beat marks a story moment in this scene, like a discovery or a decision.</p>
   {#each assigned as beat}
    <div class="bar"><span><small>{beat.lane||'Beat'}</small>{beat.title}</span>
     {#if beat.inColumn&&!review.length}<button class="plain" disabled={!!busy} on:click={()=>action('Removing from scene…',async()=>{
      await api('/scenes/'+scene.id+'/ungroup','POST',{beat_id:beat.id});await refresh();
     })}>Ungroup</button>{/if}
    </div>
   {/each}
   </details>
   {/if}
   {#if chosen.length}<button class="chip" disabled={!!busy} on:click={()=>apply([{sceneId:scene.id,title:scene.title||'Scene',body:'',beats:chosen}])}>+ Add selected beats</button>{/if}
   <div class="manuscript">
    <ProseEditor inline sceneId={scene.id} bind:this={editors[scene.id]}/>
   </div>
  </article>
 {/each}
</section>
<style>
 summary{cursor:pointer;color:var(--accent);font:600 14px var(--ui)}
 .manuscript{margin:10px auto;max-width:78ch}
 .manuscript :global(.editor-panel:not(.expanded) .prose-editor){min-height:7rem;padding:6px clamp(6px,2vw,22px);box-shadow:none}
 .manuscript :global(.editor-panel:not(.expanded) .cm-content){min-height:6rem;font:17px/1.75 var(--serif)}
 .manuscript :global(.editor-panel:not(.expanded) .cm-scroller){max-height:52vh}
 .planner{padding:16px;background:var(--paper);border:1px solid var(--line);border-radius:var(--radius);margin:12px 0;overflow-wrap:anywhere}
 h3{font:500 21px var(--serif);margin:0}
 .bar,.beat{display:flex;align-items:center;flex-wrap:wrap;gap:10px;margin:10px 0}
 .bar>span,.bar>b,.bar>input,.bar>h3,.beat span{flex:1;min-width:110px}
 .beat{cursor:pointer;border-bottom:1px solid var(--line);padding:8px 0}
 .beat input{width:18px;height:18px;accent-color:var(--accent)}
 article{background:var(--page);padding:8px 14px;border-radius:var(--radius-s);margin-bottom:10px}
 input:not([type]),textarea,select{background:var(--page);color:var(--ink);border:1px solid var(--line);border-radius:var(--radius-s);padding:9px;max-width:100%;font:inherit}
 article>input,textarea{width:100%;box-sizing:border-box;margin:5px 0}
 p,small{color:var(--dim);font:14px/1.45 var(--ui)}
 small{display:block;color:var(--accent);font-size:12px}
 [role=alert]{color:var(--danger)}
 .plain{background:none;border:0;color:var(--accent);font:600 13px var(--ui)}
</style>
