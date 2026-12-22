import {expect,it} from 'vitest';
import {insertAt,passages,selectionFrom,takesFrom,type Proposal} from '../src/lib/theatre';
it('keeps prose around an insertion intact',()=>{
 const prose='A\r\nB\r\n\r\nC';
 const chunks=passages(prose);
 expect(chunks.map(x=>x.text)).toEqual(['A\r\nB','C']);
 expect(insertAt(prose,chunks[0].end,'Next')).toBe('A\r\nB\n\nNext\r\n\r\nC');
 expect(insertAt('',0,'Opening')).toBe('Opening');
});
it('restricts approval previews to listed choices and fails closed',()=>{
 const options=[{id:'a'},{id:'b'}] as Proposal[];
 expect(selectionFrom('[2,2]',options)).toEqual(['b']);
 for(const invalid of ['[]','yes','[1,3]','[0]','["1"]'])expect(()=>selectionFrom(invalid,options)).toThrow();
});
it('parses fenced takes and rejects unusable model output',()=>{
 expect(takesFrom('```json\n[{"title":"Quiet","text":"A."}]\n```')[0].title).toBe('Quiet');
 expect(()=>takesFrom('[{}]')).toThrow();
});
import {improv,invitations} from '../src/lib/theatre';
it('works with a blank novel and tolerates plain prose from the provider',()=>{
 expect(invitations([])).toHaveLength(3);
 expect(improv('A thought.')).toEqual({body:'A thought.',choices:[]});
 expect(improv('A thought.\n\n→ Ask why\n→ Follow her')).toEqual({body:'A thought.',choices:['Ask why','Follow her']});
});
import {fullSceneRequest,cleanDraft} from '../src/lib/theatre';
it('DT-01 • selects complete drafting only for direct scene instructions',()=>{
 for(const text of ['Please rewrite this entire scene','Write the full-length scene','Draft the scene from the plan'])expect(fullSceneRequest(text)).toBe(true);
 for(const text of ['How could we rewrite this scene?','Do not draft this scene','Rewrite the second paragraph'])expect(fullSceneRequest(text)).toBe(false);
 expect(cleanDraft('## Draft\nOne.\n\nTwo.')).toBe('One.\n\nTwo.');
});
import {revisionRange,revisedCopy,missingLines} from '../src/lib/theatre';
it('DT-05 • locks exact dialogue and preserves prose outside a chosen passage',()=>{
 const source='“Quiet.”\r\n\r\nShe sat.\n\n“Quiet.”\n\nHe left.';
 const half=revisionRange(source,'second half','');
 const result=revisedCopy(source,half,'“Quiet.”\n\nHe ran.');
 expect(result).toBe(source.replace('left','ran'));
 expect(missingLines(source,result,'She sat.',true)).toEqual([]);
 expect(missingLines(source,result.replace('“Quiet.”','Quiet'),'He left.',true)).toEqual(['He left.','“Quiet.”']);
 expect(()=>revisionRange(source,'selection','Quiet')).toThrow();
 expect(revisedCopy(source,revisionRange(source,'selection','She sat.'),'She stood.')).toBe(source.replace('sat','stood'));
 expect(revisedCopy(source,revisionRange(source,'continue',''),'Dawn.')).toBe(source+'\n\nDawn.');
});
import {validateDialogue} from '../src/lib/theatre';
it('DT-05 • rejects a dialogue pass that changes the narration',()=>{
 expect(()=>validateDialogue('“Go.” He sat.','“Leave.” He sat.')).not.toThrow();
 expect(()=>validateDialogue('“Go.” He sat.','“Leave.” He stood.')).toThrow();
});
import {directionFor} from '../src/lib/theatre';
it('DT-08 • questions and hypothetical choices never approve changes',()=>{
 for(const text of ['Keep exploring','Keep brainstorming this scene','What if we keep this?','Do not approve these','Keep the event?'])expect(directionFor(text)).not.toBe('approval');
 const examples={'How might people live on Mars?':'explore','Please write the whole scene':'scene','Rehearse the interview':'rehearse','Research time signals':'research','Revise this':'clarify','Rewrite the second half':'revise','Link Petra to Ivo':'links','Keep only the custom':'approval','Draft the chapter':'chapter','Why did she do this?':'question'};
 for(const [input,action] of Object.entries(examples))expect(directionFor(input)).toBe(action);
});
it('DT-09 • offers a question from the book and a gap with their original sources',()=>{
 const cards=[{id:'clock',type:'object',title:'Clock',body:'Seven minutes fast. Who moved the hand?'},{id:'ivo',type:'character',title:'Ivo',body:''}] as import('../src/lib/theatre').Card[];
 const [question,gap]=invitations(cards);
 expect(question).toMatchObject({source:'clock',prompt:'Who moved the hand?',reason:'A question in Clock'});
 expect(gap.source).toBe('ivo');
 expect(gap.reason).toContain('No description');
 expect(invitations([]).every(i=>!i.source)).toBe(true);
});
import {combineTakes,clueOnly} from '../src/lib/theatre';
it('DT-10 • blends only directed takes and isolates a discovery for review',()=>{
 const takes=['Keys','Hat','Clock'].map(title=>({title,text:title+' dialogue'}));
 expect(()=>combineTakes(takes,['ending'])).toThrow();
 const blend=combineTakes(takes,['gesture','','last image']);
 expect(blend).toContain('Keys dialogue');
 expect(blend).toContain('last image');
 expect(blend).not.toContain('Hat');
 expect(clueOnly('The clock is fast')).toContain('Exclude all rehearsal dialogue');
 expect(()=>clueOnly(' ')).toThrow();
});
import {returnView} from '../src/lib/theatre';
it('DT-11 • resumes a valid working copy or take without reopening an approval',()=>{
 expect(returnView('draft','prose',false,'')).toBe('draft');
 expect(returnView('insert','',false,'take')).toBe('insert');
 expect(returnView('confirm','',false,'')).toBe('read');
 expect(returnView('draft','',false,'')).toBe('read');
});
import {conversationLimits} from '../src/lib/theatre';
it('DT-12 • respects author boundaries until explicitly lifted',()=>{
 expect(conversationLimits('Just brainstorm in two sentences.',false)).toEqual({brief:true,defer:false,quiet:true});
 for(const text of ['Later','Leave this alone.','Not now'])expect(conversationLimits(text,false).defer).toBe(true);
 expect(conversationLimits('What about Ivo?',true).quiet).toBe(true);
 expect(conversationLimits('Show suggestions',true).quiet).toBe(false);
 expect(conversationLimits('Later that evening they meet.',false).defer).toBe(false);
});
