import {ulid} from 'ulid';
import db from '../db';
import {CoreError} from '../core';
import {styleForScope,prepareStyle,formatStyle} from '../style/resolve';
import {listMemory} from './theatre-memory';
import {occurrences} from './theatre-edits';

/**
 * A frozen copy of the book, and the changes an alternate story makes to that copy.
 * Only takeBook reads the author's tables. Nothing here writes to them.
 */
export type BookCard={id:string;type:string;title:string;parent:string|null;rev:number;notes:string;details:string;prose:string|null;proseRev:number};
export type BookPlot={id:string;rev:number;title:string;premise:string;start:string;end:string;points:{id:string;text:string}[]};
export type Book={at:number;voice:string;cards:BookCard[];links:{from:string;label:string;to:string}[];plots:BookPlot[];decisions:{id:string;text:string}[];
 /** Set when this alternate replays another one up to an earlier choice. */
 from?:{title:string;choices:number}};
/** Targets are ids in the book, or ids of cards and plots that this alternate adds. */
export type Change=
 |{kind:'edit';target:string;part:'notes'|'prose';find:string;text:string}
 |{kind:'write';target:string;part:'notes'|'prose';text:string}
 |{kind:'card';id:string;type:string;title:string;text:string;parent:string|null}
 |{kind:'link';from:string;label:string;to:string}
 |{kind:'new_plot';id:string;title:string;text:string}
 |{kind:'plot';target:string;part:'premise'|'start'|'end';text:string}
 |{kind:'point';target:string;id:string;text:string};

export function takeBook(novel:string):Book{
 // A migrated plot card repeats its subplot, which carries the full structure.
 const cards=(db.prepare(`SELECT c.*,p.text prose,p.rev prose_rev,e.time_marker FROM cards c LEFT JOIN cards h ON h.id=c.parent_id
  LEFT JOIN scene_prose p ON p.scene_id=c.id LEFT JOIN elements e ON e.scene_id=c.id
  WHERE c.novel_id=? AND c.type<>'style' AND c.id NOT IN (SELECT card_id FROM plot_sources)
  ORDER BY coalesce(h.position,c.position),c.parent_id,c.position,c.id`).all(novel) as any[]).map((c):BookCard=>({
   id:c.id,type:c.type,title:c.title,parent:c.parent_id,rev:c.rev,notes:c.body,
   details:[...(JSON.parse(c.aliases||'[]') as string[]).map(a=>'Also called: '+a),...(c.time_marker?['Time: '+c.time_marker]:[]),
    ...Object.entries(JSON.parse(c.fields||'{}')).filter(([,v])=>typeof v==='string'&&v.trim()).map(([k,v])=>k+': '+v)].join('\n'),
   prose:c.type==='scene'?c.prose||'':null,proseRev:c.prose_rev||0}));
 const known=new Set(cards.map(c=>c.id));
 return {at:Date.now(),voice:formatStyle(prepareStyle(styleForScope(novel,'world'))),cards,
  links:(db.prepare('SELECT from_id "from",label,to_id "to" FROM links WHERE novel_id=? ORDER BY created_at,id').all(novel) as Book['links']).filter(l=>known.has(l.from)&&known.has(l.to)),
  plots:(db.prepare('SELECT * FROM subplots WHERE novel_id=? AND id NOT IN (SELECT alias_id FROM plot_aliases) ORDER BY created_at,id').all(novel) as any[]).map(p=>({
   id:p.id,rev:p.rev,title:p.title,premise:p.premise,start:p.start_state,end:p.end_state,
   points:db.prepare('SELECT id,text FROM turning_points WHERE subplot_id=? ORDER BY position,id').all(p.id) as BookPlot['points']})),
  decisions:listMemory(novel).filter(d=>d.status==='chosen').map(d=>({id:d.id,text:[d.statement,d.rationale,d.appliesTo].filter(Boolean).join('\n')}))};
}

