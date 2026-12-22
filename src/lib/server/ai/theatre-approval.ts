import {z} from 'zod';
import db from '../db';
import {acceptSuggestion} from './api';
import {getCard,getNovel} from '../core';

db.exec(`CREATE TABLE IF NOT EXISTS theatre_receipts (
 suggestion TEXT PRIMARY KEY REFERENCES suggestions(id) ON DELETE CASCADE,
 target TEXT, status TEXT NOT NULL, message TEXT NOT NULL, updated INTEGER NOT NULL)`);

const confirmation=z.object({branch:z.literal('main'),confirmed:z.literal(true),
 items:z.array(z.object({id:z.string().min(1),edits:z.string().optional()}).strict()).min(1).max(100)}).strict();

export function confirmChanges(novel:string,input:unknown){
 getNovel(novel);
 const {items}=confirmation.parse(input);
 const record=db.prepare('INSERT OR REPLACE INTO theatre_receipts VALUES(?,?,?,?,?)');
 const outcomes=[];
 for(const item of items){
  const row=db.prepare('SELECT * FROM suggestions WHERE id=? AND novel_id=?').get(item.id,novel) as any;
  try{
   if(!row)throw Error('Unknown proposal.');
   const prior=db.prepare("SELECT target FROM theatre_receipts WHERE suggestion=? AND status='verified'").get(item.id) as {target:string}|undefined;
   if(prior&&row.status==='accepted'){
    outcomes.push({id:item.id,status:'verified',target:prior.target});continue
   }
   const payload=JSON.parse(row.payload);
   if(!['create_card','update_card','add_link'].includes(row.action)||payload.field==='prose')throw Error('Review this change in Studio.');
   for(const id of [row.target_card_id,payload.parent_id,payload.from_id,payload.to_id,...(payload.links||[]).map((l:any)=>l.to_id)].filter(Boolean)){
    if(getCard(id).novel_id!==novel)throw Error('Invalid target.');
   }
   const target=db.transaction(()=>{
    const result=acceptSuggestion(item.id,{edits:item.edits});
    if(result.suggestion.status!=='accepted')throw Error('Unable to verify status.');
    if(row.action==='add_link'){
     const found=db.prepare('SELECT 1 FROM links WHERE novel_id=? AND from_id=? AND to_id=? AND label=?').get(novel,payload.from_id,payload.to_id,payload.label);
     if(!found)throw Error('Could not verify relationship.');
    }else{
     const saved=getCard(result.card.id);
     if(saved.novel_id!==novel||saved.rev!==result.card.rev||saved.body!==result.card.body||JSON.stringify(saved.fields)!==JSON.stringify(result.card.fields))throw Error('Could not verify card.');
    }
    const id=result.card?.id||payload.from_id;
    record.run(item.id,id,'verified','',Date.now());
    return id;
   })();
   outcomes.push({id:item.id,target,status:'verified'});
  }catch(err){
   const message=err instanceof Error?err.message:'Could not save change.';
   if(row&&row.status==='pending')record.run(item.id,null,'failed',message,Date.now());
   outcomes.push({id:item.id,status:'failed',message});
   for(const rest of items.slice(outcomes.length))outcomes.push({id:rest.id,status:'unattempted'});
   break;
  }
 }
 return Response.json({outcomes});
}

import {bodySections,sectionTarget} from '../../markdown-sections';
import {storeSuggestion} from './structure';
import {CoreError} from '../core';

const redirectSchema=z.object({branch:z.literal('main'),id:z.string(),card:z.string(),field:z.string(),text:z.string().trim().min(1)}).strict();
export function retarget(novel:string,input:unknown){
 const op=redirectSchema.parse(input);
 return db.transaction(()=>{
  const old=db.prepare("SELECT * FROM suggestions WHERE novel_id=? AND id=? AND status='pending'").get(novel,op.id) as any;
  if(!old||!['create_card','update_card'].includes(old.action)||JSON.parse(old.payload).field==='prose')throw new CoreError(409,'Proposal unavailable.');
  const card=getCard(op.card);
  if(card.novel_id!==novel||op.field!=='body'&&!bodySections(card.body).some(s=>sectionTarget(s)===op.field))throw new CoreError(400,'Invalid destination.');
  const next=storeSuggestion(novel,old.scope,'update_card',{field:op.field,mode:'append',text:op.text},
   'Add to '+card.title,'You redirected this fact. The previous destination is unchanged.',card.id,old.turn_id);
  if(!next)throw new CoreError(409,'An equivalent change already exists or was rejected.');
  db.prepare("UPDATE suggestions SET status='superseded',resolved_at=? WHERE id=?").run(Date.now(),old.id);
  db.prepare("UPDATE theatre_decisions SET proposals=replace(proposals,?,?) WHERE novel_id=?").run(old.id,next.id,novel);
  return Response.json(next);
 })();
}
