<script lang="ts">
 import {contextBudget,isNeon,neonBudget,modelWindow} from '$lib/model-context';
 import Appearance from '$lib/components/Appearance.svelte';
 import ExpandableEditor from '$lib/components/ExpandableEditor.svelte';
 import {onMount} from 'svelte';
 import {page} from '$app/stores';
 import StyleLibrary from '$lib/components/StyleLibrary.svelte';
 import {api} from '$lib/api';
 import {placeOrder,toolLabel,toolOf,type ToolUse} from '$lib/tools';
 type RequestLogEntry = {
  id: string;
  started_at: number;
  provider: string;
  model: string;
  tokens_in: number | null;
  tokens_out: number | null;
  input_cost_usd: number | null;
  output_cost_usd: number | null;
  latency_ms: number;
  status: string;
  tool: string | null;
 };
 let settings:any={},models:any[]=[],requestLog:RequestLogEntry[]=[];
 let uses:ToolUse[]=[],days=30,unused=false;
 $: shown=uses.filter(u=>unused||u.uses||u.calls);
 $: toolGroups=[...new Set(shown.map(u=>toolOf(u.tool).place))].sort((a,b)=>placeOrder.indexOf(a)-placeOrder.indexOf(b)).map(place=>({place,rows:shown.filter(u=>toolOf(u.tool).place===place).sort((a,b)=>b.uses-a.uses||b.calls-a.calls||a.tool.localeCompare(b.tool))}));
 async function loadUses(){await safely(async()=>{uses=await api('/settings/tools?days='+days);});}
 const usd = new Intl.NumberFormat('en-US', {style:'currency', currency:'USD', maximumFractionDigits:6});
 function displayCost(cost: number | null) {
  return cost == null ? '—' : cost > 0 && cost < 0.000001 ? '<$0.000001' : usd.format(cost);
 }
 let inlineOptions=3,inlineBreak=true,inlineModel='main';
 let provider='anthropic',apiKey='',baseUrl='',modelWrite='',modelStruct='',budget=32000,styleBudget=2000,tempWrite=.9,tempStruct=0,testStatus='';
 let prompts:Array<{id:string;defaultValue:string;value:string;modified:boolean}>=[],selectedPrompt='preamble',promptDraft='',promptBusy=false;
 $: currentPrompt=prompts.find(p=>p.id===selectedPrompt);
 const promptLabel=(id:string)=>id.startsWith('flow.')?'Writing action · '+id.slice(5).replaceAll('_',' '):({preamble:'Shared writing instructions',conversation:'Conversation without card context',structure:'Card structuring',digest:'Continuity summaries',json:'JSON response instructions',connection:'Connection test'} as Record<string,string>)[id]||id;
 function selectPrompt(){promptDraft=prompts.find(p=>p.id===selectedPrompt)?.value||'';}
 async function loadPrompts(){prompts=await api('/settings/prompts');selectPrompt();}
 async function saveSelectedPrompt(reset=false){promptBusy=true;await safely(async()=>{prompts=await api('/settings/prompts','PUT',{id:selectedPrompt,value:reset?null:promptDraft});selectPrompt();notice=reset?'Prompt reset to default':'Prompt saved';});promptBusy=false;}
 async function resetAllPrompts(){promptBusy=true;await safely(async()=>{prompts=await api('/settings/prompts','DELETE');selectPrompt();notice='All prompts reset to defaults';});promptBusy=false;}
 let loading=true,busy=false,error='',notice='';
 $: requestedReturn=$page.url.searchParams.get('returnTo')||'/';
 $: returnTo=/^\/n\/[^?#]+(?:\?[^#]*)?$/.test(requestedReturn)?requestedReturn:'/';
 async function safely(fn:()=>Promise<any>){error='';notice='';try{return await fn();}catch(e:any){error=e.message;}}
 onMount(()=>{void load();});
 async function load(){await safely(async()=>{settings=await api('/settings');provider=settings.provider||'anthropic';baseUrl=settings.baseUrl||'';modelWrite=settings.modelWrite||'';modelStruct=settings.modelStruct||'';budget=settings.budget||(isNeon(modelWrite)?neonBudget:32000);styleBudget=settings.styleBudget||2000;inlineOptions=settings.inlineOptions??3;inlineBreak=settings.inlineBreak??true;inlineModel=settings.inlineModel??'main';tempWrite=settings.temps?.write??.9;tempStruct=settings.temps?.struct??0;await Promise.all([loadModels(),loadRequestLog(),loadUses(),loadPrompts()]);});loading=false;}
 async function loadRequestLog(){await safely(async()=>{requestLog=await api('/settings/requests');});}
 async function loadModels(){try{const value=await api(`/settings/models?provider=${provider}&baseUrl=${encodeURIComponent(baseUrl)}`);models=Array.isArray(value)?value:value.models||[];}catch{models=[];}}
 const settingsBody=()=>({provider,...(apiKey?{apiKey}:{}),...(baseUrl?{baseUrl}:{}),modelWrite,modelStruct,budget:Number(budget),styleBudget:Number(styleBudget),inlineOptions,inlineBreak,inlineModel,temps:{write:Number(tempWrite),struct:Number(tempStruct)}});
 async function saveSettings(){busy=true;await safely(async()=>{settings=await api('/settings','PUT',settingsBody());apiKey='';notice='Settings saved';});busy=false;}
 async function testConnection(){busy=true;testStatus='Testing…';try{const result=await api('/settings/test','POST',settingsBody());testStatus=result.ok?'Connected. Both models respond.':result.write?.msg||result.struct?.msg||result.error||'Connection failed';}catch(e:any){testStatus=e.message;}finally{await loadRequestLog();busy=false;}}
</script>
<svelte:head><title>Settings · Reefnote</title></svelte:head>
<main class="settings-page"><div class="settings-content"><a class="settings-back" href={returnTo}>← Back to Reefnote</a>
{#if error}<p role="alert" class="settings-message danger">{error}</p>{/if}
{#if notice}<p role="status" class="settings-message">{notice}</p>{/if}
<section class="settings-panel"><h1>Settings</h1><Appearance /></section>
{#if loading}<p role="status">Loading settings…</p>{:else}<section class="settings-panel dlg"><h2>AI co-writer</h2><label for="provider">Provider</label><select id="provider" bind:value={provider} on:change={loadModels}>{#each [['anthropic','Anthropic'],['openai','OpenAI'],['google','Google Gemini'],['openrouter','OpenRouter'],['ollama','Ollama (local)'],['openai_compatible','OpenAI-compatible']] as [value,label]}<option {value}>{label}</option>{/each}</select>{#if provider!=='ollama'}<label for="key">API key {settings.hasKey?'(saved; leave blank to keep)':''}</label><input id="key" type="password" autocomplete="new-password" bind:value={apiKey}/>{:else}<p class="help">No key needed for a local Ollama server.</p>{/if}{#if ['ollama','openai_compatible','openrouter'].includes(provider)}<label for="baseurl">Base URL</label><input id="baseurl" bind:value={baseUrl} placeholder={provider==='ollama'?'http://localhost:11434':''} on:blur={loadModels}/>{/if}<div class="two"><div><label for="writing">Writing model</label><input id="writing" list="models" bind:value={modelWrite} placeholder="Enter or choose a model"/></div><div><label for="structuring">Structuring model</label><input id="structuring" list="models" bind:value={modelStruct} placeholder="Enter or choose a model"/></div></div><datalist id="models">{#each models as m}<option value={m.id||m}></option>{/each}</datalist><p class="help">Writing model drafts prose and ideas. Structuring model turns responses into card suggestions; a smaller, cheaper model is fine.</p><details><summary>Inline suggestions</summary><label for="inline-options">Number of options</label><input id="inline-options" type="number" min="2" max="5" bind:value={inlineOptions}/><label><input type="checkbox" bind:checked={inlineBreak}/> Include a break from a group when the field has a group norm</label><label for="inline-model">Model</label><select id="inline-model" bind:value={inlineModel}><option value="main">Main model</option><option value="struct">Structuring model</option></select></details><details><summary>Advanced</summary><label for="budget">Context budget (tokens)</label><input id="budget" type="number" min="1000" bind:value={budget}/>
 {#if isNeon(modelWrite)}
  <p class="help">Gemini Neon shares {modelWindow(modelWrite).toLocaleString('en-US')} tokens between input and output. Reefnote can use up to {contextBudget({modelWrite,budget:Number(budget)}).toLocaleString('en-US')} estimated input tokens. Longer prompts can cost more and take longer.</p>
  {#if budget!==neonBudget}<button type="button" on:click={()=>budget=neonBudget}>Use recommended {neonBudget.toLocaleString('en-US')} tokens</button>{/if}
 {/if}<label for="style-budget">Style allocation (tokens, soft limit)</label><input id="style-budget" type="number" min="100" max="20000" bind:value={styleBudget}/><p class="help">Samples are shortened first. Required rules and notes must fit within the total context budget.</p><div class="two"><div><label for="tempwrite">Writing temperature</label><input id="tempwrite" type="number" min="0" max="2" step="0.1" bind:value={tempWrite}/></div><div><label for="tempstruct">Structuring temperature</label><input id="tempstruct" type="number" min="0" max="2" step="0.1" bind:value={tempStruct}/></div></div></details><p class="help" aria-live="polite">{testStatus}</p><div class="foot"><button class="btn ghost" disabled={busy} on:click={testConnection}>Test connection</button><a class="btn ghost" href={returnTo}>Cancel</a><button class="btn" disabled={busy} on:click={saveSettings}>Save settings</button></div></section><section class="settings-panel dlg prompt-editor"><h2>AI prompts</h2><p class="help">Edit the instructions used by the AI. Saved prompts apply to future requests and remain saved when Reefnote restarts. Card selection, conversation history, and other request context are managed by Reefnote.</p><label for="prompt-select">Prompt</label><select id="prompt-select" bind:value={selectedPrompt} on:change={selectPrompt} disabled={promptBusy}>{#each prompts as prompt}<option value={prompt.id}>{promptLabel(prompt.id)}{prompt.modified?' · Modified':''}</option>{/each}</select><ExpandableEditor label="Instructions" disabled={promptBusy}><label slot="label" class="editor-label" for="prompt-text">Instructions {currentPrompt?.modified?'(modified)':'(default)'}</label><textarea id="prompt-text" class="prompt-text" bind:value={promptDraft} disabled={promptBusy} spellcheck="false"></textarea></ExpandableEditor><details><summary>View default instructions</summary><pre>{currentPrompt?.defaultValue}</pre></details><div class="foot"><button class="btn ghost" disabled={promptBusy} on:click={resetAllPrompts}>Reset all prompts</button><button class="btn ghost" disabled={promptBusy} on:click={()=>saveSelectedPrompt(true)}>Reset this prompt</button><button class="btn" disabled={promptBusy||!promptDraft.trim()||promptDraft===currentPrompt?.value} on:click={()=>saveSelectedPrompt()}>Save prompt</button></div></section><section class="settings-panel dlg"><StyleLibrary manager={true}/></section>
<section class="settings-panel dlg request-log">
 <h2>Tool use</h2>
 <p class="help">How often each tool is used in all your books, and what its AI calls cost. Counting started when this was added. Tools marked “no AI” are done by plain code and cost nothing. Only the tool and the time are recorded, never your words.</p>
 <div class="tool-filter"><label for="tool-days">Show</label><select id="tool-days" bind:value={days} on:change={loadUses}><option value={7}>Last 7 days</option><option value={30}>Last 30 days</option><option value={0}>All time</option></select><label><input type="checkbox" bind:checked={unused}/> Include tools never used</label></div>
 <div class="request-log-scroll">
  <table aria-label="Tool use">
   <thead><tr><th>Tool</th><th>Uses</th><th>AI calls</th><th>Failed calls</th><th>Cost</th><th>Last used</th></tr></thead>
   {#each toolGroups as group (group.place)}<tbody>
    <tr class="tool-place"><th colspan="6" scope="rowgroup">{group.place}</th></tr>
    {#each group.rows as u (u.tool)}{@const t=toolOf(u.tool)}<tr><td>{t.name}</td><td>{u.uses}</td><td>{t.ai?u.calls:'no AI'}</td><td>{u.failed||'—'}</td><td>{t.ai?displayCost(u.cost):'—'}{#if u.unpriced&&u.cost!=null}<br/><small>{u.unpriced} without a price</small>{/if}</td><td>{u.last?new Date(u.last).toLocaleString():'—'}</td></tr>{/each}
   </tbody>{:else}<tbody><tr><td colspan="6">Nothing used in this time.</td></tr></tbody>{/each}
  </table>
 </div>
</section>
<section class="settings-panel dlg request-log">
 <h2>Request Log</h2>
 <p class="help">Latest 200 requests. Gemini cost estimates use standard paid rates in USD and account for cached input and thinking tokens. Google Search is priced for its words only, not Google’s own fee for each search. A dash means the value is unavailable.</p>
 <button class="btn ghost" on:click={loadRequestLog}>Refresh log</button>
 <div class="request-log-scroll">
  <table>
   <thead><tr><th>Time / model</th><th>Input tokens</th><th>Output tokens</th><th>Input cost</th><th>Output cost</th><th>Total cost</th><th>Latency</th><th>Status</th></tr></thead>
   <tbody>
    {#each requestLog as request (request.id)}
     {@const total = request.input_cost_usd != null && request.output_cost_usd != null
      ? request.input_cost_usd + request.output_cost_usd : null}
     <tr>
      <td>{new Date(request.started_at).toLocaleString()}<br/>{request.provider} · {request.model}{#if request.tool}<br/><b>{toolLabel(request.tool)}</b>{/if}</td>
      <td>{request.tokens_in??'—'}</td>
      <td>{request.tokens_out??'—'}</td>
      <td>{displayCost(request.input_cost_usd)}</td>
      <td>{displayCost(request.output_cost_usd)}</td>
      <td>{displayCost(total)}</td>
      <td>{(request.latency_ms/1000).toFixed(2)}s</td>
      <td>{request.status}</td>
     </tr>
    {:else}
     <tr><td colspan="8">No requests logged yet.</td></tr>
    {/each}
   </tbody>
  </table>
 </div>
</section>{/if}</div></main>
<style>
 .settings-page{height:100dvh;overflow:auto;padding:32px 24px 64px}
 .settings-content{max-width:960px;margin:0 auto}
 .settings-back{display:inline-block;margin-bottom:24px;color:var(--accent);text-decoration:none}
 .settings-panel{background:var(--paper);border:1px solid var(--line);border-radius:10px;padding:28px 32px;margin-bottom:24px}
 h1{font:500 36px var(--serif);margin:0;border-bottom:1.5px solid var(--rule);padding-bottom:12px}
 .settings-message{padding:12px 16px;background:var(--soft);border:1px solid var(--line);border-radius:6px}
 .foot a{text-decoration:none}
 .prompt-editor .prompt-text{min-height:280px;font:14px/1.6 var(--ui);margin-bottom:16px}
 .prompt-editor pre{white-space:pre-wrap;overflow-wrap:anywhere;font:13px/1.6 var(--ui);padding:16px;background:var(--soft);border-radius:6px}
 .request-log{margin-top:0}
 .tool-filter{display:flex;flex-wrap:wrap;gap:8px 16px;align-items:center;margin:12px 0}.tool-filter label{margin:0;display:inline-flex;flex-direction:row;align-items:center;gap:8px;min-height:44px;white-space:nowrap}.tool-filter input{width:20px;height:20px;margin:0;flex:none}.tool-filter select{width:auto;min-height:44px;margin:0}
 .tool-place th{text-align:left;background:var(--soft)}
 .request-log-scroll{max-height:520px}
 @media(max-width:600px){.settings-page{padding:20px 12px 40px}.settings-panel{padding:22px 18px}.settings-panel :global(.two){grid-template-columns:1fr}.settings-panel :global(.foot){flex-wrap:wrap}}
</style>
