import {afterEach,beforeEach,expect,it,vi} from 'vitest';
const db=(await import('../src/lib/server/db')).default;
const routes=await import('../src/routes/api/[...path]/+server');
const {savePrompt,resetPrompts}=await import('../src/lib/server/ai/prompts');
const {runAlternate,recoverAlternates}=await import('../src/lib/server/ai/theatre-alternate');

const sent:any[]=[];
async function json(method:string,path:string,body?:unknown){
 const url=new URL('http://localhost/api/'+path);
 const request=new Request(url,{method,...(body===undefined?{}:{body:JSON.stringify(body),headers:{'content-type':'application/json'}})});
 const r=await (routes as any)[method]({request,url,params:{path:url.pathname.slice(5)}}) as Response;
 return {status:r.status,body:await r.json()};
}
function model(reply:(prompt:string)=>unknown){
 vi.stubGlobal('fetch',vi.fn(async(_:string,init:RequestInit)=>{
  const body=JSON.parse(init.body as string);sent.push(body);
  return new Response('data: '+JSON.stringify({choices:[{delta:{content:JSON.stringify(reply(body.messages[1].content))}}]})+'\n\ndata: [DONE]\n\n');
 }));
}
/** The reference the prompt gave a card, scene or plot. */
const ref=(prompt:string,title:string)=>prompt.match(new RegExp('^\\[([CP]\\d+) [^\\n]*· '+title+'\\]','m'))![1];
const provider=(budget=20000)=>json('PUT','settings',{provider:'openai',apiKey:'fictional',modelWrite:'writer',modelStruct:'struct',budget});
async function salt(){
 await provider();
 const {id}=(await json('POST','novels',{title:'The Salt Clock'})).body.novel,base='novels/'+id;
 const card=async(type:string,title:string,body:string,parentId?:string)=>(await json('POST',base+'/cards',{type,title,body,parentId})).body.card;
 const petra=await card('character','Petra','Petra repairs clocks. Nobody knows who stopped the tower clock.');
 const ivo=await card('character','Ivo','Ivo keeps the harbour lamp.');
 await json('POST','links',{fromId:petra.id,toId:ivo.id,label:'sister of'});
 const chapter=await card('chapter','The tide',''),scene=await card('scene','Night watch','Petra climbs the tower.',chapter.id);
 await json('PUT',`cards/${scene.id}/prose`,{text:'Petra found the clock stopped at nine.',baseRev:(await json('GET',`cards/${scene.id}/prose`)).body.rev});
 db.prepare("INSERT INTO subplots(id,novel_id,title,premise,created_at) VALUES(?,?,'Who stopped the clock','The clock stops and nobody will say why.',1)").run('plot-'+id,id);
 db.prepare("INSERT INTO turning_points(id,subplot_id,position,text) VALUES(?,?,1,'Petra finds the clock stopped.')").run('point-'+id,'plot-'+id);
 const post=(body:object)=>json('POST',base+'/alternates',{...body});
 const list=async()=>(await json('GET',base+'/alternates')).body.alternates;
 const read=async(key:string)=>(await json('GET',base+'/alternates?id='+key)).body.alternate;
 const text=async(key:string,item:string)=>(await json('GET',base+`/alternates?id=${key}&item=${item}`)).body.item;
 const finish=async(key:string)=>{const a=await read(key);await runAlternate(a.steps.at(-1).id);return read(key)};
 const start=async(title:string,premise:string)=>{const r=await post({action:'start',title,premise});expect(r.status,JSON.stringify(r.body)).toBe(200);return r.body.alternate};
 return {id,base,petra,ivo,scene,chapter,post,list,read,text,finish,start};
}
/** Everything outside the alternates’ own two tables. */
const everythingElse=()=>JSON.stringify((db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'theatre_alternate%' AND name NOT LIKE 'sqlite_%' AND name NOT IN ('llm_requests','tool_uses') ORDER BY name").pluck().all() as string[])
 .map(name=>[name,db.prepare(`SELECT * FROM "${name}"`).all()]));
beforeEach(()=>{if(!db.memory)throw Error('Test database must be in memory');sent.length=0;resetPrompts()});
afterEach(()=>vi.unstubAllGlobals());

const guilty=(who:string,why:string)=>(prompt:string)=>({reply:who+' stopped it. '+why,changes:[
 {kind:'edit',target:ref(prompt,'Petra'),part:'notes',find:'Nobody knows who stopped the tower clock.',text:who+' stopped the tower clock.',why},
 {kind:'edit',target:ref(prompt,'Night watch'),part:'prose',find:'',text:who+' was already on the stair.',why},
 {kind:'card',ref:'N1',type:'secret',title:'What '+who+' did',text:why,why},
 {kind:'link',from:'N1',label:'kept by',to:ref(prompt,who),why},
 {kind:'plot',target:ref(prompt,'Who stopped the clock'),part:'premise',text:who+' stopped the clock.',why},
 {kind:'point',target:ref(prompt,'Who stopped the clock'),text:who+' confesses.',why}]});

it('DT-37 • explores two incompatible explanations across sessions without changing the book',async()=>{
 const {petra,ivo,scene,id,start,finish,post,list,read,text}=await salt();
 savePrompt('flow.brainstorm','Custom brainstorming voice.');
 const voice=db.prepare("SELECT id,rev FROM cards WHERE novel_id=? AND type='style' AND subtype='book'").get(id) as any;
 expect((await json('PATCH','cards/'+voice.id,{body:'Short, salt-dry sentences.',baseRev:voice.rev})).status).toBe(200);
 const before=everythingElse();
 const first=await start('Petra did it','Petra stopped the clock herself.'),second=await start('Ivo did it','Ivo stopped the clock to hide a delay.');
 model(guilty('Petra','She wanted the night to last.'));
 let a=await finish(first.id);
 model(guilty('Ivo','He hid a late ferry.'));
 let b=await finish(second.id);
 for(const x of [a,b]){expect(x.steps[0].status,x.steps[0].error).toBe('ready');expect(x.steps[0].changes).toHaveLength(6);expect(x.steps[0].blocked).toEqual([])}
 expect(sent[0].messages[0].content).toContain('Custom brainstorming voice.');
 expect(sent[0].messages[1].content).toContain('Short, salt-dry sentences.');
 // An offered change is not yet part of the alternate.
 expect((await text(first.id,petra.id)).notes).toContain('Nobody knows');
 const keep=async(x:any)=>{const r=await post({action:'keep',id:x.id,rev:x.rev,step:x.steps[0].id,items:x.steps[0].changes.map((c:any)=>c.ref)});expect(r.status,JSON.stringify(r.body)).toBe(200);return r.body.alternate};
 a=await keep(a);b=await keep(b);
 for(const [x,who,other] of [[a,'Petra','Ivo'],[b,'Ivo','Petra']] as const){
  expect((await text(x.id,petra.id)).notes).toBe(`Petra repairs clocks. ${who} stopped the tower clock.`);
  expect((await text(x.id,scene.id)).prose).toBe(`Petra found the clock stopped at nine.\n\n${who} was already on the stair.`);
  expect(x.cards.map((c:any)=>c.title)).toContain('What '+who+' did');
  expect(x.cards.map((c:any)=>c.title)).not.toContain('What '+other+' did');
  expect(x.links).toContainEqual({from:'What '+who+' did',label:'kept by',to:who});
  expect(x.links).toContainEqual({from:'Petra',label:'sister of',to:'Ivo'});
  expect(x.plots[0]).toMatchObject({premise:who+' stopped the clock.',points:['Petra finds the clock stopped.',who+' confesses.']});
 }
 // Later, the same conversation continues from what was kept there, and never hears of the other explanation.
 sent.length=0;model(()=>({reply:'She would avoid the stair.',changes:[]}));
 expect((await post({action:'ask',id:a.id,rev:a.rev,text:'What would Petra avoid?'})).status).toBe(200);
 a=await finish(a.id);
 expect(a.steps.at(-1)).toMatchObject({status:'ready',request:'What would Petra avoid?',reply:'She would avoid the stair.'});
 const prompt=sent[0].messages[1].content;
 for(const words of ['Petra stopped the clock herself.','Petra stopped the tower clock.','Petra was already on the stair.','She wanted the night to last.'])expect(prompt).toContain(words);
 for(const words of ['Ivo stopped','late ferry','Nobody knows'])expect(prompt).not.toContain(words);
 expect((await list()).map((x:any)=>[x.title,x.kept])).toEqual(expect.arrayContaining([['Petra did it',6],['Ivo did it',6]]));
 expect((await read(b.id)).steps).toHaveLength(1);
 // The book, its history, suggestions, decisions, chats and search index are untouched.
 expect(everythingElse()).toBe(before);
 expect(db.prepare('SELECT body FROM cards WHERE id=?').pluck().get(petra.id)).toContain('Nobody knows');
 expect(ivo.novel_id).toBe(id);
});

it('DT-37 • records the book it started from and says what has changed there since',async()=>{
 const {petra,ivo,scene,start,read,finish,text,base}=await salt();
 const x=await start('Petra did it','Petra stopped the clock herself.');
 // Not checked while an answer is on its way.
 expect(x.moved).toBeNull();
 model(()=>({reply:'She was alone.',changes:[]}));await finish(x.id);
 expect((await read(x.id)).moved).toEqual([]);
 expect((await json('PATCH','cards/'+petra.id,{body:'Petra sells clocks.',baseRev:(await json('GET','cards/'+petra.id)).body.card.rev})).status).toBe(200);
 await json('PUT',`cards/${scene.id}/prose`,{text:'A new opening.',baseRev:(await json('GET',`cards/${scene.id}/prose`)).body.rev});
 await json('DELETE','cards/'+ivo.id);
 await json('POST',base+'/cards',{type:'object',title:'Brass key',body:'It fits the tower.'});
 // The alternate keeps the wording it began with, even for a deleted card.
 expect((await text(x.id,petra.id)).notes).toContain('repairs clocks');
 expect((await text(x.id,scene.id)).prose).toContain('stopped at nine');
 expect((await text(x.id,ivo.id)).notes).toContain('harbour lamp');
 expect((await read(x.id)).moved).toEqual(expect.arrayContaining([{title:'Petra',change:'edited'},{title:'Night watch',change:'edited'},{title:'Ivo',change:'deleted'},{title:'Brass key',change:'added'}]));
});

it('DT-37 • lets the author write in an alternate and refuses stale or misplaced changes',async()=>{
 const {petra,ivo,scene,start,finish,post,text}=await salt();
 const before=everythingElse();
 let x=await start('Petra did it','Petra stopped the clock herself.');
 model(prompt=>({reply:'Two ideas.',changes:[
  {kind:'edit',target:ref(prompt,'Petra'),part:'notes',find:'Petra repairs clocks.',text:'Petra breaks clocks.',why:'Guilt'},
  {kind:'edit',target:ref(prompt,'Petra'),part:'notes',find:'a line that is not there',text:'x',why:'Invented'},
  {kind:'edit',target:'C99',part:'notes',find:'',text:'x',why:'Unknown card'},
  {kind:'edit',target:ref(prompt,'Petra'),part:'prose',find:'',text:'x',why:'Not a scene'},
  {kind:'card',ref:'N1',type:'secret',title:'The spare spring',text:'She kept it.',why:'Proof'},
  {kind:'link',from:'N1',label:'kept by',to:ref(prompt,'Petra'),why:'Hers'}]}));
 x=await finish(x.id);
 const step=x.steps[0];
 expect(step.changes.map((c:any)=>c.ref)).toEqual(['K1','K5','K6']);
 expect(step.blocked).toHaveLength(3);
 // A relationship to a new card needs that card.
 const lone=await post({action:'keep',id:x.id,rev:x.rev,step:step.id,items:['K6']});
 expect([lone.status,lone.body.error]).toEqual([409,'Keep “The spare spring” as well. This relationship needs it.']);
 const wrote=await post({action:'write',id:x.id,rev:x.rev,item:petra.id,part:'notes',text:'Petra never touched a clock.'});
 expect(wrote.status,JSON.stringify(wrote.body)).toBe(200);
 expect((await text(x.id,petra.id)).notes).toBe('Petra never touched a clock.');
 // An older page, and a change whose wording is gone, change nothing.
 expect((await post({action:'keep',id:x.id,rev:x.rev,step:step.id,items:['K5']})).status).toBe(409);
 x=wrote.body.alternate;
 expect((await post({action:'keep',id:x.id,rev:x.rev,step:step.id,items:['K5','K1']})).status).toBe(409);
 expect((await text(x.id,petra.id)).notes).toBe('Petra never touched a clock.');
 const kept=await post({action:'keep',id:x.id,rev:x.rev,step:step.id,items:['K5']});
 expect(kept.status).toBe(200);x=kept.body.alternate;
 expect((await post({action:'keep',id:x.id,rev:x.rev,step:step.id,items:['K5']})).status).toBe(409);
 // The card kept earlier now supports its relationship.
 expect((await post({action:'keep',id:x.id,rev:x.rev,step:step.id,items:['K6']})).body.alternate.links).toContainEqual({from:'The spare spring',label:'kept by',to:'Petra'});
 expect((await post({action:'write',id:x.id,rev:x.rev+1,item:ivo.id,part:'prose',text:'x'})).status).toBe(400);
 expect((await post({action:'write',id:x.id,rev:x.rev+1,item:scene.id,part:'prose',text:'She climbed.'})).status).toBe(200);
 expect(everythingElse()).toBe(before);
});

it('DT-37 • keeps alternates inside their novel, survives a restart and can be set aside',async()=>{
 const {id,start,post,read,list,finish}=await salt();
 let x=await start('Petra did it','Petra stopped the clock herself.');
 const other=(await json('POST','novels',{title:'Other'})).body.novel;
 expect((await json('GET',`novels/${other.id}/alternates?id=${x.id}`)).status).toBe(404);
 expect((await json('POST',`novels/${other.id}/alternates`,{action:'ask',id:x.id,rev:x.rev,text:'Hello'})).status).toBe(404);
 // The process stopped while the Co-writer was answering.
 db.prepare("UPDATE theatre_alternate_steps SET status='running' WHERE alternate_id=?").run(x.id);
 expect((await post({action:'ask',id:x.id,rev:x.rev,text:'Again?'})).status).toBe(409);
 recoverAlternates();
 model(()=>({reply:'She was alone.',changes:[]}));
 x=await finish(x.id);
 expect(x.steps[0]).toMatchObject({status:'ready',reply:'She was alone.'});
 // A failed answer keeps the request and can be retried.
 vi.stubGlobal('fetch',vi.fn(async()=>{throw Error('offline')}));
 await post({action:'ask',id:x.id,rev:x.rev,text:'Who saw her?'});
 x=await finish(x.id);
 expect(x.steps[1]).toMatchObject({status:'failed',request:'Who saw her?'});
 model(()=>({reply:'Nobody.',changes:[]}));
 expect((await post({action:'retry',id:x.id,rev:x.rev})).status).toBe(200);
 x=await finish(x.id);
 expect(x.steps).toHaveLength(2);expect(x.steps[1]).toMatchObject({status:'ready',reply:'Nobody.'});
 const aside=await post({action:'archive',id:x.id,rev:x.rev});
 expect(aside.status).toBe(200);
 expect((await list())[0]).toMatchObject({id:x.id,archived:true});
 expect((await post({action:'ask',id:x.id,rev:aside.body.alternate.rev,text:'More?'})).status).toBe(409);
 expect((await post({action:'reopen',id:x.id,rev:aside.body.alternate.rev})).body.alternate.steps).toHaveLength(2);
 db.prepare('DELETE FROM novels WHERE id=?').run(id);
 expect(db.prepare('SELECT count(*) FROM theatre_alternate_steps WHERE alternate_id=?').pluck().get(x.id)).toBe(0);
});

it('DT-37 • fits a small context budget and names what the Co-writer did not see',async()=>{
 const {base,start,finish}=await salt();
 for(let i=0;i<12;i++)await json('POST',base+'/cards',{type:'object',title:'Crate '+i,body:'Nails and rope. '.repeat(120)});
 await provider(4000);
 model(()=>({reply:'Yes.',changes:[]}));
 const x=await finish((await start('Petra did it','Petra stopped the tower clock herself.')).id);
 expect(x.steps[0].status,x.steps[0].error).toBe('ready');
 const [{content:system},{content:prompt}]=sent[0].messages;
 expect(system.length+prompt.length).toBeLessThanOrEqual(4000*3.6);
 expect(prompt).toContain('Petra repairs clocks.');
 expect(x.steps[0].unread.length).toBeGreaterThan(0);
 expect(x.steps[0].unread.every((t:string)=>t.startsWith('Crate'))).toBe(true);
});
