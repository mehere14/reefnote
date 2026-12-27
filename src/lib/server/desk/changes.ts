import {z} from 'zod';
import db from '../db';
import {CARD_TYPES,CoreError,getCard} from '../core';
import {quoted,type Edit,type Slip} from '../../desk';
import {assemble} from '../ai/context';
import {byName,craft,namedCards,partEdit} from './edits';
import {cardsIn,linksOf} from './find';
import {whyNotRemove} from './remove';
import type {Kit,tableAt} from './table';

const changePrompt=`
The novelist asks for changes to the cards of their book. Return exactly the changes they asked for, and no others. They check each one before it is saved.
Return only JSON: {"changes":[{"do":"...","card":"exact title of the card","heading":"","old":"","text":"","to":"","label":"","type":"","quote":"","why":""}]}. "do" is one of:
"add": put new text on a card. "text" is the new text only. "heading" is the heading it belongs under, one the card has when it fits, or empty for the opening text.
"reword": swap words that are there now. "old" is the exact passage copied from the card, as short as it can be while appearing only once, and "text" is what takes its place. Leave "text" empty to take the passage out.
"rename": "text" is the new title. "also": "text" is another name the card goes by.
"link": tie "card" to the card titled "to", with "label" reading from the first to the second, such as "mother of". People who are related need one link each way. "unlink": take away the link between them.
"merge": two cards for one thing. "card" is the one that goes and "to" is the one that stays.
"delete": take the card out of the book. Only when they plainly ask for the card itself to go.
"new": make a card. "card" is its title, "type" is its kind, and "text" is what it says.
"quote" is the novelist's exact words that say this, from what they just asked or from what was decided, or an empty string when the wording is yours. "why" is a short plain reason, only when they did not give one. Write in plain, specific sentences and add nothing they did not settle. If what they ask is not clear enough to do, return no changes.`;
const line=(max:number)=>z.string().trim().max(max).nullish().transform(v=>v||'');
const reply=z.object({changes:z.array(z.object({do:z.enum(['add','reword','rename','also','link','unlink','merge','delete','new']),card:z.string().trim().min(1).max(200),heading:line(120),old:line(20000),text:line(20000),to:line(200),label:line(80),type:line(30),quote:line(4000),why:line(600)})).max(30).default([])});

