import {z} from 'zod';
import {createHash,randomUUID} from 'node:crypto';
import db from '../db';
import {CoreError,getCard,updateCard,touchCard,createLink,removeLink} from '../core';
import {rebuildMentions} from '../subplots/indexing';
import {confirmChanges} from './theatre-approval';
import {withoutJobs} from '../queue';
import {rememberApproval,reopenApproval} from './theatre-memory';
import {cardMerge} from './theatre-merge';

db.exec('CREATE TABLE IF NOT EXISTS theatre_batches(id TEXT PRIMARY KEY, novel TEXT, changes TEXT, restored INTEGER DEFAULT 0)');
const shape=z.object({branch:z.literal('main'),action:z.enum(['preview','apply','restore']),
 items:z.array(z.object({id:z.string(),edits:z.string().optional()})).max(100).default([]),
 remove:z.string().optional(),into:z.string().optional(),resolve:z.record(z.string(),z.enum(['kept','removed','both'])).optional(),token:z.string().optional(),confirmed:z.boolean().optional()}).strict();
type Request=z.infer<typeof shape>;
function stop(message:string):never{throw new CoreError(409,message)}
function snapshot(n:string){
 const cards=db.prepare('SELECT id,title,type,body,fields,aliases,parent_id,rev FROM cards WHERE novel_id=? ORDER BY id').all(n) as any[];
 const links=db.prepare('SELECT * FROM links WHERE novel_id=? ORDER BY id').all(n) as any[];
 return {cards:Object.fromEntries(cards.map(c=>[c.id,c])),links};
}
export function safeLeaf(n:string,id:string){
 const c=getCard(id);
 if(c.novel_id!==n||!['object','setting','character','rule','event','relationship','secret','theme','question'].includes(c.type))stop('Choose a standalone story card.');
 const refs=db.prepare(`SELECT m.name AS t,f."from" AS col FROM sqlite_master m,pragma_foreign_key_list(m.name) f
 WHERE m.type='table' AND f."table"='cards' AND m.name NOT IN ('links','versions','mentions','suggestions')`).all() as any[];
 for(const {t,col} of refs)if(db.prepare('SELECT 1 FROM "'+t+'" WHERE "'+col+'"=?').get(id))stop('Resolve dependent records in '+t+' before removing this card.');
 // Settled suggestions are history and return with a restore. An undecided one still needs the author.
 if(db.prepare("SELECT 1 FROM suggestions WHERE target_card_id=? AND status='pending'").get(id))stop('Review or dismiss the pending suggestion for “'+c.title+'” first.');
 if(db.prepare("SELECT 1 FROM links WHERE (from_id=? OR to_id=?) AND label IN ('POV','uses_style','member_of')").get(id,id))stop('Resolve special links in Studio first.');
 return c;
}
function affected(links:any[],ids:string[]){return links.filter(l=>ids.includes(l.from_id)||ids.includes(l.to_id))}
function run(n:string,op:Request){
 const before=snapshot(n),seen=new Set<string>();
 if(!op.items.length&&!op.remove)stop('Select at least one change.');
 const rows=op.items.map(({id})=>{
  const row=db.prepare("SELECT * FROM suggestions WHERE novel_id=? AND id=? AND status='pending'").get(n,id) as any;
  if(!row||seen.has(id))stop('Refresh the proposals.');
  seen.add(id);
  const p=JSON.parse(row.payload);
  if(row.target_card_id&&before.cards[row.target_card_id]?.rev!==row.base_rev)stop('A target changed. Review a fresh proposal.');
  if(row.action==='create_card'&&!['object','setting','character','rule','event','relationship','secret','theme','question'].includes(p.type))stop('Review structural additions in Studio.');
  if(row.action==='update_card'&&(!p.field||p.field==='prose'||['plot','beat','style'].includes(before.cards[row.target_card_id].type)))stop('Review this change in Studio.');
  return {...row,p};
 });
 const token=createHash('sha256').update(JSON.stringify([before,rows,op.items,op.remove,op.into,op.resolve])).digest('hex');
 if(op.action==='apply'&&op.token!==token)stop('The book or selection changed. Preview again.');
 const outcomes=[];
 for(const [i,row] of rows.entries()){
  if(row.target_card_id){
   const prior=rows.slice(0,i).filter(r=>r.target_card_id===row.target_card_id&&r.action==='update_card');
   if(row.action==='update_card'&&prior.some(r=>(r.p.field===row.p.field||[r.p.field,row.p.field].includes('body'))&&row.p.mode==='replace'))stop('Separate overlapping replacements.');
   db.prepare('UPDATE suggestions SET base_rev=? WHERE id=?').run(getCard(row.target_card_id).rev,row.id);
  }
  confirmChanges(n,{branch:'main',confirmed:true,items:[op.items[i]]});
  const receipt=db.prepare("SELECT target FROM theatre_receipts WHERE suggestion=? AND status='verified'").get(row.id) as any;
  if(!receipt)stop('Could not verify '+row.what);
  if(op.action==='apply')rememberApproval(n,row,row.action==='add_link'?'':String(op.items[i].edits??row.p.text??row.p.body??'').slice(0,1000),receipt.target);
  outcomes.push({id:row.id,status:'verified',target:receipt.target});
 }
 let removed,merge;
 if(op.remove){
  const c=safeLeaf(n,op.remove);
  const links=affected(before.links,[c.id]);
  if(rows.some(r=>JSON.stringify(r.p).includes(c.id)||r.target_card_id===c.id))stop('Separate edits to the removed card.');
  if(op.into){
   const target=getCard(op.into);
   if(target.novel_id!==n||target.id===c.id||target.type!==c.type)stop('Choose a different card of the same kind.');
   const result=cardMerge(target,c,op.resolve);
   if(result.conflicts.length)stop('Both cards fill in '+result.conflicts.map(x=>x.field).join(', ')+' differently. Choose what to keep first.');
   if(result.missing.length)stop('The merged card would lose “'+result.missing[0].text.slice(0,120)+'”. Nothing was changed.');
   updateCard(target.id,{fields:result.fields,aliases:result.aliases,body:result.body});
   merge={from:c.title,into:target.title,added:result.onlyRemoved,dropped:result.dropped};
  }
  for(const l of links){
   removeLink(l.id);
   if(op.into){
    const fromId=l.from_id===c.id?op.into:l.from_id,toId=l.to_id===c.id?op.into:l.to_id;
    if(fromId!==toId&&!db.prepare('SELECT 1 FROM links WHERE from_id=? AND to_id=? AND label=?').get(fromId,toId,l.label))createLink({fromId,toId,label:l.label});
   }
  }
  removed={card:db.prepare('SELECT * FROM cards WHERE id=?').get(c.id),versions:db.prepare('SELECT *,hex(snapshot) AS bytes FROM versions WHERE card_id=?').all(c.id).map((v:any)=>({...v,snapshot:undefined})),
   suggestions:db.prepare('SELECT * FROM suggestions WHERE target_card_id=? ORDER BY rowid').all(c.id),
   receipts:db.prepare('SELECT r.* FROM theatre_receipts r JOIN suggestions s ON s.id=r.suggestion WHERE s.target_card_id=?').all(c.id)};
  const named=db.prepare('SELECT DISTINCT element_id FROM mentions WHERE card_id=?').pluck().all(c.id) as string[];
  db.prepare('DELETE FROM cards WHERE novel_id=? AND id=?').run(n,c.id);
  // Scenes that used the old name now refer to the merged card.
  for(const scene of named)rebuildMentions(scene);
 }
 const after=snapshot(n);
 const ids=[...new Set([...Object.keys(before.cards),...Object.keys(after.cards)])].filter(id=>before.cards[id]?.rev!==after.cards[id]?.rev);
 const changes=ids.map(id=>({id,before:before.cards[id],after:after.cards[id]}));
 const old=affected(before.links,ids),next=affected(after.links,ids);
 const names=(links:any[],book:typeof before)=>links.map(l=>book.cards[l.from_id].title+' → '+l.label+' → '+book.cards[l.to_id].title);
 const batch=randomUUID();
 if(op.action==='apply')db.prepare('INSERT INTO theatre_batches(id,novel,changes) VALUES(?,?,?)').run(batch,n,JSON.stringify({changes,old,next,removed,outcomes}));
 return {changes,linksBefore:names(old,before),linksAfter:names(next,after),token,batch,outcomes,merge};
}
function restore(n:string,op:Request){
 const row=db.prepare('SELECT changes FROM theatre_batches WHERE novel=? AND id=? AND restored=0').get(n,op.token) as any;
 if(!row)stop('No matching undo.');
 const {changes,old,next,removed,outcomes}=JSON.parse(row.changes);
 const current=snapshot(n),ids=changes.map((x:any)=>x.id);
 if(JSON.stringify(affected(current.links,ids))!==JSON.stringify(next))stop('Relationships changed. Restore stopped.');
 for(const {id,after,before} of changes){
  if(JSON.stringify(current.cards[id])!==JSON.stringify(after))stop('A card changed. Restore stopped.');
  if(!before)safeLeaf(n,id);
 }
 for(const l of next)db.prepare('DELETE FROM links WHERE id=? AND novel_id=?').run(l.id,n);
 if(removed){
  const insert=(table:string,row:any)=>{const keys=Object.keys(row);db.prepare('INSERT INTO '+table+' ('+keys.join(',')+') VALUES ('+keys.map(k=>'@'+k).join(',')+')').run(row)};
  insert('cards',removed.card);
  // Batches saved before suggestions were kept have neither list.
  for(const row of removed.suggestions||[])insert('suggestions',row);
  for(const row of removed.receipts||[])insert('theatre_receipts',row);
  for(const v of removed.versions)db.prepare('INSERT INTO versions(id,card_id,note,snapshot,source,suggestion_id,created_at) VALUES(?,?,?,?,?,?,?)').run(v.id,v.card_id,v.note,Buffer.from(v.bytes,'hex'),v.source,v.suggestion_id,v.created_at);
 }
 for(const {id,before} of changes){
  if(!before)db.prepare('DELETE FROM cards WHERE id=? AND novel_id=?').run(id,n);
  else{
   db.prepare('UPDATE cards SET body=?,fields=?,aliases=? WHERE id=? AND novel_id=?').run(before.body,before.fields,before.aliases,id,n);
   touchCard(id);
  }
 }
 for(const l of old)db.prepare('INSERT INTO links(id,novel_id,from_id,to_id,label,created_at) VALUES(@id,@novel_id,@from_id,@to_id,@label,@created_at)').run(l);
 for(const {id} of outcomes){
  db.prepare("UPDATE suggestions SET status='pending',resolved_at=NULL,base_rev=coalesce((SELECT rev FROM cards WHERE id=target_card_id),0) WHERE id=? AND novel_id=?").run(id,n);
  db.prepare('DELETE FROM theatre_receipts WHERE suggestion=?').run(id);
  reopenApproval(n,id);
 }
 for(const s of db.prepare("SELECT id FROM cards WHERE novel_id=? AND type='scene'").all(n) as any[])rebuildMentions(s.id);
 db.prepare('UPDATE theatre_batches SET restored=1 WHERE id=?').run(op.token);
 return {restored:true};
}
export function theatreBatch(n:string,input:unknown){
 const op=shape.parse(input);
 if(op.action!=='preview'&&(!op.confirmed||!op.token))stop('Confirm the reviewed changes.');
 if(op.action==='preview'){
  let result;
  const rollback=Symbol();
  try{withoutJobs(()=>db.transaction(()=>{result=run(n,op);throw rollback})())}catch(e){if(e!==rollback)throw e}
  return Response.json(result);
 }
 return Response.json(db.transaction(()=>op.action==='restore'?restore(n,op):run(n,op)).immediate());
}
