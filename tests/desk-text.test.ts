import {expect,it} from 'vitest';
import {addFact,lineFor,nameTies,namesOf,paragraphs,quoteTie,sentences} from '../src/lib/desk';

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
