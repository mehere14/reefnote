import {createHash} from 'node:crypto';
import {ulid} from 'ulid';
import db from '../db';
import {CoreError,createCard,createLink,deleteCard,getCard,removeLink,saveProse,updateCard} from '../core';
import {withoutJobs} from '../queue';
import {addTP,approve,createSubplot,deleteTP,editSubplot,getSubplot,getTP} from '../subplots/service';
import {applyChange,takeBook,type Book,type Change} from './alternate-book';
import {memory} from './theatre-memory';

/**
 * Brings selected discoveries from an alternate story into the author's book, and takes them out again.
 * Every write goes through the same services Studio uses. A selection is saved whole or not at all.
 */
db.exec(`CREATE TABLE IF NOT EXISTS theatre_alternate_merges(
 id TEXT PRIMARY KEY, alternate_id TEXT NOT NULL REFERENCES theatre_alternates(id) ON DELETE CASCADE,
 receipt TEXT NOT NULL, restored INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL);
 CREATE INDEX IF NOT EXISTS theatre_alternate_merges_of ON theatre_alternate_merges(alternate_id)`);

type Kind='notes'|'prose'|'card'|'link'|'new_plot'|'premise'|'start'|'end'|'point';
/** One difference between an alternate and the book it started from. */
export type Difference={key:string;kind:Kind;id:string;title:string;start:string|null;text:string};
export type Discovery={key:string;kind:Kind;title:string;state:'ready'|'changed'|'same'|'blocked';reason?:string;
 start:string|null;alternate:string;book:string|null;combined?:string;needs:string[]};
type Receipt={map:Record<string,string>;merged:Record<string,string>;titles:string[];decision?:string;
 texts:{id:string;part:'notes'|'prose';title:string;before:string;after:string}[];
 cards:{id:string;title:string;notes:string;prose:string|null}[];links:string[];
 plots:{id:string;title:string;premise:string;start:string;end:string}[];points:{id:string;text:string}[];
 plotTexts:{id:string;part:'premise'|'start'|'end';title:string;before:string;after:string;status:string;points:Flag[];scenes:Flag[]}[]};
type Flag={id:string;status:string;review_reason:string};
const plotParts=['premise','start','end'] as const,partNames={premise:'premise',start:'beginning',end:'ending'};
const columns={premise:'premise',start:'start_state',end:'end_state'} as const;
const linkKey=(l:Book['links'][number])=>'link:'+JSON.stringify([l.from,l.label,l.to]);

export function differences(base:Book,book:Book):Difference[]{
 const found:Difference[]=[],title=new Map(book.cards.map(c=>[c.id,c.title]));
 for(const c of book.cards){
  const old=base.cards.find(x=>x.id===c.id);
  if(!old)found.push({key:'card:'+c.id,kind:'card',id:c.id,title:c.title,start:null,text:c.notes});
  else if(old.notes!==c.notes)found.push({key:'notes:'+c.id,kind:'notes',id:c.id,title:c.title,start:old.notes,text:c.notes});
  if(c.prose!==null&&c.prose!==(old?.prose||''))found.push({key:'prose:'+c.id,kind:'prose',id:c.id,title:c.title,start:old?.prose||'',text:c.prose});
 }
 for(const p of book.plots){
  const old=base.plots.find(x=>x.id===p.id);
  if(!old)found.push({key:'new_plot:'+p.id,kind:'new_plot',id:p.id,title:p.title,start:null,text:p.premise});
  for(const part of plotParts)if(old?old[part]!==p[part]:part!=='premise'&&p[part])found.push({key:part+':'+p.id,kind:part,id:p.id,title:p.title+' · '+partNames[part],start:old?old[part]:'',text:p[part]});
  for(const x of p.points)if(!old?.points.some(y=>y.id===x.id))found.push({key:'point:'+x.id,kind:'point',id:x.id,title:p.title+' · turning point',start:null,text:x.text});
 }
 const known=new Set(base.links.map(linkKey));
 for(const l of book.links)if(!known.has(linkKey(l))){const text=`${title.get(l.from)} → ${l.label} → ${title.get(l.to)}`;found.push({key:linkKey(l),kind:'link',id:linkKey(l),title:text,start:null,text})}
 return found;
}
/** The wording one side has for a difference found on either side. */
function wording(book:Book,d:Difference):string|null{
 if(d.kind==='link')return book.links.some(l=>linkKey(l)===d.key)?d.text:null;
 if(d.kind==='point')return book.plots.flatMap(p=>p.points).find(x=>x.id===d.id)?.text??null;
 const card=book.cards.find(c=>c.id===d.id),plot=book.plots.find(p=>p.id===d.id);
 if(d.kind==='prose')return card?.prose??null;
 if(d.kind==='notes'||d.kind==='card')return card?.notes??null;
 return plot?plot[d.kind==='new_plot'?'premise':d.kind]:null;
}
export type Side={title:string;base:Book;book:Book};
export function compareSides(left:Side,right:Side){
 const found=new Map([...differences(left.base,left.book),...differences(right.base,right.book)].map(d=>[d.key,d]));
 const items=[...found.values()].map(d=>({kind:d.kind,title:d.title,start:d.start,left:wording(left.book,d),right:wording(right.book,d)}));
 return {left:left.title,right:right.title,sameStart:fingerprint(left.base)===fingerprint(right.base),
  shared:items.filter(i=>i.left===i.right).length,items:items.filter(i=>i.left!==i.right)};
}
const fingerprint=(book:Book)=>createHash('sha256').update(JSON.stringify({...book,at:0,from:0})).digest('hex');

