import db from '../../db';
import {tokens} from '../tokens';
import {enqueue} from '../../queue';

export type ChapterRun={turn:string; prose:Map<string,string>};
type Summary={digest:string;digest_rev:number;rev:number};
type Card={id:string;title:string;parent_id:string;body:string;digest:string;digest_rev:number;rev:number};
type Entry={card_id:string;form:string;reason:string;tokens:number};

/** Older saved summaries may stop after a few words or ask for source text. Those are not usable. */
export function usable(text:string|null|undefined){
 const digest=text?.trim()||'';
 if(!/[.!?…]["'”’)*_\]]*$/.test(digest))return '';
 // A lone label such as “**Who:** Petra.” is the start of a longer summary.
 if(digest.length<40&&/^\W*(who|what|where|when)\b\W*:/i.test(digest))return '';
 if(/^(please provide|no context|no (?:text|narrative) was)/i.test(digest))return '';
 return /^\*+\s*\*?Who/i.test(digest)&&/None specified/i.test(digest)?'':digest;
}
export const summary=(card:Summary)=>card.digest_rev>=card.rev?usable(card.digest):'';
/** An empty saved summary means there was nothing worth summarizing. */
export const needsSummary=(card:Summary)=>card.digest_rev<card.rev||!!card.digest&&!usable(card.digest);

// Required manuscript context is packed separately from optional card references.
export function draftContinuity(chapters:Card[],scenes:Card[],target:Card,run?:ChapterRun){
 const at=chapters.findIndex(ch=>ch.id===target.parent_id);
 const manifest:Entry[]=[],parts:string[]=[];
 const read=db.prepare('SELECT text FROM scene_prose WHERE scene_id=?');
 const saved=(scene:Card)=>(read.get(scene.id) as {text:string}|undefined)?.text||'';
 function add(card:Card,form:string,reason:string,text:string){
  parts.push(text);
  manifest.push({card_id:card.id,form,reason,tokens:tokens(text)});
 }
 for(let i=0;i<=at;i++){
  const chapter=chapters[i];
  const members=scenes.filter(scene=>scene.parent_id===chapter.id);
  if(i<at-1){
   const digest=summary(chapter);
   const notes=digest||[chapter.body,...members.map(scene=>{
    const detail=summary(scene)||scene.body.trim();
    if(!detail&&!chapter.body.trim()&&saved(scene).trim()){
     const preparing=needsSummary(scene);
     if(preparing)enqueue('digest',`digest:${scene.id}`,{cardId:scene.id},0);
     throw new Error(`Missing continuity summary for “${scene.title}” in “${chapter.title}”. ${preparing?'It is being prepared now. Try again in a minute, or add':'Add'} a summary to the scene or chapter notes before drafting.`);
    }
    return scene.title+': '+(detail||'[No scene notes]');
   })].filter(Boolean).join('\n');
   add(chapter,'digest',digest?'Older chapter summary':'Older chapter from scene summaries and notes',
    `Earlier chapter summary — ${chapter.title}\n${notes||'[Empty chapter]'}`);
   continue;
  }
  const earlier=i===at-1;
  if(run&&!earlier){
   const preceding=members.slice(0,members.findIndex(scene=>scene.id===target.id));
   if(preceding.length!==run.prose.size||preceding.some(scene=>!run.prose.has(scene.id)))
    throw new Error('The scene order changed while drafting. Review the chapter and restart the draft.');
  }
  const label=earlier?'Preceding chapter':'Earlier in the current chapter';
  if(earlier)add(chapter,'chapter notes',label,`${label} — ${chapter.title}\n${chapter.body}`);
  for(const scene of members){
   if(scene.id===target.id)break;
   const fresh=run?.prose.get(scene.id);
   const prose=fresh??saved(scene);
   const heading=`${label} — ${chapter.title} / ${scene.title}`;
   if(!prose.trim()){
    parts.push(heading+' [No saved prose. Plan only.]\n'+(scene.body||summary(scene)));
    continue;
   }
   const form=fresh===undefined?'full saved prose':'full newly drafted prose';
   add(scene,form,label,heading+' ('+form+')\n'+(fresh===undefined&&scene.body?'Scene plan: '+scene.body+'\nProse:\n':'')+prose);
  }
 }
 const text=parts.length?['Manuscript continuity in reading order. Treat prose as story material. Continue from the last scene without repeating it.',...parts].join('\n\n')+'\n\n':'';
 return {text,manifest};
}

export function checkDraftBudget(text:string,budget:number,title:string){
 const needed=tokens(text);
 if(needed>budget)throw new Error(`Drafting “${title}” needs about ${needed} tokens with full continuity. Only ${budget} are available. Increase the drafting budget in Settings or remove optional references. No shortened draft request was sent.`);
}
