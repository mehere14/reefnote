import {places} from './places';
/** Every tool the app counts, in the words the writer sees. `ai` is false when plain code does the work. */
export type Tool={id:string;place:string;name:string;ai:boolean};
const list=(place:string,key:string,tools:[string,string,boolean?][]):Tool[]=>tools.map(([id,name,ai=true])=>({id:key+'.'+id,place,name,ai}));
export const tools:Tool[]=[
 ...list(places.desk.name,'desk',[['write','Write a scene'],['again','Try a stopped scene again'],['say','Work out what you mean'],['talk','Talk about a scene'],['revise','Change a scene to follow a note'],['update','Update a scene from your chat'],['fresh','Write a brand new version'],['version','Go back to an earlier version',false],['tell','A note or answer while it writes',false],['forks','Find open questions in the plan'],['rules','Check lines against your rules'],['learn','Learn a rule from your words'],['pattern','Learn from your cuts and edits'],['notice','Notice new people, places and facts'],['weather','Pick the weather'],['cut','Cut a paragraph',false],['smooth','Smooth over a cut'],['edit','Edit in pencil',false],['more','More like this',false],['back','Take back a change',false],['keep','Keep',false],['return','Hand back',false],['undo','Undo a Keep',false],['stop','Stop writing',false],['new-chat','New chat, with notes from the last']]),
 ...list(places.desk.name,'setup',[['plan','Set up a scene'],['edit-tick','Tick or untick a line of the setup',false],['edit-text','Reword a line of the setup',false],['edit-keep','Keep a setup',false],['edit-undo','Undo a setup',false],['drop','Set a setup aside',false],['stop','Stop setting up',false]]),
 ...list(places.night.name,'night',[['think','Read what you said'],['ideas','Offer three ideas'],['people','Make characters and links'],['build','Build up a card'],['style','Work on voice and style'],['edit-tick','Tick or choose an addition',false],['edit-text','Reword an addition',false],['edit-keep','Keep additions to a card',false],['edit-undo','Undo additions to a card',false],['names','Suggest names'],['answer','Answer from your book'],['check','Offer to look something up',false],['search','Search the web'],['join','Join two ideas'],['card','Make a card from an idea'],['file','File what we decided'],['tick','Tick or untick a line',false],['keep-people','Keep characters and links',false],['undo-people','Undo characters and links',false],['name','Use a name',false],['unname','Undo a name',false],['drop','Set aside',false],['restore','Bring back',false],['stop','Stop',false]]),
 ...list(places.board.name,'board',[['ask','Read what you asked'],['beats','Pencil in beats'],['review','Review the plot'],['plot','Gather the plot from old chats'],['move','Move a beat',false],['keep','Keep beats',false],['undo-keep','Undo kept beats',false],['drop','Set a beat aside',false],['restore','Bring a beat back',false],['stop','Stop',false]]),
 ...list(places.stack.name,'stack',[['check','Check one fact through the book'],['carry','Carry a decision through the book'],['voice','Rewrite scenes in another voice'],['clash','Find contradictions in scenes'],['loose','Find loose ends'],['pin','Pencil an idea on the Board',false],['go-on','Carry on down the pile'],['swap','Choose a line',false],['keep','Keep changes',false],['undo','Undo changes',false],['drop','Set a change aside',false],['back','Bring back old lines',false],['stop','Stop',false]]),
];
const others:Record<string,string>={desk:places.desk.name,setup:places.desk.name,night:places.night.name,board:places.board.name,stack:places.stack.name,legacy:places.bible.name,theatre:'Director’s Theatre',background:'In the background',settings:'Settings'};
const known=new Map(tools.map(t=>[t.id,t]));
const named:Record<string,string>={'legacy.card_chat':'Chat about a card','legacy.capture':'Turn a chat into cards','legacy.links':'Suggest links','legacy.wantneed':'Want vs. need','legacy.flesh':'Flesh out','legacy.suggest-field':'Suggest for one field','legacy.breakdown':'Break a chapter into scenes','background.summary':'Summarise a card','settings.test':'Test the connection'};
/** The story bible and Theatre have tools of their own that this list need not know in advance. */
export function toolOf(id:string):Tool{
 const found=known.get(id);if(found)return found;
 const [key,...rest]=id.split('.'),name=rest.join(' ').replace(/[_-]+/g,' ');
 return {id,place:others[key]||key,name:named[id]||name[0]?.toUpperCase()+name.slice(1),ai:true};
}
export const toolLabel=(id:string)=>{const t=toolOf(id);return t.place+' · '+t.name};
export type ToolUse={tool:string;uses:number;last:number|null;calls:number;failed:number;cost:number|null;unpriced:number};
/** The order Settings lists them in. */
export const placeOrder=Object.values(others);
