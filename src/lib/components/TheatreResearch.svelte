<script lang="ts">
 import {onMount} from 'svelte';
 import {api} from '$lib/api';
 import ChatAttachments from './ChatAttachments.svelte';
 import ResearchFinding from './ResearchFinding.svelte';
 import ResearchAnswer from './ResearchAnswer.svelte';
 import ResearchQuestion from './ResearchQuestion.svelte';
 export let novel:string;
 export let openCard:(id:string)=>void;
 let research:any=null,loaded=false,busy=false,loading=false,error='';
 let files:{name:string;data:string;mime?:string}[]=[],pasted='',from='',question='',web=false,access:{web:boolean;tool:string|null}={web:false,tool:null};
 const path='/novels/'+novel+'/research';
 $: working=!!research&&['queued','running'].includes(research.status);
 $: conflicts=research?research.facts.filter((f:any)=>f.matches.some((m:any)=>m.relation==='conflicts')).length:0;
 const phases:Record<string,string>={transcribing:'Reading images',reading:'Reading your material',merging:'Removing repeated facts',comparing:'Comparing with your cards',searching:'Searching for sources',answering:'Answering your question'};
 const fact=(ref:string)=>research.facts.find((f:any)=>f.ref===ref);
 async function send(action?:string,extra:object={}){
  if(busy)return false;
  busy=true;error='';
  try{
   const result=await api(path,action?'POST':'GET',action&&{branch:'main',action,...(action==='start'?{}:{id:research.id,rev:research.rev}),...extra});
   research=result.research;if(result.access)access=result.access;loaded=true;
   return true;
  }catch(e){error=(e as Error).message;return false}
  finally{busy=false}
 }
 const asking=()=>question.trim()?{question,web:web&&access.web}:{};
 async function askAgain(){if(await send('ask',asking())){question='';web=false}}
 async function start(){
  if(await send('start',{files:files.map(({name,data})=>({name,data})),pasted:pasted.trim()?[{name:from,text:pasted}]:[],...asking()})){files=[];pasted=from=question='';web=false}
 }
 onMount(()=>{
  void send();
  const timer=setInterval(async()=>{
   if(!working||busy)return;
   const old=research;
   try{const next=await api(path);if(research===old)research=next.research}catch{ /* Retry on the next poll. */ }
  },1500);
  return ()=>clearInterval(timer);
 });
</script>
{#if loaded||error}
<section class="research">
 {#if error}<p role="alert">{error}</p>{/if}
 {#if !research}
 {#if loaded}<details><summary>Bring in research</summary>
 <p>Attach notes or paste a dossier. The Co-writer lists what each source says about each subject, with the exact words, and compares it with your cards. This can take several model requests. No card changes.</p>
 <ChatAttachments bind:files bind:loading disabled={busy} onError={message=>error=message}/>
 <label>Paste a dossier<textarea rows="5" bind:value={pasted}></textarea></label>
 {#if pasted.trim()}<label>Where is it from?<input bind:value={from} placeholder="Harbour museum letter, 1911"/></label>{/if}
 <ResearchQuestion bind:question bind:web {access} label="Question to answer, if you have one"/>
 <button class="primary" disabled={busy||loading||(!files.length&&!pasted.trim()&&!(question.trim()&&web&&access.web))} on:click={start}>{files.length||pasted.trim()||!web?'Read this material':'Look this up'}</button>
 </details>
 {:else}<button on:click={()=>send()}>Try again</button>{/if}
 {:else}
 <b>✦　Research</b>
 <p><small>{research.sources.map((s:any)=>s.title+' · '+s.form).join(' / ')||research.question||''}</small></p>
 {#if research.sources.some((s:any)=>s.form==='text read from an image')}<p><small>The Co-writer transcribed the images. Check those quotations against the originals.</small></p>{/if}
 {#if working}<p role="status">{phases[research.phase]||'Starting'}{research.total?' · '+research.done+' of '+research.total:''}… You can keep writing.</p>
 <button disabled={busy} on:click={()=>send('pause')}>Pause</button>
 {:else if ['paused','failed'].includes(research.status)}
 <p role="status">{research.status==='paused'?'Paused':research.error}</p><button disabled={busy} on:click={()=>send('resume')}>{research.status==='paused'?'Resume':'Retry'}</button>
 {:else}
 <p>{research.facts.length} {research.facts.length===1?'finding':'findings'} about {research.subjects.length} {research.subjects.length===1?'subject':'subjects'}{conflicts?' · '+conflicts+' in conflict with your cards':''}</p>
 {#each [...research.answers].reverse() as answer}<ResearchAnswer {answer} {fact}/>{/each}
 <details><summary>Ask this material a question</summary>
 <ResearchQuestion bind:question bind:web {access} label="Question"/>
 <button disabled={busy||!question.trim()} on:click={askAgain}>Answer from sources</button></details>
 {#each research.subjects as subject}
 <section>
 <h3>{subject.name} <small>{subject.type}</small></h3>
 {#if subject.card}<button on:click={()=>openCard(subject.card.id)}>Open {subject.card.title}</button>
 {:else if subject.maybe}<p><small>No {subject.type} card yet. {subject.maybe.title} is also the name of a {subject.maybe.type}.</small></p>
 {:else}<p><small>No card yet</small></p>{/if}
 {#each subject.facts.map(fact) as f (f.ref)}<ResearchFinding finding={f} {openCard}/>{/each}
 </section>
 {:else}<p>No usable findings in this material.</p>{/each}
 {#if research.unverified.length}<h3>Set aside without a matching quotation</h3><ul>{#each research.unverified as item}<li>{item}</li>{/each}</ul>{/if}
 {/if}
 <button disabled={busy} on:click={()=>send('close')}>Close research</button>
 <p><small>Closing forgets the imported text. Your cards stay as they are.</small></p>
 {/if}
</section>
{/if}
<style>
 .research{border-top:1px solid var(--line);margin-top:20px;padding:12px 0;overflow-wrap:anywhere}
 .research section{border-top:1px solid var(--line);padding:12px 0}
 b{color:var(--copper)}h3{font:600 15px/1.4 inherit;margin:20px 0 6px}
 label{display:block;margin:10px 0}
 textarea,input{display:block;box-sizing:border-box;width:100%;margin-top:5px;font:inherit;font-size:16px;color:inherit;background:var(--soft);border:1px solid var(--line);border-radius:10px;padding:10px 12px;min-height:44px}
 button{font:inherit;line-height:1.4;color:inherit;background:var(--soft);border:1px solid var(--line);border-radius:10px;padding:10px 14px;min-height:44px;cursor:pointer;margin:6px 0}
 .primary{background:var(--ink);color:var(--paper)}
 button:disabled{opacity:.65;cursor:default}
 summary{cursor:pointer;padding:9px 0;font-size:14px;color:var(--dim)}
 small{color:var(--dim)}p{margin:6px 0}
 [role=alert]{color:var(--danger)}
</style>
