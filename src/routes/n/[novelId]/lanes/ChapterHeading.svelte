<script lang="ts">
 export let chapter:any;
 export let count:number;
 export let onMove:(direction:number)=>void;
 export let onRename:(title:string)=>void;
 export let onOpen:()=>void;
 const unnamed='Untitled chapter';
</script>

<div class="heading">
 <div class="number">
  <span>Chapter {chapter.number}</span>
  <button aria-label="Move chapter {chapter.number} left" disabled={chapter.number===1} on:click={()=>onMove(-1)}>←</button>
  <button aria-label="Move chapter {chapter.number} right" disabled={chapter.number===count} on:click={()=>onMove(1)}>→</button>
 </div>
 <input aria-label="Chapter {chapter.number} title" placeholder="Add chapter title" value={chapter.title===unnamed?'':chapter.title}
  on:change={e=>onRename(e.currentTarget.value.trim()||unnamed)}
  on:keydown={e=>{if(e.key==='Enter')e.currentTarget.blur();}}/>
 <small>{chapter.beatCount} {chapter.beatCount===1?'beat':'beats'} · {chapter.sceneCount} {chapter.sceneCount===1?'scene':'scenes'}</small>
 <button class="open" on:click={onOpen}>Open chapter →</button>
</div>

<style>
 .heading{text-align:left;display:grid;gap:4px;font:500 13px var(--ui)}
 .number{display:flex;align-items:center;gap:6px;color:var(--dim)}
 .number span{margin-right:auto;font-weight:600}
 button{background:none;color:var(--accent);border:0;padding:3px;font:600 16px var(--ui)}
 button:disabled{opacity:.35}
 button.open{font-size:13px;text-align:left;padding:6px 0}
 input{width:100%;min-width:0;font:500 16px var(--serif);background:transparent;border:0;border-bottom:1px solid var(--line);color:var(--ink);padding:4px 0}
 small{font-size:12px;color:var(--dim)}
 @media(pointer:coarse){button{min-width:44px;min-height:44px}}
</style>
