import {z} from 'zod';
import db from '../db';
import {CoreError,createCard,createLink,getCard,removeLink,updateCard} from '../core';
import {addFact,namesOf,type Edit,type Slip} from '../../desk';
import {facetKey} from '../../facets';
import {getSection,mergeBodies,setSection} from '../../markdown-sections';
import {hasStyleText} from '../../style';
import {getPrompt} from '../ai/prompts';
import {removeMade} from './people';
import type {tableAt} from './table';

/** The craft advice the story bible uses, with whatever the writer changed in Settings. Only the answer format differs here. */
export const craft=(...flows:string[])=>[getPrompt('preamble'),...flows.map(f=>getPrompt('flow.'+f)),'The JSON format below replaces every heading, Markdown and layout instruction above.'].join('\n')+'\n';

type Named={id:string;type:string;title:string;aliases:string[]};
export const namedCards=(novel:string)=>(db.prepare('SELECT id,type,title,aliases FROM cards WHERE novel_id=? ORDER BY position,id').all(novel) as any[]).map((c):Named=>({...c,aliases:JSON.parse(c.aliases)}));
/** A whole title or alias wins. A first name counts only when one character has it. */
export function byName(cards:Named[],name:string){
 const same=(n:string)=>n.trim().toLowerCase().replace(/^the /,'')===name.trim().toLowerCase().replace(/^the /,'');
 if(!name.trim())return undefined;
 const exact=cards.find(c=>[c.title,...c.aliases].some(same));
 if(exact)return exact;
 const first=cards.filter(c=>c.type==='character'&&namesOf(c).some(same));
 return first.length===1?first[0]:undefined;
}

/** A line for one heading of a card. An empty heading is the opening text, and empty subheadings count as nothing written. */
export function partEdit(card:{id:string;type:string;title:string;body:string},heading:string,text:string,yours:boolean,how?:'add'|'replace'):Edit{
 const was=heading?getSection(card.body,facetKey(heading)):'';
 return {card:card.id,title:card.title,type:card.type,part:heading?'section':'body',heading,text:text.trim(),was,how:heading&&!hasStyleText(was)?'replace':how||'add',yours};
}

