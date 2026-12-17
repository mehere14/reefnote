<script lang="ts">
 export let files:Array<{name:string;data:string;mime?:string}>=[];
 export let readonly=false;
 export let disabled=false;
 export let compact=false;
 export let showFiles=true;
 export let showControl=true;
 export let loading=false;
 export let onError:(message:string)=>void=()=>{};
 let input:HTMLInputElement;
 async function add(list:FileList|null){
  if(!list)return;loading=true;
  try{
   const next=[...files];
   for(const file of Array.from(list)){
    if(!/\.(png|jpe?g|webp|gif|md|txt|docx)$/i.test(file.name))throw new Error('Choose JPG, PNG, WebP, GIF, MD, TXT, or DOCX files.');
    if(file.size>5_000_000||next.length>=5)throw new Error('Use up to 5 files, 5 MB each.');
    const data=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=()=>reject(new Error('Could not read file.'));reader.readAsDataURL(file);});
    next.push({name:file.name,data,mime:file.type});
   }
   if(next.reduce((sum,f)=>sum+f.data.length*3/4,0)>10_000_000)throw new Error('Attachments must total 10 MB or less.');
   files=next;
  }catch(e){onError((e as Error).message);}finally{loading=false;if(input)input.value='';}
 }
</script>
<div class="chat-attachments" class:compact class:files-only={!showControl}>
 {#each showFiles?files:[] as file,i}
  <div class="attachment">
   {#if /^image\/(png|jpeg|webp|gif)$/.test(file.mime||'')}<img src={`data:${file.mime};base64,${file.data}`} alt={file.name}/>{/if}
   <span>{file.name}</span>
   {#if readonly}<a href={`data:${file.mime||'application/octet-stream'};base64,${file.data}`} download={file.name}>Download</a>{:else}<button class="plain" aria-label={`Remove ${file.name}`} disabled={disabled||loading} on:click={()=>files=files.filter((_,n)=>n!==i)}>×</button>{/if}
  </div>
 {/each}
 {#if !readonly&&showControl}
  <input type="file" multiple accept=".jpg,.jpeg,.png,.webp,.gif,.md,.txt,.docx" bind:this={input} on:change={(e)=>add(e.currentTarget.files)} hidden/>
  <button class:chip={!compact} class:attach-action={compact} aria-label="Attach files" title="Photos, images, MD, TXT, DOCX · 5 MB each · 10 MB total. Images need a vision model." disabled={disabled||loading} on:click={()=>input.click()}>{#if compact}<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="m8 13 6-6a3 3 0 0 1 4 4l-8 8a5 5 0 0 1-7-7l9-9a7 7 0 0 1 10 10l-9 9"/></svg>{/if}{loading?'Reading…':compact?'Attach':'＋ Attach files'}</button>
  {#if !compact}<small>Photos, images, MD, TXT, DOCX · 5 MB each · 10 MB total. Images need a vision model.</small>{/if}
 {/if}
</div>
<style>
 .chat-attachments{display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:8px 0}.chat-attachments small{font-size:11px;opacity:.7}.attachment{display:flex;align-items:center;gap:7px;padding:6px;border:1px solid var(--line,#ccc);border-radius:8px;max-width:100%;font-size:12px}.attachment span{overflow-wrap:anywhere}.attachment img{width:64px;height:64px;object-fit:contain;border-radius:4px}.attachment a{color:inherit}
 .compact{display:contents}.attach-action{display:inline-flex;align-items:center;gap:5px;min-height:34px;padding:7px;border:0;border-radius:8px;background:transparent;color:var(--dim);font:500 12px/1.25 var(--ui)}.attach-action:hover{background:var(--accent-soft);color:var(--accent)}.compact .attachment{flex-basis:100%;background:var(--paper)}.compact .attachment img{width:32px;height:32px}
 .compact.files-only{display:flex;padding:0 0 8px}.compact.files-only .attachment{flex-basis:auto;min-width:0}.compact.files-only .attachment span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
</style>
