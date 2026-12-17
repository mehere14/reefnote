<script context="module" lang="ts">
 let activeClose: ((restoreFocus: boolean) => void) | undefined;
</script>

<script lang="ts">
 import { onDestroy, tick } from 'svelte';
 import Markdown from './Markdown.svelte';

 export let label: string;
 export let disabled = false;
 export let expanded = false;
 export let getText: (() => string) | undefined = undefined;
 export let onPreview: (() => void) | undefined = undefined;
 export let onEdit: (() => void) | undefined = undefined;
 export let showingPreview = false;

 let frame: HTMLDivElement;
 let panel: HTMLDivElement;
 let trigger: HTMLButtonElement;
 let closeButton: HTMLButtonElement;
 let previewButton: HTMLButtonElement;
 let previewText = '';
 let pane: HTMLElement | null;
 let bounds: { left: number; top: number; width: number; height: number };
 let inlineHeight = 0;
 let stopWatching: (() => void) | undefined;

 function focusEditor() {
  panel.querySelector<HTMLElement>('textarea:not(:disabled), [contenteditable="true"]')?.focus({ preventScroll: true });
 }

 async function togglePreview(event: MouseEvent & { currentTarget: HTMLButtonElement }) {
  if (showingPreview) {
   if (onEdit) onEdit();
   else {
    showingPreview = false;
    await tick();
    focusEditor();
   }
  } else {
   if (onPreview) onPreview();
   else {
    previewText = getText?.() ?? panel.querySelector('textarea')?.value ?? '';
    showingPreview = true;
   }
   event.currentTarget.focus({ preventScroll: true });
  }
 }

 function place() {
  const viewport = window.visualViewport;
  const left = viewport?.offsetLeft ?? 0;
  const top = viewport?.offsetTop ?? 0;
  const right = left + (viewport?.width ?? document.documentElement.clientWidth);
  const bottom = top + (viewport?.height ?? document.documentElement.clientHeight);
  const rect = pane?.getBoundingClientRect();
  if (!frame.getClientRects().length) {
   close(false);
   return;
  }
  const fits = rect && rect.height > 0 && rect.width > 0 &&
   rect.bottom > top && rect.top < bottom && rect.right > left && rect.left < right;
  const x = fits ? Math.max(left, rect.left) : left;
  const y = fits ? Math.max(top, rect.top) : top;
  bounds = { left: x, top: y, width: (fits ? Math.min(right, rect.right) : right) - x,
   height: (fits ? Math.min(bottom, rect.bottom) : bottom) - y };
 }

 async function open() {
  activeClose?.(false);
  const main = frame.closest('main');
  pane = frame.closest('dialog') ? null : main?.querySelector('.editor-pane') ?? null;
  inlineHeight = frame.getBoundingClientRect().height;
  place();
  expanded = true;
  activeClose = close;

  const viewport = window.visualViewport;
  const observer = new ResizeObserver(place);
  if (pane) observer.observe(pane);
  const dock = frame.closest('.dock');
  if (dock) observer.observe(dock);
  viewport?.addEventListener('resize', place);
  viewport?.addEventListener('scroll', place);
  window.addEventListener('resize', place);
  window.addEventListener('keydown', dismiss);
  stopWatching = () => {
   observer.disconnect();
   viewport?.removeEventListener('resize', place);
   viewport?.removeEventListener('scroll', place);
   window.removeEventListener('resize', place);
   window.removeEventListener('keydown', dismiss);
  };
  await tick();
  if (expanded) {
   (showingPreview ? previewButton : closeButton).focus({ preventScroll: true });
   if (!showingPreview) focusEditor();
  }
 }

 function dismiss(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
  event.preventDefault();
  close(true);
 }

 function close(restoreFocus: boolean) {
  stopWatching?.();
  stopWatching = undefined;
  if (activeClose === close) activeClose = undefined;
  if (!expanded) return;
  expanded = false;
  if (restoreFocus) void tick().then(() => trigger?.focus({ preventScroll: true }));
 }

 onDestroy(() => close(false));
</script>

