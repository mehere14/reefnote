<script lang="ts">
 /** A question for the material. Searching elsewhere is a separate choice each time. */
 export let question='';
 export let web=false;
 export let label:string;
 export let access:{web:boolean;tool:string|null};
</script>
<label>{label}<textarea rows="2" bind:value={question} placeholder="How long would brass last in sea air?"></textarea></label>
{#if access.web}<label class="row"><input type="checkbox" bind:checked={web}/>Also search {access.tool}. Only your question is sent.</label>
{:else}<p class="unavailable"><small>Web access is unavailable. Answers come only from the material you add.</small></p>{/if}
<style>
 label{display:block;margin:10px 0}.row{display:flex;align-items:center;gap:8px;min-height:44px}
 input{width:19px;height:19px;flex:none}p{margin:6px 0}small{color:var(--dim)}
 textarea{display:block;box-sizing:border-box;width:100%;margin-top:5px;font:inherit;font-size:16px;color:inherit;background:var(--soft);border:1px solid var(--line);border-radius:10px;padding:10px 12px;min-height:44px}
</style>
