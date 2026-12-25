import {z} from 'zod';
import db from '../db';
import {CoreError,getCard} from '../core';
import {inWords,type Edit} from '../../desk';
import {facetInfo,facetKey,facets} from '../../facets';
import {characterVoice,hasStyleText} from '../../style';
import {getSection} from '../../markdown-sections';
import {assemble} from '../ai/context';
import {resolveProfile} from '../groups/resolve';
import {libraryList} from '../style/library';
import {craft,partEdit} from './edits';
import type {Kit,tableAt} from './table';

type Table=ReturnType<typeof tableAt>;
const short=(max:number)=>z.string().trim().min(1).max(max);
/** Kinds that are written elsewhere: scenes in Write, beats on the Board, and styles under Voice and style. */
const elsewhere=['chapter','scene','beat','style'];
export const buildable=(novel:string)=>db.prepare(`SELECT id,type,title FROM cards WHERE novel_id=? AND type NOT IN (${elsewhere.map(t=>"'"+t+"'").join(',')}) ORDER BY type='character' DESC,type,position,id`).all(novel) as {id:string;type:string;title:string}[];
/** The headings a writer can pick, with the empty ones a person usually has first. */
export const buildChoices=(novel:string)=>buildable(novel).map(c=>{
 const body=getCard(c.id).body as string,has=(heading:string)=>hasStyleText(getSection(body,facetKey(heading)));
 const own=[...body.matchAll(/^## +(.+?)[ \t]*$/gm)].map(m=>m[1]);
 const names=person(c.type)?[...new Set([...facets.filter(f=>f.key!=='relationships'&&(c.type==='character'||f.key!=='voice')).map(f=>f.heading),...own])]:[...new Set(own)];
 return {...c,headings:names.map(name=>({name,empty:!has(name)})).sort((a,b)=>+b.empty-+a.empty)};
});
export function toBuild(novel:string,wanted:string){
 const card=db.prepare('SELECT 1 FROM cards WHERE id=? AND novel_id=?').get(wanted,novel)&&getCard(wanted);
 if(!card)throw new CoreError(404,'That card is no longer in your book.');
 if(elsewhere.includes(card.type))throw new CoreError(400,'Scenes are set up in Write, and beats on the Board.');
 return card;
}
const material=(kit:Kit,table:string,scope:string,flow:string,request:string)=>{const c=assemble(kit.novel,scope,flow,request,kit.c,1,true,false,[],undefined,table);return [c.styleText,c.text].filter(Boolean).join('\n\n')};
const person=(type:string)=>['character','group'].includes(type);

const optionsPrompt=`
Offer three options for this one heading of one card. Each goes a different way, fits what the book already says, and covers only this heading. Follow what the novelist asked. Never repeat a previous idea.
Return only JSON: {"options":[{"text":"the full text for the heading, with no ## heading in it","why":"one short plain sentence on why it works"}]}.`;
const optionsReply=z.object({options:z.array(z.object({text:short(12000),why:z.string().trim().max(600).default('')})).min(1).max(6)});
const wholePrompt=`
Build up this card as a whole. Add what is missing and would matter most to the story, without repeating what is there. Where a heading already has text, give only the new part. Follow what the novelist asked, and use their words where they gave any. They check every line before it is saved.
Return only JSON: {"parts":[{"heading":"a heading, or an empty string for the opening text","text":"the text for it, with no ## heading in it","quote":"their exact words that say this, or an empty string"}]}. At most eight parts.`;
const wholeReply=z.object({parts:z.array(z.object({heading:z.string().trim().max(120).default(''),text:short(12000),quote:z.string().default('')})).max(20)});
/** Headings inside a part would split the card, so they go one level down. */
const inside=(text:string)=>text.replace(/^#{1,2} /gm,'### ');

export async function buildCard(kit:Kit,table:Table,place:string,wanted:string,heading:string,said:string){
 const card=toBuild(kit.novel,wanted),name=person(card.type)?facetInfo(facetKey(heading))?.heading||heading:heading;
 kit.status(name?'Trying three ways to say it':'Building up “'+card.title+'”');
 if(name){
  const key=facetKey(name),voice=key==='voice'&&card.type==='character',was=getSection(card.body,key);
  // What they were shown before and did not keep is not offered again.
  const before=table.slipRows(kit.novel,"status IN ('slip','aside')").filter(s=>s.kind==='edits').flatMap(s=>s.edits||[]).filter(e=>e.card===card.id&&e.part==='section'&&facetKey(e.heading)===key);
  const groups=card.type==='character'?(resolveProfile(card.id,kit.novel).facets.find(f=>f.key===key)?.inherited||[]).map(l=>({group:l.groupTitle,norm:l.text})):[];
  const request=JSON.stringify({card:card.title,kind:card.type,heading:name,now:was,...(person(card.type)?{guidance:facetInfo(key)?.guidance}:{}),asked:said,groups,previous_ideas:before.slice(-20).map(e=>e.text.slice(0,500))});
  const {options}=await table.strong(kit,optionsReply,craft(voice?'voice_draft':'field_suggest')+optionsPrompt+(voice?' Each text has ### Dialogue and ### Interior.':''),material(kit,place,card.id,voice?'voice_draft':'field_suggest',request));
  const edits=options.slice(0,3).map((o):Edit=>({...partEdit(card,name,inside(o.text),false,'replace'),why:o.why,off:true}));
  return table.lay(kit,[{kind:'edits',title:name+' for '+card.title,body:hasStyleText(was)?'The one you choose takes the place of what is there now.':'',choice:true,edits}]);
 }
 const story=['premise','outline'].includes(card.type);
 const {parts}=await table.strong(kit,wholeReply,craft(...story?['expand']:card.type==='character'?['flesh','wantneed']:['flesh'])+wholePrompt+(person(card.type)?'\nHeadings, and nothing else: '+facets.filter(f=>f.key!=='relationships').map(f=>f.heading).join(', ')+'.':''),
  material(kit,place,card.id,story?'expand':'flesh',JSON.stringify({card:card.title,kind:card.type,card_text:card.body,asked:said||'Build up this card.'})));
 const edits=parts.flatMap(p=>{
  const at=person(card.type)&&p.heading?facetInfo(facetKey(p.heading))?.heading||p.heading:p.heading.replace(/^#+\s*/,''),e=partEdit(card,at,inside(p.text),inWords(said,p.quote));
  return (at?e.was:card.body).toLowerCase().includes(e.text.toLowerCase())?[]:[e];
 });
 if(!edits.length)throw new CoreError(409,'It found nothing to add to “'+card.title+'”. Say what feels thin.');
 table.lay(kit,[{kind:'edits',title:'More for '+card.title,body:'',edits}]);
}

const samplePrompt=`
Describe how this sample is written, as rules another writer could follow. Rules are about the writing only, never about its people or events. Do not copy the sample; it is added for you.
Return only JSON: {"title":"two to four words that name this style","parts":[{"heading":"POV & tense|Prose texture|Tone & comps|Do|Don't","text":"..."}],"dialogue":"how people speak in it, or an empty string","interior":"how thought is written in it, or an empty string"}. Use a hyphen list where there are several rules.`;
const sampleReply=z.object({title:short(120),parts:z.array(z.object({heading:short(120),text:short(8000)})).max(8),dialogue:z.string().trim().max(6000).default(''),interior:z.string().trim().max(6000).default('')});
const stylesPrompt=`
Offer three styles for what the novelist describes. Name a library entry by its exact identifier when one fits, or write your own. Never invent an identifier.
Return only JSON: {"options":[{"library":"category/slug, or null for your own","title":"two to four words","body":"Markdown with ## Do, ## Don't and other short sections, or an empty string for a library entry","why":"one short plain sentence"}]}.`;
const stylesReply=z.object({options:z.array(z.object({library:z.string().nullish(),title:z.string().trim().max(120).default(''),body:z.string().trim().max(20000).default(''),why:z.string().trim().max(600).default('')})).min(1).max(6)});

/** `target` is the book, a new scene style, or a character's card. */
export async function buildStyle(kit:Kit,table:Table,place:string,target:string,sample:string,said:string){
 const fresh=target==='preset',card=fresh?null:target==='book'?getCard((db.prepare("SELECT id FROM cards WHERE novel_id=? AND type='style' AND subtype='book'").get(kit.novel) as {id:string}).id):toBuild(kit.novel,target);
 if(card&&card.type!=='style'&&card.type!=='character')throw new CoreError(400,'Only characters have a voice of their own.');
 if(!sample&&card?.type==='character')return buildCard(kit,table,place,card.id,'Voice',said);
 const owner=card?{card:card.id,title:card.title,type:card.type}:{title:'',type:'style'};
 if(sample){
  kit.status('Listening to the sample');
  const reply=await table.strong(kit,sampleReply,craft('sample_rules')+samplePrompt,JSON.stringify({sample,asked:said}));
  const parts=reply.parts.map(p=>({heading:p.heading.replace(/^#+\s*/,''),text:inside(p.text)}));
  const title='From your sample: '+reply.title;
  if(card?.type==='character'){
   // Either half may be missing from a sample, and what they had for that half stays.
   const had=characterVoice(card.body),text='### Dialogue\n\n'+(reply.dialogue||had.dialogue)+'\n\n### Interior\n\n'+(reply.interior||had.interior);
   return table.lay(kit,[{kind:'edits',title,body:'For '+card.title+'’s voice.',edits:[partEdit(card,'Voice',text,false,'replace')]}]);
  }
  if(card)return table.lay(kit,[{kind:'edits',title,body:'For the voice of the whole book.',edits:[...parts.map(p=>partEdit(card,p.heading,p.text,false)),partEdit(card,'Sample passages',sample,true)]}]);
  return table.lay(kit,[{kind:'edits',title,body:'A new scene style. Choose it for a scene in Write.',edits:[{...owner,title:reply.title,part:'card',heading:'New scene style',text:[...parts,{heading:'Sample passages',text:sample}].map(p=>'## '+p.heading+'\n\n'+p.text).join('\n\n'),was:'',how:'add',yours:false}]}]);
 }
 kit.status('Finding styles that fit');
 const library=libraryList().filter(e=>e.category===(fresh?'scene-presets':'book-voice'));
 const {options}=await table.strong(kit,stylesReply,craft('recommend_style','style_presets')+stylesPrompt,material(kit,place,'premise','brainstorm',said)+'\n\nThe style now:\n'+(card?.body||'')+'\n\nLibrary:\n'+library.map(e=>e.category+'/'+e.slug+': '+e.title+'. '+e.summary).join('\n'));
 const edits=options.flatMap((o):Edit[]=>{
  const entry=o.library?library.find(e=>e.category+'/'+e.slug===o.library):undefined,text=entry?entry.body.trim():o.library?'':o.body,title=entry?.title||o.title;
  return text&&title?[{...owner,...(fresh?{title}:{}),part:fresh?'card':'body',heading:title,text,was:'',how:fresh?'add':'merge',why:o.why,yours:false,off:true}]:[];
 }).slice(0,3);
 if(!edits.length)throw new CoreError(502,'It named styles that do not exist. Try again.');
 table.lay(kit,[{kind:'edits',title:fresh?'Scene styles to choose from':'Voices for the whole book',body:fresh?'The one you choose becomes a scene style, ready to pick in Write.':'The one you choose is added to the voice you have.',choice:true,edits}]);
}