type Merge={id:string;alternate_id:string;receipt:string;restored:number;created:number};
const mergesOf=(alternate:string)=>db.prepare('SELECT * FROM theatre_alternate_merges WHERE alternate_id=? ORDER BY rowid').all(alternate) as Merge[];
export const listMerges=(alternate:string)=>mergesOf(alternate).map(m=>({id:m.id,at:m.created,restored:!!m.restored,titles:(JSON.parse(m.receipt) as Receipt).titles})).reverse();

/** The author's own edits, reapplied to what the book says now. Undefined when any of them no longer fits. */
function combine(d:Difference,now:string,log:Change[]){
 if(d.kind!=='notes'&&d.kind!=='prose')return;
 const steps=log.filter(c=>(c.kind==='edit'||c.kind==='write')&&c.target===d.id&&c.part===d.kind);
 if(!steps.length||steps.some(c=>c.kind!=='edit'))return;
 const book={cards:[{id:d.id,title:d.title,notes:now,prose:now}],links:[],plots:[]} as unknown as Book;
 try{for(const c of steps)applyChange(book,c)}catch(error){if(error instanceof CoreError)return;throw error}
 return book.cards[0][d.kind as 'notes'|'prose']!;
}
function survey(alternate:string,base:Book,book:Book,log:Change[],now:Book){
 const map=new Map<string,string>(),merged=new Map<string,string>();
 for(const m of mergesOf(alternate))if(!m.restored){const r:Receipt=JSON.parse(m.receipt);for(const [a,b] of Object.entries(r.map))map.set(a,b);for(const [k,v] of Object.entries(r.merged))merged.set(k,v)}
 const present=new Set([...now.cards.map(c=>c.id),...now.plots.flatMap(p=>[p.id,...p.points.map(x=>x.id)])]);
 const original=new Set([...base.cards,...base.plots].map(x=>x.id));
 const where=(id:string)=>{const to=original.has(id)?id:map.get(id);return to&&present.has(to)?to:undefined};
 const names=new Map([...book.cards,...book.plots].map(x=>[x.id,x.title]));
 const rows=differences(base,book).flatMap((d):Difference[]=>{
  // A card or plot already brought in can be developed further in the alternate.
  if((d.kind==='card'||d.kind==='new_plot')&&where(d.id)&&merged.has(d.key)&&merged.get(d.key)!==d.text){
   const kind=d.kind==='card'?'notes':'premise';
   return [{...d,key:kind+':'+d.id,kind,start:merged.get(kind+':'+d.id)??merged.get(d.key)!}];
  }
  return [d];
 });
 const discoveries=rows.map((d):Discovery=>{
  const out:Discovery={key:d.key,kind:d.kind,title:d.title,state:'ready',start:d.start,alternate:d.text,book:null,needs:[]};
  const need=(id:string)=>{
   if(where(id))return;
   if(original.has(id)){out.state='blocked';out.reason='“'+names.get(id)+'” is no longer in your book.'}
   else if(!out.needs.includes(id))out.needs.push(id);
  };
  if(d.kind==='link'){
   const l=book.links.find(l=>linkKey(l)===d.key)!,from=where(l.from),to=where(l.to);
   if(['POV','uses_style'].includes(l.label)){out.state='blocked';out.reason='Set a point of view or style in Studio.';return out}
   need(l.from);need(l.to);
   if(from&&to&&now.links.some(x=>x.from===from&&x.to===to&&x.label===l.label))out.state='same';
   return out;
  }
  if(d.kind==='point'){
   const plot=book.plots.find(p=>p.points.some(x=>x.id===d.id))!;
   if(where(d.id)||map.has(d.id)&&present.has(map.get(d.id)!)){out.state='same';return out}
   need(plot.id);
   const target=where(plot.id);
   if(target&&getSubplot(target).status!=='approved'){out.state='blocked';out.reason='Approve the premise of “'+plot.title+'” in Studio first.'}
   return out;
  }
  if(d.kind==='card'||d.kind==='new_plot'){
   if(where(d.id)){out.state='same';return out}
   const type=book.cards.find(c=>c.id===d.id)?.type,same=(t:string)=>t.trim().toLowerCase()===d.title.trim().toLowerCase();
   const twin=d.kind==='card'?now.cards.find(c=>c.type===type&&same(c.title))?.notes:now.plots.find(p=>same(p.title))?.premise;
   const parent=book.cards.find(c=>c.id===d.id)?.parent;
   if(parent)need(parent);
   if(twin!==undefined&&out.state!=='blocked'){out.state='changed';out.book=twin;out.reason='Your book already has one with this name.'}
   return out;
  }
  const target=where(d.id);
  if(!target){need(d.id);return out}
  const current=wording(now,{...d,id:target})!;
  out.book=current;
  out.start=merged.get(d.key)??d.start;
  if(current===d.text||merged.get(d.key)===d.text)out.state='same';
  else if(current!==out.start){
   out.state='changed';out.reason='Your book changed here after this alternate began.';
   const combined=combine(d,current,log);
   if(combined!==undefined&&combined!==d.text&&combined!==current)out.combined=combined;
  }
  return out;
 });
 return {discoveries,where,names};
}
export function discoveriesOf(novel:string,alternate:string,base:Book,book:Book,log:Change[]){
 const {discoveries,names}=survey(alternate,base,book,log,takeBook(novel));
 return discoveries.map(d=>({...d,needs:d.needs.map(id=>names.get(id)!)}));
}

