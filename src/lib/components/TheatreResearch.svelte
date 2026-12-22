<script lang="ts">
 import {onMount} from 'svelte';
 import {api} from '$lib/api';
 import type {Card,Proposal} from '$lib/theatre';
 import ChatAttachments from './ChatAttachments.svelte';
 import ResearchFinding from './ResearchFinding.svelte';
 import ResearchAnswer from './ResearchAnswer.svelte';
 import ResearchQuestion from './ResearchQuestion.svelte';
 export let novel:string;
 export let cards:Card[];
 export let openCard:(id:string)=>void;
 export let onprepared:(suggestions:Proposal[])=>void;
 let research:any=null,loaded=false,busy=false,loading=false,error='';
 let files:{name:string;data:string;mime?:string}[]=[],pasted='',from='',question='',web=false,invented=false,selected:string[]=[],destination='',access:{web:boolean;tool:string|null}={web:false,tool:null};
 const path='/novels/'+novel+'/research';
 $: working=!!research&&['queued','running'].includes(research.status);
 $: conflicts=research?research.facts.filter((f:any)=>f.matches.some((m:any)=>m.relation==='conflicts'&&!m.exception)).length:0;
 $: places=cards.filter(c=>!['style','plot','outline','arc','chapter','scene','beat'].includes(c.type));
 const phases:Record<string,string>={transcribing:'Reading images',reading:'Reading your material',merging:'Removing repeated facts',comparing:'Comparing with your cards',searching:'Searching for sources',answering:'Answering your question'};
 const names:Record<string,string>={evidence:'Evidence',extrapolation:'Extrapolation',fiction:'Fictional assumption',canon:'Established in your book'};
 const groups=[['evidence','Evidence'],['extrapolation','Extrapolation'],['fiction','Fictional assumptions']];
 /** A finding, or the card passage a statement cites. */
 const fact=(ref:string)=>{
  const canon=research.canon.find((c:any)=>c.ref===ref);
  return canon?{quotes:[{quote:canon.quote,title:canon.title,form:canon.exception?'your card, kept on purpose':'your card'}]}:research.facts.find((f:any)=>f.ref===ref);
 };
 async function send(action?:string,extra:object={}){
  if(busy)return false;
  busy=true;error='';
  try{
   const result=await api(path,action?'POST':'GET',action&&{branch:'main',action,...(action==='start'?{}:{id:research.id,rev:research.rev}),...extra});
   research=result.research;if(result.access)access=result.access;loaded=true;
   if(result.suggestions){selected=[];onprepared(result.suggestions)}
   return true;
  }catch(e){error=(e as Error).message;return false}
  finally{busy=false}
 }
 const asking=()=>question.trim()?{question,web:web&&access.web}:{};
 async function askAgain(){if(await send('ask',asking())){question='';web=false;selected=[]}}
 async function start(){
  if(await send('start',{files:files.map(({name,data})=>({name,data})),pasted:pasted.trim()?[{name:from,text:pasted}]:[],invented,...asking()})){files=[];pasted=from=question=destination='';selected=[];web=invented=false}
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
 {#if files.length||pasted.trim()}<label class="check"><input type="checkbox" bind:checked={invented}/>These are my own ideas or invented notes, not evidence</label>{/if}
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
 {#each [...research.answers].reverse() as answer}<ResearchAnswer {answer} {fact} {names} bind:selected/>{/each}
 <details><summary>Ask this material a question</summary>
 <ResearchQuestion bind:question bind:web {access} label="Question"/>
 <button disabled={busy||!question.trim()} on:click={askAgain}>Answer from sources</button></details>
 {#each research.subjects as subject}
 <section>
 <h3>{subject.name} <small>{subject.type}</small></h3>
 {#if subject.card}<button on:click={()=>openCard(subject.card.id)}>Open {subject.card.title}</button>
 {:else if subject.maybe}<p><small>No {subject.type} card yet. {subject.maybe.title} is also the name of a {subject.maybe.type}.</small></p>
 {:else}<p><small>No card yet</small></p>{/if}
 {#each groups as [basis,title]}{#if subject.facts.some((r:string)=>fact(r).basis===basis)}
 <h4>{title}</h4>
 {#each subject.facts.map(fact).filter((f:any)=>f.basis===basis) as f (f.ref)}<ResearchFinding finding={f} {busy} {openCard} bind:selected
  onclassify={basis=>send('classify',{finding:f.ref,basis})} onexcept={(canon,reason)=>send('except',{finding:f.ref,canon,reason})}/>{/each}
 {/if}{/each}
 </section>
 {:else}<p>No usable findings in this material.</p>{/each}
 {#if research.facts.length}<section class="apply">
 <label>Add selected findings to<select bind:value={destination}><option value="">The matching card, or a new one</option>{#each places as c}<option value={c.id}>{c.title} · {c.type}</option>{/each}</select></label>
 <button class="primary" disabled={busy||!selected.length} on:click={()=>send('prepare',{items:selected,...(destination?{card:destination}:{})})}>Prepare {selected.length} for review</button>
 <p><small>You review the exact change next. Scenes are never changed from here.</small></p></section>{/if}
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
 b{color:var(--copper)}h3{font:600 15px/1.4 inherit;margin:20px 0 6px}h4{font:600 13px/1.4 var(--ui);color:var(--dim);margin:16px 0 4px}
 label{display:block;margin:10px 0}
 .check{display:flex;align-items:center;gap:8px;min-height:44px}.check input{width:19px;height:19px;min-height:0;flex:none;margin:0}
 textarea,select,input:not([type=checkbox]){display:block;box-sizing:border-box;width:100%;margin-top:5px;font:inherit;font-size:16px;color:inherit;background:var(--soft);border:1px solid var(--line);border-radius:10px;padding:10px 12px;min-height:44px}
 button{font:inherit;line-height:1.4;color:inherit;background:var(--soft);border:1px solid var(--line);border-radius:10px;padding:10px 14px;min-height:44px;cursor:pointer;margin:6px 0}
 .primary{background:var(--ink);color:var(--paper)}
 button:disabled{opacity:.65;cursor:default}
 summary{cursor:pointer;padding:9px 0;font-size:14px;color:var(--dim)}
 small{color:var(--dim)}p{margin:6px 0}
 [role=alert]{color:var(--danger)}
</style>
