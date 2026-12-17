<script lang="ts">
 import {onMount,tick} from 'svelte';
 import {api} from '../api';
 import {facetInfo,facetKey,facetTiers,canInherit} from '../facets';
 import {MEMBERSHIP_LABEL,STANCES,stanceLabel,type Profile,type ResolvedFacet} from '../groups';
 import {bodySections,sectionTarget} from '../markdown-sections';
 import InlineSuggest from './InlineSuggest.svelte';
 import MarkdownField from './MarkdownField.svelte';
 import Markdown from './Markdown.svelte';

 export let card:any;
 export let value:string;
 export let cards:any[];
 export let pending:any[];
 export let onInput:(value:string)=>void;
 export let onSave:(value:string)=>Promise<void>;
 export let beforeAction:()=>Promise<void>;
 export let onApplied:(result:any)=>void|Promise<void>;
 export let onPendingChange:()=>void|Promise<void>;
 export let onOpenCard:(card:any)=>void;

 let profile:Profile={groups:[],facets:[],members:[]},raw=false,pick=false,heading='',groupId='',groupTitle='',error='',busy=false;
 let savedRev=-1,savedCardId='',fieldFilter='',renamingTarget='',renameDraft='',tail=Promise.resolve();
 let panels:Record<string,InlineSuggest>={},panelOpen:Record<string,boolean>={},fieldRefs:Record<string,MarkdownField>={};
 let renameInput:HTMLInputElement|undefined,morePopover:HTMLDivElement|undefined;

 $: if(card.id!==savedCardId){
  savedCardId=card.id;
  pick=false;fieldFilter='';renamingTarget='';renameDraft='';heading='';error='';
 }
 $: sections=bodySections(value);
 $: intro=value.slice(0,sections[0]?.start??value.length);
 $: ghosts=profile.facets.filter(f=>f.inherited.length&&!sections.some(s=>s.key===f.key));
 $: available=facetTiers.map(tier=>({...tier,facets:tier.facets.filter(f=>
  (f.key!=='roles'||card.type==='group')&&!sections.some(s=>s.key===f.key)&&!ghosts.some(g=>g.key===f.key)
 )})).filter(tier=>tier.facets.length);
 $: starterKeys=card.type==='group'?['identity','values','customs','roles']:['want','wound','appearance','voice'];
 $: allAvailable=available.flatMap(tier=>tier.facets);
 $: starters=starterKeys.map(key=>allAvailable.find(f=>f.key===key)).filter((f):f is NonNullable<typeof f>=>Boolean(f));
 $: filterNeedle=fieldFilter.trim().toLowerCase();
 $: filteredAvailable=available.map(tier=>({...tier,facets:tier.facets.filter(f=>
  !filterNeedle||f.heading.toLowerCase().includes(filterNeedle)||tier.label.toLowerCase().includes(filterNeedle)
 )})).filter(tier=>tier.facets.length);
 $: direct=profile.groups.filter(g=>g.depth===1);
 $: breaks=profile.facets.filter(f=>Object.values(f.stances).includes('breaks'));
 $: if(card.rev!==savedRev){savedRev=card.rev;void load();}
 onMount(()=>{
  const refresh=()=>{if(document.visibilityState==='visible')void load();};
  window.addEventListener('focus',refresh);
  const timer=setInterval(refresh,20000);
  return ()=>{window.removeEventListener('focus',refresh);clearInterval(timer);};
 });
 let loadVersion=0;
 async function load(){
  const version=++loadVersion;
  try{
   const next=await api('/cards/'+card.id+'/profile');
   if(version===loadVersion)profile=next;
  }catch(e:any){if(version===loadVersion)error=e.message;}
 }
 async function beforeInline(){await tail;await beforeAction();}
 function change(path:string,input:any,method='PUT'){
  return queue(async()=>{
   const result=await api('/cards/'+card.id+path,method,{...input,baseRev:card.rev});
   if(result.profile)profile=result.profile;
   await onApplied(result);
  });
 }
 function queue(action:()=>Promise<void>){
  const task=tail.catch(()=>{}).then(async()=>{error='';busy=true;try{await beforeAction();await action();}finally{busy=false;}});
  tail=task;
  void task.catch(e=>{error=e.message;});
  return task;
 }
 function join(){
  void queue(async()=>{
   const id=groupId||(await api('/novels/'+card.novel_id+'/cards','POST',{type:'group',title:groupTitle.trim()})).card.id;
   await api('/links','POST',{fromId:card.id,toId:id,label:MEMBERSHIP_LABEL});
   pick=false;groupId='';groupTitle='';
   await onApplied(await api('/cards/'+card.id));
   await load();
  });
 }
 function reorder(id:string,destination:string){
  const order=direct.map(g=>g.id);
  const at=order.indexOf(destination),from=order.indexOf(id);
  if(at<0||from<0||from===at)return;
  order.splice(from,1);order.splice(at,0,id);
  void change('/groups',{order});
 }
 export async function flush(){await tail;}
 function titleOf(id:string){return id===card.id?card.title:profile.groups.find(g=>g.id===id)?.title||id;}
 function openGroup(id:string){onOpenCard({id,type:'group'});}
 function keydown(event:KeyboardEvent,field:string){
  if(event.altKey&&event.key==='/'){event.preventDefault();void panels[field]?.toggle();}
 }
 function waitingCount(field:string){
  return pending?.filter(s=>s.target_card_id===card.id&&s.payload.field===field).length||0;
 }
 function closePopover(id:string){
  (document.getElementById(id) as HTMLElement&{hidePopover?:()=>void}|null)?.hidePopover?.();
 }
 async function addSection(sectionHeading:string,key?:string){
  const trimmed=sectionHeading.trim();
  if(!trimmed)return;
  const resolvedKey=key||facetKey(trimmed);
  const target=sectionTarget({key:resolvedKey,occurrence:1});
  morePopover?.hidePopover?.();
  fieldFilter='';heading='';
  await change('/sections',{operation:'add',heading:trimmed});
  await tick();
  await fieldRefs[target]?.focus();
 }
 async function startRename(field:string,currentHeading:string,menuId:string){
  closePopover(menuId);
  renamingTarget=field;
  renameDraft=currentHeading;
  await tick();
  renameInput?.focus();
  renameInput?.select();
 }
 async function commitRename(field:string,currentHeading:string){
  const next=renameDraft.trim();
  renamingTarget='';
  if(!next||next===currentHeading)return;
  await change('/sections',{operation:'rename',target:field,heading:next});
 }
 function renameKeydown(event:KeyboardEvent,field:string,currentHeading:string){
  if(event.isComposing)return;
  if(event.key==='Enter'){event.preventDefault();void commitRename(field,currentHeading);}
  else if(event.key==='Escape'){event.preventDefault();renamingTarget='';}
 }
 function domId(rawId:string){return rawId.replace(/[^a-zA-Z0-9_-]/g,'_');}
