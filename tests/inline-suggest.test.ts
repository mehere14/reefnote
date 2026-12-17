import {beforeEach,expect,it,vi} from 'vitest';
process.env.NOVEL_STUDIO_DB=':memory:';
const db=(await import('../src/lib/server/db')).default;
const {GET,POST,PUT,PATCH}=await import('../src/routes/api/[...path]/+server');
const {parseFieldOptions}=await import('../src/lib/server/ai/inline');
const {setProviderFactory}=await import('../src/lib/server/ai/api');
let output='',providerCalls=0;
const stream=vi.fn(async function*(){
 providerCalls++;
 for(const chunk of output.split(/(?=## Option)/))yield chunk;
});
async function request(method:'GET'|'POST'|'PUT'|'PATCH',path:string,body?:unknown){
 const url=new URL('http://localhost/api/'+path);
 const request=new Request(url,{method,body:body===undefined?undefined:JSON.stringify(body)});
 return ({GET,POST,PUT,PATCH}[method] as any)({request,url,params:{path:url.pathname.slice(5)}}) as Promise<Response>;
}
async function json(method:Parameters<typeof request>[0],path:string,body?:unknown){
 const response=await request(method,path,body);
 return {status:response.status,body:await response.json()};
}
async function generate(id:string,field:string,more=false){
 const response=await request('POST','cards/'+id+'/suggest-field',{field,more});
 expect(response.status).toBe(200);
 const events=(await response.text()).trim().split('\n').map(s=>JSON.parse(s));
 expect(events.at(-1).event).toBe('done');
 return events;
}
beforeEach(async()=>{
 db.prepare('DELETE FROM novels').run();
 providerCalls=0;stream.mockClear();
 setProviderFactory(()=>({stream} as any));
 await json('PUT','settings',{provider:'ollama',modelWrite:'main',modelStruct:'struct',inlineOptions:3,inlineModel:'struct'});
});

it('parses options without required metadata, rejects ambiguous group names and truncates extras',()=>{
 const text='## Option 1\nKind: breaks Unknown\nWhy: Tension.\nOne\n\n## Option 2\nTwo\n## Option 3\nThree';
 expect(parseFieldOptions(text,[{id:'a',title:'House'}],2)).toEqual([
  {text:'One',kind:'fresh',why:'Tension.',groupId:undefined},{text:'Two',kind:'fresh',why:'',groupId:undefined}
 ]);
});

it('streams, remembers rejections, persists pending options, and applies a break with one reversible edit',async()=>{
 const novel=(await json('POST','novels',{title:'Test'})).body.novel;
 const make=async(type:string,title:string,body:string)=>(await json('POST','novels/'+novel.id+'/cards',{type,title,body})).body.card;
 const group=await make('group','House Oduya','## Beliefs\n\nTrust the temple.');
 const character=await make('character','Kira','## Food\n\nRice.');
 await json('POST','links',{fromId:character.id,toId:group.id,label:'member of'});
 output='## Option 1\nKind: breaks '+group.id+'\nWhy: The temple abandoned her.\nShe hides fugitives.\n## Option 2\nKind: fits '+group.id+'\nWhy: A private vow.\nShe visits nightly.\n## Option 3\nKind: fresh\nWhy: A ritual.\nShe leaves a candle.';
 const events=await generate(character.id,'section:beliefs');
 expect(events.some(e=>e.event==='preview')).toBe(true);
 expect(providerCalls).toBe(1);
 expect((stream.mock.calls as any)[0][0].model).toBe('struct');
 const [option,reject,sibling]=events.at(-1).data.suggestions;
 await json('POST','suggestions/'+reject.id+'/reject',{});
 const list=()=>json('GET','cards/'+character.id+'/suggest-field?field=section%3Abeliefs');
 expect((await list()).body).toHaveLength(2);
 expect((await generate(character.id,'section:beliefs',true)).at(-1).data.suggestions).toEqual([]);
 const current=(await json('GET','cards/'+character.id)).body.card;
 await json('PATCH','cards/'+character.id,{baseRev:current.rev,body:'## Food\n\nSoup.'});
 const before=(await json('GET','cards/'+character.id+'/versions')).body.length;
 const accept=await json('POST','suggestions/'+option.id+'/accept',{mode:'replace',edits:'She shelters fugitives.',stanceWhy:'A debt to her brother.'});
 expect(accept.status).toBe(200);
 expect(accept.body.card.body).toContain('Soup.');
 expect(accept.body.card.body).toContain('She shelters fugitives.');
 expect(accept.body.card.fields['stance.beliefs.'+group.id]).toBe('breaks');
 expect(accept.body.card.fields['stanceWhy.beliefs.'+group.id]).toBe('A debt to her brother.');
 expect((await json('GET','cards/'+character.id+'/versions')).body.length).toBe(before+1);
 expect(db.prepare('SELECT status FROM suggestions WHERE id=?').pluck().get(sibling.id)).toBe('superseded');
 expect((await list()).body).toEqual([]);
});

it('checks named fields independently and rejects changes to the same target',async()=>{
 const n=(await json('POST','novels',{title:'Test'})).body.novel;
 const c=(await json('POST','novels/'+n.id+'/cards',{type:'chapter',title:'A',fields:{closes:'Old ending.'}})).body.card;
 output='## Option 1\nKind: fresh\nWhy: Surprise.\nThe door opens.';
 const idea=(await generate(c.id,'fields.closes')).at(-1).data.suggestions[0];
 await json('PATCH','cards/'+c.id,{baseRev:c.rev,fields:{closes:'Writer ending.'}});
 expect((await json('POST','suggestions/'+idea.id+'/accept',{mode:'append'})).status).toBe(409);
 expect((await json('GET','cards/'+c.id)).body.card.fields.closes).toBe('Writer ending.');
});

it('appends to a chapter hook without replacing it or changing another field',async()=>{
 const n=(await json('POST','novels',{title:'Hooks'})).body.novel;
 const c=(await json('POST','novels/'+n.id+'/cards',{type:'chapter',title:'A',fields:{closes:'An old ending.',opens:'The first line.'}})).body.card;
 output='## Option 1\nKind: fresh\nWhy: Surprise.\nThe door opens.';
 const idea=(await generate(c.id,'fields.closes')).at(-1).data.suggestions[0];
 const saved=await json('POST','suggestions/'+idea.id+'/accept',{mode:'append'});
 expect(saved.status).toBe(200);
 expect(saved.body.card.fields).toEqual({closes:'An old ending.\n\nThe door opens.',opens:'The first line.'});
});