type Saved=NonNullable<Slip['saved']>;
const single=['POV','uses_style'];
const holds=(id:string)=>{const c=getCard(id);return {body:c.body as string,fields:c.fields as Record<string,string>}};
const same=(a:object,b:object)=>JSON.stringify(a)===JSON.stringify(b);
/** Every ticked line goes in together, or none does. */
function save(novel:string,s:Slip):Saved{
 const chosen=(s.edits||[]).filter(e=>!e.off),meta={source:'ai',note:'Kept from “'+s.title.slice(0,80)+'”'};
 if(!chosen.length)throw new CoreError(409,s.choice?'Choose one first.':'Nothing is ticked.');
 const mine=(id:string,title:string)=>{if(!db.prepare('SELECT 1 FROM cards WHERE id=? AND novel_id=?').get(id,novel))throw new CoreError(409,'“'+title+'” is no longer in your book. Nothing was saved.');return getCard(id)};
 const saved:Saved={cards:[],bodies:[],links:[],edits:[],dropped:[]},owners=new Map(chosen.flatMap(e=>e.card?[[e.card,e.title] as const]:[]));
 const before=new Map([...owners].map(([id,title])=>{mine(id,title);return [id,holds(id)]}));
 for(const [id,title] of owners){
  const card=mine(id,title),fields={...card.fields};let body:string=card.body;
  const moved=(now:string,e:Edit)=>{if(e.how==='replace'&&now.trim()!==e.was.trim())throw new CoreError(409,'“'+title+'” has changed since this was prepared, so nothing was saved. Ask for it again.')};
  for(const e of chosen.filter(e=>e.card===id)){
   if(e.part==='section'){const key=facetKey(e.heading);moved(getSection(card.body,key),e);body=setSection(body,key,e.text,e.how==='add'?'append':'replace',1,e.heading)}
   else if(e.part==='body'){moved(card.body,e);body=e.how==='merge'?mergeBodies(body,e.text):e.how==='add'?addFact(body,e.text):e.text}
   else if(e.part==='opens'||e.part==='closes'){moved(card.fields[e.part]||'',e);fields[e.part]=e.text}
  }
  if(body!==card.body||!same(fields,card.fields))updateCard(id,{body,fields,baseRev:card.rev},meta);
 }
 for(const e of chosen)if(e.part==='card'){const made=createCard(novel,{type:e.type,subtype:e.type==='style'?'preset':'',title:e.title,body:e.text},meta);saved.cards.push({id:made.id,title:made.title,body:made.body,subtype:made.subtype})}
 for(const e of chosen)if(e.part==='link'){
  mine(e.to!,e.text);
  if(db.prepare('SELECT 1 FROM links WHERE from_id=? AND to_id=? AND label=?').get(e.card,e.to,e.label))continue;
  // A scene has one point of view and one style, so the one it had is remembered for Undo.
  if(single.includes(e.label!))saved.dropped!.push(...db.prepare('SELECT from_id "from",to_id "to",label FROM links WHERE from_id=? AND label=?').all(e.card,e.label) as NonNullable<Saved['dropped']>);
  saved.links.push((createLink({fromId:e.card,toId:e.to,label:e.label},meta) as {id:string}).id);
  (saved.made||=[]).push({from:e.card!,label:e.label!});
 }
 for(const [id,title] of owners){const after=holds(id),was=before.get(id)!;if(!same(after,was))saved.edits!.push({id,title,before:was,after})}
 if(!saved.cards.length&&!saved.links.length&&!saved.edits!.length)throw new CoreError(409,'All of that is in your book already.');
 return saved;
}
function unsave(novel:string,saved:Saved){
 const stop=(title:string)=>{throw new CoreError(409,'You have changed “'+title+'” since keeping this. Nothing was undone, so your words are safe.')};
 for(const e of saved.edits||[])if(!db.prepare('SELECT 1 FROM cards WHERE id=?').get(e.id)||!same(holds(e.id),e.after))stop(e.title);
 const gone=new Set<string>();
 saved.links.forEach((id,i)=>{
  if(db.prepare('SELECT 1 FROM links WHERE id=? AND novel_id=?').get(id,novel))return removeLink(id);
  const m=saved.made?.[i];if(!m)return;
  gone.add(m.from+m.label);
  if(single.includes(m.label)&&db.prepare('SELECT 1 FROM links WHERE from_id=? AND label=?').get(m.from,m.label))stop(getCard(m.from).title);
 });
 const meta={source:'restore',note:'Undid a kept change'},there=(id:string)=>db.prepare('SELECT 1 FROM cards WHERE id=?').get(id);
 for(const d of saved.dropped||[])if(!gone.has(d.from+d.label)&&there(d.from)&&there(d.to))createLink({fromId:d.from,toId:d.to,label:d.label},meta);
 for(const e of saved.edits||[])if(!same(holds(e.id),e.before))updateCard(e.id,{...e.before,baseRev:getCard(e.id).rev},meta);
 removeMade(saved.cards);
}

const id=z.string().min(1).max(200),index=z.number().int().min(0);
export const editActions=[
 z.object({action:z.literal('edit-tick'),id,index,off:z.boolean()}),
 z.object({action:z.literal('edit-text'),id,index,text:z.string().trim().min(1).max(60000)}),
 z.object({action:z.literal('edit-keep'),id}),
 z.object({action:z.literal('edit-undo'),id}),
] as const;
type EditAction=z.infer<typeof editActions[number]>;
/** What the writer does to a set of edits. It is the same wherever the set is shown. */
export function actOnEdits(table:Pick<ReturnType<typeof tableAt>,'slip'|'mark'|'change'>,novel:string,op:EditAction){return db.transaction(()=>{
 const s=table.slip(novel,op.id,[op.action==='edit-undo'?'kept':'slip']);
 if(s.kind!=='edits')throw new CoreError(400,'There is nothing to change here.');
 if(op.action==='edit-keep'){table.change(s.id,{saved:save(novel,s)});table.mark(s.id,'kept')}
 else if(op.action==='edit-undo'){unsave(novel,s.saved!);table.change(s.id,{saved:undefined});table.mark(s.id,'slip')}
 else if(op.action==='edit-text'||op.action==='edit-tick'){
  const line=s.edits?.[op.index];
  if(!line)throw new CoreError(400,'That line is not here.');
  if(op.action==='edit-text'){if(line.part==='link')throw new CoreError(400,'That is a link, so it has no words to change.');Object.assign(line,{text:op.text,yours:true})}
  else{line.off=op.off;if(s.choice&&!op.off)s.edits!.forEach((e,i)=>{e.off=i!==op.index})}
  table.change(s.id,{edits:s.edits});
 }
 return {ok:true};
})()}
