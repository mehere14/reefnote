<script lang="ts">
 import ExpandableEditor from '$lib/components/ExpandableEditor.svelte';
 import { tick } from 'svelte';
 import Markdown from './Markdown.svelte';
 export let value='';
 export let id: string | undefined=undefined;
 export let label='Text';
 export let onInput:(text:string)=>void=()=>{};
 export let onKeyDown:(event:KeyboardEvent)=>void=()=>{};
 export let onBlur:(text:string)=>void=()=>{};
 export let compact=false;
 export let placeholder='';
 let className='';
 export {className as class};
 let editing=false, input:HTMLTextAreaElement, preview:HTMLDivElement;
 let emptyPreview=false;
 let editorHeight:number|undefined;
 $: showingPreview=!editing&&(!compact||!!value.trim()||emptyPreview);
 export async function focus(){await edit();}
 async function edit(){
  if(!showingPreview){await tick();input?.focus();return;}
  editorHeight=preview?.getBoundingClientRect().height;
  editing=true;
  await tick();
  input?.focus();
 }
 function showPreview(){input?.blur();emptyPreview=true;editing=false;}
 // Clicking rendered text opens the editor, except when the click is on a link inside it.
 function previewClick(e:MouseEvent){if(!(e.target as HTMLElement).closest('a'))void edit();}
 function handleBlur(e:FocusEvent){
  const next=(e.currentTarget as HTMLTextAreaElement).value;
  onBlur(next);
  if(compact&&next.trim())editing=false;
 }
</script>
<ExpandableEditor {label} {showingPreview} onEdit={edit} onPreview={showPreview}>
 <svelte:fragment slot="label"><slot name="label"><span>{label}</span></slot></svelte:fragment>
 <svelte:fragment slot="actions"><slot name="actions" /></svelte:fragment>
<div class="markdown-field" class:compact>
 {#if !showingPreview}
  <textarea {...$$restProps} {id} {placeholder} class={'ta '+className} style:height={editorHeight===undefined?undefined:`${editorHeight}px`} aria-label={label} bind:this={input} bind:value on:input={(e)=>onInput(e.currentTarget.value)} on:blur={handleBlur} on:keydown={onKeyDown}></textarea>
 {:else}
  <div class="markdown-field-preview-wrap">
   <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions (the Edit button is the keyboard path; click-to-edit is a pointer shortcut) -->
   <div {id} bind:this={preview} class="markdown-field-preview" class:filled={!!value} role="region" aria-label={label} title={value?'Click to edit':undefined} on:click={previewClick}>
    {#if value}<Markdown text={value}/>{:else}<button type="button" class="plain add-text" on:click|stopPropagation={edit}>Add text…</button>{/if}
   </div>
  </div>
 {/if}
</div>
</ExpandableEditor>
<style>
 .markdown-field.compact .ta{min-height:74px;padding:6px 8px;border:1px solid var(--line);border-radius:var(--radius-s);background:var(--soft)}
 .markdown-field.compact .ta:focus{outline:0;border-color:var(--accent);background:var(--paper)}
</style>
