/** Shared by the server and the desk page. Plain logic only, so the same text always gives the same result. */
export const moods=['calm','storm','night','cold','warm'] as const;
export type Mood=typeof moods[number];
export type DeskCard={id:string;type:string;title:string;line:string;reason:string;names:string[];brought?:boolean};
export type DeskChange={id:string;kind:'new'|'changed';type:string;title:string;line:string;why:string;quote:string;card:string|null;status:string};
/** A place where the plan leaves the story open. "beat" counts from zero. */
export type Fork={id:string;beat:number;question:string;options:string[];answer?:string};
/** A line that broke one of the writer's rules, and what replaced it. */
export type Strike={line:string;rule:string;new:string;card:string};
export type Sentence={text:string;gap:string};
export type Tie={card:string;paragraph:number;sentence:number};

const common=new Set('a an and are as at be been but by can did do does for from had has have he her him his how i if in into is it its just like more no not of off on once one or our out over she so some than that the their them then there these they this to too up was we were what when where which who will with would you your'.split(' '));
const words=(text:string)=>(text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu)||[]).filter(w=>!common.has(w));
const stem=(word:string)=>word.replace(/(?:ing|ed|es|s|’s|'s)$/,'');

/** Split without losing a character. Emphasis that spans sentences stays in one piece. */
export function sentences(paragraph:string):Sentence[]{
 const parts=[...paragraph.matchAll(/[\s\S]+?(?:[.!?…]+["”’')\]*_]*(?=\s|$)|$)(\s*)/g)].filter(m=>m[0]);
 const result:Sentence[]=[];
 for(const match of parts){
  const gap=match[1]||'',text=gap?match[0].slice(0,-gap.length):match[0];
  const last=result.at(-1);
  const open=last&&((last.text.match(/\*/g)||[]).length%2||(last.text.match(/(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu)||[]).length%2);
  if(last&&open){last.text+=last.gap+text;last.gap=gap}
  else result.push({text,gap});
 }
 return result;
}
export const paragraphs=(text:string)=>text.split(/\n[ \t]*\n+/).map(p=>p.trim()).filter(Boolean);

export function namesOf(card:{type:string;title:string;aliases:string[]}){
 const names=[card.title,...card.aliases];
 if(card.type==='character'){
  const first=card.title.split(/\s+/)[0];
  if(first.length>2&&!common.has(first.toLowerCase()))names.push(first);
 }
 return [...new Set(names.map(n=>n.trim()).filter(n=>n.length>1))];
}
export function mentions(text:string,names:string[]){
 return names.some(name=>new RegExp('(?<![\\p{L}\\p{N}])'+name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'(?![\\p{L}\\p{N}])','iu').test(text));
}
/** The first sentence that names each card. Later mentions would turn the whole page gold. */
export function nameTies(text:string,cards:{id:string;names:string[]}[]):Tie[]{
 const waiting=new Map(cards.filter(c=>c.names.length).map(c=>[c.id,c.names]));
 const ties:Tie[]=[];
 for(const [paragraph,body] of paragraphs(text).entries()){
  if(!waiting.size)break;
  for(const [sentence,{text:line}] of sentences(body).entries())for(const [card,names] of waiting){
   if(!mentions(line,names))continue;
   ties.push({card,paragraph,sentence});waiting.delete(card);
  }
 }
 return ties;
}
const plain=(text:string)=>text.replace(/[“”]/g,'"').replace(/[‘’]/g,"'").replace(/[*_]/g,'').replace(/\s+/g,' ').trim().toLowerCase();
export const quoted=(text:string,quote:string)=>plain(quote).length>7&&plain(text).includes(plain(quote));
export function quoteTie(text:string,card:string,quote:string):Tie|null{
 for(const [paragraph,body] of paragraphs(text).entries()){
  if(!quoted(body,quote))continue;
  const list=sentences(body),start=plain(quote);
  const sentence=list.findIndex(s=>{const line=plain(s.text);return line.length>7&&(line.includes(start)||start.includes(line)||line.includes(start.slice(0,30)))});
  return {card,paragraph,sentence:Math.max(0,sentence)};
 }
 return null;
}

/** The line of a card that matters most to this scene, in the card's own words. */
export function lineFor(card:{title:string;body:string},focus:string){
 const wanted=new Set(words(focus).map(stem));
 for(const own of words(card.title))wanted.delete(stem(own));
 const lines=card.body.split('\n').filter(l=>!/^\s*#/.test(l)).map(l=>l.replace(/^\s*(?:[-*+]|\d+\.)\s+/,'').trim()).filter(Boolean)
  .flatMap(l=>sentences(l).map(s=>s.text.trim())).filter(Boolean);
 let best=lines[0]||'',score=0;
 for(const line of lines){
  const found=new Set(words(line).map(stem).filter(w=>wanted.has(w))).size;
  if(found>score){best=line;score=found}
 }
 best=best.replace(/\*\*/g,'');
 return best.length>170?best.slice(0,best.lastIndexOf(' ',165))+'…':best;
}

/** Add one fact to the opening notes of a card, so it never lands inside its last section, such as Voice. */
export function addFact(body:string,line:string){
 const at=body.search(/^## /m);
 if(at<0)return body.trimEnd()+(body.trim()?'\n\n':'')+line;
 const intro=body.slice(0,at).trimEnd();
 return intro+(intro?'\n\n':'')+line+'\n\n'+body.slice(at);
}

/** Add a bullet or passage under a heading, making the heading if the card has none. The rest is untouched. */
export function addUnder(body:string,heading:string,line:string){
 const entry=heading==='Sample passages'?line:'- '+line;
 const at=body.match(new RegExp('^## '+heading+'[ \\t]*$','m'));
 if(!at)return body.trimEnd()+(body.trim()?'\n\n':'')+'## '+heading+'\n'+entry+'\n';
 const start=at.index!+at[0].length,next=body.slice(start).search(/^## /m),end=next<0?body.length:start+next;
 return body.slice(0,end).trimEnd()+(heading==='Sample passages'?'\n\n':'\n')+entry+'\n'+(next<0?'':'\n'+body.slice(end));
}
/** Sentences in the new text that were not in the old one. */
export function changedLines(before:string,after:string){
 const old=new Set(paragraphs(before).flatMap(p=>sentences(p).map(s=>s.text)));
 return paragraphs(after).flatMap(p=>sentences(p).map(s=>s.text)).filter(s=>!old.has(s));
}
