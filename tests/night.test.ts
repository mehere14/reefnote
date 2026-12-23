import {afterEach,beforeEach,expect,it,vi} from 'vitest';
const db=(await import('../src/lib/server/db')).default;
const routes=await import('../src/routes/api/[...path]/+server');
const ai=await import('../src/lib/server/ai/api');
const {registerResearchTool}=await import('../src/lib/server/ai/research-tool');
const {clash}=await import('../src/lib/desk');
let answers:Record<string,(content:string)=>unknown>,asked:{system:string;content:string}[];
const provider:any={async *stream(o:any){
 const content=o.messages[0].content;asked.push({system:o.system,content});
 for(const [key,answer] of Object.entries(answers))if(o.system.includes(key)){const out=await answer(content);if(out instanceof Error)throw out;yield typeof out==='string'?out:JSON.stringify(out);return}
 throw Error('Unexpected request: '+o.system.slice(0,80));
}};
async function json(method:string,path:string,body?:unknown){
 const url=new URL('http://localhost/api/'+path),request=new Request(url,{method,...(body===undefined?{}:{body:JSON.stringify(body),headers:{'content-type':'application/json'}})});
 const r:Response=await (routes as any)[method]({request,url,params:{path:url.pathname.slice(5)}});return {status:r.status,body:await r.json()};
}
async function book(){
 const id=(await json('POST','novels',{title:'The Ninth Bell'})).body.novel.id,root='novels/'+id;
 const add=async(type:string,title:string,body:string)=>(await json('POST',root+'/cards',{type,title,body})).body.card;
 const tam=await add('character','Tam Marrow','Tam owes money on the mainland.');
 const state=async()=>(await json('GET',root+'/night')).body,act=(body:object)=>json('POST',root+'/night',body);
 const settled=async()=>{for(let i=0;i<400;i++){const s=await state();if(!s.working)return s;await new Promise(r=>setTimeout(r,5))}throw Error('never finished')};
 const think=async(text:string,about?:string)=>{expect((await act({action:'think',text,about})).status).toBe(200);return settled()};
 return {id,root,add,tam,state,act,settled,think};
}
const count=(id:string)=>(db.prepare('SELECT count(*) n FROM cards WHERE novel_id=?').get(id) as any).n;
afterEach(()=>vi.unstubAllGlobals());
beforeEach(()=>{
 if(!db.memory)throw Error('Test database must be in memory');
 asked=[];registerResearchTool(null);ai.setProviderFactory(()=>provider);
 db.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES('ai',?)").run(JSON.stringify({provider:'openai',modelWrite:'writer',modelStruct:'light'}));
 answers={'thinking out loud. Decide':()=>({kind:'ideas',subject:''}),
  'exactly three short ideas':()=>({ideas:['One','Two','Three','Four'].map(t=>({title:t,idea:t+' idea.'}))}),'Join these two ideas':()=>({title:'Both',idea:'One needs two.'})};
});
it('lays three ideas, joins two, takes them apart, and never touches the book',async()=>{
 const b=await book(),before=count(b.id);
 let s=await b.think('Why does the bell ring?');
 expect(s.slips.map((x:any)=>x.title)).toEqual(['One','Two','Three']);
 await b.act({action:'join',ids:[s.slips[0].id,s.slips[1].id]});s=await b.settled();
 expect(s.slips.map((x:any)=>x.title)).toEqual(['Three','Both']);
 await b.act({action:'restore',id:s.slips[1].id});s=await b.state();
 expect(s.slips.map((x:any)=>x.title)).toEqual(['One','Two','Three']);
 await b.act({action:'drop',id:s.slips[2].id});s=await b.state();
 expect(s.slips).toHaveLength(2);expect(s.aside[0].title).toBe('Three');
 await b.think('More.');
 const last=asked.at(-1)!.content;
 expect(last).toContain('"set_aside":["Three"]');expect(last).toContain('Why does the bell ring?');
 // Even the ordinary review screens cannot accept a slip.
 expect((await json('POST','suggestions/'+s.slips[0].id+'/accept',{})).status).toBeGreaterThanOrEqual(400);
 expect(count(b.id)).toBe(before);
});
it('makes a card in pencil, and Keep and Undo work on it',async()=>{
 answers['Turn this idea into one card']=()=>({title:'Mother Bell',body:'## What it does\nIt counts.'});
 const b=await book(),before=count(b.id);
 let s=await b.think('A bell.');
 await b.act({action:'card',id:s.slips[0].id,type:'object'});s=await b.settled();
 expect(s.changes).toMatchObject([{title:'Mother Bell',type:'object',status:'pending',kind:'new'}]);expect(count(b.id)).toBe(before);
 const desk=(action:string)=>json('POST',b.root+'/desk',{action,id:s.changes[0].id});
 expect((await desk('keep')).status).toBe(200);expect(count(b.id)).toBe(before+1);
 expect((await desk('undo')).status).toBe(200);expect(count(b.id)).toBe(before);
});
it('marks names that clash, uses one, and undoes it',async()=>{
 answers['thinking out loud. Decide']=()=>({kind:'names'});
 answers['Suggest eight names']=()=>({names:['Pam','Tom','Oriel','oriel'].map(name=>({name,why:'short'}))});
 const b=await book();let s=await b.think('What should we call the brother?');
 expect(s.slips.map((x:any)=>[x.title,x.clash])).toEqual([['Pam',''],['Tom','Tam Marrow'],['Oriel','']]);
 await b.act({action:'name',id:s.slips[2].id,card:b.tam.id});
 expect((await json('GET','cards/'+b.tam.id)).body.card.title).toBe('Oriel');
 await b.act({action:'unname',id:s.slips[2].id});
 expect((await json('GET','cards/'+b.tam.id)).body.card.title).toBe('Tam Marrow');
});
it('answers from the book, and drops any source that is not really there',async()=>{
 answers['thinking out loud. Decide']=()=>({kind:'answer'});
 answers['own book, using only']=()=>({answer:'Tam owes money.',sources:[{card:'wrong',quote:'owes money on the mainland'},{card:'x',quote:'Tam stole the lamp oil'}]});
 const b=await book(),s=await b.think('Who owes money?');
 expect(s.slips).toMatchObject([{kind:'answer',body:'Tam owes money.',sources:[{card:b.tam.id,quote:'owes money on the mainland'}]}]);
});
it('says when no web search is set up, and never sends a question without a press',async()=>{
 answers['thinking out loud. Decide']=()=>({kind:'check',subject:'Can a bell ring under water?'});
 const b=await book();let s=await b.think('Could the drowned bell really be heard by Ines?');
 expect(s.reply).toContain('No web search is set up');expect(s.slips).toEqual([]);
 // With ideas already out, the reply must still be seen, and must go once ideas answer instead.
 const usual=answers['thinking out loud. Decide'];
 answers['thinking out loud. Decide']=()=>({kind:'ideas'});s=await b.think('Think.');expect(s.reply).toBe('');expect(s.slips).toHaveLength(3);
 answers['thinking out loud. Decide']=usual;s=await b.think('Could it be heard?');expect(s.reply).toContain('No web search is set up');
 for(const x of s.slips)await b.act({action:'drop',id:x.id});
 const sent:string[]=[];
 registerResearchTool({name:'Pretend Search',search:async q=>{sent.push(q);return [{title:'Bells',url:'https://example.com/bells',text:'Sound travels well in water.'},{title:'bad',url:'javascript:alert(1)',text:'x'}]}});
 answers['against search results']=()=>({weak:'The note would be dull.',fixes:['Let the rock carry it.'],facts:[{claim:'Water carries sound.',result:1,quote:'Sound travels well in water',effect:'supports'},{claim:'Made up.',result:1,quote:'bells sing for ever',effect:'supports'}]});
 s=await b.think('Could the drowned bell really be heard by Ines?');
 expect(sent).toEqual([]);expect(s.slips[0]).toMatchObject({kind:'search',body:'Can a bell ring under water?'});
 await b.act({action:'search',id:s.slips[0].id});s=await b.settled();
 expect(sent).toEqual(['Can a bell ring under water?']);
 expect(s.slips[0]).toMatchObject({kind:'fact',facts:[{claim:'Water carries sound.',url:'https://example.com/bells'}]});expect(s.slips[0].facts).toHaveLength(1);
});
it('files what was decided, and a new chat clears the table into notes',async()=>{
 answers['one page of notes']=()=>'Decided\nTam is thirty.';
 answers['own words while thinking out loud']=()=>({items:[{card:null,type:'rule',title:'Tides',line:'The bell only rings at spring tide.',quote:'The bell only rings at spring tide'},{card:null,type:'rule',title:'No',line:'x',quote:'never said this at all'}]});
 const b=await book();await b.think('The bell only rings at spring tide.');
 await b.act({action:'file'});let s=await b.settled();
 expect(s.changes).toMatchObject([{title:'Tides',status:'pending'}]);
 await json('POST',b.root+'/desk',{action:'new-chat',scene:'night'});s=await b.state();
 expect(s.slips).toEqual([]);expect(s.aside).toHaveLength(3);expect(s.notes).toContain('Tam is thirty.');expect(s.question).toBe('');
});
it('tells the writer about a failure, a stop and a broken answer, and keeps what was there',async()=>{
 const b=await book();let s=await b.think('First.');
 answers['exactly three short ideas']=()=>'not json';
 s=await b.think('Second.');expect(s.error).toContain('broken twice');expect(s.slips).toHaveLength(3);
 let release=()=>{};answers['exactly three short ideas']=()=>new Promise(r=>{release=()=>r({ideas:[{title:'Late',idea:'Late.'}]})});
 await b.act({action:'think',text:'Third.'});await new Promise(r=>setTimeout(r,20));
 expect((await b.act({action:'think',text:'At once.'})).status).toBe(409);
 await b.act({action:'stop'});release();await b.settled();
});
it('spots names a reader could confuse',()=>{
 expect(clash('Inez',['Ines Marrow'])).toBe('Ines Marrow');expect(clash('Marlow',['Ines Marrow'])).toBe('Ines Marrow');
 expect(clash('Oriel',['Ines Marrow','Tam'])).toBe('');expect(clash('The Lamp',['The Drowned Bell'])).toBe('');
});

