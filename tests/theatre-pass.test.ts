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