export type Pick={key:string;use?:'alternate'|'combined';text?:string};
type Source={id:string;novel:string;rev:number;title:string;base:Book;book:Book;log:Change[]};
const flags=(sql:string,id:string)=>db.prepare(sql).all(id) as Flag[];
const pointFlags='SELECT id,status,review_reason FROM turning_points WHERE subplot_id=?',sceneFlags='SELECT scene_id id,status,review_reason FROM elements WHERE subplot_id=?';

function run(source:Source,picks:Pick[]):Receipt{
 const now=takeBook(source.novel),{discoveries,where,names}=survey(source.id,source.base,source.book,source.log,now);
 const wanted=new Map(picks.map(p=>[p.key,p]));
 if(wanted.size!==picks.length)throw new CoreError(400,'A discovery was selected twice.');
 const chosen=discoveries.filter(d=>wanted.has(d.key));
 if(chosen.length!==picks.length)throw new CoreError(409,'A selected discovery is no longer in this alternate. Reload it.');
 const adding=new Set(chosen.filter(d=>d.kind==='card'||d.kind==='new_plot').map(d=>d.key.slice(d.kind.length+1)));
 const text=new Map<string,string>();
 for(const d of chosen){
  const pick=wanted.get(d.key)!;
  if(d.state==='blocked')throw new CoreError(409,d.reason!);
  if(d.state==='same')throw new CoreError(409,'“'+d.title+'” is already in your book.');
  const missing=d.needs.find(id=>!adding.has(id));
  if(missing)throw new CoreError(409,'Include “'+names.get(missing)+'” as well.');
  if(d.state==='changed'&&!pick.use&&pick.text===undefined)throw new CoreError(409,'“'+d.title+'” · '+d.reason+' Choose which wording to use.');
  if(pick.use==='combined'&&d.combined===undefined)throw new CoreError(409,'The two versions of “'+d.title+'” cannot be combined automatically.');
  text.set(d.key,pick.text??(pick.use==='combined'?d.combined!:d.alternate));
 }
 const meta={source:'suggestion',note:'From the alternate “'+source.title.slice(0,120)+'”'};
 const receipt:Receipt={map:{},merged:{},titles:chosen.map(d=>d.title),texts:[],cards:[],links:[],plots:[],points:[],plotTexts:[]};
 const at=(id:string)=>receipt.map[id]||where(id)!;
 const of=(kind:Kind)=>chosen.filter(d=>d.kind===kind).map(d=>({d,id:d.key.slice(kind.length+1),text:text.get(d.key)!}));
 for(const {d,id,text} of of('card')){
  const c=source.book.cards.find(c=>c.id===id)!;
  receipt.map[id]=createCard(source.novel,{type:c.type,title:c.title,body:text,parentId:c.parent&&at(c.parent)},meta).id;
  receipt.merged[d.key]=d.alternate;
 }
 for(const {d,id,text} of of('new_plot')){
  const p=createSubplot(source.novel,{title:d.title,premise:text,theme:'',start_state:'',end_state:''});
  // The author has just reviewed and confirmed this exact text.
  approve('subplot',p.id,getSubplot(p.id).rev);
  receipt.map[id]=p.id;receipt.merged[d.key]=d.alternate;
 }
 for(const {d,id,text} of of('notes')){
  const card=getCard(at(id));
  updateCard(card.id,{body:text,baseRev:card.rev},meta);
  receipt.texts.push({id:card.id,part:'notes',title:card.title,before:card.body,after:text});receipt.merged[d.key]=d.alternate;
 }
 for(const {d,id,text} of of('prose')){
  const card=getCard(at(id)),old=db.prepare('SELECT text,rev FROM scene_prose WHERE scene_id=?').get(card.id) as {text:string;rev:number};
  saveProse(card.id,{text,baseRev:old.rev},meta);
  if(!receipt.map[id])receipt.texts.push({id:card.id,part:'prose',title:card.title,before:old.text,after:text});
  receipt.merged[d.key]=d.alternate;
 }
 for(const part of plotParts)for(const {d,id,text} of of(part)){
  const plot=getSubplot(at(id));
  const before={status:plot.status,points:flags(pointFlags,plot.id),scenes:flags(sceneFlags,plot.id)};
  editSubplot(plot.id,{[columns[part]]:text,baseRev:plot.rev});
  if(plot.status==='approved')approve('subplot',plot.id,getSubplot(plot.id).rev);
  if(!receipt.map[id])receipt.plotTexts.push({id:plot.id,part,title:d.title,before:plot[columns[part]],after:text,...before});
  receipt.merged[d.key]=d.alternate;
 }
 for(const {d,id,text} of of('point')){
  const plot=source.book.plots.find(p=>p.points.some(x=>x.id===id))!,point=addTP(at(plot.id),{text});
  approve('turning_point',point.id,point.rev);
  receipt.map[id]=point.id;receipt.merged[d.key]=d.alternate;receipt.points.push({id:point.id,text});
 }
 for(const {d} of of('link')){
  const l=source.book.links.find(l=>linkKey(l)===d.key)!;
  receipt.links.push((createLink({fromId:at(l.from),toId:at(l.to),label:l.label},meta) as {id:string}).id);receipt.merged[d.key]=d.alternate;
 }
 // Check the stored result, not the intention.
 const after=takeBook(source.novel);
 for(const d of chosen)if(d.kind!=='link'){
  const id=d.key.slice(d.kind.length+1),stored=wording(after,{key:d.key,kind:d.kind,id:at(id),title:d.title,start:null,text:''}),filled=d.kind==='card'&&!text.get(d.key);
  if(stored===null||!filled&&stored!==text.get(d.key))throw new CoreError(500,'Could not verify “'+d.title+'”. Nothing was changed.');
 }
 for(const {id} of of('card')){const c=after.cards.find(c=>c.id===receipt.map[id])!;receipt.cards.push({id:c.id,title:c.title,notes:c.notes,prose:c.prose})}
 for(const {id} of of('new_plot')){const {title,premise,start,end}=after.plots.find(p=>p.id===receipt.map[id])!;receipt.plots.push({id:receipt.map[id],title,premise,start,end})}
 return receipt;
}
const tokenOf=(source:Source,picks:Pick[])=>createHash('sha256').update(JSON.stringify([fingerprint(takeBook(source.novel)),source.id,source.rev,picks])).digest('hex');

