import {z} from 'zod';
import db from '../db';
import {CoreError,createCard,createLink,deleteCard,getCard,removeLink,updateCard} from '../core';
import {addFact,inWords,mentions,namesOf,type Bond,type Person,type Slip} from '../../desk';
import {facetInfo,facetKey,facets} from '../../facets';
import {MEMBERSHIP_LABEL} from '../../groups';
import {getSection,setSection} from '../../markdown-sections';

const short=(max:number)=>z.string().trim().min(1).max(max);
export const peoplePrompt=`
The novelist is telling you about the people in their book. Turn it into character cards and the links between them. Nothing is saved until they check it.
Return only JSON: {"people":[{"name":"...","card":"id of the existing card, or null","type":"character|group","summary":"one or two plain sentences, or an empty string","quote":"their exact words for the summary, or an empty string","parts":[{"heading":"...","text":"...","quote":"their exact words, or an empty string"}]}],"links":[{"from":"name","label":"husband of","to":"name","quote":"their exact words, or an empty string"}]}.
- Headings for a character, and nothing else: ${facets.filter(f=>f.key!=='relationships').map(f=>f.heading).join(', ')}.
- List every person they name who has no card, even when all you know is the name. Use the existing card's id when the person already has one, and list them only if there is something new to add.
- Write down only what they told you. Fill in more headings from your own ideas only when they ask for a full character, ask you to come up with something, or ask for a heading without saying what goes there. Leave "quote" empty for anything you came up with.
- A link reads as a sentence: from, label, to. Give each connection once, in one direction. Never add the same tie again from the other side.
- Include links that follow from what they said, such as both parents for the children of a couple, with an empty "quote". Leave out a tie you would have to guess at.
- Use "${MEMBERSHIP_LABEL}" when a person belongs to a group. A link may also go to an existing place, object or other card, by its title.
- Who someone is related to goes in a link, not in the summary.`;
export const peopleReply=z.object({
 people:z.array(z.object({name:short(160),card:z.string().nullish(),type:z.enum(['character','group']).catch('character'),summary:z.string().trim().max(2000).default(''),quote:z.string().default(''),
  parts:z.array(z.object({heading:short(80),text:short(6000),quote:z.string().default('')})).max(40).default([])})).max(30).default([]),
 links:z.array(z.object({from:short(160),label:short(80),to:short(160),quote:z.string().default('')})).max(80).default([]),
});
type Row={id:string;type:string;title:string;aliases:string;body:string};
const everyone=(novel:string)=>db.prepare("SELECT id,type,title,aliases,body FROM cards WHERE novel_id=? AND type NOT IN ('chapter','scene','beat','style','premise','outline')").all(novel) as Row[];
/** Every card by name, and the whole of any card the novelist named. */
export function whoIsWho(novel:string,said:string){
 const cards=everyone(novel);
 return JSON.stringify({cards:cards.map(c=>({id:c.id,type:c.type,title:c.title,aliases:JSON.parse(c.aliases),...(mentions(said,namesOf({...c,aliases:JSON.parse(c.aliases)}))?{body:c.body.slice(0,6000)}:{})})),
  links:db.prepare('SELECT a.title "from",l.label,b.title "to" FROM links l JOIN cards a ON a.id=l.from_id JOIN cards b ON b.id=l.to_id WHERE l.novel_id=? AND a.type IN (\'character\',\'group\') AND b.type IN (\'character\',\'group\') LIMIT 300').all(novel)});
}
const kin=/\b(husband|wife|spouse|married|partner|father|mother|parent|son|daughter|child|brother|sister|sibling|twin|cousin|uncle|aunt|niece|nephew)\b/i;
const same=(a:string,b:string)=>a.trim().toLowerCase()===b.trim().toLowerCase();

