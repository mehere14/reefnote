<script lang="ts">
 import {panelMotion} from '$lib/panel-motion';
 import { tick } from 'svelte';
 import { api } from '$lib/api';
 import ExpandableEditor from './ExpandableEditor.svelte';
 import CardLinkOptions from './CardLinkOptions.svelte';
 import ChatAttachments from './ChatAttachments.svelte';

 export let novelId:string;
 export let text='';
 export let files:Array<{name:string;data:string;mime?:string}>=[];
 export let references:Array<{id:string;title:string;type:string}>=[];
 export let placeholder='Write a message…';
 export let running=false;
 export let suggesting=false;
 export let contextLabel='Story context';
 export let onSend:()=>void;
 export let onStop:()=>void;
 export let onError:(message:string)=>void;
 let expanded=false, pickerOpen=false, toolsOpen=false, loading=false, attachmentsLoading=false, keyboardSelection=false;
 let cards:Array<{id:string;title:string;type:string}>=[], query='', choice='';
 let textarea:HTMLTextAreaElement, select:HTMLSelectElement;
 let mentionStart=-1, insertAt=0;
 $: available=cards.filter(card=>!references.some(ref=>ref.id===card.id)&&card.title.toLocaleLowerCase().includes(query.toLocaleLowerCase()));

 async function openPicker(fromMention=false){
  insertAt=textarea?.selectionStart??text.length;
  mentionStart=fromMention?insertAt-1:-1;
  pickerOpen=true;toolsOpen=false;query='';choice='';loading=true;keyboardSelection=false;
  try{cards=await api(`/novels/${novelId}/cards`);}
  catch(e){onError((e as Error).message);}
  finally{loading=false;}
  await tick();
  if(pickerOpen)select?.focus();
 }
 async function choose(){
  const card=cards.find(card=>card.id===choice);
  if(!card)return;
  if(references.length>=20){onError('Use up to 20 context cards per message.');return;}
  references=[...references,card];
  const start=mentionStart>=0?mentionStart:insertAt;
  text=text.slice(0,start)+`@${card.title} `+text.slice(insertAt);
  pickerOpen=false;
  await tick();textarea.focus();textarea.setSelectionRange(start+card.title.length+2,start+card.title.length+2);
 }
 function input(event:Event){
  const field=event.currentTarget as HTMLTextAreaElement;
  text=field.value;
  if((event as InputEvent).data==='@'&&(field.selectionStart===1||/\s/.test(text[field.selectionStart-2])))void openPicker(true);
 }
 function outside(event:PointerEvent){
  const target=event.target as HTMLElement;
  if(!target.closest('.cowriter-composer')){pickerOpen=false;toolsOpen=false;}
 }
 function keydown(event:KeyboardEvent){
  if(event.key==='Escape'&&(pickerOpen||toolsOpen)){
   event.preventDefault();event.stopPropagation();pickerOpen=false;toolsOpen=false;textarea?.focus();
  }
 }
</script>

