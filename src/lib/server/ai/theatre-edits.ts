import {z} from 'zod';
import DiffMatchPatch from 'diff-match-patch';
import {missingLines} from '../../theatre';

/** Checked replacements in saved prose. Nothing here calls a model or writes to the book. */
const text=z.string().trim().min(1).max(20000);
export const editsSchema=z.object({edits:z.array(z.object({find:text,replace:text,kind:z.enum(['style','fact']),why:z.string().trim().max(3000).default('')})).max(60)});
export type Draft=z.infer<typeof editsSchema>['edits'][number];
/** `start` and `end` are offsets in the prose revision the edit was prepared for. */
export type Placed=Draft&{start:number;end:number;relabeled:boolean};
export type Blocked=Draft&{reason:string};
export type Guard={protect:string[];keepDialogue:boolean;names:string[]};

/** Find a quotation in prose, allowing only for quote marks and spacing. Offsets refer to the original text. */
export function occurrences(prose:string,quote:string){
 const source=quote.trim().replace(/[.*+?^${}()|[\]\\]/g,'\\$&').replace(/[“”"]/g,'[“”"]').replace(/[‘’']/g,'[‘’\']').replace(/\s+/g,'\\s+');
 return source?[...prose.matchAll(new RegExp(source,'g'))].map(m=>({start:m.index,end:m.index+m[0].length,text:m[0]})):[];
}
export function applyEdits(prose:string,edits:Pick<Placed,'start'|'end'|'replace'>[]){
 return [...edits].sort((a,b)=>b.start-a.start).reduce((value,e)=>value.slice(0,e.start)+e.replace+value.slice(e.end),prose);
}
/** True when a protected line, or quoted dialogue the author wants kept, no longer survives word for word. */
export function breaksProtection(prose:string,result:string,{protect,keepDialogue}:Pick<Guard,'protect'|'keepDialogue'>){
 const lines=protect.flatMap(line=>occurrences(prose,line).map(m=>m.text));
 // A protected passage can run over several lines, which missingLines compares one at a time.
 return lines.some(line=>result.split(line).length<prose.split(line).length)||!!missingLines(prose,result,'',keepDialogue).length;
}
const numbers=/\d+|\b(?:two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|monday|tuesday|wednesday|thursday|friday|saturday|sunday|january|february|april|june|july|august|september|october|november|december)\b/gi;
const mentions=(value:string,name:string)=>new RegExp('(?<![\\p{L}\\p{N}])'+name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'(?![\\p{L}\\p{N}])','u').test(value);
/** A changed number or a different name is a correction, whatever the model calls it. */
export function changesFact(before:string,after:string,names:string[]){
 const counted=(value:string)=>(value.toLowerCase().match(numbers)||[]).sort().join(' ');
 return counted(before)!==counted(after)||names.some(name=>mentions(after,name)&&!mentions(before,name));
}
/** Keep the replacements that fit this prose. Everything else is reported with a reason. */
export function checkEdits(prose:string,drafts:Draft[],guard:Guard){
 const edits:Placed[]=[],blocked:Blocked[]=[];
 for(const draft of drafts){
  const found=occurrences(prose,draft.find),at=found[0];
  if(found.length!==1){blocked.push({...draft,reason:found.length?'Appears more than once in the scene':'Not found in the scene'});continue}
  if(at.text===draft.replace||edits.some(e=>e.start===at.start&&e.end===at.end))continue;
  const relabeled=draft.kind==='style'&&changesFact(at.text,draft.replace,guard.names);
  const placed:Placed={...draft,find:at.text,start:at.start,end:at.end,kind:relabeled?'fact':draft.kind,relabeled};
  if(breaksProtection(prose,applyEdits(prose,[placed]),guard))blocked.push({...draft,reason:'Changes protected text'});
  else if(edits.some(e=>placed.start<e.end&&e.start<placed.end))blocked.push({...draft,reason:'Overlaps another passage'});
  else edits.push(placed);
 }
 return {edits:edits.sort((a,b)=>a.start-b.start),blocked};
}
/** Where an accepted passage sits in the saved prose, with the wording it replaced. */
export type Saved={ref:string;start:number;end:number;before:string};
export function savedRanges(edits:(Placed&{ref:string})[]):Saved[]{
 let shift=0;
 return [...edits].sort((a,b)=>a.start-b.start).map(e=>{
  const start=e.start+shift;
  shift+=e.replace.length-(e.end-e.start);
  return {ref:e.ref,start,end:start+e.replace.length,before:e.find};
 });
}
/** Put earlier wording back around later work. A passage that was itself rewritten is reported and left alone. */
export function revert(saved:string,current:string,ranges:Saved[]){
 const dmp=new DiffMatchPatch(),diffs=dmp.diff_main(saved,current);
 // Drop coincidental matches inside a rewrite, so a passage counts as intact only when it really is.
 dmp.diff_cleanupSemantic(diffs);
 const kept:{from:number;to:number;at:number}[]=[];
 let from=0,at=0;
 for(const [op,part] of diffs){
  if(op===0)kept.push({from,to:from+part.length,at});
  if(op!==1)from+=part.length;
  if(op!==-1)at+=part.length;
 }
 const found=ranges.map(r=>({...r,within:kept.find(k=>k.from<=r.start&&r.end<=k.to)}));
 return {rewritten:found.filter(r=>!r.within).map(r=>r.ref),
  text:applyEdits(current,found.flatMap(r=>r.within?[{start:r.start-r.within.from+r.within.at,end:r.end-r.within.from+r.within.at,replace:r.before}]:[]))};
}
