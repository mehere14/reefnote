import db from '../db';
import {CoreError,deleteCard,getCard,refreshFTS,updateCard} from '../core';
import {mergeBodies} from '../../markdown-sections';

/** Everything that goes with a card, kept so that Undo can put it back exactly, history and all. */
export type Gone={id:string;title:string;rows:{table:string;row:Record<string,unknown>}[];nulls:{table:string;rowid:number;column:string;value:unknown}[];chats:string[];flags:string[];
 /** For a merge: the links made on the card that stayed, and the places that now point to it. */
 links:string[];moved:{table:string;rowids:number[]}[]};
type Key={child:string;column:string;to:string;rule:string};
const q=(name:string)=>'"'+name.replaceAll('"','""')+'"';
const keep=(row:any)=>Object.fromEntries(Object.entries(row).filter(([k])=>k!=='_rowid').map(([k,v])=>[k,Buffer.isBuffer(v)?{blob:v.toString('base64')}:v]));
const back=(v:any)=>v&&typeof v==='object'&&'blob' in v?Buffer.from(v.blob,'base64'):v;
function keysTo(parent:string):Key[]{
 const tables=(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND sql NOT LIKE 'CREATE VIRTUAL%'").all() as {name:string}[]).map(t=>t.name);
 return tables.flatMap(child=>(db.prepare(`PRAGMA foreign_key_list(${q(child)})`).all() as any[]).filter(k=>k.table===parent).map(k=>({child,column:k.from,to:k.to||'id',rule:k.on_delete})));
}
/** The database knows what a card's removal takes with it, so it is asked, and nothing has to be listed here by hand. */
function snapshot(id:string):Gone{
 const card=db.prepare('SELECT * FROM cards WHERE id=?').get(id) as any,known=new Map<string,Key[]>(),seen=new Set<string>();
 const gone:Gone={id,title:card.title,rows:[],nulls:[],chats:(db.prepare('SELECT id FROM chats WHERE scope=? AND archived_at IS NULL').all(id) as {id:string}[]).map(c=>c.id),flags:[],links:[],moved:[]};
 const queue:{table:string;row:any}[]=[{table:'cards',row:card}];
 while(queue.length){
  const {table,row}=queue.shift()!;gone.rows.push({table,row:keep(row)});
  if(!known.has(table))known.set(table,keysTo(table));
  for(const k of known.get(table)!)for(const found of db.prepare(`SELECT rowid _rowid,* FROM ${q(k.child)} WHERE ${q(k.column)}=?`).all(row[k.to]) as any[]){
   if(k.rule==='SET NULL'){gone.nulls.push({table:k.child,rowid:found._rowid,column:k.column,value:found[k.column]});continue}
   if(k.rule!=='CASCADE'||seen.has(k.child+found._rowid))continue;
   seen.add(k.child+found._rowid);queue.push({table:k.child,row:found});
  }
 }
 return gone;
}
/** Scenes, chapters and beats hold the writing and the plot, so they are only ever removed by hand in the story bible. */
const removable=['character','group','relationship','arc','setting','rule','object','event','plot','secret','theme','question'];
export function whyNotRemove(card:{id:string;type:string;title:string}){
 if(!removable.includes(card.type))return '“'+card.title+'” is a '+card.type+', so it can only be deleted in the story bible.';
 if(db.prepare('SELECT 1 FROM cards WHERE parent_id=?').get(card.id))return '“'+card.title+'” has other cards inside it. Move them first.';
 return '';
}
function away(gone:Gone){
 const last=(db.prepare('SELECT coalesce(max(rowid),0) n FROM suggestions').get() as {n:number}).n;
 deleteCard(gone.id);
 gone.flags=(db.prepare("SELECT id FROM suggestions WHERE rowid>? AND action='flag_issue'").all(last) as {id:string}[]).map(f=>f.id);
 return gone;
}
const allowed=(id:string)=>{const card=getCard(id),no=whyNotRemove(card);if(no)throw new CoreError(409,no+' Nothing was saved.')};
export function removeCard(id:string){allowed(id);return away(snapshot(id))}

const shared=['element_cards','turning_point_cards','plot_cards','lanes'];
/** Two cards for one thing become one. Every word and link of the first goes to the second. */
export function mergeCard(id:string,into:string,meta:{source:string;note:string}){
 allowed(id);
 const gone=snapshot(id),from=getCard(id),to=getCard(into);
 if(from.type!==to.type||id===into)throw new CoreError(409,'Only two cards of the same kind can be merged. Nothing was saved.');
 const aliases=[...new Set([...to.aliases,from.title,...from.aliases])].filter(a=>a.toLowerCase()!==to.title.toLowerCase());
 const fields={...from.fields,...Object.fromEntries(Object.entries(to.fields).filter(([,v])=>v))};
 updateCard(into,{body:mergeBodies(to.body,from.body),aliases,fields,baseRev:to.rev},meta);
 const links=db.prepare('SELECT * FROM links WHERE from_id=? OR to_id=?').all(id,id) as any[];
 db.prepare('DELETE FROM links WHERE from_id=? OR to_id=?').run(id,id);
 const add=db.prepare('INSERT OR IGNORE INTO links(id,novel_id,from_id,to_id,label,created_at) VALUES(?,?,?,?,?,?)');
 for(const l of links){
  const a=l.from_id===id?into:l.from_id,b=l.to_id===id?into:l.to_id,key='m'+l.id;
  if(a!==b&&add.run(key,l.novel_id,a,b,l.label,l.created_at).changes)gone.links.push(key);
 }
 for(const table of shared){
  const rows=(db.prepare(`SELECT rowid r FROM ${table} WHERE card_id=?`).all(id) as {r:number}[]).map(x=>x.r),move=db.prepare(`UPDATE OR IGNORE ${table} SET card_id=? WHERE rowid=?`);
  const rowids=rows.filter(r=>move.run(into,r).changes);
  if(rowids.length)gone.moved.push({table,rowids});
 }
 return away(gone);
}
export function putBack(gone:Gone){
 if(db.prepare('SELECT 1 FROM cards WHERE id=?').get(gone.id))throw new CoreError(409,'“'+gone.title+'” is in your book already.');
 // Rows can point at each other, so they are only checked once all of them are in.
 db.pragma('defer_foreign_keys=ON');
 for(const id of gone.links)db.prepare('DELETE FROM links WHERE id=?').run(id);
 const put=({table,row}:Gone['rows'][number])=>{const names=Object.keys(row);db.prepare(`INSERT OR IGNORE INTO ${q(table)}(${names.map(q).join(',')}) VALUES(${names.map(()=>'?').join(',')})`).run(...names.map(n=>back(row[n])))};
 put(gone.rows[0]);
 for(const {table,rowids} of gone.moved)for(const r of rowids)db.prepare(`UPDATE ${q(table)} SET card_id=? WHERE rowid=?`).run(gone.id,r);
 gone.rows.slice(1).forEach(put);
 for(const n of gone.nulls)db.prepare(`UPDATE ${q(n.table)} SET ${q(n.column)}=? WHERE rowid=? AND ${q(n.column)} IS NULL`).run(n.value,n.rowid);
 for(const id of gone.chats)db.prepare('UPDATE OR IGNORE chats SET archived_at=NULL WHERE id=?').run(id);
 for(const id of gone.flags)db.prepare("UPDATE suggestions SET status='superseded',resolved_at=? WHERE id=?").run(Date.now(),id);
 refreshFTS(gone.id);
}