<svelte:window on:pointerdown={outside} on:keydown={keydown}/>
<section class="cowriter-composer" aria-label="Co-writer composer">
 <div class="compose-surface">
  {#if references.length}
   <div class="reference-chips" aria-label="Cards for next message">
    {#each references as card (card.id)}
     <span class="reference-chip"><span title={card.title}>@{card.title}</span><button type="button" aria-label={`Remove ${card.title} from context`} disabled={running||suggesting} on:click={()=>references=references.filter(ref=>ref.id!==card.id)}>×</button></span>
    {/each}
   </div>
  {/if}
  {#if files.length}<ChatAttachments compact showControl={false} disabled={running||suggesting} {onError} bind:loading={attachmentsLoading} bind:files/>{/if}
  <ExpandableEditor label="Message to co-writer" bind:expanded>
   <span slot="label" class="message-label">Message</span>
   <textarea bind:this={textarea} aria-label="Message to co-writer" {placeholder} value={text} rows="3" on:input={input}
    on:keydown={(event)=>{if(event.key==='Enter'&&!event.shiftKey&&!expanded&&!event.isComposing&&!pickerOpen){event.preventDefault();if(!attachmentsLoading)onSend();}}}></textarea>
   {#if pickerOpen}
    <div transition:panelMotion class="card-picker" role="region" aria-label="Add card context">
     <div class="popover-heading"><strong>Add card context</strong><button type="button" class="plain" aria-label="Close card picker" on:click={()=>{pickerOpen=false;textarea.focus();}}>×</button></div>
     <input aria-label="Search context cards" placeholder="Find a card…" bind:value={query} on:input={()=>choice=''}/>
     <select bind:this={select} aria-label="Choose a context card" size="8" bind:value={choice} on:pointerdown={()=>keyboardSelection=false} on:change={()=>{if(!keyboardSelection)void choose();}} on:keydown={(event)=>{if(event.key==='Enter'){event.preventDefault();void choose();}else if(['ArrowDown','ArrowUp','Home','End','PageDown','PageUp'].includes(event.key)||event.key.length===1)keyboardSelection=true;}} disabled={loading}>
      <option value="" disabled>{loading?'Loading cards…':'Choose a card'}</option>
      <CardLinkOptions cards={available}/>
     </select>
     {#if !loading&&!available.length}<p class="note">{query?'No matching cards.':'All cards have been added.'}</p>{/if}
     <div class="picker-footer"><small>Selected cards are included with your next message.</small><button type="button" class="chip" disabled={!choice||loading} on:click={choose}>Add card</button></div>
    </div>
   {/if}
  </ExpandableEditor>
  <div class="compose-toolbar">
   <div class="compose-actions">
    <button type="button" class="compose-action" aria-label="Add card context" aria-expanded={pickerOpen} disabled={running||suggesting} on:click={()=>pickerOpen?pickerOpen=false:openPicker()}><span class="at-icon" aria-hidden="true">@</span><span>Cards</span></button>
    <ChatAttachments compact showFiles={false} disabled={running||suggesting} {onError} bind:loading={attachmentsLoading} bind:files/>
    <button type="button" class="compose-action" class:active={toolsOpen} aria-label="Context and tools" aria-expanded={toolsOpen} title={contextLabel} on:click={()=>{toolsOpen=!toolsOpen;pickerOpen=false;}}>
     <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="3" fill="var(--paper)"/><circle cx="15" cy="17" r="3" fill="var(--paper)"/></svg><span>Tools</span>
    </button>
   </div>
   <div class="send-actions">
    {#if running}<button type="button" class="compose-action" on:click={onStop}>Stop</button>{/if}
    <button type="button" class="btn send-button" disabled={running||suggesting||attachmentsLoading||(!text.trim()&&!files.length&&!references.length)} on:click={onSend}>{running?'Writing…':'Send'}<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m5 12 7-7 7 7M12 5v15"/></svg></button>
   </div>
  </div>
 </div>
 {#if toolsOpen}
  <div transition:panelMotion class="composer-tools" role="region" aria-label="Context and tools">
   <div class="popover-heading"><strong>Context & tools</strong><button type="button" class="plain" aria-label="Close context and tools" on:click={()=>toolsOpen=false}>×</button></div>
   <slot name="tools"/>
  </div>
 {/if}
</section>

<style>
 .cowriter-composer{position:relative;flex:none;min-width:0;margin:12px 18px 16px;font-family:var(--ui)}
 .compose-surface{padding:12px;border:1px solid var(--line);border-radius:18px;background:var(--soft);box-shadow:var(--shadow);transition:border-color .15s,box-shadow .15s}
 .compose-surface:focus-within{border-color:var(--accent);box-shadow:0 0 0 2px var(--accent-soft)}
 .message-label{color:var(--dim);font-size:11px;font-weight:500;margin-right:auto}
 .compose-surface :global(.editor-tools){gap:6px;margin-bottom:4px}
 .compose-surface :global(.editor-tools .chip){border:0;background:transparent;font-size:11px;color:var(--dim)}
 textarea{display:block;width:100%;min-height:70px;max-height:180px;resize:vertical;margin:0;padding:8px 2px;border:0;border-radius:0;background:transparent;color:var(--ink);font:16px/1.55 var(--ui);box-shadow:none}
 textarea:focus{outline:0}
 textarea::placeholder{color:var(--dim);opacity:.8}
 .compose-toolbar,.compose-actions,.send-actions{display:flex;align-items:center;gap:4px;min-width:0}
 .compose-toolbar{justify-content:space-between;gap:8px;margin-top:8px;padding-top:9px;border-top:1px solid var(--line)}
 .compose-actions{flex-wrap:wrap;flex:1}
 .compose-action{display:inline-flex;align-items:center;justify-content:center;gap:5px;border:0;border-radius:8px;padding:7px;color:var(--dim);background:transparent;font:500 12px/1.25 var(--ui);min-height:34px;white-space:nowrap}
 .compose-action:hover,.compose-action.active{background:var(--accent-soft);color:var(--accent)}
 .at-icon{font-size:19px;line-height:16px}
 .send-actions{flex:none;align-self:flex-end}
 .send-button{display:flex;align-items:center;gap:6px;padding:9px 12px;border-radius:10px;font-size:13px;min-height:36px}
 .reference-chips{display:flex;flex-wrap:wrap;gap:5px;margin-bottom:8px;max-height:90px;overflow:auto}
 .reference-chip{display:inline-flex;align-items:center;gap:5px;min-width:0;max-width:100%;border:1px solid var(--rule);border-radius:8px;padding:3px 5px 3px 8px;background:var(--accent-soft);color:var(--accent);font-size:12px}
 .reference-chip>span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
 .reference-chip button{border:0;background:transparent;color:inherit;font-size:17px;line-height:1;padding:3px}
 .composer-tools,.card-picker{position:absolute;z-index:95;bottom:calc(100% + 8px);left:0;right:0;max-height:min(480px,55dvh);overflow:auto;padding:16px;border:1px solid var(--line);border-radius:14px;background:var(--paper);box-shadow:var(--shadow-lg);color:var(--ink);font:13px/1.5 var(--ui)}
 .popover-heading{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:12px}
 .popover-heading strong{font-size:14px}
 .popover-heading button{padding:2px 8px;font-size:23px;line-height:1}
 .card-picker input{width:100%;margin-bottom:8px}
 .card-picker select{width:100%;max-height:260px;font-size:14px;background:var(--soft)}
 .card-picker small{display:block;margin-top:8px;color:var(--dim);font-size:11px}
 .picker-footer{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:8px}.picker-footer small{margin:0}.picker-footer button{flex:none;font-size:12px}
 :global(.editor-panel.expanded) .card-picker{bottom:16px;left:16px;right:16px;max-height:70%}
 .composer-tools :global(.card-suggestion-controls){margin:0 0 12px;padding:0 0 14px;border:0;border-bottom:1px solid var(--line);border-radius:0;background:transparent}
 .composer-tools :global(.chat-context-options>summary){padding:0;font-size:13px}
 .composer-tools :global(.chat-context),.composer-tools :global(.style-context){padding:10px 0}
 .composer-tools :global(.style-context h4){margin:8px 0}
 .composer-tools :global(.chat-context-options[open]){max-height:none;overflow:visible}
 .composer-tools :global(.chat-context label){align-items:flex-start}
 .composer-tools :global(.context-used),.composer-tools :global(.style-used){padding:8px 0;border-top:1px solid var(--line)}
 @media(max-width:600px){.cowriter-composer{margin:8px 12px 12px}.compose-surface{padding:10px}.compose-action{padding:7px 5px}.send-button{padding:9px 10px}.composer-tools,.card-picker{padding:14px}.compose-toolbar{gap:4px}}
</style>
