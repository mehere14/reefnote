import {afterEach,beforeEach,expect,it,vi} from 'vitest';
const db=(await import('../src/lib/server/db')).default;
const routes=await import('../src/routes/api/[...path]/+server');
const {savePrompt,resetPrompts}=await import('../src/lib/server/ai/prompts');
const {runPass,recoverPasses}=await import('../src/lib/server/ai/theatre-pass');

const sent:{system:string;prompt:string}[]=[];
async function json(method:string,path:string,body?:unknown){
 const url=new URL('http://localhost/api/'+path);
 const request=new Request(url,{method,...(body===undefined?{}:{body:JSON.stringify(body),headers:{'content-type':'application/json'}})});
 const r=await (routes as any)[method]({request,url,params:{path:url.pathname.slice(5)}}) as Response;
 return {status:r.status,body:await r.json()};
}
type Reply=(prompt:string,system:string)=>unknown;
/** Answers from the material it received. Return a string to send raw text, or {cut} to simulate an output limit. */
function model(reply:Reply){
 vi.stubGlobal('fetch',vi.fn(async(_:string,init:RequestInit)=>{
  const {messages}=JSON.parse(init.body as string),system=messages[0].content,prompt=messages[1].content;
  sent.push({system,prompt});
  const value=reply(prompt,system) as any,cut=value?.cut;
  const content=cut??(typeof value==='string'?value:JSON.stringify(value));
  return new Response('data: '+JSON.stringify({choices:[{delta:{content},finish_reason:cut===undefined?'stop':'length'}]})+'\n\ndata: [DONE]\n\n');
 }));
}
const provider=(budget=20000)=>json('PUT','settings',{provider:'openai',apiKey:'fictional',modelWrite:'writer',modelStruct:'struct',budget});
const change='Tidefolk never sleep. They rest standing in salt water with their eyes open.';
/** Seven scenes depend on how Tidefolk rest. Most never name them. The last mentions sleep but has nothing to do with them. */
const story:[string,string,string|null][]=[
 ['Low water','Nerin slept until the bell rang. The clock read four.','Nerin slept until the bell rang.'],
 ['The net loft','Petra found him curled in the nets, eyes shut. “Leave the lamp,” she said.','Petra found him curled in the nets, eyes shut.'],
 ['Salt stairs','Nerin yawned and asked for a blanket. The stairs were wet.','Nerin yawned and asked for a blanket.'],
 ['The long night','Nobody watched the door, because the diver was dreaming.','Nobody watched the door, because the diver was dreaming.'],
 ['Borrowed bed','Ivo gave up his bed to the guest from the reef. He took the floor.','Ivo gave up his bed to the guest from the reef.'],
 ['Second bell','She shook Nerin awake at the second bell.','She shook Nerin awake at the second bell.'],
 ['The witness','“I saw nothing. I was asleep,” said Nerin. The clerk wrote it down.','“I saw nothing. I was asleep,” said Nerin.'],
 ['The orchard','Petra’s cat slept among the pears.',null]
];
const quoted=story.flatMap(([title,,quote])=>quote?[[title,quote]]:[]) as [string,string][];
async function salt(){
 await provider();
 const {id}=(await json('POST','novels',{title:'The Salt Clock'})).body.novel,base='novels/'+id;
 const card=async(type:string,title:string,body:string,parentId?:string)=>(await json('POST',base+'/cards',{type,title,body,parentId})).body.card;
 const tidefolk=await card('group','Tidefolk','People of the reef. They sleep at slack tide.');
 const nerin=await card('character','Nerin','A diver.');
 await json('POST','links',{fromId:nerin.id,toId:tidefolk.id,label:'member_of'});
 const one=await card('chapter','The tide',''),two=await card('chapter','The clock','');
 const scenes:Record<string,string>={};
 const read=async(title:string)=>(await json('GET',`cards/${scenes[title]}/prose`)).body as {text:string;rev:number};
 const write=async(title:string,text:string)=>json('PUT',`cards/${scenes[title]}/prose`,{text,baseRev:(await read(title)).rev});
 for(const [i,[title,text]] of story.entries()){scenes[title]=(await card('scene',title,'',(i<4?one:two).id)).id;await write(title,text)}
 const post=(body:object)=>json('POST',base+'/pass',{branch:'main',...body});
 const get=async()=>(await json('GET',base+'/pass')).body.pass;
 const act=async(action:string,extra:object={})=>{const p=await get();return post({action,id:p.id,rev:p.rev,...extra})};
 const finish=async()=>{for(let i=0;i<60;i++){const p=await get();if(p.status!=='queued')return p;await runPass(p.id)}throw Error('Did not finish')};
 const start=async(extra:object={})=>{const r=await post({action:'start',change,card:tidefolk.id,...extra});expect(r.status,JSON.stringify(r.body)).toBe(200);return finish()};
 const book=()=>JSON.stringify([db.prepare('SELECT * FROM cards WHERE novel_id=? ORDER BY id').all(id),db.prepare('SELECT p.* FROM scene_prose p JOIN cards c ON c.id=p.scene_id WHERE c.novel_id=? ORDER BY scene_id').all(id),db.prepare('SELECT count(*) FROM versions').get(),db.prepare('SELECT count(*) FROM suggestions').get()]);
 return {id,base,tidefolk,scenes,card,read,write,post,get,act,finish,start,book};
}
/** Scene labels such as [B7 · scene prose 3 · Low water], with the text under each. */
const labelled=(prompt:string)=>[...prompt.matchAll(/^\[(B\d+) · scene prose \d+ · (.+)\]\n([\s\S]*?)(?=\n\n\[B|\n*$(?![\s\S]))/gm)].map(m=>({source:m[1],title:m[2],text:m[3]}));
const isReading=(system:string)=>system.includes('Give a verdict on every scene');
const reading=(prompt:string)=>({scenes:labelled(prompt).map(({source,text})=>{
 const quotes=quoted.filter(([,q])=>text.includes(q)).map(([,q])=>q);
 return {source,affected:!!quotes.length,why:quotes.length?'It shows a member of the Tidefolk asleep.':'Only a cat sleeps here.',quotes};
})});
const target=(prompt:string)=>prompt.slice(prompt.lastIndexOf('<scene>')+7,prompt.lastIndexOf('</scene>')).trim();
const revised=(q:string)=>q.replace('slept until the bell rang','stood in the brine until the bell rang')+' His eyes stayed open.';
const editing=(prompt:string)=>({edits:quoted.filter(([,q])=>target(prompt).includes(q)).map(([,find])=>({find,replace:revised(find),kind:'fact',why:'Tidefolk do not sleep.'}))});
const cooperative:Reply=(prompt,system)=>isReading(system)?reading(prompt):editing(prompt);
beforeEach(()=>{if(!db.memory)throw Error('Test database must be in memory');sent.length=0;resetPrompts()});
afterEach(()=>vi.unstubAllGlobals());

it('DT-31 • finds seven affected scenes, excludes an unrelated eighth and shows one sample',async()=>{
 const {scenes,start,book}=await salt(),before=book();
 savePrompt('flow.draft','Custom drafting voice.');
 model(cooperative);
 const p=await start();
 expect(p.status,p.error).toBe('ready');
 expect(p.phase).toBe('scope');
 // Every written scene was sent, including those that never name the group.
 const material=sent.filter(s=>isReading(s.system)).map(s=>s.prompt).join('\n');
 for(const [,text] of story)expect(material).toContain(text);
 // The reader knows who the change concerns, so an unnamed habit can be recognized.
 expect(material).toContain('Nerin → member_of → Tidefolk');
 expect(p.matches.map((m:any)=>m.title)).toEqual(quoted.map(([t])=>t));
 for(const [i,m] of p.matches.entries()){
  expect(m).toMatchObject({scene:scenes[m.title],passages:[{quote:quoted[i][1],current:true}]});
  expect(m.passages[0].why).toBeTruthy();
 }
 expect(p.excluded).toMatchObject([{scene:scenes['The orchard'],title:'The orchard',why:'Only a cat sleeps here.'}]);
 // One passage is demonstrated. No other scene is drafted before the author chooses.
 expect(p.sample).toMatchObject({scene:scenes['Low water'],find:quoted[0][1],replace:revised(quoted[0][1])});
 const drafts=sent.filter(s=>!isReading(s.system));
 expect(drafts).toHaveLength(1);
 expect(drafts[0].system).toContain('Custom drafting voice.');
 expect(book()).toBe(before);
});

it('DT-31 • sets aside a match without a real quotation and insists on a verdict for every scene',async()=>{
 const {start}=await salt();
 let skipped=false;
 model((prompt,system)=>{
  if(!isReading(system))return editing(prompt);
  const r=reading(prompt);
  if(!skipped){skipped=true;return {scenes:r.scenes.slice(1)}}
  r.scenes.at(-1)!.affected=true;r.scenes.at(-1)!.quotes=['Nerin slept among the pears.'];
  return r;
 });
 const p=await start();
 expect(p.status,p.error).toBe('ready');
 expect(p.matches).toHaveLength(7);
 expect(p.unverified).toMatchObject([{title:'The orchard'}]);
 expect(p.excluded).toEqual([]);
});

it('DT-31 • reads long books in parts, resumes after a failure and keeps finished reading',async()=>{
 const {start,write,act,finish,get}=await salt();
 await write('The orchard','Weather over the pears. '.repeat(500));
 await provider(1500);
 let offline=true;
 model((prompt,system)=>{
  if(offline&&sent.length===3)throw Error('offline');
  return cooperative(prompt,system);
 });
 let p=await start();
 expect(p.status).toBe('failed');
 expect(p.done).toBe(2);
 const done=p.done,count=sent.length;
 offline=false;
 await provider(4000);
 expect((await act('resume')).status).toBe(200);
 db.prepare("UPDATE theatre_passes SET status='running' WHERE id=?").run(p.id);
 recoverPasses();
 p=await finish();
 expect(p.status,p.error).toBe('ready');
 expect(p.matches).toHaveLength(7);
 expect(p.excluded.map((e:any)=>e.title)).toEqual(['The orchard']);
 expect(sent.slice(count).filter(s=>isReading(s.system))).toHaveLength(p.total-done);
 expect((await get()).total).toBeGreaterThan(3);
});

it('DT-31 • lets the author try the sample elsewhere, reports later edits and keeps nothing after closing',async()=>{
 const {id,post,start,write,act,finish,get,scenes,tidefolk}=await salt();
 expect((await post({action:'start',change:'  ',card:tidefolk.id})).status).toBe(400);
 expect((await post({action:'start',change,card:'missing'})).status).toBe(404);
 model(cooperative);
 let p=await start();
 expect((await post({action:'start',change})).status).toBe(409);
 expect((await act('sample',{scene:scenes['The orchard']})).status).toBe(409);
 expect((await act('sample',{scene:scenes['The witness'],note:'Keep it dry.'})).status).toBe(200);
 p=await finish();
 expect(p.sample.scene).toBe(scenes['The witness']);
 expect(sent.at(-1)!.prompt).toContain('Keep it dry.');
 await write('Low water','The clock read four.');
 expect((await get()).matches[0].passages[0].current).toBe(false);
 expect((await act('close')).body.pass).toBeNull();
 expect(db.prepare('SELECT state,book FROM theatre_passes WHERE novel_id=?').get(id)).toEqual({state:'{}',book:''});
});

it('DT-31 • keeps the author’s narrowed scope without drafting anything',async()=>{
 const {start,act,get,scenes}=await salt();
 model(cooperative);
 const p=await start(),all=p.matches.map((m:any)=>m.scene),count=sent.length;
 expect(p.selected).toEqual(all);
 expect((await act('narrow',{scenes:[]})).status).toBe(400);
 expect((await act('narrow',{scenes:[scenes['The orchard']]})).status).toBe(409);
 // Sent out of order. The pass keeps reading order.
 expect((await act('narrow',{scenes:[all[5],all[0]]})).status).toBe(200);
 expect((await get()).selected).toEqual([all[0],all[5]]);
 expect(sent).toHaveLength(count);
});

/** Start a pass, narrow it and prepare the chosen scenes. */
async function prepared(book:Awaited<ReturnType<typeof salt>>,titles:string[],extra:object={}){
 await book.start();
 await book.act('narrow',{scenes:titles.map(t=>book.scenes[t])});
 const r=await book.act('approve',extra);
 expect(r.status,JSON.stringify(r.body)).toBe(200);
 return book.finish();
}
const scene=(p:any,title:string)=>p.scenes.find((s:any)=>s.title===title);
const every=(p:any)=>p.scenes.flatMap((s:any)=>s.edits.map((e:any)=>e.ref));
const drafts=()=>sent.filter(s=>!isReading(s.system)).map(s=>target(s.prompt));

it('DT-32 • prepares only the selected scenes and saves nothing until passages are accepted',async()=>{
 const s=await salt(),before=s.book();
 savePrompt('flow.draft','Custom drafting voice.');
 model(cooperative);
 let p=await prepared(s,['Low water','Salt stairs','Second bell']);
 expect(p).toMatchObject({status:'ready',phase:'review'});
 expect(p.scenes.map((x:any)=>[x.title,x.status,x.edits.length])).toEqual([['Low water','ready',1],['Salt stairs','ready',1],['Second bell','ready',1]]);
 // One sample, then one request for each selected scene.
 expect(drafts()).toEqual([story[0][1],story[0][1],story[2][1],story[5][1]]);
 expect(sent.at(-1)!.system).toContain('Custom drafting voice.');
 // The approved sample guides the other scenes.
 expect(sent.at(-1)!.prompt).toContain(revised(quoted[0][1]));
 expect(s.book()).toBe(before);
 const [a,b,c]=every(p);
 // Every passage needs a decision. Silence is not approval.
 expect((await s.act('save',{confirmed:true})).status).toBe(409);
 await s.act('decide',{edits:[a,b],decision:'accepted'});
 expect((await s.act('revise',{edit:b,text:'Nerin asked for a bucket of brine.'})).status).toBe(200);
 await s.act('decide',{edits:[c],decision:'excluded'});
 expect(s.book()).toBe(before);
 expect((await s.act('save')).status).toBe(400);
 const saved=await s.act('save',{confirmed:true});
 expect(saved.status,JSON.stringify(saved.body)).toBe(200);
 p=saved.body.pass;
 expect(p.status).toBe('saved');
 expect((await s.read('Low water')).text).toBe(revised(quoted[0][1])+' The clock read four.');
 expect((await s.read('Salt stairs')).text).toBe('Nerin asked for a bucket of brine. The stairs were wet.');
 expect((await s.read('Second bell')).text).toBe(story[5][1]);
 // The previous prose stays in the scene’s history, even right after another save.
 expect(db.prepare("SELECT count(*) FROM versions WHERE card_id=? AND source='suggestion'").pluck().get(s.scenes['Low water'])).toBe(1);
 expect(db.prepare("SELECT count(*) FROM versions WHERE card_id=? AND source='suggestion'").pluck().get(s.scenes['Second bell'])).toBe(0);
});

it('DT-32 • checks protected text and dialogue in code',async()=>{
 const s=await salt();
 model((prompt,system)=>{
  if(isReading(system))return reading(prompt);
  if(target(prompt)===story[1][1])return {edits:[
   {find:'Petra found him curled in the nets, eyes shut.',replace:'Petra found him upright in the nets, eyes open.',kind:'fact',why:'He does not sleep.'},
   {find:'“Leave the lamp,” she said.',replace:'“Take the lamp,” she said.',kind:'style',why:'Sharper.'}]};
  if(target(prompt)===story[0][1]&&!prompt.includes('Return a single edit'))return {edits:[{find:story[0][1],replace:'Nerin stood in the brine. The clock read five.',kind:'fact',why:'One edit across a protected line.'},...editing(prompt).edits]};
  if(target(prompt)===story[6][1])return {edits:[{find:quoted[6][1],replace:'“I saw nothing. I was asleep,” said Nerin, still dripping.',kind:'style',why:''}]};
  return editing(prompt);
 });
 await s.start();
 await s.act('narrow',{scenes:[s.scenes['Low water'],s.scenes['The net loft'],s.scenes['The witness']]});
 // A line that is not in the selected scenes protects nothing, so the author hears about it.
 const typo=await s.act('approve',{protect:'The clock read nine.'});
 expect(typo.status).toBe(400);
 expect(typo.body.error).toContain('The clock read nine.');
 expect((await s.act('approve',{protect:'The clock read four.',keepDialogue:true})).status).toBe(200);
 const p=await s.finish();
 expect(sent.at(-1)!.prompt).toContain('The clock read four.');
 // An edit that would break the protected line or the dialogue is shown apart and cannot be accepted.
 expect(scene(p,'Low water')).toMatchObject({edits:[{find:quoted[0][1]}],blocked:[{reason:'Changes protected text'}]});
 expect(scene(p,'The net loft')).toMatchObject({edits:[{kind:'fact'}],blocked:[{reason:'Changes protected text'}]});
 // The author’s own wording gets the same check.
 const quote=scene(p,'The witness').edits[0].ref;
 expect((await s.act('revise',{edit:quote,text:'  '})).status).toBe(400);
 expect((await s.act('revise',{edit:quote,text:'Nerin said nothing.'})).status).toBe(409);
 expect(scene(await s.get(),'The witness').edits[0].decision).toBe('pending');
});

it('DT-32 • keeps style edits apart from factual corrections',async()=>{
 const s=await salt();
 model((prompt,system)=>{
  if(isReading(system))return reading(prompt);
  if(target(prompt)!==story[0][1])return editing(prompt);
  return {edits:[
   {find:'Nerin slept until the bell rang.',replace:'Nerin slept on till the bell.',kind:'style',why:'Plainer.'},
   {find:'The clock read four.',replace:'The clock read five.',kind:'style',why:'Smoother.'}]};
 });
 const p=await prepared(s,['Low water','Second bell']);
 // A change of number is a correction, whatever the model calls it.
 expect(scene(p,'Low water').edits).toMatchObject([{kind:'style',relabeled:false},{kind:'fact',relabeled:true}]);
 expect(scene(p,'Second bell').edits).toMatchObject([{kind:'fact',relabeled:false}]);
});

it('DT-32 • sets aside replacements it cannot place in the scene',async()=>{
 const s=await salt();
 model((prompt,system)=>{
  if(isReading(system))return reading(prompt);
  if(target(prompt)!==story[2][1])return editing(prompt);
  return {edits:[
   {find:'Nerin yawned and asked for a blanket.',replace:'Nerin asked for brine.',kind:'fact',why:''},
   {find:'asked for a blanket. The stairs were wet.',replace:'asked for brine. The stairs were wet.',kind:'fact',why:''},
   {find:'Nerin snored.',replace:'Nerin stood.',kind:'fact',why:''},
   {find:'e',replace:'E',kind:'style',why:''}]};
 });
 const p=await prepared(s,['Salt stairs']);
 expect(scene(p,'Salt stairs').edits).toHaveLength(1);
 expect(scene(p,'Salt stairs').blocked.map((b:any)=>b.reason)).toEqual(['Overlaps another passage','Not found in the scene','Appears more than once in the scene']);
});

it('DT-32 • refuses cut-off output and retries one failed scene without repeating the others',async()=>{
 const s=await salt();
 let cut=true;
 model((prompt,system)=>{
  if(isReading(system))return reading(prompt);
  // Complete JSON, but the provider reports that it hit its limit.
  if(cut&&target(prompt)===story[2][1])return {cut:JSON.stringify(editing(prompt))};
  return editing(prompt);
 });
 let p=await prepared(s,['Low water','Salt stairs','Second bell']);
 expect(p.status).toBe('ready');
 expect(p.scenes.map((x:any)=>x.status)).toEqual(['ready','failed','ready']);
 expect(scene(p,'Salt stairs')).toMatchObject({edits:[],error:expect.stringContaining('output limit')});
 const [a,c]=every(p);
 await s.act('decide',{edits:[a],decision:'accepted'});
 await s.act('decide',{edits:[c],decision:'excluded'});
 // An unfinished scene is not skipped silently.
 expect((await s.act('save',{confirmed:true})).status).toBe(409);
 const count=sent.length;
 cut=false;
 expect((await s.act('retry',{scene:s.scenes['Salt stairs']})).status).toBe(200);
 p=await s.finish();
 expect(sent.slice(count).map(x=>target(x.prompt))).toEqual([story[2][1]]);
 expect(p.scenes.map((x:any)=>x.edits.map((e:any)=>e.decision))).toEqual([['accepted'],['pending'],['excluded']]);
 // Or the author leaves the scene out.
 expect((await s.act('leave',{scene:s.scenes['Salt stairs']})).status).toBe(200);
 expect((await s.act('save',{confirmed:true})).status).toBe(200);
 expect((await s.read('Salt stairs')).text).toBe(story[2][1]);
});

it('DT-32 • writes every accepted scene or none of them',async()=>{
 const s=await salt();
 model(cooperative);
 const p=await prepared(s,['Low water','Second bell']);
 await s.act('decide',{edits:every(p),decision:'accepted'});
 db.exec(`CREATE TEMP TRIGGER fail_second BEFORE UPDATE ON scene_prose WHEN OLD.scene_id='${s.scenes['Second bell']}' BEGIN SELECT RAISE(ABORT,'disk full'); END`);
 const before=s.book();
 try{expect((await s.act('save',{confirmed:true})).status).toBeGreaterThanOrEqual(400)}finally{db.exec('DROP TRIGGER fail_second')}
 expect(s.book()).toBe(before);
 expect((await s.get()).status).toBe('ready');
 expect((await s.act('save',{confirmed:true})).status).toBe(200);
});

const isChecking=(system:string)=>system.includes('Recheck the revised sequence');
const refAt=(prompt:string,words:string)=>'B'+prompt.slice(0,prompt.indexOf(words,prompt.indexOf('\n[B'))).match(/\[B(\d+) ·/g)!.at(-1)!.match(/\d+/)![0];
const edited=(prompt:string,title:string)=>JSON.parse(prompt.match(/^Revised passages: (.+)$/m)![1]).find((e:any)=>e.scene===title).ref;
const checking=(prompt:string)=>({issues:[
 ...(prompt.includes('They sleep at slack tide')?[{edit:edited(prompt,'Low water'),source:refAt(prompt,'They sleep at slack tide'),quote:'They sleep at slack tide',text:'The group card still says they sleep.',why:'The revised scene shows him awake.',assumptions:[]}]:[]),
 ...(prompt.includes('I was asleep')?[{edit:edited(prompt,'Low water'),source:refAt(prompt,'I was asleep'),quote:'I was asleep',text:'Nerin may be lying.',why:'He now never sleeps.',assumptions:['Nerin means that night']}]:[]),
 ...(prompt.includes('Low water')?[{edit:edited(prompt,'Low water'),source:refAt(prompt,'Low water'),quote:'the bell never rang',text:'Invented.',why:'No such line.',assumptions:[]}]:[])]});
const thorough:Reply=(prompt,system)=>isChecking(system)?checking(prompt):cooperative(prompt,system);

it('DT-33 • rechecks the revised sequence against the whole book before anything is saved',async()=>{
 const s=await salt();
 savePrompt('flow.check','Custom continuity voice.');
 model(thorough);
 let p=await prepared(s,['Low water','Second bell']);
 const [a,b]=every(p);
 expect((await s.act('check')).status).toBe(409);
 await s.act('decide',{edits:[a],decision:'accepted'});
 await s.act('decide',{edits:[b],decision:'excluded'});
 const before=s.book(),count=sent.length;
 expect((await s.act('check')).status).toBe(200);
 p=await s.finish();
 expect(p,p.error).toMatchObject({status:'ready',phase:'review'});
 const read=sent.slice(count).map(x=>x.prompt).join('\n');
 // Accepted wording replaces the saved wording. A passage left out keeps its original, and unaffected scenes are read too.
 for(const words of [revised(quoted[0][1])+' The clock read four.',story[5][1],story[7][1]])expect(read).toContain(words);
 expect(sent.at(-1)!.system).toContain('Custom continuity voice.');
 expect(p.check).toMatchObject({current:true,finished:true,unverified:['Invented.']});
 expect(p.check.issues).toMatchObject([
  {edit:a,title:'Tidefolk',form:'group card',quote:'They sleep at slack tide',inferred:false},
  {edit:a,title:'The witness',scene:s.scenes['The witness'],inferred:true,assumptions:['Nerin means that night']}]);
 expect(s.book()).toBe(before);
 // A later decision or a later Studio edit anywhere makes the check out of date.
 await s.act('decide',{edits:[b],decision:'accepted'});
 expect((await s.get()).check.current).toBe(false);
 await s.act('decide',{edits:[b],decision:'excluded'});
 expect((await s.get()).check.current).toBe(true);
 await s.write('The orchard','Petra’s cat slept among the plums.');
 expect((await s.get()).check.current).toBe(false);
});

it('DT-33 • keeps the reviewed passages when a recheck fails',async()=>{
 const s=await salt();
 model((prompt,system)=>{if(isChecking(system))throw Error('offline');return cooperative(prompt,system)});
 let p=await prepared(s,['Low water']);
 await s.act('decide',{edits:every(p),decision:'accepted'});
 await s.act('check');
 p=await s.finish();
 expect(p).toMatchObject({status:'failed',phase:'checking'});
 expect((await s.act('back')).status).toBe(200);
 p=await s.get();
 expect(p).toMatchObject({status:'ready',phase:'review'});
 expect(p.check).toBeUndefined();
 expect(p.scenes[0].edits[0].decision).toBe('accepted');
 expect((await s.act('save',{confirmed:true})).status).toBe(200);
});

it('DT-33 • never overwrites a scene edited in Studio and asks for a fresh review of it',async()=>{
 const s=await salt();
 let during=true;
 model((prompt,system)=>{
  // The author edits this scene in Studio while its revision is being written.
  if(during&&!isReading(system)&&target(prompt)===story[5][1]){during=false;
   db.prepare('UPDATE scene_prose SET text=?,rev=rev+1 WHERE scene_id=?').run(story[5][1]+' Rain fell.',s.scenes['Second bell'])}
  return thorough(prompt,system);
 });
 let p=await prepared(s,['Low water','Salt stairs','Second bell']);
 expect(p.scenes.map((x:any)=>x.changed)).toEqual([false,false,true]);
 await s.act('decide',{edits:every(p),decision:'accepted'});
 await s.write('Low water','A new opening. '+story[0][1]);
 expect((await s.get()).scenes.map((x:any)=>x.changed)).toEqual([true,false,true]);
 const before=s.book();
 const refused=await s.act('save',{confirmed:true});
 expect(refused.status).toBe(409);
 expect(refused.body.error).toMatch(/Low water, Second bell/);
 expect((await s.act('check')).status).toBe(409);
 expect(s.book()).toBe(before);
 const count=sent.length;
 for(const title of ['Low water','Second bell']){
  expect((await s.act('retry',{scene:s.scenes[title]})).status).toBe(200);
  p=await s.finish();
 }
 expect(sent.slice(count).map(x=>target(x.prompt))).toEqual(['A new opening. '+story[0][1],story[5][1]+' Rain fell.']);
 // Fresh text needs a fresh decision. The untouched scene keeps its own.
 expect(p.scenes.map((x:any)=>[x.changed,x.edits[0].decision])).toEqual([[false,'pending'],[false,'accepted'],[false,'pending']]);
 await s.act('decide',{edits:every(p),decision:'accepted'});
 expect((await s.act('save',{confirmed:true})).status).toBe(200);
 expect((await s.read('Low water')).text).toBe('A new opening. '+revised(quoted[0][1])+' The clock read four.');
 expect((await s.read('Second bell')).text).toBe(revised(quoted[5][1])+' Rain fell.');
});

it('DT-33 • restores the accepted batch as one action and keeps later work',async()=>{
 const s=await salt();
 model(cooperative);
 let p=await prepared(s,['Low water','Salt stairs','Second bell','The witness']);
 await s.act('decide',{edits:every(p),decision:'accepted'});
 expect((await s.act('restore',{confirmed:true})).status).toBe(409);
 await s.act('save',{confirmed:true});
 // Later work in a revised scene, in another scene and on a card.
 await s.write('Low water','A new opening. '+(await s.read('Low water')).text+' A gull landed.');
 await s.write('The orchard','Plums now.');
 const card=(await json('GET','cards/'+s.tidefolk.id)).body.card;
 await json('PATCH','cards/'+card.id,{body:'They never sleep.',baseRev:card.rev});
 await json('DELETE','cards/'+s.scenes['The witness']);
 p=await s.get();
 expect(p.scenes.map((x:any)=>x.missing)).toEqual([false,false,false,true]);
 expect((await s.act('restore')).status).toBe(400);
 const restored=await s.act('restore',{confirmed:true});
 expect(restored.status,JSON.stringify(restored.body)).toBe(200);
 expect(restored.body.pass.status).toBe('restored');
 expect((await s.read('Low water')).text).toBe('A new opening. '+story[0][1]+' A gull landed.');
 expect((await s.read('Salt stairs')).text).toBe(story[2][1]);
 expect((await s.read('Second bell')).text).toBe(story[5][1]);
 expect((await s.read('The orchard')).text).toBe('Plums now.');
 expect((await json('GET','cards/'+card.id)).body.card.body).toBe('They never sleep.');
 expect((await s.act('restore',{confirmed:true})).status).toBe(409);
});

it('DT-33 • stops a restore that would undo a later rewrite unless the author keeps it',async()=>{
 const s=await salt();
 model(cooperative);
 let p=await prepared(s,['Low water','Second bell']);
 const [a]=every(p);
 await s.act('decide',{edits:every(p),decision:'accepted'});
 await s.act('save',{confirmed:true});
 await s.write('Low water','Nerin counted the tide until dawn. The clock read four.');
 p=await s.get();
 expect(p.scenes.map((x:any)=>x.edits[0].rewritten)).toEqual([true,false]);
 const before=s.book(),refused=await s.act('restore',{confirmed:true});
 expect(refused.status).toBe(409);
 expect(refused.body.error).toContain('Low water');
 expect(s.book()).toBe(before);
 expect((await s.act('restore',{confirmed:true,keep:[a]})).status).toBe(200);
 expect((await s.read('Low water')).text).toBe('Nerin counted the tide until dawn. The clock read four.');
 expect((await s.read('Second bell')).text).toBe(story[5][1]);
});
