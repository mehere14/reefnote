import {afterEach,beforeEach,expect,it,vi} from 'vitest';
const db=(await import('../src/lib/server/db')).default;
const routes=await import('../src/routes/api/[...path]/+server');
const {savePrompt,resetPrompts}=await import('../src/lib/server/ai/prompts');
const {runInvestigation}=await import('../src/lib/server/ai/theatre-objectives');
const {storeSuggestion}=await import('../src/lib/server/ai/structure');
import {directionFor,selectionPrompt,cleanDraft} from '../src/lib/theatre';
import {mergeBodies,getSection} from '../src/lib/markdown-sections';

const sent:any[]=[];
async function call(method:string,path:string,body?:unknown){
 const url=new URL('http://localhost/api/'+path);
 const request=new Request(url,{method,...(body===undefined?{}:{body:JSON.stringify(body),headers:{'content-type':'application/json'}})});
 return (routes as any)[method]({request,url,params:{path:url.pathname.slice(5)}}) as Promise<Response>;
}
async function json(method:string,path:string,body?:unknown){const r=await call(method,path,body);return {status:r.status,body:await r.json()}}
function provide(text:string,finish='stop'){
 vi.stubGlobal('fetch',vi.fn(async(_:string,init:RequestInit)=>{
  sent.push(JSON.parse(init.body as string));
  return new Response('data: '+JSON.stringify({choices:[{delta:{content:text}}]})+'\n\ndata: '+JSON.stringify({choices:[{delta:{},finish_reason:finish}]})+'\n\ndata: [DONE]\n\n');
 }));
}
async function salt(){
 await json('PUT','settings',{provider:'openai',apiKey:'fictional',modelWrite:'writer',modelStruct:'struct'});
 const {id}=(await json('POST','novels',{title:'The Salt Clock'})).body.novel;
 const base='novels/'+id;
 const card=async(type:string,title:string,body:string,parentId?:string)=>(await json('POST',base+'/cards',{type,title,body,parentId})).body.card;
 const petra=await card('character','Petra','She repairs clocks.');
 const chapter=await card('chapter','The tide','');
 const scene=await card('scene','Night watch','The keeper sees a light.',chapter.id);
 async function act(body:object){
  const start=await json('POST',base+'/theatre-actions',{branch:'main',...body});
  expect(start.status,JSON.stringify(start.body)).toBe(201);
  return (await call('GET','turns/'+start.body.turnId+'/stream')).text();
 }
 return {id,base,card,petra,chapter,scene,act};
}
beforeEach(()=>{if(!db.memory)throw Error('Test database must be in memory');sent.length=0;resetPrompts()});
afterEach(()=>vi.unstubAllGlobals());

it('revisions reuse the configured drafting prompts and reject truncated prose',async()=>{
 const {act,scene,base}=await salt();
 savePrompt('flow.draft','Custom drafting voice.');
 savePrompt('flow.dialogue','Custom dialogue voice.');
 provide('She waited.');
 await act({action:'theatre_revise',scope:scene.id,text:'Revise the second half'});
 expect(sent[0].messages[0].content).toContain('Custom drafting voice.');
 expect(sent[0].messages[1].content).toContain('The keeper sees a light.');
 expect(sent[0].max_tokens).toBeGreaterThanOrEqual(8192);
 await act({action:'theatre_dialogue',scope:scene.id,text:'Revise the dialogue'});
 expect(sent[1].messages[0].content).toContain('Custom dialogue voice.');
 expect((await json('GET',base+'/suggestions')).body).toEqual([]);
 provide('She wai','length');
 const log=await act({action:'theatre_revise',scope:scene.id,text:'Revise the second half'});
 expect(log).toContain('event: error');
 expect(log).toContain('output limit');
});

it('interpreting an approval never enters later context or triggers a missing history warning',async()=>{
 const {act,id,base,petra}=await salt();
 provide('Petra keeps a brass pin.');
 await act({action:'brainstorm',scope:'world',text:'What does Petra carry?'});
 const option=storeSuggestion(id,'world','update_card',{field:'body',mode:'append',text:'A brass pin'},'Pin','Said so',petra.id)!;
 provide('[1]');
 await act({action:'card_chat',scope:'world',text:selectionPrompt('Keep the pin',[option]),includeCardContext:false});
 provide('She polishes it.');
 await act({action:'brainstorm',scope:'world',text:'And then?'});
 const prompt=sent.at(-1).messages[1].content;
 expect(prompt).toContain('Petra keeps a brass pin.');
 expect(prompt).not.toContain('Interpret only the author decision');
 const turns=(await json('GET',base+'/messages?scope=world')).body;
 expect(turns.at(-1).history_warning).toBeNull();
 await json('POST',base+'/suggestions/generate',{scope:'world'});
 const extraction=sent.find(b=>b.messages[0].content.includes('Extract card proposals'));
 expect(extraction.messages[1].content).not.toContain('Interpret only the author decision');
});

it('an investigation reads complete cards and survives a deleted source',async()=>{
 const {base,card,petra}=await salt();
 const long=await card('group','Bellwater','Harbour rules. '.repeat(60)+'Only widows may ring the bell.');
 provide(JSON.stringify({gap:'Who inherits?',question:'Who inherits the bell?',steps:['Ask'],dependencies:[]}));
 const start=await json('POST',base+'/objective?scope=world',{branch:'main',action:'start',scope:'world',goal:'Trace inheritance',constraints:'No magic',sources:[petra.id,long.id]});
 await json('DELETE','cards/'+petra.id);
 await runInvestigation(start.body.objective.id);
 const prompt=sent.at(-1).messages[1].content;
 expect(prompt).toContain('Only widows may ring the bell.');
 expect(prompt).toContain('No magic');
 expect((await json('GET',base+'/objective?scope=world')).body.objective.status).toBe('waiting');
});

it('merging keeps unique details under their own headings',()=>{
 const merged=mergeBodies('A dial.\n\n## Tools\n\nLens\n\n## Voice\n\nDry','A dial.\nMade in Orrin.\n\n## Tools\n\nLens\nKey\n\n## History\n\nLost at sea');
 expect(getSection(merged,'tools')).toBe('Lens\n\nKey');
 expect(getSection(merged,'voice')).toBe('Dry');
 expect(getSection(merged,'history')).toBe('Lost at sea');
 expect(merged.split('## ')[0]).toContain('Made in Orrin.');
 expect(merged.match(/A dial\./g)).toHaveLength(1);
});

it('routes singular card requests and strips a dialogue heading',()=>{
 expect(directionFor('Create a card for the lens')).toBe('cards');
 expect(cleanDraft('## Dialogue\n“Go.”')).toBe('“Go.”');
});
