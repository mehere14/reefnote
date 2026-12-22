import {afterEach,beforeEach,expect,it,vi} from 'vitest';
const db=(await import('../src/lib/server/db')).default;
const routes=await import('../src/routes/api/[...path]/+server');
const {storeSuggestion}=await import('../src/lib/server/ai/structure');
const {recall}=await import('../src/lib/server/ai/theatre-recall');
const {savePrompt,resetPrompts}=await import('../src/lib/server/ai/prompts');
const {newChat}=await import('../src/lib/server/ai/chats');

const sent:any[]=[];
async function call(method:string,path:string,body?:unknown){
 const url=new URL('http://localhost/api/'+path);
 const request=new Request(url,{method,...(body===undefined?{}:{body:JSON.stringify(body),headers:{'content-type':'application/json'}})});
 return (routes as any)[method]({request,url,params:{path:url.pathname.slice(5)}}) as Promise<Response>;
}
async function json(method:string,path:string,body?:unknown){const r=await call(method,path,body);return {status:r.status,body:await r.json()}}
function provide(text:string){
 vi.stubGlobal('fetch',vi.fn(async(_:string,init:RequestInit)=>{
  sent.push(JSON.parse(init.body as string));
  return new Response('data: '+JSON.stringify({choices:[{delta:{content:text}}]})+'\n\ndata: [DONE]\n\n');
 }));
}
async function salt(){
 await json('PUT','settings',{provider:'openai',apiKey:'fictional',modelWrite:'writer',modelStruct:'struct',budget:20000});
 const {id}=(await json('POST','novels',{title:'The Salt Clock'})).body.novel;
 const base='novels/'+id;
 const card=async(type:string,title:string,body:string,parentId?:string)=>(await json('POST',base+'/cards',{type,title,body,parentId})).body.card;
 const petra=await card('character','Petra','She repairs clocks.');
 const chapter=await card('chapter','The tide','');
 const scene=await card('scene','Night watch','The keeper sees a light.',chapter.id);
 const say=async(text:string,reply:string,extra:object={})=>{
  provide(reply);
  const start=await json('POST',base+'/theatre-actions',{branch:'main',action:'brainstorm',scope:'world',text,...extra});
  expect(start.status,JSON.stringify(start.body)).toBe(201);
  await (await call('GET','turns/'+start.body.turnId+'/stream')).text();
  return start.body.turnId as string;
 };
 const remember=(body:object)=>json('POST',base+'/memory',{branch:'main',...body});
 return {id,base,card,petra,chapter,scene,say,remember};
}
beforeEach(()=>{if(!db.memory)throw Error('Test database must be in memory');sent.length=0;resetPrompts()});
afterEach(()=>vi.unstubAllGlobals());

it('DT-23 • records source, rationale and context, and supersedes without erasing history',async()=>{
 const {base,petra,say,remember}=await salt();
 await say('Petra should inherit the tower','Then the pilots owe her.',{contextCardIds:[petra.id]});
 const [message]=(await json('GET',base+'/messages?scope=world')).body;
 const first=(await remember({action:'record',status:'imagined',statement:'Petra inherits the tower',rationale:'Raises the stakes',appliesTo:'Book one',dependencies:[petra.id],message:message.id})).body.decision;
 expect(first.source).toMatchObject({message:message.id,stamp:message.created_at,role:'user',title:'world'});
 expect(first.references).toContainEqual({id:petra.id,form:'selected card'});
 const next=(await remember({action:'record',status:'chosen',statement:'Ivo inherits the tower',replaces:first.id})).body;
 const old=next.decisions.find((d:any)=>d.id===first.id);
 expect(old).toMatchObject({status:'superseded',statement:'Petra inherits the tower'});
 expect(old.history.map((h:any)=>h.status)).toEqual(['imagined','superseded']);
 expect((await remember({action:'record',status:'chosen',statement:'Again',replaces:first.id})).status).toBe(409);
 expect((await remember({action:'status',id:next.decision.id,rev:99,status:'rejected'})).status).toBe(409);
 const other=(await json('POST','novels',{title:'Other'})).body.novel;
 expect((await json('POST','novels/'+other.id+'/memory',{branch:'main',action:'record',status:'chosen',statement:'Borrowed',message:message.id})).status).toBe(404);
 expect((await json('GET','novels/'+other.id+'/memory')).body.decisions).toEqual([]);
});

