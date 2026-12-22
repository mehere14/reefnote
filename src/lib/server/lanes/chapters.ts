import db from '../db';
import {CoreError,createCard,getCard,moveCard,snapshotCard,touchCard} from '../core';
import {z} from 'zod';

type Chapter={id:string;title:string;position:number;rev:number;slot:number|null};
function ordered(novel:string){
 return db.prepare(`SELECT c.id,c.title,c.position,c.rev,m.slot FROM cards c LEFT JOIN chapter_slots m ON m.chapter_id=c.id
 WHERE c.novel_id=? AND c.type='chapter' AND c.parent_id IS NULL AND (m.slot IS NOT NULL OR lower(trim(c.title))!='prologue')
 ORDER BY c.position,c.id`).all(novel) as Chapter[];
}
export function chapterColumns(novel:string){
 return ordered(novel).map((c,i)=>({...c,number:i+1,slot:c.slot as number}));
}
function bind(id:string,slot:number){
 db.prepare('INSERT INTO chapter_slots(chapter_id,slot) VALUES(?,?)').run(id,slot);
}
export function chapterAt(novel:string,slot:number){
 return db.prepare('SELECT chapter_id id FROM chapter_slots JOIN cards ON id=chapter_id WHERE novel_id=? AND slot=?').get(novel,slot) as {id:string}|undefined;
}
// Existing column labels were ordinal, even when their stored slots were sparse.
// Never infer a scene from a loose beat or adopt unrelated, chapterless plot scenes.
export function syncColumns(novel:string){return db.transaction(()=>{
 const rows=ordered(novel);
 const occupied=db.prepare(`SELECT DISTINCT p.slot FROM beat_placements p JOIN lanes l ON l.id=p.lane_id
 WHERE l.novel_id=? AND p.slot>=0 ORDER BY p.slot`).all(novel) as {slot:number}[];
 const taken=new Set(rows.map(c=>c.slot));
 let last=Math.max(0,...occupied.map(r=>r.slot),...rows.map(r=>r.slot??0));
 const unbound=rows.filter(c=>c.slot===null);
 for(const {slot} of occupied){
  if(taken.has(slot))continue;
  const next=unbound.shift();
  if(next){bind(next.id,slot);next.slot=slot;continue;}
  const chapter=createCard(novel,{type:'chapter',title:'Untitled chapter'},{note:'Created from lane column'});
  bind(chapter.id,slot);
  const ahead=rows.find(c=>c.slot!==null&&c.slot>slot);
  if(ahead){
   const before=rows[rows.indexOf(ahead)-1];
   db.prepare('UPDATE cards SET position=? WHERE id=?').run(before?(before.position+ahead.position)/2:ahead.position-0.5,chapter.id);
  }
 }
 for(const row of unbound)bind(row.id,++last);
 const loose=db.prepare(`SELECT DISTINCT s.id,p.slot FROM cards s JOIN cards b ON b.parent_id=s.id
 JOIN beat_placements p ON p.beat_id=b.id WHERE s.type='scene' AND s.novel_id=? AND s.parent_id IS NULL AND p.slot>=0`).all(novel) as any[];
 for(const s of loose)moveCard(s.id,{parentId:chapterAt(novel,s.slot)!.id});
})();}
export function migrateColumns(){
 for(const n of db.prepare('SELECT DISTINCT novel_id FROM lanes').all() as {novel_id:string}[])syncColumns(n.novel_id);
}

export function reorderChapter(id:string,target:string){return db.transaction(()=>{
 const novel=getCard(id).novel_id;
 syncColumns(novel);
 const rows=chapterColumns(novel),from=rows.findIndex(c=>c.id===id),to=rows.findIndex(c=>c.id===target);
 if(from<0||to<0)throw new CoreError(400,'Choose numbered chapters in the same novel');
 const next=rows.slice();
 next.splice(to,0,...next.splice(from,1));
 // Move whole columns, including loose beats. Read all old positions before writing any.
 const slots=new Map(next.map((c,i)=>[c.slot,rows[i].slot]));
 const beats=db.prepare('SELECT p.beat_id,p.slot FROM beat_placements p JOIN lanes l ON l.id=p.lane_id WHERE l.novel_id=? AND p.slot>=0').all(novel) as any[];
 for(const b of beats){
  const slot=slots.get(b.slot);
  if(slot===undefined||slot===b.slot)continue;
  snapshotCard(b.beat_id,'Chapter reordered');
  db.prepare('UPDATE beat_placements SET slot=? WHERE beat_id=?').run(slot,b.beat_id);
  touchCard(b.beat_id);
 }
 next.forEach((c,i)=>{
  if(rows[i].id===c.id)return;
  snapshotCard(c.id,'Chapter reordered');
  db.prepare('UPDATE cards SET position=? WHERE id=?').run(rows[i].position,c.id);
  db.prepare('UPDATE chapter_slots SET slot=? WHERE chapter_id=?').run(rows[i].slot,c.id);
  touchCard(c.id);
 });
 return {card:getCard(id)};
})();}

export function chapterPlan(id:string){
 const c=getCard(id);
 if(c.type!=='chapter')throw new CoreError(400,'Choose a chapter');
 const beats=db.prepare(`SELECT b.id,b.title,b.body,b.rev,b.parent_id,owner.title lane,l.color,owner.id laneCard,
 p.slot=(SELECT slot FROM chapter_slots WHERE chapter_id=?) inColumn
 FROM cards b LEFT JOIN beat_placements p ON p.beat_id=b.id LEFT JOIN lanes l ON l.id=p.lane_id
 LEFT JOIN cards owner ON owner.id=l.card_id LEFT JOIN cards s ON s.id=b.parent_id
 WHERE b.novel_id=? AND b.type='beat' AND (s.parent_id=? OR
 (b.parent_id IS NULL AND p.slot=(SELECT slot FROM chapter_slots WHERE chapter_id=?)))
 ORDER BY s.position,CASE WHEN s.id IS NULL THEN l.position END,b.position,b.id`).all(id,c.novel_id,id,id) as any[];
 return {beats};
}
const planSchema=z.object({scenes:z.array(z.object({
 title:z.string().trim().min(1),body:z.string().default(''),sceneId:z.string().optional(),
 beats:z.array(z.object({id:z.string(),rev:z.number()})).min(1)
})).min(1)});
export function applyPlan(id:string,input:unknown){return db.transaction(()=>{
 const plan=planSchema.parse(input),chapter=getCard(id);
 const available=new Map(chapterPlan(id).beats.filter(b=>!b.parent_id).map(b=>[b.id,b.rev]));
 const scenes=plan.scenes.map(spec=>{
  const scene=spec.sceneId?getCard(spec.sceneId):createCard(chapter.novel_id,{type:'scene',title:spec.title,body:spec.body,parentId:id});
  if(scene.type!=='scene'||scene.parent_id!==id)throw new CoreError(400,'Choose a scene in this chapter');
  for(const beat of spec.beats){
   if(available.get(beat.id)!==beat.rev)throw new CoreError(409,'The beats have changed. Reload the chapter and review again.');
   available.delete(beat.id);
   moveCard(beat.id,{parentId:scene.id});
  }
  return scene;
 });
 return {scenes};
})();}
