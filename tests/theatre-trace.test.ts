import {afterEach,beforeEach,expect,it,vi} from 'vitest';
const db=(await import('../src/lib/server/db')).default;
const routes=await import('../src/routes/api/[...path]/+server');
const {savePrompt,resetPrompts}=await import('../src/lib/server/ai/prompts');
const {runTrace,recoverTraces}=await import('../src/lib/server/ai/theatre-trace');

const sent:any[]=[];
async function json(method:string,path:string,body?:unknown){
 const url=new URL('http://localhost/api/'+path);
 const request=new Request(url,{method,...(body===undefined?{}:{body:JSON.stringify(body),headers:{'content-type':'application/json'}})});
 const r=await (routes as any)[method]({request,url,params:{path:url.pathname.slice(5)}}) as Response;
 return {status:r.status,body:await r.json()};
}
/** Answer each step from the evidence it received, like a cooperative model. */
function model(reply:(prompt:string,system:string)=>unknown){
 vi.stubGlobal('fetch',vi.fn(async(_:string,init:RequestInit)=>{
  const body=JSON.parse(init.body as string);sent.push(body);
  return new Response('data: '+JSON.stringify({choices:[{delta:{content:JSON.stringify(reply(body.messages[1].content,body.messages[0].content))}}]})+'\n\ndata: [DONE]\n\n');
 }));
}
const provider=(budget=20000)=>json('PUT','settings',{provider:'openai',apiKey:'fictional',modelWrite:'writer',modelStruct:'struct',budget});
const old='Petra is 34. She repairs clocks.',young='Petra is 24. She repairs clocks.';
async function salt(){
 await provider();
 const {id}=(await json('POST','novels',{title:'The Salt Clock'})).body.novel,base='novels/'+id;
 const card=async(type:string,title:string,body:string,parentId?:string)=>(await json('POST',base+'/cards',{type,title,body,parentId})).body.card;
 const petra=await card('character','Petra',old);
 const ivo=await card('character','Ivo','Ivo is two years younger than his sister Petra.');
 await card('event','The crossing','The family crossed the strait thirty years ago.');
 await card('setting','The violet orchard','Pears grow here.');
 await json('POST','links',{fromId:petra.id,toId:ivo.id,label:'sister of'});
 const chapter=await card('chapter','The tide','');
 const scene=await card('scene','Night watch','',chapter.id);
 const prose=async(text:string)=>{const now=(await json('GET',`cards/${scene.id}/prose`)).body;return json('PUT',`cards/${scene.id}/prose`,{text,baseRev:now.rev})};
 await prose('Petra remembers the crossing. Her knees ached on the tower stair.');
 const post=(body:object)=>json('POST',base+'/trace',{branch:'main',...body});
 const read=async()=>(await json('GET',base+'/trace')).body.trace;
 const finish=async()=>{for(let i=0;i<40;i++){const t=await read();if(t.status!=='queued')return t;await runTrace(t.id)}throw Error('Did not finish')};
 // Linking changed the card’s revision. Return the one an open page would hold.
 return {id,base,petra:(await json('GET','cards/'+petra.id)).body.card,ivo,scene,prose,post,read,finish};
}
const quotes:[string,string][]=[['two years younger than his sister Petra','age'],['crossed the strait thirty years ago','movement'],['Petra remembers the crossing','memory'],['Her knees ached on the tower stair','physical']];
const label=(prompt:string,words:string)=>'B'+prompt.slice(0,prompt.indexOf(words,prompt.indexOf('[B'))).match(/\[B(\d+) ·/g)!.at(-1)!.match(/\d+/)![0];
const facts=(prompt:string)=>({items:[
 ...quotes.filter(([q])=>prompt.includes(q)).map(([quote,kind])=>({text:'Fact · '+quote,quote,source:label(prompt,quote),kind})),
 ...(prompt.includes('Petra remembers')?[{text:'Petra was born at sea',quote:'born at sea',source:label(prompt,'Petra remembers'),kind:'age'}]:[])]});
const consequences=(prompt:string)=>{
 const at=(words:string)=>JSON.parse(prompt).facts.find((f:any)=>f.quote.includes(words)).ref;
 return {consequences:[
  {text:'Ivo becomes 22',why:'24 minus 2',category:'family',effect:'shifts',facts:[at('two years younger')],assumptions:[]},
  {text:'Petra was not born when the family crossed, so she cannot remember it',why:'24 is less than 30',category:'memory',effect:'contradicts',facts:[at('thirty years ago'),at('remembers')],assumptions:[]},
  {text:'Aching knees suggest age',why:'She is younger now',category:'physical',effect:'contradicts',facts:[at('knees')],assumptions:['The ache comes from age rather than an injury']}]};
};
const answer=(prompt:string,system:string)=>system.includes('Trace the consequences')?consequences(prompt):facts(prompt);
beforeEach(()=>{if(!db.memory)throw Error('Test database must be in memory');sent.length=0;resetPrompts()});
afterEach(()=>vi.unstubAllGlobals());

it('DT-27 • traces an age change through the whole book without touching it',async()=>{
 const {id,base,petra,ivo,scene,post,finish}=await salt();
 savePrompt('flow.check','Custom continuity voice.');
 model(answer);
 const state=()=>JSON.stringify([db.prepare('SELECT * FROM cards WHERE novel_id=? ORDER BY id').all(id),db.prepare('SELECT count(*) FROM versions').get(),db.prepare('SELECT count(*) FROM suggestions').get()]);
 const before=state();
 expect((await post({action:'start',card:petra.id,rev:petra.rev,text:young})).status).toBe(200);
 expect((await post({action:'start',card:petra.id,rev:petra.rev,text:young})).status).toBe(409);
 const t=await finish();
 expect(t.status,t.error).toBe('ready');
 // Every card, relationship and scene was read, including one with no obvious connection.
 const reading=sent.slice(0,-1).map(s=>s.messages[1].content).join('\n');
 for(const words of ['Pears grow here','Petra → sister of → Ivo','Her knees ached','Petra is 24'])expect(reading).toContain(words);
 expect(t.coverage).toMatchObject({cards:6,scenes:1});
 expect(sent.at(-1).messages[0].content).toContain('Custom continuity voice.');
 // Each consequence cites a passage the app found in the book.
 const at=(words:string)=>t.facts.find((f:any)=>f.quote.includes(words));
 expect(at('two years younger')).toMatchObject({card:ivo.id,title:'Ivo',current:true});
 expect(at('remembers')).toMatchObject({card:scene.id,kind:'memory',form:'scene prose'});
 expect(t.unverified).toEqual(['Petra was born at sea']);
 // An inference that needs an assumption is kept apart from what the text establishes.
 expect(t.consequences.filter((c:any)=>!c.inferred).map((c:any)=>c.category)).toEqual(['family','memory']);
 expect(t.consequences.filter((c:any)=>c.inferred)).toMatchObject([{category:'physical',assumptions:['The ache comes from age rather than an injury']}]);
 expect(state()).toBe(before);
 expect((await json('GET',base+'/memory')).body.decisions).toEqual([]);
});

it('DT-27 • reads one snapshot, resumes after failure and reports evidence that changed later',async()=>{
 const {petra,prose,post,read,finish}=await salt();
 await provider(1500);
 model(answer);
 await prose('Weather notes. '.repeat(600)+'Petra remembers the crossing. Her knees ached on the tower stair.');
 await post({action:'start',card:petra.id,rev:petra.rev,text:young});
 let t=await read();
 await runTrace(t.id);
 t=await read();
 expect(t.total).toBeGreaterThan(2);
 expect(t.done).toBe(1);
 // Writing continues while the trace reads. Its parts must not shift.
 await prose('A new opening. Petra remembers the crossing.');
 vi.stubGlobal('fetch',vi.fn().mockRejectedValue(new Error('offline')));
 await runTrace(t.id);
 t=await read();
 expect(t).toMatchObject({status:'failed',done:1});
 await provider();
 model(answer);
 await post({action:'resume',id:t.id,rev:t.rev});
 db.prepare("UPDATE theatre_traces SET status='running' WHERE id=?").run(t.id);
 recoverTraces();
 t=await finish();
 expect(t.status,t.error).toBe('ready');
 const at=(words:string)=>t.facts.find((f:any)=>f.quote.includes(words));
 expect(at('remembers').current).toBe(true);
 expect(at('knees').current).toBe(false);
 expect(t.facts).toHaveLength(4);
});

it('DT-27 • prepares the reviewed working copy as a pending change and guards its source',async()=>{
 const {petra,post,read,finish,base}=await salt();
 model(answer);
 const start=(body:object)=>post({action:'start',card:petra.id,rev:petra.rev,text:young,...body});
 expect((await start({text:old})).status).toBe(400);
 expect((await start({rev:99})).status).toBe(409);
 const other=(await json('POST','novels',{title:'Other'})).body.novel;
 expect((await json('POST','novels/'+other.id+'/trace',{branch:'main',action:'start',card:petra.id,rev:petra.rev,text:young})).status).toBe(404);
 await start({});
 let t=await finish();
 const prepared=await post({action:'prepare',id:t.id,rev:t.rev});
 expect(prepared.status,JSON.stringify(prepared.body)).toBe(200);
 const pending=(await json('GET',base+'/suggestions?status=pending')).body;
 expect(pending).toHaveLength(1);
 expect(pending[0]).toMatchObject({id:prepared.body.suggestion.id,target_card_id:petra.id,payload:{field:'body',mode:'replace',text:young}});
 expect((await json('GET','cards/'+petra.id)).body.card.body).toBe(old);
 await json('PATCH','cards/'+petra.id,{body:'Petra is 35.',baseRev:petra.rev});
 t=await read();
 expect(t.stale).toBe(true);
 expect((await post({action:'prepare',id:t.id,rev:t.rev})).status).toBe(409);
 expect((await post({action:'close',id:t.id,rev:t.rev})).body.trace).toBeNull();
 // A closed trace keeps no private copy of the manuscript.
 expect(db.prepare('SELECT book FROM theatre_traces WHERE id=?').pluck().get(t.id)).toBe('');
});

const practice='After dusk the youngest tends the lamp and may not leave it.';
async function harbour(){
 await provider();
 const {id}=(await json('POST','novels',{title:'The Salt Clock'})).body.novel,base='novels/'+id;
 const card=async(type:string,title:string,body:string,parentId?:string)=>(await json('POST',base+'/cards',{type,title,body,parentId})).body.card;
 const houses=await card('setting','The harbour houses',practice);
 const ivo=await card('character','Ivo','Ivo is the youngest in the third harbour house.');
 const sten=await card('character','Sten','Sten grew up on the hill, where every lamp is left to burn out.');
 await card('relationship','Ivo and Sten','Ivo promised to meet Sten before the ferry leaves.');
 const chapter=await card('chapter','The tide','');
 const first=await card('scene','Low water','Ivo mends a net.',chapter.id),last=await card('scene','The last ferry','Sten waits at the pier after dusk.',chapter.id);
 const post=(body:object)=>json('POST',base+'/trace',{branch:'main',...body});
 const finish=async()=>{for(let i=0;i<40;i++){const t=(await json('GET',base+'/trace')).body.trace;if(t.status!=='queued')return t;await runTrace(t.id)}throw Error('Did not finish')};
 return {id,base,houses,ivo,sten,first,last,post,finish};
}
const local=['the youngest tends the lamp','Ivo is the youngest in the third harbour house','every lamp is left to burn out','Ivo promised to meet Sten','Ivo mends a net','Sten waits at the pier after dusk'];
const followed=(prompt:string,system:string)=>{
 if(!system.includes('Follow the practice'))return {items:local.filter(q=>prompt.includes(q)).map(quote=>({text:quote,quote,source:label(prompt,quote),kind:'other'}))};
 const at=(words:string)=>JSON.parse(prompt).facts.find((f:any)=>f.quote.includes(words)).ref;
 return {paths:[
  {title:'The lamp keeps Ivo home',steps:[{stage:'household',text:'Ivo tends the lamp.',facts:[at('tends the lamp'),at('youngest in the third')]},{stage:'relationship',text:'He cannot keep his promise.',facts:[at('promised')]},{stage:'scene',text:'Sten waits alone.',facts:[at('pier')]}],
   people:[{name:'Ivo',basis:at('youngest in the third')}],offer:'Sten sees the lamp still lit across the water and boards without him.',motives:['Does Ivo use the lamp as an excuse to stay?'],assumptions:[]},
  {title:'Sten keeps a lamp too',steps:[{stage:'household',text:'Sten tends a lamp.',facts:[at('burn out')]},{stage:'scene',text:'He is late.',facts:[at('mends')]}],
   people:[{name:'Sten',basis:at('youngest in the third')}],offer:'Sten arrives late.',motives:[],assumptions:[]}],
  exceptions:[{text:'Hill families let lamps burn out.',people:['Sten'],facts:[at('burn out')]}]};
};

it('DT-28 • follows a local practice to a later scene without making it universal or setting a motive',async()=>{
 const {id,base,houses,ivo,first,last,post,finish}=await harbour();
 model(followed);
 const state=()=>JSON.stringify([db.prepare('SELECT * FROM cards WHERE novel_id=? ORDER BY id').all(id),db.prepare('SELECT count(*) FROM suggestions').get()]);
 const before=state();
 expect((await post({action:'follow',card:houses.id,practice,scene:first.id})).status).toBe(200);
 const t=await finish();
 expect(t.status,t.error).toBe('ready');
 expect(sent.at(-1).messages[1].content).toContain('The harbour houses');
 const [home,wrong]=t.paths;
 expect(home).toMatchObject({inferred:false,gaps:[],scene:{card:last.id,title:'The last ferry',later:true},people:[{name:'Ivo',established:true}]});
 // Nobody follows a local custom by default. An outsider, or a citation about someone else, stays an assumption.
 expect(wrong.people).toEqual([{name:'Sten',basis:null,established:false}]);
 expect(wrong).toMatchObject({inferred:true,gaps:['relationship'],scene:{card:first.id,later:false}});
 expect(wrong.assumptions).toEqual(['Sten follows this practice']);
 expect(t.exceptions).toMatchObject([{people:['Sten']}]);
 expect(state()).toBe(before);
 expect((await json('GET',base+'/memory')).body.decisions).toEqual([]);
 // Keeping an idea records a possibility and an open question, never a fact or a card change.
 const kept=await post({action:'keep',id:t.id,rev:t.rev,path:home.ref});
 expect(kept.status,JSON.stringify(kept.body)).toBe(200);
 const {decisions}=(await json('GET',base+'/memory')).body;
 expect(decisions.map((d:any)=>[d.status,d.statement]).sort()).toEqual([['imagined',home.offer],['open',home.motives[0]]]);
 expect(decisions[0].appliesTo).toBe('The harbour houses');
 expect(decisions[0].dependencies).toContain(ivo.id);
 expect(state()).toBe(before);
 expect((await post({action:'keep',id:t.id,rev:kept.body.trace.rev,path:home.ref})).status).toBe(409);
 expect((await post({action:'prepare',id:t.id,rev:kept.body.trace.rev})).status).toBe(409);
});

it('DT-28 • refuses a practice without a place in this novel',async()=>{
 const {houses,ivo,post}=await harbour();
 expect((await post({action:'follow',card:houses.id,practice:'  '})).status).toBe(400);
 expect((await post({action:'follow',card:houses.id,practice,scene:ivo.id})).status).toBe(404);
 const other=(await json('POST','novels',{title:'Other'})).body.novel;
 expect((await json('POST','novels/'+other.id+'/trace',{branch:'main',action:'follow',card:houses.id,practice})).status).toBe(404);
});