/** Carry out the merge and roll it back, so the preview shows exactly what saving would do. */
export function previewMerge(source:Source,picks:Pick[]){
 const token=tokenOf(source,picks),undo=Symbol();
 let changes:{kind:Kind;title:string;before:string|null;after:string}[]=[];
 try{withoutJobs(()=>db.transaction(()=>{
  const before=survey(source.id,source.base,source.book,source.log,takeBook(source.novel)).discoveries;
  const receipt=run(source,picks),after=takeBook(source.novel),wanted=new Set(picks.map(p=>p.key));
  changes=before.filter(d=>wanted.has(d.key)).map(d=>{
   const id=d.key.slice(d.kind.length+1),isNew=['card','new_plot','link','point'].includes(d.kind);
   return {kind:d.kind,title:d.title,before:isNew?null:d.book??'',after:d.kind==='link'?d.title:wording(after,{key:d.key,kind:d.kind,id:receipt.map[id]||mapped(source.id,id),title:d.title,start:null,text:''})??''};
  });
  throw undo;
 })())}catch(error){if(error!==undo)throw error}
 return {token,changes};
}
function mapped(alternate:string,id:string){
 for(const m of mergesOf(alternate).reverse())if(!m.restored){const to=(JSON.parse(m.receipt) as Receipt).map[id];if(to)return to}
 return id;
}
/** Call inside a transaction. */
export function applyMerge(source:Source,picks:Pick[],token:string){
 if(token!==tokenOf(source,picks))throw new CoreError(409,'Your book or this alternate changed. Preview again.');
 const receipt=run(source,picks);
 const detail=[...receipt.texts.filter(t=>t.part==='notes').map(t=>t.title+': '+t.after),...receipt.cards.map(c=>c.title+': '+c.notes),...receipt.plotTexts.map(t=>t.title+': '+t.after),...receipt.points.map(p=>'Turning point: '+p.text)];
 // Name what was brought in. The alternate's premise is not established by it.
 memory(source.novel,{branch:'main',action:'record',status:'chosen',statement:('Brought into the book · '+[receipt.titles.join('; '),...detail.map(x=>x.slice(0,600))].join('\n')).slice(0,3000),
  rationale:('Discovered in the alternate “'+source.title+'”').slice(0,3000),dependencies:[...new Set([...receipt.texts,...receipt.cards].map(x=>x.id))].slice(0,20)});
 receipt.decision=db.prepare('SELECT id FROM theatre_memory WHERE novel_id=? ORDER BY rowid DESC LIMIT 1').pluck().get(source.novel) as string;
 db.prepare('INSERT INTO theatre_alternate_merges(id,alternate_id,receipt,created) VALUES(?,?,?,?)').run(ulid(),source.id,JSON.stringify(receipt),Date.now());
}
/** Undo one merge. Stops, naming the cause, when the author has built on any part of it. Call inside a transaction. */
export function restoreMerge(novel:string,alternate:string,id:string){
 const row=db.prepare('SELECT * FROM theatre_alternate_merges WHERE alternate_id=? AND id=?').get(alternate,id) as Merge|undefined;
 if(!row)throw new CoreError(404,'That merge is not part of this alternate.');
 if(row.restored)throw new CoreError(409,'That merge was already undone.');
 const r:Receipt=JSON.parse(row.receipt),now=takeBook(novel),changed=new Set<string>(),links=new Set(r.links);
 const card=(id:string)=>now.cards.find(c=>c.id===id),plot=(id:string)=>now.plots.find(p=>p.id===id);
 for(const t of r.texts)if(card(t.id)?.[t.part]!==t.after)changed.add(t.title);
 for(const t of r.plotTexts)if(plot(t.id)?.[t.part]!==t.after)changed.add(t.title);
 for(const c of r.cards){
  const x=card(c.id);
  const used=!x||x.title!==c.title||x.notes!==c.notes||x.prose!==c.prose||now.cards.some(y=>y.parent===c.id)
   ||(db.prepare('SELECT id FROM links WHERE from_id=? OR to_id=?').pluck().all(c.id,c.id) as string[]).some(l=>!links.has(l))
   ||db.prepare("SELECT 1 FROM suggestions WHERE target_card_id=? AND status='pending'").get(c.id)
   ||db.prepare('SELECT 1 FROM elements WHERE scene_id=? AND subplot_id IS NOT NULL').get(c.id)
   ||['plot_cards','turning_point_cards','element_cards'].some(t=>db.prepare(`SELECT 1 FROM ${t} WHERE card_id=?`).get(c.id));
  if(used)changed.add(c.title);
 }
 const points=new Set(r.points.map(p=>p.id));
 for(const p of r.points)if(now.plots.flatMap(x=>x.points).find(x=>x.id===p.id)?.text!==p.text
  ||db.prepare('SELECT 1 FROM elements WHERE turning_point_id=? UNION ALL SELECT 1 FROM turning_point_beats WHERE turning_point_id=?').get(p.id,p.id))changed.add('Turning point · '+p.text.slice(0,80));
 for(const p of r.plots){
  const x=plot(p.id);
  if(!x||x.title!==p.title||x.premise!==p.premise||x.start!==p.start||x.end!==p.end||x.points.some(y=>!points.has(y.id))
   ||db.prepare('SELECT 1 FROM elements WHERE subplot_id=? UNION ALL SELECT 1 FROM plot_cards WHERE plot_id=?').get(p.id,p.id))changed.add(p.title);
 }
 if(changed.size)throw new CoreError(409,'Changed since it was brought in · '+[...changed].join(', ')+'. Nothing was undone. Each card keeps its version history in Studio.');
 for(const l of r.links)if(db.prepare('SELECT 1 FROM links WHERE id=?').get(l))removeLink(l);
 for(const p of r.points)deleteTP(p.id,getTP(p.id).rev);
 for(const t of [...r.plotTexts].reverse()){
  editSubplot(t.id,{[columns[t.part]]:t.before,baseRev:getSubplot(t.id).rev});
  db.prepare('UPDATE subplots SET status=? WHERE id=?').run(t.status,t.id);
  // Only clear flags that this merge raised.
  for(const f of t.points)db.prepare("UPDATE turning_points SET status=?,review_reason=? WHERE id=? AND status='needs_review' AND review_reason='Premise changed'").run(f.status,f.review_reason,f.id);
  for(const f of t.scenes)db.prepare("UPDATE elements SET status=?,review_reason=? WHERE scene_id=? AND status='needs_review' AND review_reason='Premise changed'").run(f.status,f.review_reason,f.id);
 }
 for(const p of r.plots){
  for(const source of db.prepare('SELECT card_id FROM plot_sources WHERE plot_id=?').pluck().all(p.id) as string[])deleteCard(source);
  db.prepare('DELETE FROM subplots WHERE id=? AND novel_id=?').run(p.id,novel);
 }
 const meta={source:'restore',note:'Undid a merge from an alternate story'};
 for(const t of r.texts)if(t.part==='notes')updateCard(t.id,{body:t.before,baseRev:getCard(t.id).rev},meta);
  else saveProse(t.id,{text:t.before,baseRev:db.prepare('SELECT rev FROM scene_prose WHERE scene_id=?').pluck().get(t.id)},{...meta,source:'suggestion'});
 for(const c of [...r.cards].reverse())deleteCard(c.id);
 const after=takeBook(novel);
 for(const t of r.texts)if(after.cards.find(c=>c.id===t.id)?.[t.part]!==t.before)throw new CoreError(500,'Could not verify “'+t.title+'”. Nothing was undone.');
 const decision=r.decision&&db.prepare("SELECT rev FROM theatre_memory WHERE id=? AND status='chosen'").get(r.decision) as {rev:number}|undefined;
 if(decision)memory(novel,{branch:'main',action:'status',id:r.decision,rev:decision.rev,status:'open',reason:'Taken back out of the book'});
 db.prepare('UPDATE theatre_alternate_merges SET restored=1 WHERE id=?').run(id);
}
