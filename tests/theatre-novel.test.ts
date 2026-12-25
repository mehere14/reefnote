import {afterAll,afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {mkdtempSync,rmSync,readFileSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const dataDir=mkdtempSync(join(tmpdir(),'theatre-sandbox-'));
process.env.DATA_DIR=dataDir;
process.env.NOVEL_STUDIO_DB=':memory:';
const db=(await import('../src/lib/server/db')).default;
const routes=await import('../src/routes/api/[...path]/+server');
const ai=await import('../src/lib/server/ai/api');
const {createProvider}=await import('../src/lib/server/ai/providers');
const KEY='integration-secret-never-public';
const received:Array<{url:string,headers:any,body:any}>=[];
async function request(method:string,path:string,body?:any){const url=new URL('http://localhost/api/'+path),req=new Request(url,{method,...(body===undefined?{}:{body:JSON.stringify(body),headers:{'content-type':'application/json'}})});return (routes as any)[method]({request:req,url,params:{path:url.pathname.slice(5)}}) as Promise<Response>;}
async function json(method:string,path:string,body?:any){const response=await request(method,path,body);return{status:response.status,body:await response.json()};}
function providerStream(text:string){const chunks=[text.slice(0,Math.floor(text.length/2)),text.slice(Math.floor(text.length/2))];const frames=chunks.map(chunk=>'data: '+JSON.stringify({choices:[{delta:{content:chunk}}]})+'\n\n').join('')+'data: [DONE]\n\n';return new Response(new ReadableStream({start(controller){const bytes=new TextEncoder().encode(frames);for(let offset=0;offset<bytes.length;offset+=19)controller.enqueue(bytes.slice(offset,offset+19));controller.close();}}),{headers:{'content-type':'text/event-stream'}});}
function mockProvider(write:string,structure:any,invalidFirst=false){let structCalls=0;vi.stubGlobal('fetch',vi.fn(async(url:any,init:any)=>{const body=JSON.parse(init.body);received.push({url:String(url),headers:init.headers,body});const isStructure=body.messages[0].content.includes('Convert writing sections');if(isStructure){structCalls++;return providerStream(invalidFirst&&structCalls===1?'invalid JSON':JSON.stringify(structure));}return providerStream(write);}));}
async function configuredNovel(){expect((await json('PUT','settings',{provider:'openai',apiKey:KEY,modelWrite:'writer-model',modelStruct:'struct-model'})).status).toBe(200);return(await json('POST','novels',{title:'The Salt Clock'})).body.novel;}
async function turn(novelId:string,text='Add a character'){const response=await json('POST',`novels/${novelId}/turns`,{scope:'characters',flow:'expand',text});expect(response.status).toBe(201);const stream=await request('GET',`turns/${response.body.turnId}/stream`);expect(stream.headers.get('content-type')).toBe('text/event-stream');const events=await stream.text();expect(events).toContain('event: done');return{events,id:response.body.turnId};}
beforeEach(()=>{if(!db.memory)throw Error('Test database must be in memory');received.length=0;ai.setProviderFactory(createProvider);});
afterEach(()=>vi.unstubAllGlobals());
afterAll(()=>rmSync(dataDir,{recursive:true,force:true}));

const {savePrompt}=await import('../src/lib/server/ai/prompts');
async function fixture(){
 const n=await configuredNovel();
 const base='novels/'+n.id;
 async function card(type:string,title:string,body:string,parentId?:string){
  const result=await json('POST',base+'/cards',{type,title,body,parentId});
  expect(result.status).toBe(201);
  return result.body.card;
 }
 const keeper=await card('character','Petra','She repairs clocks.');
 const pilot=await card('character','Ivo','He knows the amber cipher.');
 const chapter=await card('chapter','The tide','An unexpected arrival.');
 const scene=await card('scene','Night watch','The keeper sees a light.',chapter.id);
 async function send(args:Record<string,unknown>){
  const start=await json('POST',base+'/turns',{text:'What happens next?',includeCardContext:true,...args});
  expect(start.status).toBe(201);
  const id=start.body.turnId;
  const events=await(await request('GET','turns/'+id+'/stream')).text();
  expect(events).toContain('event: done');
  return (await json('GET','turns/'+id)).body;
 }
 return {base,card,keeper,pilot,chapter,scene,send};
}

it('The Salt Clock • a link suggested from chat affects context only after approval',async()=>{
 const {base,keeper,pilot,send}=await fixture();
 savePrompt('flow.brainstorm','Custom creative prompt');
 savePrompt('flow.links','Custom connection prompt');
 const chat={scope:'world',flow:'brainstorm',contextCardIds:[keeper.id]};
 mockProvider('A clue.',{suggestions:[]});
 await send(chat);
 expect(received[0].body.messages[0].content).toContain('Custom creative prompt');
 expect(received[0].body.messages[1].content).not.toContain('amber cipher');
 mockProvider('## Petra and Ivo\nPetra trained Ivo.',{suggestions:[{action:'add_link',from_id:keeper.id,to_id:pilot.id,label:'trained',what:'Connect Petra and Ivo',why:'They trained together'}]});
 const result=await json('POST',base+'/suggestions/generate',{scope:'world',linksOnly:true});
 expect(received.at(-2)?.body.messages[0].content).toContain('Custom connection prompt');
 expect(result.body.suggestions).toHaveLength(1);
 expect((await json('GET','cards/'+keeper.id+'/links')).body).toHaveLength(0);
 expect((await json('POST','suggestions/'+result.body.suggestions[0].id+'/accept',{})).status).toBe(200);
 mockProvider('A clue.',{suggestions:[]});
 const next=await send(chat);
 expect(received.at(-1)?.body.messages[1].content).toContain('amber cipher');
 expect(next.context_manifest).toContainEqual(expect.objectContaining({card_id:pilot.id,reason:'Petra → trained → Ivo'}));
 const answer=await send({...chat,flow:'ask',text:'What does Ivo know about the amber cipher?'});
 expect(answer.context_manifest).toContainEqual(expect.objectContaining({card_id:pilot.id,reason:'Petra → trained → Ivo',form:'full'}));
 await send({...chat,contextCardIds:[pilot.id]});
 expect(received.at(-1)?.body.messages[1].content).toContain('repairs clocks');
});

it('DT-01 • full drafts and rewrites use the configured draft prompt and stay provisional',async()=>{
 const {base,scene,send}=await fixture();
 savePrompt('flow.draft','Write the complete night watch.');
 const route='cards/'+scene.id+'/prose';
 mockProvider('## Draft\nFirst light.\n\nLast bell.',{suggestions:[]});
 for(const text of ['','The old manuscript.']){
  if(text)await json('PUT',route,{text,baseRev:1});
  await send({scope:scene.id,flow:'theatre_draft',contextCardIds:[scene.id]});
  expect(received.at(-1)?.body.messages[0].content).toContain('Write the complete night watch.');
  expect(received.at(-1)?.body.messages[1].content).toContain(text||'The keeper sees a light.');
  expect((await json('GET',route)).body.text).toBe(text);
 }
 expect(received.length).toBe(2);
 expect((await json('GET',base+'/suggestions')).body.filter((s:any)=>s.payload.field==='prose')).toEqual([]);
});

it('DT-02 • includes scene, ordered beats, point of view, chapter and next plan in a full draft',async()=>{
 const {scene,card,keeper,chapter,send}=await fixture();
 await card('beat','Strike','Wind the spring.',scene.id);
 const second=await card('beat','Listen','Hear the tide.',scene.id);
 const after=await card('scene','Morning','Meet at the harbour.',chapter.id);
 await json('POST','links',{fromId:scene.id,toId:keeper.id,label:'POV'});
 vi.stubGlobal('fetch',vi.fn(async(url:string,init:RequestInit)=>{
  const body=JSON.parse(init.body as string);received.push({url,headers:init.headers,body});
  return providerStream(received.length===1?'## Draft\nThe clock struck.':'The water returned.');
 }));
 const result=await send({scope:scene.id,flow:'theatre_draft',contextCardIds:[scene.id]});
 const prompt=received[0].body.messages[1].content;
 for(const str of ['An unexpected arrival','Night watch → POV → Petra','She repairs clocks','Meet at the harbour.','Wind the spring.','Hear the tide.'])expect(prompt).toContain(str);
 expect(prompt.indexOf('Wind the spring.')).toBeLessThan(prompt.indexOf('Hear the tide.'));
 for(const card of [scene,keeper,second,chapter,after])expect(result.context_manifest.some((m:any)=>m.card_id===card.id)).toBe(true);
});

it('DT-03 • partial output stays out of the manuscript and resumes at the failed beat',async()=>{
 const {base,scene,card,send}=await fixture();
 await card('beat','The key','Turn the key.',scene.id);
 await card('beat','The tide','The tide returns.',scene.id);
 let calls=0;
 const longPart='The sea rose. '.repeat(1700).trim();
 vi.stubGlobal('fetch',vi.fn(async()=>providerStream(++calls===1?longPart:'## Draft')));
 const args={scope:scene.id,flow:'theatre_draft',text:'Write the entire scene.'};
 const start=await json('POST',base+'/turns',args);
 const log=await(await request('GET','turns/'+start.body.turnId+'/stream')).text();
 expect(log).toContain('event: error');
 const resume=JSON.parse(log.split('event: checkpoint\ndata: ')[1].split('\n')[0]);
 expect(resume.text).toBe(longPart);
 expect((await json('GET','cards/'+scene.id+'/prose')).body.text).toBe('');
 mockProvider('## Draft\nMidnight came.',{suggestions:[]});
 await send({...args,resume});
 expect(received).toHaveLength(1);
 expect(received[0].body.messages[1].content).toContain('segment 2 of 2');
 expect((await json('GET',base+'/messages?scope='+scene.id)).body.at(-1).text).toBe(longPart+'\n\nMidnight came.');
});

it('DT-04 • explicit full replacement rejects stale saves and restores the original',async()=>{
 const {scene}=await fixture();
 const route='cards/'+scene.id+'/prose';
 const original='The minute hand had rusted in place.';
 const {rev}= (await json('PUT',route,{text:original,baseRev:1})).body;
 const saved=await json('PUT',route,{text:'She wound the clock.',baseRev:rev});
 expect(saved.status).toBe(200);
 expect((await json('PUT',route,{text:'Overwrite',baseRev:rev})).status).toBe(409);
 expect((await json('GET',route)).body.text).toBe('She wound the clock.');
 await json('PUT',route,{text:original,baseRev:saved.body.rev});
 expect((await json('GET',route)).body.text).toBe(original);
});

it('DT-06 • inserts an approved plan once between two scenes and preserves order',async()=>{
 const {base,card,scene,chapter}=await fixture();
 const next=await card('scene','The bell','Listen.',chapter.id);
 const plan={title:'The hidden stair',purpose:'Find the key',viewpoint:'Petra',beats:['Turn back','Lift a tile']};
 const post=()=>json('POST',base+'/place-scene',{after:scene.id,before:next.id,plan});
 const added=await post();
 expect(added.status).toBe(201);
 expect((await post()).status).toBe(409);
 const rows=(await json('GET',base+'/cards')).body;
 expect(rows.filter((c:any)=>c.parent_id===chapter.id).map((c:any)=>c.title)).toEqual(['Night watch',plan.title,'The bell']);
 expect(rows.filter((c:any)=>c.parent_id===added.body.card.id).map((c:any)=>c.body)).toEqual(plan.beats);
});

it('DT-06 • asks for one scene plan as data and never passes a Markdown reply to the page',async()=>{
 const {base,scene}=await fixture();
 const plan={title:'The hidden stair',purpose:'Find the key',viewpoint:'Petra',beats:['Turn back','Lift a tile']};
 const ideas='## The Iron Grate\nType: Bridge\nGoal: Find who knocked.\n\n## The Leeward Drain\nType: Parallel';
 async function ask(...replies:string[]){
  const sent:any[]=[];
  vi.stubGlobal('fetch',vi.fn(async(_url:string,init:RequestInit)=>{sent.push(JSON.parse(init.body as string));return providerStream(replies[sent.length-1]);}));
  const start=await json('POST',base+'/turns',{scope:scene.id,flow:'theatre_plan',text:'Plan one new scene after Night watch.',includeCardContext:true,contextCardIds:[scene.id]});
  const log=await(await request('GET','turns/'+start.body.turnId+'/stream')).text();
  const text=[...log.matchAll(/event: text\ndata: (.*)/g)].map(m=>JSON.parse(m[1])).join('');
  return {sent,log,text};
 }
 const good=await ask('```json\n'+JSON.stringify(plan)+'\n```');
 expect(JSON.parse(good.text)).toEqual(plan);
 expect(good.sent).toHaveLength(1);
 const system=good.sent[0].messages[0].content;
 expect(system).not.toContain('Propose 3–6 additional scenes');
 expect(system).toContain('valid JSON only');
 expect(good.sent[0].messages[1].content).toContain('The keeper sees a light.');

 const second=await ask(ideas,JSON.stringify(plan));
 expect(second.sent).toHaveLength(2);
 expect(JSON.parse(second.text)).toEqual(plan);

 const failed=await ask(ideas,ideas);
 expect(failed.sent).toHaveLength(2);
 expect(failed.text).toBe('');
 expect(failed.log).toContain('event: error');
 expect(failed.log).toContain('did not return a usable scene plan');
 expect(failed.log).not.toMatch(/JSON|Unexpected token/);
});

it('DT-07 • retries scene three of four using accepted and pending prose in order',async()=>{
 const {base,chapter,scene,card,send}=await fixture();
 for(const t of ['Low Water','The Signature','First Crossing'])await card('scene',t,t+' plan',chapter.id);
 const args={scope:chapter.id,flow:'chapter_draft',text:'Write this chapter.'};
 let index=0;
 vi.stubGlobal('fetch',vi.fn(async()=>providerStream(['First tide.','Second tide.',''][index++])));
 const start=await json('POST',base+'/turns',args);
 const log=await(await request('GET','turns/'+start.body.turnId+'/stream')).text();
 expect(log).toContain('event: error');
 const ids=JSON.parse(log.split('event: suggestions\ndata: ').at(-1)!.split('\n')[0]).map((x:any)=>x.id);
 expect(ids).toHaveLength(2);
 await json('POST','suggestions/'+ids[0]+'/accept',{});
 index=0;
 vi.stubGlobal('fetch',vi.fn(async(_url:string,init:RequestInit)=>{
  const prompt=JSON.parse(init.body as string).messages[1].content;
  expect(prompt).toContain('First tide.');expect(prompt).toContain('Second tide.');
  return providerStream(['Third tide.','Fourth tide.'][index++]);
 }));
 await send({...args,completedIds:ids});
 expect(index).toBe(2);
 expect((await json('GET','cards/'+scene.id+'/prose')).body.text).toBe('First tide.');
 const pending=(await json('GET',base+'/suggestions')).body.filter((p:any)=>p.payload.field==='prose');
 expect(pending).toHaveLength(3);
});
it('DT-13 • Salt Clock actions isolate evidence and never accept model writes',async()=>{
 const {base,keeper,scene}=await fixture();
 const other=await configuredNovel();
 const act=(o:object)=>json('POST',base+'/theatre-actions',{branch:'main',...o});
 expect((await act({action:'cards',query:'amber'})).body.results[0].title).toBe('Ivo');
 expect((await act({action:'relationships',card:keeper.id})).body.links).toEqual([]);
 expect((await act({action:'cards',query:'amber',branch:'alternate'})).status).toBe(400);
 expect((await act({action:'accept',id:'x'})).status).toBe(400);
 expect((await json('POST','novels/'+other.id+'/theatre-actions',{branch:'main',action:'relationships',card:keeper.id})).status).toBe(404);
 mockProvider('## Draft\nSalt spray.',{suggestions:[]});
 const res=await act({action:'theatre_draft',scope:scene.id,text:'Draft a tidal encounter'});
 expect(res.status).toBe(201);
 await (await request('GET','turns/'+res.body.turnId+'/stream')).text();
 expect((await act({action:'chats',query:'tidal encounter'})).body.results).toHaveLength(1);
 expect((await json('GET','cards/'+scene.id+'/prose')).body.text).toBe('');
 await json('PUT','cards/'+scene.id+'/prose',{text:'First tide',baseRev:1});
 expect((await act({action:'versions',query:'Night watch'})).body.results.length).toBeGreaterThan(0);
});
// Only construct fictional records in memory. No production database paths.
async function replaySalt(){
 const {base,keeper,pilot,send,card}=await fixture();
 const n=base.split('/')[1];
 const petra=keeper.id;
 await card('object','Salt clock','A clock on the harbour wall.');
 for(const [id,title] of [[petra,'Petra Vale'],[pilot.id,'Ivo Cairn']]){
  db.prepare('UPDATE cards SET title=? WHERE id=? AND novel_id=?').run(title,id,n);
 }
 await json('POST','links',{fromId:petra,toId:pilot.id,label:'trained'});
 mockProvider('Petra trained Ivo.',{suggestions:[]});
 await send({scope:'world',flow:'brainstorm',text:'How did Petra train Ivo?'});
 received.length=0;
 return {base,petra};
}
const replay=it;
replay('DT-13 • inspect fictional Salt Clock sources',async()=>{
 const {base,petra}=await replaySalt();
 const act=async(o:object)=>(await json('POST',base+'/theatre-actions',{branch:'main',...o})).body;
 for(const action of ['cards','chats','versions'])expect((await act({action,query:'Petra'})).results.length).toBeGreaterThan(0);
 expect((await act({action:'relationships',card:petra})).links).toContainEqual(expect.objectContaining({target:'Ivo Cairn',label:'trained'}));
});
const {runInvestigation,recoverInvestigations}=await import('../src/lib/server/ai/theatre-objectives');
const firstPlan={gap:'Who trains the next pilot?',question:'Who teaches the cipher?',steps:['Trace an apprenticeship'],dependencies:['Access to the tower']};
replay('DT-14 • develop a Salt Clock civilization and adapt to an answer',async()=>{
 const {base,petra}=await replaySalt();
 const route=base+'/objective';
 const send=(o:object)=>json('POST',route,{branch:'main',...o});
 mockProvider(JSON.stringify(firstPlan),{});
 const started=await send({action:'start',scope:'world',sources:[petra],goal:'Develop this civilization',constraints:'No magic'});
 await runInvestigation(started.body.objective.id);
 expect((await json('GET',route)).body.objective.plan.question).toBe(firstPlan.question);
 expect(received.at(-1)?.body.messages[1].content).toContain('Ivo Cairn');
 const {id,rev}=(await json('GET',route)).body.objective;
 mockProvider(JSON.stringify({...firstPlan,question:'What do apprentices owe the pilots?'}),{});
 const answer={action:'answer',id,rev,answer:'Only pilots can teach it'};
 await send(answer);await runInvestigation(id);
 const next=(await json('GET',route)).body.objective;
 expect(next.history[0].answer).toBe(answer.answer);
 expect(next.plan.question).toContain('apprentices');
 expect((await send(answer)).status).toBe(409);
 expect((await json('GET',route)).body.objective.constraints).toBe('No magic');
});
replay('DT-15 • pause, restart and cancel a delegated Salt Clock investigation',async()=>{
 const {base,petra}=await replaySalt();
 mockProvider(JSON.stringify(firstPlan),{});
 const route=base+'/objective';
 const send=async(o:object)=>(await json('POST',route,{branch:'main',...o})).body.objective;
 const start=await send({action:'start',scope:'world',goal:'Develop this civilization',sources:[petra],constraints:''});
 const {id}=start;
 const paused=await send({action:'pause',id,rev:start.rev});
 await runInvestigation(id);
 expect(received).toHaveLength(0);
 expect(paused.status).toBe('paused');
 await send({action:'resume',id,rev:paused.rev});
 db.prepare("UPDATE theatre_objectives SET status='running' WHERE id=?").run(id);
 recoverInvestigations();
 await Promise.all([runInvestigation(id),runInvestigation(id)]);
 const done=(await json('GET',route)).body.objective;
 expect(done.status).toBe('waiting');
 expect(received).toHaveLength(1);
 const pending=await send({action:'answer',id,rev:done.rev,answer:'Pilots'});
 await send({action:'close',id,rev:pending.rev});
 await runInvestigation(id);
 expect((await json('GET',route)).body.objective).toBeNull();
 expect(received).toHaveLength(1);
});
replay('DT-16 • recover a provider timeout and safely repeat a partially failed confirmation',async()=>{
 const {base,petra}=await replaySalt();
 vi.stubGlobal('fetch',vi.fn().mockRejectedValue(new DOMException('Timeout','TimeoutError')));
 const route=base+'/objective';
 const {id}=(await json('POST',route,{action:'start',branch:'main',scope:'world',sources:[petra],goal:'Develop Petra',constraints:''})).body.objective;
 await runInvestigation(id);
 const failed=(await json('GET',route)).body.objective;
 expect(failed.status).toBe('failed');
 mockProvider(JSON.stringify(firstPlan),{});
 await json('POST',route,{id,rev:failed.rev,action:'resume',branch:'main'});
 await runInvestigation(id);
 expect((await json('GET',route)).body.objective.status).toBe('waiting');
 const n=base.split('/')[1];
 const items=['one','two','three'].map(id=>({id}));
 for(const {id} of items)db.prepare("INSERT INTO suggestions(id,novel_id,origin,scope,action,payload,what,fingerprint,created_at) VALUES(?,?,'ai','world','create_card',?,?,?,1)").run(id,n,JSON.stringify({type:'character',title:'Pilot '+id,body:'From the tower'}),id,id);
 db.exec("CREATE TEMP TRIGGER fail_second BEFORE INSERT ON cards WHEN NEW.title='Pilot two' BEGIN SELECT RAISE(ABORT,'Write failed'); END");
 const apply=async()=> (await json('POST',base+'/confirm-changes',{branch:'main',confirmed:true,items})).body.outcomes.map((r:any)=>r.status);
 try{expect(await apply()).toEqual(['verified','failed','unattempted'])}finally{db.exec('DROP TRIGGER fail_second')}
 expect(await apply()).toEqual(['verified','verified','verified']);
 expect(db.prepare("SELECT count(*) FROM cards WHERE title LIKE 'Pilot %'").pluck().get()).toBe(3);
});
import {implication} from '../src/lib/theatre';
replay('DT-17 • one grounded implication from the teacher link, suppressed after dismissal',async()=>{
 const {base,petra}=await replaySalt();
 const {links}=(await json('POST',base+'/theatre-actions',{branch:'main',action:'relationships',card:petra})).body;
 const cards=(await json('GET',base+'/cards')).body;
 const hint=implication(links,cards,[])!;
 expect(hint.relationship).toBe('Petra Vale → trained → Ivo Cairn');
 expect(hint.question).toContain('Ivo Cairn');
 expect(implication(links,cards,[hint.key])).toBeUndefined();
});
import {directionFor} from '../src/lib/theatre';
replay('DT-18 • curiosity, preference and a retry after an empty commitment',async()=>{
 const {base,petra}=await replaySalt();
 expect(directionFor('What if Ivo teaches Petra?')).toBe('explore');
 expect(directionFor('I prefer the pilots')).toBe('prefer');
 const commitment='Let’s establish that';
 expect(directionFor(commitment)).toBe('commit');
 const submit=()=>json('POST',base+'/theatre-actions',{action:'suggest',scope:'world',branch:'main',linksOnly:false,commitment,instruction:commitment});
 mockProvider('',{});
 expect((await submit()).status).toBeGreaterThanOrEqual(400);
 const target=db.prepare("SELECT id FROM cards WHERE title='Salt clock' AND novel_id=?").pluck().get(base.split('/')[1]);
 mockProvider('## Petra repairs the Salt clock',{suggestions:[{action:'add_link',from_id:petra,to_id:target,label:'repairs',what:'Petra repairs the clock',why:'Confirmed'}]});
 const first=await submit();
 expect(first.body.suggestions).toHaveLength(1);
 expect((await submit()).body.suggestions[0].id).toBe(first.body.suggestions[0].id);
 expect(db.prepare("SELECT count(*) FROM links WHERE label='repairs'").pluck().get()).toBe(0);
});
const {storeSuggestion}=await import('../src/lib/server/ai/structure');
replay('DT-19 • retarget a reusable fact to a local section without modifying nearby subjects',async()=>{
 const {base,petra}=await replaySalt();
 const n=base.split('/')[1];
 const ivo=db.prepare("SELECT id FROM cards WHERE title='Ivo Cairn' AND novel_id=?").pluck().get(base.split('/')[1]) as string;
 db.prepare("UPDATE cards SET body=body||?,aliases=?,fields=? WHERE id=?").run('\n\n## Tools\nKey','["Apprentice"]','{"training":"signal flags"}',ivo);
 for(const query of ['Apprentice','signal flags','amber cipher','Ivo Cairn']){
  const {body}=await json('POST',base+'/theatre-actions',{action:'cards',query,branch:'main'});
  expect(body.results.some((x:any)=>x.card===ivo)).toBe(true);
 }
 const old=storeSuggestion(n,'world','update_card',{field:'body',mode:'append',text:'A lens'},'Add lens','Shared tool',petra);
 const {body}=await json('POST',base+'/retarget',{branch:'main',id:old.id,card:ivo,field:'section:tools',text:'A lens'});
 expect(body.target_card_id).toBe(ivo);
 const apply=await json('POST',base+'/confirm-changes',{branch:'main',confirmed:true,items:[{id:body.id}]});
 expect(apply.body.outcomes[0].status).toBe('verified');
 const read=db.prepare('SELECT body FROM cards WHERE id=?').pluck();
 expect(read.get(ivo)).toContain('Key\n\nA lens');
 expect(read.get(petra)).not.toContain('A lens');
});

replay('DT-20 • draft evidence and provisional motives',async()=>{
 const {base}=await replaySalt();
 const scene=db.prepare("SELECT id FROM cards WHERE novel_id=? AND type='scene'").pluck().get(base.split('/')[1]);
 const draft='Mara locked the east gate. No pilot may enter at dawn.';
 const item={title:'Mara',body:'A gatekeeper',quote:'Mara locked the east gate.',why:'New keeper'};
 mockProvider(JSON.stringify({items:[{...item,type:'character'},{...item,type:'setting',title:'East gate'},
  {...item,type:'relationship',title:'Mara and the pilots'}, {...item,type:'rule',title:'Dawn',quote:'No pilot may enter at dawn.'},
  {...item,type:'motive',body:'Perhaps fear'}, {...item,type:'rule',title:'False',quote:'Missing quote'}]}),{});
 const {body}=await json('POST',base+'/theatre-actions',{action:'suggest',branch:'main',scope:scene,draft,linksOnly:false,instruction:''});
 // A tie between people is a link, so no relationship card is offered.
 expect(body.suggestions.map((s:any)=>s.payload.type)).toEqual(['character','setting','rule']);
 expect(body.suggestions.every((s:any)=>s.action==='create_card'&&s.status==='pending'&&s.why.includes('Draft passage'))).toBe(true);
 expect(body.interpretations[0].body).toBe('Perhaps fear');
 expect(db.prepare("SELECT count(*) FROM cards WHERE title='Mara'").pluck().get()).toBe(0);
});

import {selectionFrom,selectionPrompt} from '../src/lib/theatre';
replay('DT-21 • keep culture, defer event and leave prose alone',async()=>{
 const {base,petra}=await replaySalt();
 const n=base.split('/')[1];
 const options=['Culture','Event'].map(title=>storeSuggestion(n,'world','update_card',{field:'body',mode:'append',text:title},title,'Supported',petra)!);
 expect(selectionPrompt('Keep the culture, defer the event and leave prose alone',options)).toContain('Event');
 expect(()=>selectionPrompt('keep item 9',options)).toThrow();
 expect(()=>selectionFrom('[1,3]',options)).toThrow();
 const items=selectionFrom('[1]',options).map(id=>({id,edits:'Pilots share salt.'}));
 const apply=(confirmed:boolean)=>json('POST',base+'/confirm-changes',{branch:'main',confirmed,items});
 const read=()=>db.prepare('SELECT body FROM cards WHERE id=?').pluck().get(petra);
 const before=read();
 expect((await apply(false)).status).toBeGreaterThanOrEqual(400);
 expect(read()).toBe(before);
 expect((await apply(true)).body.outcomes[0].status).toBe('verified');
 expect(read()).toContain('Pilots share salt.');
 expect(db.prepare('SELECT status FROM suggestions WHERE id=?').pluck().get(options[1].id)).toBe('pending');
});

replay('DT-22 • combined preview, stale target and coordinated restore',async()=>{
 const {base,petra}=await replaySalt(),n=base.split('/')[1];
 const newObject=async(title:string)=>(await json('POST',base+'/cards',{type:'object',title,body:'Unique brass pin'})).body.card.id;
 const from=await newObject('Old dial'),into=await newObject('New dial');
 await json('POST','links',{fromId:petra,toId:from,label:'winds'});
 const items=['replace','append'].map(mode=>({id:storeSuggestion(n,'world','update_card',{field:'body',mode,text:mode},mode,'Test',petra)!.id}));
 items.push({id:storeSuggestion(n,'world','create_card',{type:'rule',title:'Salt law',body:'Wait'},'Law')!.id});
 const send=(action:string,token?:string,merge=true)=>json('POST',base+'/theatre-batch',{branch:'main',action,items,remove:from,into:merge?into:undefined,token,confirmed:!!token});
 const read=(id:string)=>db.prepare('SELECT body FROM cards WHERE id=?').pluck().get(id);
 const original=read(petra);
 const preview=await send('preview');
 expect(preview.status,JSON.stringify(preview.body)).toBe(200);
 expect(preview.body.linksAfter.join()).toContain('New dial');
 expect(read(petra)).toBe(original);
 db.prepare('UPDATE cards SET rev=rev+1 WHERE id=?').run(into);
 expect((await send('apply',preview.body.token)).status).toBe(409);
 const apply=await send('apply',(await send('preview')).body.token);
 expect(read(petra)).toBe('replace\n\nappend');
 expect(read(from)).toBeUndefined();
 const undo=await send('restore',apply.body.batch);
 expect(undo.body).toEqual({restored:true});
 expect(read(petra)).toBe(original);
 expect(read(from)).toBe('Unique brass pin');
 expect((await send('preview',undefined,false)).body.linksAfter.join()).not.toContain('Old dial');
});
