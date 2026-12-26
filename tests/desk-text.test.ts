import {expect,it} from 'vitest';
import {addFact,asksFor,lineFor,overused,ruleDetails,surplus,nameTies,namesOf,paragraphs,quoteTie,sentences} from '../src/lib/desk';

it('splits sentences without losing a character, and keeps emphasis whole',()=>{
 for(const text of ['One. Two! “Three?” she said. Four…','No ending','*He ran. He fell.* Then quiet.','“Stop.” He did.\nNext line.'])
  expect(sentences(text).map(s=>s.text+s.gap).join('')).toBe(text);
 expect(sentences('*He ran. He fell.* Then quiet.').map(s=>s.text)).toEqual(['*He ran. He fell.*','Then quiet.']);
});
it('ties each card once, to the first sentence that really names it',()=>{
 const cards=[{id:'i',names:namesOf({type:'character',title:'Ines Marrow',aliases:['the Keeper']})},{id:'t',names:namesOf({type:'object',title:'The Tern',aliases:[]})},{id:'n',names:['Ann']}];
 expect(nameTies('The bell rang. Ines looked up.\n\nIt was the tern. Ines Marrow annoyed them.',cards)).toEqual([
  {card:'i',paragraph:0,sentence:1},{card:'t',paragraph:1,sentence:0}]);
});
it('does not treat a leading article as a first name',()=>{
 expect(namesOf({type:'character',title:'The Harbourmaster',aliases:[]})).toEqual(['The Harbourmaster']);
});
it('finds a quoted passage despite curly quotes',()=>{
 expect(quoteTie('First.\n\nShe waited. “The lamp’s out,” said Tobias.','x','"The lamp\'s out," said Tobias.')).toEqual({card:'x',paragraph:1,sentence:1});
 expect(quoteTie('First.','x','Nothing like this')).toBeNull();
});
it('shows the line of a card that matters to the scene, not its opening',()=>{
 const card={title:'Ines',body:'Ines is 41.\n\n## Fear\nShe has not rowed since the drowning.\n\n## Voice\nShort sentences.'};
 expect(lineFor(card,'Ines must row out to the reef')).toBe('She has not rowed since the drowning.');
 expect(lineFor(card,'')).toBe('Ines is 41.');
});
it('adds a fact before the first section',()=>{
 expect(addFact('She is 41.\n\n## Voice\nShort.','She can swim.')).toBe('She is 41.\n\nShe can swim.\n\n## Voice\nShort.');
 expect(addFact('','New.')).toBe('New.');
 expect(paragraphs('a\n\n\nb\n \nc')).toEqual(['a','b','c']);
});

it('shows who someone is on their card, not a rule about writing them',()=>{
 const card={type:'character',title:'Ines',body:'Ines is 41.\n\n## Rules from you\n- Show what she feels in her hands.\n\n## Fear\nShe has not rowed since the drowning.'};
 expect(lineFor(card,'what she feels in her hands')).toBe('Ines is 41.');
 expect(lineFor(card,'She must row')).toBe('She has not rowed since the drowning.');
 expect(lineFor({...card,type:'style'},'what she feels in her hands')).toBe('Show what she feels in her hands.');
});
it('notices a gesture the scene keeps coming back to',()=>{
 expect(overused('Her hand shook. Hands, hands. A handle turned. His hand. One hand.')).toEqual([{word:'hands',count:5}]);
 expect(overused('Her hand shook. The handle turned.')).toEqual([]);
});
it('finds the details a rule names, but not its craft words, its bans or what the scene is about',()=>{
 expect(ruleDetails(['Ines Marrow: Never say what she feels, show it in her hands.','Keep sentences short.','Never use “suddenly”.','Bring in the smell of salt when the harbour is near.'],'Ines Marrow walks to the harbour.')).toEqual(['hands','smell','salt']);
 expect(ruleDetails(['Show doubt in the eyes.'],'She keeps an eye on the boat.')).toEqual(['doubt']);
 expect(surplus('Her hand shook. Hands again.','Hands. Rain fell. Her hands stopped.',['hands'])).toEqual([{line:'Her hands stopped.',detail:'hands'}]);
});

it('reads only the plainest requests without asking, and leaves the rest to be read',()=>{
 for(const words of ['Update the scene','okay, update scene'.replace('scene','the scene'),'Now update the scene from our chat.','yes please, change this scene now'])expect(asksFor(words)).toBe('update');
 for(const words of ['Write it fresh.','write it again','Rewrite the scene','let’s start over'])expect(asksFor(words)).toBe('fresh');
 for(const words of ['Should we write it fresh?','What if I rewrite the scene?','Rewrite the scene so she stays','Update the scene plan?','Yes','make it shorter',''])expect(asksFor(words)).toBeUndefined();
});