/** Plain code decides who already has a card, whose words are whose, and which links are new. */
export function readPeople(novel:string,reply:z.infer<typeof peopleReply>,said:string,before?:Slip){
 /** When they ask for one change, everything else keeps the mark it had. */
 const theirs=(quote:string,was?:boolean)=>inWords(said,quote)||!!was;
 const cards=everyone(novel).map(c=>({...c,names:[c.title,...JSON.parse(c.aliases) as string[]]}));
 /** A full name or alias wins. A first name counts only when one person has it. */
 const find=(name:string,hint?:string|null,people=false)=>{
  const pool=people?cards.filter(c=>['character','group'].includes(c.type)):cards;
  const exact=pool.filter(c=>c.names.some(n=>same(n,name)));
  if(exact.length)return exact.find(c=>c.id===hint)||exact.find(c=>c.type==='character')||exact[0];
  const first=pool.filter(c=>c.type==='character'&&namesOf({...c,aliases:JSON.parse(c.aliases)}).some(n=>same(n,name)));
  return first.find(c=>c.id===hint)||(first.length===1?first[0]:pool.find(c=>c.id===hint&&!!name&&mentions(c.names.join('\n'),[name.split(/\s+/)[0]])));
 };
 const people:Person[]=[],known=new Map<string,Person>();
 const meet=(name:string,type:'character'|'group',hint?:string|null)=>{
  const card=find(name,hint,true),key=card?.id||name.trim().toLowerCase();
  let person=known.get(key);
  if(!person){person={name:card?.title||name.trim(),type:(card?.type as Person['type'])||type,...(card?{card:card.id}:{}),parts:[]};known.set(key,person);people.push(person)}
  return person;
 };
 for(const p of reply.people){
  const person=meet(p.name,p.type,p.card),body=person.card?cards.find(c=>c.id===person.card)!.body:'';
  const add=(heading:string,text:string,quote:string)=>{
   const old=heading?getSection(body,facetKey(heading)):body;
   if(!text||old.toLowerCase().includes(text.toLowerCase())||person.parts.some(x=>x.heading===heading&&same(x.text,text)))return;
   person.parts.push({heading,text,yours:theirs(quote,before?.people?.some(b=>same(b.name,person.name)&&b.parts.some(x=>x.yours&&same(x.text,text))))});
  };
  add('',p.summary,p.quote);
  for(const part of p.parts)add(facetInfo(facetKey(part.heading))?.heading||part.heading.replace(/^#+\s*/,'').replace(/\s+/g,' '),part.text.replace(/^#{1,2} /gm,'### '),part.quote);
 }
 const bonds:Bond[]=[],already:string[]=[],links=db.prepare('SELECT from_id,to_id,label FROM links WHERE novel_id=?').all(novel) as {from_id:string;to_id:string;label:string}[];
 const end=(name:string):{name:string;card?:string;type:string}=>{
  const person=people.find(p=>same(p.name,name))||reply.people.filter(p=>same(p.name,name)).map(p=>meet(p.name,p.type,p.card))[0];
  if(person)return {name:person.name,card:person.card,type:person.type as string};
  const card=find(name);
  // Someone named only in a link still needs a card to be linked to.
  if(card)return {name:card.title,card:card.id,type:card.type};
  const added=meet(name,'character');
  return {name:added.name,type:added.type};
 };
 for(const l of reply.links){
  const from=end(l.from),to=end(l.to);
  let label=l.label.replace(/\s+/g,' ');
  if(['pov','uses_style'].includes(label.toLowerCase())||from.name===to.name&&from.card===to.card)continue;
  if(label.toLowerCase()===MEMBERSHIP_LABEL)label=to.type==='group'&&['character','group'].includes(from.type)?MEMBERSHIP_LABEL:'belongs to';
  // “Husband of” one way and “wife of” the other are one tie, not two.
  const twice=(f:string,t:string,has:string)=>f===from.name&&t===to.name&&same(has,label)||f===to.name&&t===from.name&&(same(has,label)||kin.test(has)&&kin.test(label));
  if(bonds.some(b=>twice(b.from,b.to,b.label)))continue;
  const stored=from.card&&to.card&&links.find(x=>x.from_id===from.card&&x.to_id===to.card&&same(x.label,label)||x.from_id===to.card&&x.to_id===from.card&&kin.test(x.label)&&kin.test(label));
  if(stored){already.push(from.name+' '+label+' '+to.name);continue}
  bonds.push({from:from.name,label,to:to.name,...(from.card?{fromCard:from.card}:{}),...(to.card?{toCard:to.card}:{}),yours:theirs(l.quote,before?.bonds?.some(b=>b.yours&&b.from===from.name&&b.to===to.name&&same(b.label,label)))});
 }
 // Someone who already has a card, and gains nothing, only needs to appear in the links.
 return {people:people.filter(p=>!p.card||p.parts.length),bonds,already};
}

type Saved=NonNullable<Slip['saved']>;
const usable=(b:Bond,people:Person[])=>!b.off&&[[b.from,b.fromCard],[b.to,b.toCard]].every(([name,card])=>card||people.some(p=>!p.card&&!p.off&&p.name===name));
/** Everything ticked goes in together, or nothing does. */
export function savePeople(novel:string,s:Slip):Saved{return db.transaction(()=>{
 const people=s.people||[],bonds=(s.bonds||[]).filter(b=>usable(b,people)),meta={source:'ai',note:'Told while brainstorming'};
 const saved:Saved={cards:[],bodies:[],links:[]},made=new Map<string,string>();
 const place=(id:string)=>{const card=db.prepare('SELECT * FROM cards WHERE id=? AND novel_id=?').get(id,novel) as any;if(!card)throw new CoreError(409,'A card this needs is no longer in your book. Nothing was saved. Say it again.');return card};
 for(const p of people.filter(p=>!p.off)){
  const parts=p.parts.filter(x=>!x.off),card=p.card?place(p.card):null;
  let body:string=card?.body||'';
  for(const x of parts)body=x.heading?setSection(body,facetKey(x.heading),x.text,'append',1,x.heading):addFact(body,x.text);
  if(card){
   if(body===card.body)continue;
   updateCard(card.id,{body,baseRev:card.rev},meta);
   saved.bodies.push({id:card.id,title:card.title,before:card.body,after:body});
  }else{
   if(db.prepare('SELECT 1 FROM cards WHERE novel_id=? AND type=? AND lower(title)=lower(?)').get(novel,p.type,p.name))throw new CoreError(409,'“'+p.name+'” has a card now. Nothing was saved. Say it again, and I will add to that card.');
   const fresh=createCard(novel,{type:p.type,title:p.name,body},meta);
   made.set(p.name,fresh.id);saved.cards.push({id:fresh.id,title:fresh.title,body:fresh.body});
  }
 }
 for(const b of bonds){
  const fromId=b.fromCard||made.get(b.from)!,toId=b.toCard||made.get(b.to)!;
  place(fromId);place(toId);
  if(db.prepare('SELECT 1 FROM links WHERE from_id=? AND to_id=? AND label=?').get(fromId,toId,b.label))continue;
  saved.links.push((createLink({fromId,toId,label:b.label},meta) as {id:string}).id);
 }
 if(!saved.cards.length&&!saved.bodies.length&&!saved.links.length)throw new CoreError(409,'Nothing is ticked that is not in your book already.');
 return saved;
})()}
/** Links go first, since a card with links cannot be told apart from one the writer has built on. */
export function unsavePeople(novel:string,saved:Saved){return db.transaction(()=>{
 const stop=(title:string)=>{throw new CoreError(409,'You have changed “'+title+'” since keeping this. Nothing was undone, so your words are safe.')};
 for(const id of saved.links)if(db.prepare('SELECT 1 FROM links WHERE id=? AND novel_id=?').get(id,novel))removeLink(id);
 for(const {id,title,after,before} of saved.bodies){
  const card=db.prepare('SELECT * FROM cards WHERE id=?').get(id) as any;
  if(!card||card.body!==after)stop(title);
  updateCard(id,{body:before,baseRev:card.rev},{source:'restore',note:'Undid a change from brainstorming'});
 }
 removeMade(saved.cards);
})()}
/** Take away cards a Keep made, unless the writer has done anything with them since. */
export function removeMade(cards:Saved['cards']){
 const stop=(title:string)=>{throw new CoreError(409,'You have changed “'+title+'” since keeping this. Nothing was undone, so your words are safe.')};
 const uses=['SELECT 1 FROM links WHERE from_id=? OR to_id=?','SELECT 1 FROM cards WHERE parent_id=?','SELECT 1 FROM lanes WHERE card_id=?','SELECT 1 FROM element_cards WHERE card_id=?','SELECT 1 FROM turning_point_cards WHERE card_id=?','SELECT 1 FROM plot_cards WHERE card_id=?'].map(sql=>db.prepare(sql));
 for(const {id,title,body,subtype} of cards){
  // One they have already deleted needs no undoing.
  if(!db.prepare('SELECT 1 FROM cards WHERE id=?').get(id))continue;
  const card=getCard(id);
  if(card.title!==title||card.body!==body||card.subtype!==(subtype||'')||card.aliases.length||Object.keys(card.fields).length||uses.some((u,i)=>i?u.get(id):u.get(id,id)))stop(title);
  deleteCard(id);
 }
}
