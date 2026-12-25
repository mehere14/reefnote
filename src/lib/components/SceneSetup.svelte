<script lang="ts">
 import {onDestroy} from 'svelte';
 import {api} from '$lib/api';
 import type {SceneNow,Slip} from '$lib/desk';
 import EditSet from './EditSet.svelte';
 /** Who, where and what a scene needs before it is written. What is set here decides which cards the Co-writer reads. */
 export let novel:string;
 export let scene:string;
 /** The scene has saved words, so it can be checked. */
 export let written=false;
 /** Something was kept or undone, so the page has to read the scene again. */
 export let changed:()=>void;
 type State={ready:boolean;now:SceneNow;working:{status:string;said:string}|null;error:string;slip:Slip|null};
 let state:State|undefined,said='',asking=false,busy=false,problem='',status='',dead=false,timer:ReturnType<typeof setTimeout>|undefined;
 $: void begin(scene);
 $: now=state?.now;
 $: mine=state?.working?.said===scene;
 $: facts=now?[['Seen by',now.pov],['With',now.present.join(', ')],['At',now.place],['Also there',now.features.join(', ')],['Style',now.style],['The chapter opens on',now.opens],['The chapter closes on',now.closes]].filter(f=>f[1]):[];
 async function begin(id:string){state=undefined;asking=false;said='';problem='';status='';await load(id).catch(e=>{problem=e.message})}
 async function load(id=scene){
  const data:State=await api('/novels/'+novel+'/setup?scene='+encodeURIComponent(id));
  if(dead||id!==scene)return;
  const was=state?.working;state=data;clearTimeout(timer);
  if(data.working)timer=setTimeout(again,900);
  else if(was){status=data.error?'':'Ready to check.';problem=data.error;if(!data.error){asking=false;said=''}}
 }
 const again=()=>void load().catch(()=>{if(!dead)timer=setTimeout(again,2500)});
 async function act(body:object,done=''){
  if(busy)return;
  busy=true;problem='';status='';
  try{await api('/novels/'+novel+'/setup','POST',body);await load();status=done;if((body as {action:string}).action==='plan'&&!state?.working&&state?.error)problem=state.error;if(['edit-keep','edit-undo'].includes((body as {action:string}).action))changed()}catch(e){problem=(e as Error).message}finally{busy=false}
 }
 onDestroy(()=>{dead=true;clearTimeout(timer)});
</script>
{#if state}<section class="setup" aria-label="Scene setup">
 {#if facts.length}<dl>{#each facts as [what,value]}<div><dt>{what}</dt><dd>{value}</dd></div>{/each}</dl>{/if}
 {#if state.working}<p role="status">{mine?state.working.status:'Setting up another scene'}… <button on:click={()=>act({action:'stop'})}>Stop</button></p>
 {:else}
  <div class="links"><button aria-expanded={asking} disabled={busy||!state.ready} on:click={()=>asking=!asking}>{facts.length||now?.plan?'Change the setup':'Set up this scene'}</button>{#if written}<a href="/n/{novel}/stack?scene={scene}">Check it for contradictions</a>{/if}</div>
  {#if asking}<form on:submit|preventDefault={()=>act({action:'plan',scene,text:said.trim()})}><label>What should it get right? You can leave this empty.<textarea rows="2" bind:value={said} placeholder="Such as: we see it through Ines, on the slip, at night"></textarea></label><button class="yes" disabled={busy}>Suggest a setup</button></form>{/if}
 {/if}
 {#if status&&!state.working}<p role="status">{status}</p>{/if}{#if problem}<p class="problem" role="alert">{problem}</p>{/if}
 {#if state.slip}<EditSet brief slip={state.slip} {busy} working={!!state.working} {act}/>{/if}
</section>{/if}
<style>
 .setup{margin:0 0 28px}.setup :global(.set){box-shadow:none;border:1px solid var(--line);margin-top:10px}
 dl{margin:0;font:15px/1.5 var(--ui)}dl div{display:flex;gap:8px;flex-wrap:wrap}dt{color:var(--dim)}dd{margin:0;overflow-wrap:anywhere}
 .links{display:flex;flex-wrap:wrap;gap:0 18px}.links>*,p button{min-height:44px;display:inline-flex;align-items:center;border:0;background:none;padding:0;color:var(--accent);font:600 15px var(--ui);text-decoration:none}
 label{display:block;font:15px/1.5 var(--ui);color:var(--dim)}textarea{box-sizing:border-box;display:block;width:100%;margin:6px 0 8px;field-sizing:content;max-height:30vh;border:1px solid var(--line);border-radius:var(--radius-s);background:var(--paper);color:var(--ink);caret-color:var(--ink);padding:10px 12px;font:17px/1.5 var(--serif)}
 .yes{min-height:44px;border:0;border-radius:22px;padding:0 18px;background:var(--accent);color:var(--accent-ink);font:600 15px var(--ui)}
 p{font:15px/1.5 var(--ui);color:var(--dim);margin:4px 0}.problem{background:var(--pending-bg);color:var(--pending-ink);padding:8px 14px;border-radius:var(--radius-s)}
</style>