/** Works out changes to cards from what the writer said, and lays them down to be checked. Nothing here touches the book. */
export async function changeCards(kit:Kit,table:ReturnType<typeof tableAt>,said:string,ask:{chat:string;cards?:string[];brief?:string;source:string}):Promise<Slip>{
 const {novel}=kit,cards=namedCards(novel),named=cardsIn(novel,said,ask.cards);
 kit.status('Working out the changes');
 const material=assemble(novel,'premise','ask',said,{...kit.c,budget:Math.floor(Math.min(60000,kit.c.budget||24000)*.5)},1,true,false,[],undefined,ask.chat).text;
 const {changes}=await table.strong(kit,reply,craft()+changePrompt,JSON.stringify({asked:said,...(ask.brief?{decided_before:ask.brief}:{}),
  cards_named:named.map(c=>({title:c.title,type:c.type,also:c.aliases,text:getCard(c.id).body,links:linksOf(c.id)})),
  other_cards:cards.filter(c=>!named.includes(c)&&!['scene','beat','chapter'].includes(c.type)).slice(0,500).map(c=>c.type+': '+c.title),kinds:CARD_TYPES.filter(t=>!['scene','beat','chapter','style','premise','outline'].includes(t))})+'\n\nBackground:\n'+material);
 const edits:Edit[]=[],trouble:string[]=[],words=said+'\n'+(ask.brief||'');
 const find=(name:string)=>{const c=byName(cards,name);if(!c)trouble.push('There is no card called “'+name+'”.');return c&&getCard(c.id)};
 for(const c of changes){
  const yours=!!c.quote&&(quoted(words,c.quote)||words.toLowerCase().includes(c.quote.toLowerCase())&&c.quote.length>2),why=c.why||undefined;
  if(c.do==='new'){
   const type=c.type.toLowerCase();
   if(!CARD_TYPES.includes(type)||['scene','beat','chapter','style','premise','outline'].includes(type)){trouble.push('“'+c.card+'” cannot be made here.');continue}
   if(cards.some(x=>x.type===type&&x.title.toLowerCase()===c.card.toLowerCase())){trouble.push('“'+c.card+'” has a card already.');continue}
   edits.push({title:c.card,type,part:'card',heading:'New '+(type==='setting'?'place':type),text:c.text,was:'',how:'add',yours,why});continue;
  }
  const card=find(c.card);if(!card)continue;
  const base={card:card.id as string,title:card.title as string,type:card.type as string,heading:'',was:'',how:'replace' as const,yours,why};
  if(c.do==='add'){if(c.text)edits.push({...partEdit(card,c.heading.replace(/^#+\s*/,''),c.text.replace(/^#{1,2} /gm,'### '),yours,'add'),why})}
  else if(c.do==='reword'){
   if(!c.old||card.body.split(c.old).length!==2||c.old===c.text){trouble.push('I could not find the exact words to change on “'+card.title+'”.');continue}
   edits.push({...base,part:'words',heading:c.text?'Reworded':'Taken out',text:c.text,was:c.old});
  }else if(c.do==='rename'){if(c.text&&c.text!==card.title)edits.push({...base,part:'title',heading:'New name',text:c.text,was:card.title})}
  else if(c.do==='also'){if(c.text)edits.push({...base,part:'alias',heading:'Also called',text:c.text,how:'add'})}
  else if(c.do==='delete'){
   const no=whyNotRemove(card);if(no){trouble.push(no);continue}
   edits.push({...base,part:'delete',heading:'Delete this card',text:goesToo(card.id)});
  }else{
   const other=find(c.to);if(!other||other.id===card.id)continue;
   if(c.do==='link'){
    const pov=/^(pov|point of view)$/i.test(c.label);
    if(pov&&!(card.type==='scene'&&other.type==='character')||/^uses_style$/i.test(c.label)){trouble.push('That link cannot be made between “'+card.title+'” and “'+other.title+'”.');continue}
    const label=pov?'POV':c.label;
    if(db.prepare('SELECT 1 FROM links WHERE from_id=? AND to_id=? AND label=?').get(card.id,other.id,label)){trouble.push('“'+card.title+'” is '+(label||'linked to')+' “'+other.title+'” already.');continue}
    edits.push({...base,part:'link',heading:'Link',label,to:other.id,text:other.title,how:'add'});
   }else if(c.do==='unlink'){
    const all=db.prepare('SELECT * FROM links WHERE (from_id=? AND to_id=?) OR (from_id=? AND to_id=?)').all(card.id,other.id,other.id,card.id) as any[],same=all.filter(l=>c.label&&l.label.toLowerCase()===c.label.toLowerCase());
    if(!all.length){trouble.push('“'+card.title+'” and “'+other.title+'” are not linked.');continue}
    for(const l of same.length?same:all){const from=l.from_id===card.id?card:other,to=from===card?other:card;
     if(!edits.some(e=>e.part==='unlink'&&e.card===from.id&&e.to===to.id&&e.label===l.label))edits.push({...base,card:from.id,title:from.title,type:from.type,part:'unlink',heading:'Remove link',label:l.label,to:to.id,text:to.title})}
   }else{
    const no=card.type!==other.type?'“'+card.title+'” and “'+other.title+'” are different kinds of card, so they cannot be merged.':whyNotRemove(card);
    if(no){trouble.push(no);continue}
    edits.push({...base,part:'merge',heading:'Merge',to:other.id,text:other.title});
   }
  }
 }
 if(!edits.length)throw new CoreError(409,trouble[0]||'I could not tell what to change. Name the card, and say what should be different.');
 const titles=[...new Set(edits.map(e=>e.title))];
 table.lay(kit,[{kind:'edits',title:'Changes to '+(titles.length>3?titles.slice(0,2).join(', ')+' and '+(titles.length-2)+' more':titles.join(', ')),body:[...new Set(trouble)].join(' '),edits,source:ask.source}]);
 return table.slipRows(novel,'turn_id=?',kit.turn).at(-1)!;
}
function goesToo(id:string){
 const n=(db.prepare('SELECT count(*) n FROM links WHERE from_id=? OR to_id=?').get(id,id) as {n:number}).n;
 return 'Everything on it goes'+(n?', with its '+(n===1?'one link':n+' links'):'')+'. Undo here brings it all back.';
}