/** Apply one change to a copy, or say why it no longer fits. */
export function applyChange(book:Book,change:Change,named:(id:string)=>string|undefined=()=>undefined){
 const lost=(id:string,what='change')=>new CoreError(409,named(id)?`Keep “${named(id)}” as well. This ${what} needs it.`:'This '+what+' refers to something that is not in this alternate.');
 const card=(id:string,what?:string)=>{const c=book.cards.find(c=>c.id===id);if(!c)throw lost(id,what);return c};
 const plot=(id:string)=>{const p=book.plots.find(p=>p.id===id);if(!p)throw lost(id);return p};
 switch(change.kind){
  case 'edit':case 'write':{
   const c=card(change.target);
   if(change.part==='prose'&&c.prose===null)throw new CoreError(400,'Only a scene has prose.');
   const old=(change.part==='prose'?c.prose:c.notes)||'';
   let next=change.text;
   if(change.kind==='edit'){
    const found=change.find?occurrences(old,change.find):[];
    if(change.find&&found.length!==1)throw new CoreError(409,found.length?`That wording appears more than once in “${c.title}”.`:`“${c.title}” no longer contains the wording this replaces.`);
    next=change.find?old.slice(0,found[0].start)+change.text+old.slice(found[0].end):[old.trimEnd(),change.text].filter(Boolean).join('\n\n');
   }
   if(change.part==='prose')c.prose=next;else c.notes=next;
   break;
  }
  case 'card':{
   if(change.parent&&card(change.parent).type!=='chapter')throw new CoreError(400,'A scene belongs to a chapter.');
   const added:BookCard={id:change.id,type:change.type,title:change.title,parent:change.parent,rev:0,notes:change.text,details:'',prose:change.type==='scene'?'':null,proseRev:0};
   // Keep reading order. A new scene follows the last one in its chapter.
   const last=change.parent?book.cards.findLastIndex(c=>c.id===change.parent||c.parent===change.parent):-1;
   if(last<0)book.cards.push(added);else book.cards.splice(last+1,0,added);
   break;
  }
  case 'link':
   card(change.from,'relationship');card(change.to,'relationship');
   if(change.from===change.to)throw new CoreError(400,'A card cannot be linked to itself.');
   if(book.links.some(l=>l.from===change.from&&l.to===change.to&&l.label===change.label))throw new CoreError(409,'That relationship is already there.');
   book.links.push({from:change.from,label:change.label,to:change.to});
   break;
  case 'new_plot':book.plots.push({id:change.id,rev:0,title:change.title,premise:change.text,start:'',end:'',points:[]});break;
  case 'plot':plot(change.target)[change.part]=change.text;break;
  case 'point':plot(change.target).points.push({id:change.id,text:change.text});break;
 }
}
export function replay(base:Book,log:{changes:Change[]}[]){
 const book=structuredClone(base);
 for(const entry of log)for(const change of entry.changes)applyChange(book,change);
 return book;
}

/** What the author has changed in the book since this copy was taken. Revisions alone also move for summaries and links. */
export function movedSince(base:Book,now:Book){
 const moved:{title:string;change:'edited'|'deleted'|'added'}[]=[];
 const compare=<T extends {id:string;title:string}>(old:T[],current:T[],same:(a:T,b:T)=>boolean)=>{
  const next=new Map(current.map(x=>[x.id,x]));
  for(const x of old){const y=next.get(x.id);if(!y)moved.push({title:x.title,change:'deleted'});else if(!same(x,y))moved.push({title:y.title,change:'edited'})}
  const known=new Set(old.map(x=>x.id));
  for(const x of current)if(!known.has(x.id))moved.push({title:x.title,change:'added'});
 };
 compare(base.cards,now.cards,(a,b)=>a.title===b.title&&a.parent===b.parent&&a.notes===b.notes&&a.details===b.details&&a.prose===b.prose);
 compare(base.plots,now.plots,(a,b)=>JSON.stringify({...a,rev:0})===JSON.stringify({...b,rev:0}));
 // A link that went with its card is already covered above.
 const both=new Set(base.cards.map(c=>c.id).filter(id=>now.cards.some(c=>c.id===id)));
 const links=(book:Book)=>book.links.filter(l=>both.has(l.from)&&both.has(l.to)).map(l=>JSON.stringify([l.from,l.label,l.to])).sort().join();
 if(links(base)!==links(now))moved.push({title:'Relationships',change:'edited'});
 return moved;
}
export const newId=()=>'alt:'+ulid();