<div class="editor-frame" bind:this={frame} style:min-height={expanded ? `${inlineHeight}px` : undefined}>
 <div class="editor-tools">
  <slot name="label"><span>{label}</span></slot>
  <div class="editor-buttons">
   <button type="button" class="chip" aria-label={`Expand ${label}`} aria-expanded={expanded}
    {disabled} bind:this={trigger} on:click={open}><span aria-hidden="true">⤢</span> Expand</button>
   <button type="button" class="chip" aria-label={`${showingPreview ? 'Edit' : 'Preview'} ${label}`}
    on:mousedown|preventDefault on:click={togglePreview}>{showingPreview ? 'Edit' : 'Preview'}</button>
  </div>
  <slot name="actions" />
 </div>
 <div class="editor-panel" class:expanded bind:this={panel}
  role={expanded ? 'region' : undefined} aria-label={expanded ? `${label} expanded editor` : undefined}
  style={expanded ? `left:${bounds.left}px;top:${bounds.top}px;width:${bounds.width}px;height:${bounds.height}px` : undefined}>
  {#if expanded}
   <span class="editor-header">
    <strong aria-hidden="true">{label}</strong>
    <span class="editor-buttons">
     <button type="button" class="chip" aria-label={`${showingPreview ? 'Edit' : 'Preview'} ${label}`}
      bind:this={previewButton} on:mousedown|preventDefault on:click={togglePreview}>{showingPreview ? 'Edit' : 'Preview'}</button>
     <button type="button" class="chip" bind:this={closeButton} on:click={() => close(true)}>Close</button>
    </span>
   </span>
  {/if}
  <div class="editor-content" hidden={showingPreview && !onPreview}><slot /></div>
  {#if showingPreview && !onPreview}
   <!-- svelte-ignore a11y_no_noninteractive_tabindex (keyboard users need to scroll long previews) -->
   <div class="field-preview" role="region" aria-label={`${label} Markdown preview`} tabindex="0">
    {#if previewText.trim()}<Markdown text={previewText}/>{:else}<span class="note">No text to preview.</span>{/if}
   </div>
  {/if}
 </div>
</div>

<style>
 .editor-frame { min-width: 0; }
 .editor-tools { display: flex; align-items: center; flex-wrap: wrap; gap: 5px 8px; margin: 0 0 6px;
  font: 600 13px/1.4 var(--ui); color: var(--dim); }
 .editor-tools :global(.editor-label) { margin: 0; }
 .editor-buttons { display: inline-flex; align-items: center; flex-wrap: wrap; gap: 5px; }
 .editor-tools .chip { padding: 3px 7px; font-size: 12px; }
 .editor-frame:has(.expanded) > .editor-tools { visibility: hidden; }
 .editor-panel, .editor-content { display: contents; }
 .field-preview { min-height: 70px; max-height: 28em; overflow: auto; overflow-wrap: anywhere; padding: 10px 14px;
  border: 1px solid var(--line); border-radius: var(--radius); background: var(--paper); color: var(--ink); font: 16px/1.7 var(--serif); }
 .expanded > .field-preview { flex: 1; min-height: 0; max-height: none; padding: clamp(12px, 2vw, 24px); }
 .editor-panel.expanded { position: fixed; z-index: 90; display: flex; flex-direction: column; gap: 12px;
  padding: clamp(10px, 2vw, 24px); background: var(--page); color: var(--ink); font: 14px var(--ui); }
 .editor-header { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
 .editor-header strong { font: 600 18px var(--serif); }
 .editor-header button { min-height: 36px; }
 .expanded > .editor-content { display: flex; flex: 1; flex-direction: column; min-height: 0; overflow: auto; }
 .expanded .editor-content :global(textarea) { flex: 1; width: 100%; height: 100% !important; min-height: 0; max-height: none;
  margin: 0; padding: clamp(12px, 2vw, 24px); resize: none; border: 1px solid var(--line); border-radius: var(--radius);
  background: var(--paper); color: var(--ink); font: 17px/1.75 var(--serif); }
 .expanded .editor-content :global(.markdown-field) { flex: 1; display: flex; flex-direction: column; min-height: 0; padding: 1px; }
 .expanded .editor-content :global(.markdown-field-preview-wrap) { overflow: auto; padding: 0 9px; }
 .expanded .editor-content :global(.prose-editor) { flex: 1; min-height: 0; }
 .expanded .editor-content :global(.cm-editor) { height: 100%; }
 .expanded .editor-content :global(.cm-scroller) { max-height: none; }
</style>