</script>

{#snippet inherited(facet:ResolvedFacet)}
 {#if facet.conflict}<p class="note">Your groups differ on {facet.heading}. Set how this card relates to each group, or reorder the groups to change which comes first.</p>{/if}
 {#each facet.inherited as layer (layer.groupId)}
  <details>
   <summary>From {layer.groupTitle} · {stanceLabel[facet.stances[layer.groupId]]}</summary>
   {#if layer.via.length>2}<small>{layer.via.map(titleOf).join(' → ')}</small>{/if}
   <div class="source"><Markdown text={layer.text}/></div>
   <div class="controls">
    <select aria-label={'Stance for '+facet.heading+' from '+layer.groupTitle} value={facet.stances[layer.groupId]} on:change={(e)=>change('/stance',{facet:facet.key,groupId:layer.groupId,stance:e.currentTarget.value})}>
     {#each STANCES as stance}<option value={stance}>{stanceLabel[stance]}</option>{/each}
    </select>
    <button type="button" class="chip sm" disabled={busy} on:click={()=>change('/sections/'+encodeURIComponent(facet.key)+'/copy-from/'+layer.groupId,{},'POST')}>Copy into {card.type}</button>
    <button type="button" class="chip sm" on:click={()=>openGroup(layer.groupId)}>Open group</button>
   </div>
   {#if facet.stances[layer.groupId]==='breaks'}
    <input aria-label={'Why they break from '+layer.groupTitle} value={facet.why[layer.groupId]||''} placeholder="What made them break from this?" on:change={(e)=>change('/stance',{facet:facet.key,groupId:layer.groupId,stance:'breaks',why:e.currentTarget.value})}/>
   {/if}
  </details>
 {/each}
{/snippet}

<div class="profile">
 <div class="top-bar">
  <div class="controls">
   <span class="bar-label">{card.type==='group'?'Part of':'Groups'}</span>
   {#each direct as group,i (group.id)}
    {@const groupPopoverId=`group-pop-${card.id}-${group.id}`}
    <button type="button" class="chip sm group-pill" popovertarget={groupPopoverId} title={group.note||'Group options'}>{group.title}</button>
    <div id={groupPopoverId} popover="auto" class="popover-panel group-popover">
     <div class="popover-head">
      <strong>{group.title}</strong>
      <button type="button" class="plain" on:click={()=>{closePopover(groupPopoverId);openGroup(group.id);}}>Open group →</button>
     </div>
     <label class="popover-field">
      <span>How do they belong?</span>
      <input aria-label={'Membership note for '+group.title} value={group.note} placeholder="Role, rank, or tie…" on:change={(e)=>change('/membership/'+group.id,{note:e.currentTarget.value})}/>
     </label>
     {#each profile.groups.filter(g=>g.depth>1&&g.via[1]===group.id) as parent}<small class="lineage">{parent.via.slice(1).map(titleOf).join(' → ')}</small>{/each}
     <div class="controls">
      {#if direct.length>1}
       <button type="button" class="chip sm" disabled={!i||busy} on:click={()=>reorder(group.id,direct[i-1].id)}>Move ↑</button>
       <button type="button" class="chip sm" disabled={i===direct.length-1||busy} on:click={()=>reorder(group.id,direct[i+1].id)}>Move ↓</button>
      {/if}
      <button type="button" class="chip sm danger" disabled={busy} on:click={()=>{closePopover(groupPopoverId);void queue(async()=>{await api('/links/'+group.linkId,'DELETE');await onApplied(await api('/cards/'+card.id));await load();});}}>Remove</button>
     </div>
    </div>
   {/each}
   <button type="button" class="chip sm" aria-expanded={pick} on:click={()=>pick=!pick}>+ Group</button>
   {#if breaks.length}<button type="button" class="chip sm warn-pill" on:click={()=>document.getElementById('facet-'+breaks[0].key)?.scrollIntoView({block:'center'})}>Breaks from {breaks.reduce((n,f)=>n+Object.values(f.stances).filter(s=>s==='breaks').length,0)} norms</button>{/if}
  </div>
  <button type="button" class="chip sm" aria-pressed={raw} on:click={()=>raw=!raw}>{raw?'Section view':'Edit as one note'}</button>
 </div>

 {#if pick}
  <form class="controls inline-add" on:submit|preventDefault={join}>
   <select aria-label="Existing group" bind:value={groupId}>
    <option value="">Create a new group…</option>
    {#each cards.filter(c=>c.type==='group'&&c.id!==card.id&&!direct.some(g=>g.id===c.id)) as group}<option value={group.id}>{group.title}</option>{/each}
   </select>
   {#if !groupId}<input aria-label="New group name" placeholder="Group name" bind:value={groupTitle}/>{/if}
   <button class="chip sm" disabled={busy||(!groupId&&!groupTitle.trim())}>Add</button>
   <button type="button" class="plain" on:click={()=>pick=false}>Cancel</button>
  </form>
 {/if}

 {#if error}<p role="alert">{error}</p>{/if}

 {#if raw}
  <MarkdownField label="Notes" {value} {onInput} onBlur={onSave}/>
 {:else}
  <section class="summary-block">
   <MarkdownField compact label="Summary" placeholder={card.type==='group'?'What is this group about?':'Who are they? Role, vibe, or first impression…'} value={intro} onBlur={(text)=>{if(text!==intro)void change('/sections',{operation:'intro',text,previous:intro});}}><h4 slot="label" class="field-heading editor-label">Summary</h4></MarkdownField>
  </section>

  {#each sections as section,i (sectionTarget(section))}
   {@const field=sectionTarget(section)}
   {@const menuId=`sec-menu-${card.id}-${domId(field)}`}
   {@const facet=profile.facets.find(f=>f.key===section.key)}
   <section class="profile-section" id={section.occurrence===1?'facet-'+section.key:undefined}>
    <MarkdownField compact bind:this={fieldRefs[field]} label={section.heading} placeholder={'Add '+section.heading.toLowerCase()+'…'} value={section.text} onKeyDown={(event)=>keydown(event,field)} onBlur={(text)=>{if(text.trim()!==section.text)void change('/sections',{operation:'write',target:field,text,previous:section.text});}}>
     <svelte:fragment slot="label">
     {#if renamingTarget===field}
      <form class="rename-form" on:submit|preventDefault={()=>commitRename(field,section.heading)}>
       <input aria-label={'Rename '+section.heading} bind:this={renameInput} bind:value={renameDraft} on:keydown={(e)=>renameKeydown(e,field,section.heading)}/>
       <button class="chip sm" disabled={busy||!renameDraft.trim()}>Save</button>
       <button type="button" class="plain" on:click={()=>renamingTarget=''}>Cancel</button>
      </form>
     {:else}
      <div class="section-title">
       <h4>{section.heading}</h4>
       {#if card.type==='group'&&canInherit(section.key)}<small class="shared-badge">Shared with members</small>{/if}
      </div>
     {/if}
     </svelte:fragment>
     <svelte:fragment slot="actions">
     {#if renamingTarget!==field}
      <div class="section-actions">
       <button type="button" class="chip sm" aria-expanded={!!panelOpen[field]} on:click={()=>panels[field]?.toggle()}>✦ {section.text.trim()?'Ideas':'Suggest'}{waitingCount(field)?' · '+waitingCount(field):''}</button>
       <button type="button" class="chip sm icon-btn" popovertarget={menuId} aria-label={'Options for '+section.heading}>•••</button>
      </div>
      <div id={menuId} popover="auto" class="popover-panel section-menu-popover">
       <button type="button" class="menu-item" on:click={()=>startRename(field,section.heading,menuId)}>Rename</button>
       <button type="button" class="menu-item" disabled={busy||!i} on:click={()=>{closePopover(menuId);void change('/sections',{operation:'move',target:field,direction:-1});}}>Move up</button>
       <button type="button" class="menu-item" disabled={busy||i===sections.length-1} on:click={()=>{closePopover(menuId);void change('/sections',{operation:'move',target:field,direction:1});}}>Move down</button>
       <button type="button" class="menu-item danger" disabled={busy} on:click={()=>{closePopover(menuId);void change('/sections',{operation:'delete',target:field});}}>Delete section</button>
      </div>
     {/if}
     </svelte:fragment>
    </MarkdownField>
    <InlineSuggest hideTrigger bind:open={panelOpen[field]} bind:this={panels[field]} cardId={card.id} {field} value={section.text} {pending} beforeAction={beforeInline} {onApplied} {onPendingChange}/>
    {#if facet&&section.occurrence===1&&facet.inherited.length}
     <details class="inherited-drawer" open={facet.conflict||Object.values(facet.stances).includes('breaks')}>
      <summary>From {facet.inherited.map(l=>l.groupTitle).join(', ')}{facet.conflict?' · conflict':''}</summary>
      {@render inherited(facet)}
     </details>
    {/if}
   </section>
  {/each}

  <div class="add-bar">
   {#each starters as starter (starter.key)}
    <button type="button" class="chip sm" disabled={busy} on:click={()=>addSection(starter.heading,starter.key)}>+ {starter.heading}</button>
   {/each}
   <button type="button" class="chip sm" popovertarget={`more-fields-${card.id}`}>+ More fields…</button>
  </div>

  <div id={`more-fields-${card.id}`} popover="auto" bind:this={morePopover} class="popover-panel more-fields-popover">
   <div class="more-fields-search">
    <input type="search" aria-label="Filter fields" placeholder="Filter fields…" bind:value={fieldFilter}/>
   </div>
   <div class="more-fields-list">
    {#each filteredAvailable as tier (tier.label)}
     <div class="tier-group">
      <span class="tier-label">{tier.label}</span>
      <div class="controls">
       {#each tier.facets as facet (facet.key)}
        <button type="button" class="chip sm" disabled={busy} on:click={()=>addSection(facet.heading,facet.key)}>+ {facet.heading}</button>
       {/each}
      </div>
     </div>
    {:else}
     {#if allAvailable.length}<p class="note">No matching fields.</p>{/if}
    {/each}
   </div>
   <form class="custom-section-form" on:submit|preventDefault={()=>addSection(heading)}>
    <input aria-label="Custom section heading" placeholder="Custom section…" bind:value={heading}/>
    <button class="chip sm" disabled={busy||!heading.trim()}>Add</button>
   </form>
  </div>

  {#if ghosts.length}
   <details class="ghost-drawer" open={ghosts.some(f=>f.conflict||Object.values(f.stances).includes('breaks'))}>
    <summary>From groups ({ghosts.length}) · {ghosts.map(g=>g.heading).join(', ')}</summary>
    {#each ghosts as facet (facet.key)}
     {@const field=sectionTarget({key:facet.key,occurrence:1})}
     <section class="ghost" id={'facet-'+facet.key}>
      <MarkdownField compact bind:this={fieldRefs[field]} label={facet.heading} placeholder={'Override or add personal '+facet.heading.toLowerCase()+'…'} onKeyDown={(event)=>keydown(event,field)} onBlur={(text)=>{if(text.trim())void change('/sections',{operation:'write',target:field,text,previous:'',heading:facet.heading});}}>
       <div slot="label" class="section-title">
        <h4>{facet.heading}</h4>
        <small class="shared-badge">From {facet.inherited[0].groupTitle}</small>
       </div>
       <button slot="actions" type="button" class="chip sm section-actions" aria-expanded={!!panelOpen[field]} on:click={()=>panels[field]?.toggle()}>✦ Suggest{waitingCount(field)?' · '+waitingCount(field):''}</button>
      </MarkdownField>
      <InlineSuggest hideTrigger bind:open={panelOpen[field]} bind:this={panels[field]} cardId={card.id} {field} {pending} beforeAction={beforeInline} {onApplied} {onPendingChange}/>
      {@render inherited(facet)}
     </section>
    {/each}
   </details>
  {/if}
 {/if}

 {#if card.type==='group'}
  <section class="profile-section">
   <h4>Members</h4>
   <div class="controls">
    {#each profile.members as member (member.id)}
     <button type="button" class="chip sm" on:click={()=>onOpenCard(member)}>{member.title}{member.breaks?' · Breaks from '+member.breaks:''}</button>
    {:else}<p class="note">No members yet.</p>{/each}
   </div>
  </section>
 {/if}
</div>

<style>
 .profile{display:grid;gap:12px}
 .top-bar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;padding-bottom:8px;border-bottom:1px solid var(--line)}
 .bar-label{font:600 12px var(--ui);color:var(--dim)}
 .controls{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
 .chip.sm{padding:4px 10px;font-size:12px}
 .icon-btn{padding:4px 8px;letter-spacing:.04em}
 .group-pill{background:var(--soft)}
 .warn-pill{border-color:var(--pending);color:var(--pending-ink)}
 .inline-add{padding:8px 10px;border:1px solid var(--line);border-radius:var(--radius-s);background:var(--soft)}
 .summary-block,.profile-section{display:grid;gap:6px}
 .profile-section{border-top:1px solid var(--line);padding-top:12px}
 .field-heading,.profile-section h4{margin:0;font:600 16px var(--serif)}
 .section-title{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap}
 .section-actions{display:flex;gap:6px;align-items:center;margin-left:auto}
 .shared-badge{color:var(--dim);font:500 12px var(--ui)}
 .rename-form{display:flex;gap:6px;align-items:center;flex:1;min-width:0}
 .rename-form input{flex:1;min-width:0;padding:4px 8px;border:1px solid var(--accent);border-radius:var(--radius-s);background:var(--paper);color:var(--ink)}
 .add-bar{display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding-top:10px;border-top:1px solid var(--line)}
 .inherited-drawer,.ghost-drawer{margin-top:4px;font-size:13px}
 .ghost-drawer{border-top:1px solid var(--line);padding-top:10px}
 .ghost{border-left:2px solid var(--line);padding-left:10px;margin-top:10px;display:grid;gap:6px}
 .source{color:var(--dim);font-family:var(--serif)}
 details small{display:block;color:var(--dim)}
 .popover-panel{padding:10px;border:1px solid var(--line);border-radius:var(--radius);background:var(--paper);color:var(--ink);box-shadow:var(--shadow-lg);max-width:min(92vw,380px)}
 .section-menu-popover{gap:2px;min-width:150px;padding:6px}
 .section-menu-popover:popover-open{display:grid}
 .menu-item{border:0;background:none;text-align:left;padding:7px 10px;border-radius:var(--radius-s);font:500 13px var(--ui);color:var(--ink)}
 .menu-item:hover:not(:disabled){background:var(--soft);color:var(--accent)}
 .menu-item.danger{color:var(--danger)}
 .menu-item.danger:hover:not(:disabled){color:var(--danger);background:var(--pending-bg)}
 .group-popover{gap:8px;min-width:240px}
 .group-popover:popover-open{display:grid}
 .popover-head{display:flex;justify-content:space-between;align-items:center;gap:10px}
 .popover-field{display:grid;gap:4px;font-size:12px;color:var(--dim)}
 .popover-field input,.custom-section-form input,.more-fields-search input{width:100%;padding:6px 9px;border:1px solid var(--line);border-radius:var(--radius-s);background:var(--paper);color:var(--ink);font:13px var(--ui)}
 .lineage{color:var(--dim)}
 .more-fields-popover{gap:10px;width:min(92vw,420px);max-height:min(70vh,460px)}
 .more-fields-popover:popover-open{display:grid}
 .more-fields-list{overflow:auto;display:grid;gap:10px;padding-right:2px}
 .tier-group{display:grid;gap:5px}
 .tier-label{font:600 11.5px var(--ui);color:var(--dim);text-transform:uppercase;letter-spacing:.03em}
 .custom-section-form{display:flex;gap:6px;padding-top:8px;border-top:1px solid var(--line)}
 .custom-section-form input{flex:1;min-width:0}
 input,select{max-width:100%}
 @supports (position-area: block-end){
  .section-menu-popover{inset:auto;margin:4px 0 0;position-area:block-end span-inline-start;position-try-fallbacks:flip-block,flip-inline,flip-block flip-inline}
  .group-popover,.more-fields-popover{inset:auto;margin:4px 0 0;position-area:block-end span-inline-end;position-try-fallbacks:flip-block,flip-inline,flip-block flip-inline}
 }
</style>