const googleReply=(grounded=true)=>({candidates:[{finishReason:'STOP',content:{parts:[{text:'Hmm.',thought:true},{text:'It’s true. Dull, though.'}]},
 ...(grounded?{groundingMetadata:{searchEntryPoint:{renderedContent:'<p>try this</p>'},groundingChunks:[{web:{uri:'https://example.com/a',title:'A'}},{web:{uri:'javascript:alert(1)',title:'bad'}}],
  groundingSupports:[{segment:{endIndex:Buffer.byteLength('It’s true.')},groundingChunkIndices:[0,1]}]}}:{})}],usageMetadata:{promptTokenCount:9,candidatesTokenCount:5}});
it('asks Google only the question, ties each sentence to its source, and keeps the answer away from the model',async()=>{
 db.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES('ai',?)").run(JSON.stringify({provider:'google',modelWrite:'writer',modelStruct:'light',apiKey:'test-key'}));
 const b=await book();await b.think('Think.');
 const usual=answers['thinking out loud. Decide'];
 answers['thinking out loud. Decide']=()=>({kind:'check',subject:'Can a bell ring under water?'});
 const sent:{url:string;body:string}[]=[];let grounded=true;
 vi.stubGlobal('fetch',async(url:string,o:any)=>{sent.push({url,body:o.body});return Response.json(googleReply(grounded))});
 let s=await b.think('Could Ines hear the drowned bell?');
 expect(s.web).toBe('Google Search');expect(sent).toEqual([]);
 const ask=s.slips.find((x:any)=>x.kind==='search');
 await b.act({action:'search',id:ask.id});s=await b.settled();
 expect(sent).toHaveLength(1);expect(JSON.parse(sent[0].body).tools).toEqual([{google_search:{}}]);
 expect(sent[0].body).toContain('Can a bell ring under water?');expect(sent[0].body).not.toMatch(/Ines|Tam|Ninth/);expect(sent[0].url).not.toContain('test-key');
 expect(s.slips.find((x:any)=>x.kind==='fact').web).toEqual({parts:[{text:'It’s true.',sources:[1]},{text:' Dull, though.',sources:[]}],sources:[{title:'A',url:'https://example.com/a'}],suggestions:'<p>try this</p>'});
 answers['thinking out loud. Decide']=usual;asked=[];await b.think('More.');
 expect(JSON.stringify(asked)).not.toContain('Dull, though');
 // Without a source it is never shown as a fact.
 answers['thinking out loud. Decide']=()=>({kind:'check',subject:'Second?'});grounded=false;
 s=await b.think('And this?');await b.act({action:'search',id:s.slips.find((x:any)=>x.kind==='search').id});s=await b.settled();
 expect(s.reply).toContain('no sources');expect(s.slips.filter((x:any)=>x.kind==='fact')).toHaveLength(1);
});