it('DT-23 • a chosen decision is written only while the manuscript still contains the passage',async()=>{
 const {scene,remember}=await salt();
 const {decision}=(await remember({action:'record',status:'chosen',statement:'The clock runs fast'})).body;
 expect(decision.written).toBe(false);
 const mark={action:'written',id:decision.id,rev:decision.rev,scene:scene.id,quote:'seven minutes fast'};
 expect((await remember(mark)).status).toBe(400);
 await json('PUT','cards/'+scene.id+'/prose',{text:'The clock ran seven minutes fast.',baseRev:1});
 expect((await remember(mark)).body.decision.written).toBe(true);
 await json('PUT','cards/'+scene.id+'/prose',{text:'The clock was right.',baseRev:2});
 expect((await remember({action:'status',id:decision.id,rev:decision.rev+1,status:'chosen'})).body.decision.written).toBe(false);
});

it('DT-23 • an approved batch is remembered once and reopened by undo',async()=>{
 const {id,base,petra}=await salt();
 const item=storeSuggestion(id,'world','update_card',{field:'body',mode:'append',text:'A brass pin'},'Give Petra a pin','A keepsake',petra.id)!;
 const send=(action:string,token?:string)=>json('POST',base+'/theatre-batch',{branch:'main',action,items:[{id:item.id}],token,confirmed:!!token});
 const list=async()=>(await json('GET',base+'/memory')).body.decisions;
 const preview=await send('preview');
 expect(await list()).toEqual([]);
 const applied=await send('apply',preview.body.token);
 expect(await list()).toMatchObject([{status:'chosen',rationale:'A keepsake',dependencies:[petra.id]}]);
 await send('restore',applied.body.batch);
 expect(await list()).toMatchObject([{status:'open'}]);
 await send('apply',(await send('preview')).body.token);
 expect((await list()).map((d:any)=>d.status)).toEqual(['chosen']);
});

it('DT-24 • recalls an archived conversation, an earlier version and prose with traceable sources',async()=>{
 const {id,base,petra,scene,say,remember}=await salt();
 await say('The amber lighthouse was built by smugglers','Their mark is under the stair.');
 newChat(id,'world');
 await json('PUT','cards/'+scene.id+'/prose',{text:'Smugglers left the amber lighthouse dark.',baseRev:1});
 const card=(await json('GET','cards/'+petra.id)).body.card;
 await json('PATCH','cards/'+petra.id,{body:'Her father was one of the amber smugglers.',baseRev:card.rev});
 await json('PATCH','cards/'+petra.id,{body:'She repairs clocks.',baseRev:card.rev+1});
 await remember({action:'record',status:'rejected',statement:'The amber smugglers were pirates'});
 const {evidence}=recall(id,'Who were the amber smugglers?',6000);
 expect(new Set(evidence.map(e=>e.kind))).toEqual(new Set(['decision','conversation','manuscript','earlier version']));
 const turn=await say('Who were the amber smugglers?','They built the lighthouse.',{recall:'Who were the amber smugglers?'});
 const prompt=sent.at(-1).messages[1].content;
 for(const part of ['archived chat','built by smugglers','rejected','one of the amber smugglers'])expect(prompt).toContain(part);
 const manifest=(await json('GET','turns/'+turn)).body.context_manifest;
 const source=manifest.find((m:any)=>m.card_id.startsWith('conversation:'));
 expect(source).toMatchObject({type:'conversation',title:'world'});
 expect(source.reason).toContain('archived chat');
 expect(db.prepare('SELECT text FROM messages WHERE id=?').pluck().get(source.card_id.split(':')[1])).toContain('amber lighthouse');
 // The active chat is already in the prompt and must not be repeated as recalled evidence.
 await say('And the amber smugglers’ mark?','Under the stair.',{recall:'amber smugglers mark'});
 const again=sent.at(-1).messages[1].content.split('Recent conversation')[0];
 expect(again).not.toContain('They built the lighthouse.');
});

it('DT-24 • respects the budget, ignores coincidences and other novels, and says when inputs are unknown',async()=>{
 const {id,base,say}=await salt();
 await say('The amber lighthouse was built by smugglers','Reply.');
 const other=await salt();
 await other.say('The amber lighthouse belongs elsewhere','No.');
 const titles=recall(id,'amber lighthouse',6000).evidence.map(e=>e.excerpt).join();
 expect(titles).toContain('smugglers');
 expect(titles).not.toContain('elsewhere');
 expect(recall(id,'Which smugglers visited the violet orchard?',6000).evidence).toEqual([]);
 const tight=recall(id,'amber lighthouse',5);
 expect(tight.evidence).toEqual([]);
 expect(tight.omitted).toBeGreaterThan(0);
 db.prepare("INSERT INTO messages(id,novel_id,scope,role,text,created_at) VALUES('legacy-reply',?,'world','assistant','The amber lighthouse fell.',1)").run(id);
 const found=(await json('POST',base+'/theatre-actions',{branch:'main',action:'recall',query:'amber lighthouse'})).body.results;
 expect(found.find((e:any)=>e.id==='legacy-reply').inputs).toBe('unknown');
});

