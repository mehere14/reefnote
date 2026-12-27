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
/** Whether the writer said these words. Shorter than `quoted` allows, since “a cook” is enough to say who someone is. */
export const inWords=(text:string,quote:string)=>plain(quote).length>2&&plain(text).includes(plain(quote));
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
export function lineFor(card:{title:string;body:string;type?:string},focus:string){
 const wanted=new Set(words(focus).map(stem));
 for(const own of words(card.title))wanted.delete(stem(own));
 // On a person's card, a standing rule about how to write them says nothing about who they are.
 const facts=card.type==='style'?card.body:card.body.replace(/^## Rules from you[^\n]*\n(?:(?!## )[^\n]*(?:\n|$))*/m,'');
 const lines=facts.split('\n').filter(l=>!/^\s*#/.test(l)).map(l=>l.replace(/^\s*(?:[-*+]|\d+\.)\s+/,'').trim()).filter(Boolean)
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

/** What a message about a written scene asks for. */
export type Meant='chat'|'change'|'update'|'fresh';
export type Said={id:string;who:'you'|'reefnote'|'scene';text:string;told?:string[];problem?:string};
export type Version={id:string;at:number;words:number;asked:string;kept:boolean};
/** The plainest ways to ask are read by code, so they cost nothing and are never misread. */
export function asksFor(said:string):Meant|undefined{
 const words=said.trim().toLowerCase().replace(/[’]/g,"'").replace(/[.!\s]+$/,'').replace(/^((ok(ay)?|yes|right|great|now|please|so|then|let's|lets|and)[,.!]*\s+)+/,'').replace(/[,\s]+(now|please)$/,'');
 if(/^(update|change|revise) (the|this|my) (scene|prose|page)( (from|with|using) (our|the|this) (chat|talk|conversation))?$/.test(words))return 'update';
 if(/^write (it|this|the scene|this scene) (fresh|afresh|again|over|all over again|from scratch)$|^(rewrite|re-write) (it|this|the scene|this scene)( fresh| from scratch)?$|^start (over|again|fresh)$/.test(words))return 'fresh';
}

/** Something on the night table. It is never part of the book until the writer keeps it as a card or a name. */
export type Slip={id:string;status:string;kind:'idea'|'name'|'answer'|'search'|'fact'|'beat'|'review'|'found'|'voice'|'change'|'people'|'edits'|'loose';title:string;body:string;about?:string;from?:string[];
 clash?:string;chosen?:{card:string;was:string};sources?:{card:string;title:string;type:string;quote:string}[];
 facts?:{claim:string;quote:string;url:string;source:string;effect:'supports'|'weakens'}[];fixes?:string[];web?:WebAnswer;
 /** A beat in pencil on the board. `lane` is a card, and a chapter that does not exist yet has only a title. */
 lane?:string|null;chapter?:string|null;chapterTitle?:string;scene?:string;/** A scene already in the book that this beat will join. */sceneId?:string;made?:{batch:string;beat:string;scene?:string;chapter?:string;lane?:string};
 notes?:BeatNote[];/** Every beat a review read, as it was worded then. */judged?:string[];
 /** The stack. `found` is every line about one thing. `change` is one scene or card, before and after. `voice` is a rewrite still working down the pile. */
 batch?:string;target?:string;before?:string;after?:string;whole?:boolean;swaps?:Swap[];found?:FoundLine[];decision?:boolean;queue?:string[];
 /** People told at the night table, and the links between them. `saved` is what a Keep made, so Undo can take back that and no more. */
 people?:Person[];bonds?:Bond[];already?:string[];saved?:{cards:{id:string;title:string;body:string;subtype?:string}[];bodies:{id:string;title:string;before:string;after:string}[];links:string[];
   edits?:{id:string;title:string;before:CardText;after:CardText}[];/** Who each link in `links` was from, in the same order. */made?:{from:string;label:string}[];/** Links a Keep took the place of. */dropped?:{from:string;to:string;label:string}[];/** Cards a Keep took away, whole. Only the server reads this. */gone?:unknown[]};
 /** Changes to cards that wait for a yes. With `choice`, only one of them can be ticked. */
 edits?:Edit[];choice?:boolean;/** Where and how it was asked for, for the card's History. */source?:string;
 /** Loose ends across the book, and whether a set of lines came from looking for contradictions. */
 ends?:LooseEnd[];contradictions?:boolean;beatKind?:string|null};
type CardText={body:string;fields:Record<string,string>;title?:string;aliases?:string[]};
/** One change to one card. `was` is the text a replacement takes the place of, so a card changed meanwhile is noticed. */
export type Edit={card?:string;title:string;type:string;/** `words` swaps one exact passage for another. A `merge` or `delete` takes the card away. */part:'body'|'section'|'opens'|'closes'|'link'|'card'|'words'|'title'|'alias'|'unlink'|'merge'|'delete';heading:string;text:string;was:string;how:'add'|'replace'|'merge';label?:string;to?:string;why?:string;yours:boolean;off?:boolean};
export type SceneNow={plan:boolean;pov:string;present:string[];place:string;features:string[];chapter:string;opens:string;closes:string;style:string};
export type LooseEnd={card:string;title:string;quote:string;kind:'setup'|'question'|'escape';state:'open'|'paid'|'unearned';why:string;ideas:{title:string;what:string;scene:string;pinned?:boolean}[]};
/** What a beat does in the story. An escape has fields of its own in the story bible, so it is not made here. */
export const beatKinds=['setup','payoff','reveal','reversal','confrontation','decision','betrayal','loss','reunion','breather','cliffhanger'] as const;
/** `card` is set when they are in the book already. A part with no heading is the summary. `yours` means the writer said it. */
export type Person={name:string;type:'character'|'group';card?:string;off?:boolean;parts:{heading:string;text:string;yours:boolean;off?:boolean}[]};
export type Bond={from:string;label:string;to:string;fromCard?:string;toCard?:string;yours:boolean;off?:boolean};
export type Swap={find:string;replace:string;why:string;off?:boolean};
export type FoundLine={card:string;title:string;type:string;quote:string;says:string;odd:boolean;/** The line it cannot be true alongside. */against?:{card:string;title:string;type:string;quote:string}};
/** Google's answer, shown as given. A part with no source is Google's word alone. */
export type WebAnswer={parts:{text:string;sources:number[]}[];sources:{title:string;url:string}[];suggestions:string};
export type BeatNote={beat:string;about:string;verdict:'weak'|'strong';why:string;fix:string};
export type BoardBeat={id:string;title:string;body:string;lane:string|null;chapter:string;scene:{id:string;title:string}|null;pencil:boolean;written:boolean;kind?:string;note?:BeatNote};
/** A plot pulled out of old chats. Points are numbered from 1, and paragraphs name the ones they came from. */
export type PulledPlot={paragraphs:{text:string;from:number[]}[];points:{text:string;quote:string;chat:string;date:number}[];left:{point:number;why:string}[];unread:number};
const letters=(name:string)=>name.normalize('NFD').toLowerCase().replace(/[^\p{L}]/gu,'');
function apart(a:string,b:string){
 let row=Array.from({length:b.length+1},(_,i)=>i);
 for(let i=1;i<=a.length;i++){const next=[i];for(let j=1;j<=b.length;j++)next[j]=Math.min(next[j-1]+1,row[j]+1,row[j-1]+(a[i-1]===b[j-1]?0:1));row=next}
 return row[b.length];
}
/** The name already in the book that a reader could confuse with this one, or an empty string. */
export function clash(name:string,taken:string[]){
 const parts=(n:string)=>n.split(/[\s-]+/).map(letters).filter(w=>w.length>2&&!common.has(w));
 for(const used of taken)for(const a of parts(name))for(const b of parts(used)){
  if(a===b||a[0]===b[0]&&Math.min(a.length,b.length)>2&&apart(a,b)<=(Math.max(a.length,b.length)>5?2:1))return used;
 }
 return '';
}

const gestures=['hand','finger','knuckle','palm','thumb','eye','gaze','jaw','breath','shoulder','throat','chest','heart','stomach'];
/** Gestures a scene leans on. A rule such as “show it in her hands” otherwise turns up in every paragraph. */
export function overused(text:string,limit=5){
 return gestures.flatMap(g=>{const n=text.match(new RegExp('\\b(?:fore)?'+g+'(?:e?s)?\\b','gi'))?.length||0;return n>=limit?[{word:g+'s',count:n}]:[]}).map(x=>x.word==='breaths'?{...x,word:'breath'}:x);
}

/** “Eye” and “eyes” are one detail. */
const root=(word:string)=>word.replace(/(?:ing|ed|es|s|e)$/,'');
const craft=new Set(('bring brings put near always every must only keep make made show shown tell told feel feels feeling feelings emotion emotions mention describe description detail details instead through reader readers book novel story stories voice style tone chapter chapters scene scenes sentence sentences paragraph paragraphs word words line lines page dialogue prose write written writing speak speaks speech talk talks short shorter long longer plain simple past present tense person first second third point view start begin open opening end ends ending endings close use uses used using let give gives stay stays say says said think thinks thought thoughts thing things character characters name names many much most least very often sometimes rarely between before after during while until about other another each both any all few little own same such still even also never without because should could may might can need needs want wants good better best clear sense moment moments action actions pace slow fast quiet humour humor funny').split(' ').map(root));
/** Things a rule names that prose could dwell on, such as “hands” in “show it in her hands”. What a rule forbids is left to the check for broken rules. `about` is the plan: what a scene is about may come up as often as it likes. */
export function ruleDetails(rules:string[],about:string){
 const free=new Set(words(about).map(root)),found=new Map<string,string>();
 for(const rule of rules)for(const part of rule.replace(/["“][^"”]*["”]/g,' ').split(/[.,;:!?—–]|\b(?:but|instead of|rather than)\b/i)){
  if(/\b(never|no|not|don['’]?t|avoid|stop|without|less|fewer)\b|n['’]t\b/i.test(part))continue;
  for(const word of words(part))if(!free.has(root(word))&&!craft.has(root(word))&&!/^\d+$/.test(word))found.set(root(word),found.get(root(word))||word);
 }
 return [...found.values()].slice(0,20);
}
export const mentionsDetail=(line:string,detail:string)=>words(line).some(w=>root(w)===root(detail));
/** How often a whole scene may use a detail that only a rule asked for. */
export const detailLimit=3;
/** Sentences in the new part that use a rule's detail after the scene has had its share. */
export function surplus(soFar:string,part:string,details:string[]){
 const lines=(text:string)=>paragraphs(text).flatMap(p=>sentences(p).map(s=>s.text));
 const before=lines(soFar),now=lines(part);
 return details.flatMap(detail=>{const left=Math.max(0,detailLimit-before.filter(l=>mentionsDetail(l,detail)).length);return now.filter(l=>mentionsDetail(l,detail)).slice(left).map(line=>({line,detail}))});
}

const level=(text:string)=>text.replace(/[“”]/g,'"').replace(/[‘’]/g,"'").replace(/[–—]/g,'-').replace(/\u00a0/g,' ').toLowerCase();
/** The words as they stand in the text, when a quote of them differs only in its quote marks or capitals. Empty when missing or not unique. */
export function exactly(text:string,quote:string){
 const wanted=quote.trim();
 if(wanted&&text.split(wanted).length===2)return wanted;
 const plainText=level(text),find=level(wanted),at=find?plainText.indexOf(find):-1;
 return at<0||plainText.length!==text.length||plainText.indexOf(find,at+1)>=0?'':text.slice(at,at+find.length);
}
/** Lines of an earlier version that are gone, each with the line it used to follow. */
export function lostLines(earlier:string,now:string){
 const kept=new Set(paragraphs(now).flatMap(p=>sentences(p).map(s=>s.text.trim()))),lost:{paragraph:number;text:string}[]=[];
 paragraphs(earlier).forEach((p,paragraph)=>{for(const s of sentences(p))if(s.text.trim()&&!kept.has(s.text.trim()))lost.push({paragraph,text:s.text.trim()})});
 return lost;
}
/** Put chosen lost lines back where they stood: beside the nearest line of theirs that is still there. */
export function bringBack(earlier:string,now:string,chosen:number[]){
 const lost=lostLines(earlier,now),old=paragraphs(earlier).map(p=>sentences(p).map(s=>s.text.trim()).filter(Boolean)),taken=new Set(chosen.map(i=>lost[i]&&lost[i].paragraph+'|'+lost[i].text));
 let text=now;
 old.forEach((lines,at)=>{
  const back=lines.filter(l=>taken.has(at+'|'+l));
  if(!back.length)return;
  if(!lines.some(l=>text.includes(l)&&!back.includes(l))){
   // The whole paragraph went, so it returns as one, after the paragraph it used to follow.
   for(let before=at-1;before>=0;before--)for(const l of [...old[before]].reverse()){
    const start=text.indexOf(l);if(start<0)continue;
    const end=text.indexOf('\n\n',start),cut=end<0?text.length:end;
    text=text.slice(0,cut)+'\n\n'+back.join(' ')+text.slice(cut);return;
   }
   text=back.join(' ')+'\n\n'+text;return;
  }
  lines.forEach((l,i)=>{
   if(!back.includes(l))return;
   for(let j=i-1;j>=0;j--){const start=text.indexOf(lines[j]);if(start>=0){const end=start+lines[j].length;text=text.slice(0,end)+' '+l+text.slice(end);return}}
   for(let j=i+1;j<lines.length;j++){const start=text.indexOf(lines[j]);if(start>=0&&!back.includes(lines[j])){text=text.slice(0,start)+l+' '+text.slice(start);return}}
  });
 });
 return text;
}

export type PlotScenes={title:string;scenes:{id:string;also:string[]}[]};
/** Scenes under their plots, in plot order. Those without one come last. With no plots at all there is one untitled group. */
export function byPlot<T extends {id:string}>(scenes:T[],plots:PlotScenes[]):{title:string;scenes:(T&{also:string[]})[]}[]{
 const left=new Map(scenes.map(s=>[s.id,s]));
 const groups=plots.map(p=>({title:p.title,scenes:p.scenes.flatMap(({id,also})=>{const s=left.get(id);left.delete(id);return s?[{...s,also}]:[]})})).filter(g=>g.scenes.length);
 const rest=[...left.values()].map(s=>({...s,also:[] as string[]}));
 return rest.length?[...groups,{title:groups.length?'Not in a plot yet':'',scenes:rest}]:groups;
}
