/** What the writer sees each place called, and what it can do for them. Change a name here and it changes everywhere.
 *  The keys are the web addresses and the names in the code, and stay as they are. */
const anywhere=' You can ask for anything in this tab. When the work belongs in another one, it takes you there and tells you why.';
export const places={
 desk:{name:'Write',about:'Writes your scenes with you. Say how a scene should go and it writes it, using your characters, places and style. It can also set a scene up first: its plan, who sees it, who is there, where it happens and its style. Then talk about the scene, ask for a change, or say “write it fresh”. Update scene puts in what you decided together, and earlier versions are kept. Nothing in your book changes until you press Keep.'+anywhere},
 board:{name:'Board',about:'Lays out your plot as beats, by chapter and storyline. Type what happens and it pencils the beats in. It can also suggest what comes next, point out the weak spots, or gather a plot from your old chats. You keep the beats you like.'+anywhere},
 night:{name:'Brainstorm',about:'A place to think out loud. Get three ideas, find names, ask about your book, look up facts, or describe characters and how they are related to get cards and links to check. It can build up a card you already have, one heading at a time or as a whole, and work on the voice of your book, a scene or a character.'+anywhere},
 stack:{name:'Across the book',about:'Six jobs that work through every scene at once. Check a fact finds each line about it and any that disagree. Carry a decision changes something everywhere, such as “she is 41, not 38”. Find contradictions checks a scene or a chapter against the rest of the book. Loose ends lists what you set up and never paid off. Rewrite many scenes gives them a new voice, one sample first. Bring back lines returns words you cut.'+anywhere},
 bible:{name:'Story bible',about:'What Reefnote knows about your novel, under the hood. Every character, place, scene and plot is a card here, with the links between them. Look around, edit anything, or add to it. The other tabs read from these cards.'},
} as const;
const homes:Record<string,string>={premise:'premise',outline:'outline',character:'characters',group:'characters',relationship:'characters',arc:'arcs',setting:'world',rule:'world',object:'world',event:'world',style:'styles',chapter:'chapters',scene:'chapters',beat:'chapters'};
/** Where a card lives in the story bible. */
export const cardLink=(novel:string,card:{id:string;type:string})=>'/n/'+novel+'/'+(homes[card.type]||'plots')+'/'+card.id;
export const tabs=['desk','board','night','stack'] as const;
export type Tab=typeof tabs[number];