const {runOutline,recoverOutlines}=await import('../src/lib/server/ai/theatre-outline');
/** Answer each planning step from the evidence it received, like a cooperative model. */
function planner(reply:(prompt:string,system:string)=>unknown){
 vi.stubGlobal('fetch',vi.fn(async(_:string,init:RequestInit)=>{
  const body=JSON.parse(init.body as string);sent.push(body);
  return new Response('data: '+JSON.stringify({choices:[{delta:{content:JSON.stringify(reply(body.messages[1].content,body.messages[0].content))}}]})+'\n\ndata: [DONE]\n\n');
 }));
}
const label=(prompt:string,words:string)=>'M'+prompt.slice(0,prompt.indexOf(words)).match(/\[M(\d+) ·/g)!.at(-1)!.match(/\d+/)![0];
async function scattered(){
 const book=await salt();
 await book.say('The first settlers promised the sea one life every winter.','Perhaps the bell counts them.');
 newChat(book.id,'world');
 await book.say('Petra stops the clock to break the promise.','The harbour floods.');
 const post=(body:object)=>json('POST',book.base+'/plot-outline',{branch:'main',...body});
 const read=async()=>(await json('GET',book.base+'/plot-outline')).body.outline;
 const finish=async()=>{for(let i=0;i<20;i++){const o=await read();if(o.status!=='queued')return o;await runOutline(o.id)}throw Error('Did not finish')};
 return {...book,post,read,finish};
}
const reading=(prompt:string)=>({items:[
 ...(prompt.includes('one life every winter')?[{text:'Settlers promised the sea a life each winter',quote:'promised the sea one life every winter',message:label(prompt,'one life every winter'),kind:'commitment'},
  {text:'The bell counts the dead',quote:'Perhaps the bell counts them.',message:label(prompt,'Perhaps the bell'),kind:'commitment'},
  {text:'The mayor drowned',quote:'the mayor drowned at dawn',message:'M1',kind:'commitment'}]:[]),
 ...(prompt.includes('stops the clock')?[{text:'Petra stops the clock',quote:'Petra stops the clock',message:label(prompt,'Petra stops the clock'),kind:'commitment'}]:[])]});
const connected=(prompt:string,threads=2)=>{
 const {evidence}=JSON.parse(prompt);
 const at=(words:string)=>evidence.find((e:any)=>e.text.includes(words)).ref;
 return {threads:[{ref:'T1',title:'The clock',summary:'Petra stops it.',sources:[at('stops the clock')]},...(threads>1?[{ref:'T2',title:'The promise',summary:'A yearly debt.',sources:[at('promised')]}]:[])],
  missing:['What happens to the flooded harbour?'],conflicts:[],assumptions:[],superseded:[]};
};
const structured={subplots:[{ref:'P1',title:'The debt',premise:'A town owes the sea.',threads:['T2'],turningPoints:[{ref:'P1.1',text:'Petra learns the price'}]}],
 chapters:[{ref:'H1',title:'Winter',scenes:[
  {ref:'S1',title:'The tally',purpose:'Reveal the debt',viewpoint:'Petra',beats:['Count','Refuse'],subplot:'P1',turningPoint:'P1.1',threads:['T2'],payoff:[]},
  {ref:'S2',title:'Stillness',purpose:'Stop the clock',viewpoint:'Petra',beats:['Reach'],threads:['T1'],payoff:['T1']}]}]};
const answer=(prompt:string,system:string)=>system.includes('Reconstruct the complete plot')?connected(prompt):system.includes('Translate the approved threads')?structured:reading(prompt);

it('DT-25 • reconstructs an early archived commitment and never claims completeness early',async()=>{
 const {id,post,finish}=await scattered();
 savePrompt('flow.expand','Custom outline voice.');
 planner(answer);
 expect((await post({action:'start'})).status).toBe(200);
 expect((await post({action:'start'})).status).toBe(409);
 const o=await finish();
 expect(o.status,o.error).toBe('ready');
 expect(o.coverage).toMatchObject({messages:4,chats:2,archived:1});
 const early=o.commitments.find((c:any)=>c.text.includes('promised'));
 expect(early.archived).toBe(true);
 expect(db.prepare('SELECT text FROM messages WHERE id=? AND novel_id=?').pluck().get(early.message,id)).toContain('one life every winter');
 // A Co-writer suggestion cannot become the author's commitment, and an invented quotation is reported.
 expect(o.commitments.find((c:any)=>c.text.includes('bell')).kind).toBe('assumption');
 expect(o.unverified).toEqual(['The mayor drowned']);
 expect(o.complete).toBe(false);
 expect(sent.at(-1).messages[0].content).toContain('Custom outline voice.');
});

it('DT-25 • flags a commitment the model dropped, and resumes reading without repeating finished parts',async()=>{
 const {base,post,read}=await scattered();
 await json('PUT','settings',{provider:'openai',modelWrite:'writer',modelStruct:'struct',budget:1100});
 for(let i=0;i<3;i++)db.prepare("INSERT INTO messages(id,novel_id,scope,role,text,created_at) VALUES(?,?,'world','user',?,?)").run('long'+i+base,base.split('/')[1],'Weather notes. '.repeat(150),Date.now()+i);
 planner(answer);
 await post({action:'start'});
 let o=await read();
 await runOutline(o.id);
 o=await read();
 expect(o.total).toBeGreaterThan(2);
 expect(o.done).toBe(1);
 vi.stubGlobal('fetch',vi.fn().mockRejectedValue(new Error('offline')));
 await runOutline(o.id);
 o=await read();
 expect(o).toMatchObject({status:'failed',done:1});
 await json('PUT','settings',{provider:'openai',modelWrite:'writer',modelStruct:'struct',budget:20000});
 sent.length=0;
 planner((prompt,system)=>system.includes('Reconstruct the complete plot')?connected(prompt,1):reading(prompt));
 await post({action:'resume',id:o.id,rev:o.rev});
 db.prepare("UPDATE theatre_outlines SET status='running' WHERE id=?").run(o.id);
 recoverOutlines();
 for(let i=0;i<30&&(o=await read()).status==='queued';i++)await runOutline(o.id);
 expect(o.status,o.error).toBe('ready');
 expect(sent).toHaveLength(o.total-1+1);
 expect(o.outline.omitted).toEqual([o.commitments.find((c:any)=>c.text.includes('promised')).ref]);
 expect(o.complete).toBe(false);
});

it('DT-26 • traces threads to payoffs and applies only the selected structure once',async()=>{
 const {id,base,post,finish}=await scattered();
 savePrompt('flow.beats','Custom beat voice.');
 planner(answer);
 await post({action:'start'});
 let o=await finish();
 const cards=()=>(db.prepare('SELECT type,title,parent_id,id FROM cards WHERE novel_id=? ORDER BY position,id').all(id) as any[]);
 const before=cards().length;
 await post({action:'structure',id:o.id,rev:o.rev,threads:['T1','T2']});
 o=await finish();
 expect(o.status,o.error).toBe('ready');
 expect(sent.at(-1).messages[0].content).toContain('Custom beat voice.');
 expect(o.structure.trace).toEqual([{ref:'T1',title:'The clock',scenes:['S2'],payoff:['S2']},{ref:'T2',title:'The promise',scenes:['S1'],payoff:[]}]);
 expect(cards()).toHaveLength(before);
 const apply=(items:string[],confirmed=true,rev=o.rev)=>post({action:'apply',id:o.id,rev,items,confirmed});
 expect((await apply(['H1','S1'],false)).status).toBe(400);
 expect((await apply(['P1.1','H1'])).status).toBe(400);
 expect((await apply(['S1'])).status).toBe(400);
 expect(cards()).toHaveLength(before);
 expect(db.prepare('SELECT count(*) FROM subplots WHERE novel_id=?').pluck().get(id)).toBe(0);
 o=(await apply(['P1','P1.1','H1','S1'])).body.outline;
 const scene=cards().find(c=>c.title==='The tally');
 expect(cards().find(c=>c.id===scene.parent_id).title).toBe('Winter');
 expect(cards().filter(c=>c.parent_id===scene.id)).toHaveLength(2);
 expect(cards().some(c=>c.title==='Stillness')).toBe(false);
 expect(db.prepare('SELECT s.title FROM elements e JOIN subplots s ON s.id=e.subplot_id WHERE scene_id=? AND turning_point_id IS NOT NULL').pluck().get(scene.id)).toBe('The debt');
 expect((await apply(['S1'])).status).toBe(409);
 o=(await apply(['S2'])).body.outline;
 expect(cards().filter(c=>c.parent_id===scene.parent_id).map(c=>c.title)).toEqual(['The tally','Stillness']);
 const {decisions}=(await json('GET',base+'/memory')).body;
 expect(decisions.map((d:any)=>d.statement.split(' · ')[0]).sort()).toEqual(['The clock','The promise']);
 expect(decisions.find((d:any)=>d.statement.startsWith('The promise')).archived).toBe(true);
});
