<script lang="ts">
 import {mode, preference, palette, palettes, choosePalette, setMode, quietDesk, setQuietDesk} from '$lib/appearance';
 const modes = ['light', 'dark', 'system'] as const;
</script>

<div class="heading">
 <h2>Appearance</h2>
 <div class="modes" role="group" aria-label="Color mode">
  {#each modes as value}
   <button aria-pressed={$preference === value} on:click={() => setMode(value)}>{value}</button>
  {/each}
 </div>
</div>
<div class="options" role="group" aria-label="{$mode} palettes">
 {#each palettes[$mode] as name}
  <button class="choice" aria-pressed={$palette === name} on:click={() => choosePalette(name)}>
   <span class="palette-preview" data-theme={$mode} data-palette={name} aria-hidden="true">
    <span class="sheet"><span class="sample">Aa</span><span class="lines"></span></span>
   </span>
   <span class="name">{name}{#if $palette === name}<span aria-hidden="true">✓</span>{/if}</span>
  </button>
 {/each}
</div>
<p>Light and dark palettes are saved separately in this browser. System follows your device.</p>
<label class="quiet"><input type="checkbox" checked={$quietDesk} on:change={e => setQuietDesk(e.currentTarget.checked)}/> Quiet background. Turn off weather and motion while you write.</label>

<style>
 .quiet{display:flex;gap:9px;align-items:center;margin-top:14px;min-height:32px}
 .heading,.modes,.name,.sheet{display:flex;align-items:center}
 .heading,.name{justify-content:space-between}
 .heading{margin:18px 0 14px;gap:12px;flex-wrap:wrap}
 h2{font:500 22px var(--serif);margin:0}
 button{border:0;background:none;border-radius:var(--radius-s);font-weight:600}
 .modes{background:var(--soft);padding:3px;border-radius:var(--radius);border:1px solid var(--line)}
 .modes button{padding:7px 16px;text-transform:capitalize;color:var(--dim)}
 .modes [aria-pressed=true]{color:var(--accent-ink);background:var(--accent)}
 .options{display:grid;grid-template-columns:repeat(5,1fr);gap:12px}
 .choice{padding:0;border:1px solid var(--line);background:var(--paper)}
 .choice:hover,.choice[aria-pressed=true]{border-color:var(--accent)}
 .choice[aria-pressed=true]{box-shadow:0 0 0 1px var(--accent);color:var(--accent)}
 .name{padding:7px 10px}
 .palette-preview{display:block;background:var(--page);padding:12px 12px 0;border-radius:6px 6px 0 0;border-bottom:1px solid var(--line)}
 .sheet{background:var(--paper);border:1px solid var(--line);border-bottom:none;border-radius:5px 5px 0 0;gap:12px;padding:9px 12px}
 .sample{font:500 24px var(--serif);color:var(--ink)}
 .lines{flex:1;height:5px;border-radius:3px;background:var(--accent);margin-top:10px}
 .lines::before{content:'';display:block;width:68%;height:3px;border-radius:3px;background:var(--dim);transform:translateY(-9px)}
 p{margin:12px 0 0;color:var(--dim);font-size:13px}
 @media(max-width:800px){.options{grid-template-columns:repeat(3,1fr)}}
 @media(max-width:500px){.options{grid-template-columns:repeat(2,1fr)}.modes{width:100%}.modes button{flex:1;padding:9px 6px}}
</style>
