import {afterEach,beforeEach,expect,it,vi} from 'vitest';
const db=(await import('../src/lib/server/db')).default;
const routes=await import('../src/routes/api/[...path]/+server');
const {savePrompt,resetPrompts}=await import('../src/lib/server/ai/prompts');
const {runComparison,recoverComparisons}=await import('../src/lib/server/ai/theatre-compare').catch(()=>({runComparison:async(_:string)=>{},recoverComparisons:()=>{}}));

const sent:{system:string;prompt:string;ask:any}[]=[];
async function json(method:string,path:string,body?:unknown){
 const url=new URL('http://localhost/api/'+path);
 const request=new Request(url,{method,...(body===undefined?{}:{body:JSON.stringify(body),headers:{'content-type':'application/json'}})});
 const r=await (routes as any)[method]({request,url,params:{path:url.pathname.slice(5)}}) as Response;
 return {status:r.status,body:await r.json()};
}
type Reply=(ask:any,system:string)=>unknown;
/** Answer from the material received. A string is sent as written, such as a reply cut off early. */
function model(reply:Reply){
 vi.stubGlobal('fetch',vi.fn(async(_:string,init:RequestInit)=>{
  const [system,user]=JSON.parse(init.body as string).messages.map((m:any)=>m.content);
  const ask=JSON.parse(user.split('\nMATERIAL\n').at(-1).split('\nReturn complete')[0]);
  sent.push({system,prompt:user,ask});
  const content=reply(ask,system);
  return new Response('data: '+JSON.stringify({choices:[{delta:{content:typeof content==='string'?content:JSON.stringify(content)}}]})+'\n\ndata: [DONE]\n\n');
 }));
}
const provider=(budget=20000)=>json('PUT','settings',{provider:'openai',apiKey:'fictional',modelWrite:'writer',modelStruct:'struct',budget});
const saved='Petra climbed the tower. “The clock is seven minutes fast,” said Ivo.\n\nShe found salt in the gears. “Who was here?” she asked.\n\n“Nobody I saw,” he told her. She pocketed the brass key.';
const draft='Petra climbed the tower in the rain. “Nobody came past me,” Ivo told her.\n\nShe wiped the dial. “Who was here?” she asked, though she knew the harbourmaster had stopped the clock.\n\nShe went down again.';
async function salt(beats=['Petra climbs the tower.','She finds salt in the gears.','Sten rings the bell.']){
 await provider();
 const {id}=(await json('POST','novels',{title:'The Salt Clock'})).body.novel,base='novels/'+id;
 const card=async(type:string,title:string,body:string,parentId?:string)=>(await json('POST',base+'/cards',{type,title,body,parentId})).body.card;
 const petra=await card('character','Petra','Petra does not know who stopped the clock.');
 const chapter=await card('chapter','The tide','');
 const scene=await card('scene','Night watch',beats.length?'Petra inspects the clock.':'',chapter.id);
 for(const [i,b] of beats.entries())await card('beat','Beat '+(i+1),b,scene.id);
 await json('POST','links',{fromId:scene.id,toId:petra.id,label:'present'});
 const write=async(id:string,text:string)=>json('PUT',`cards/${id}/prose`,{text,baseRev:(await json('GET',`cards/${id}/prose`)).body.rev});
 await write(scene.id,saved);
 const rev=async()=>(await json('GET',`cards/${scene.id}/prose`)).body.rev;
 const read=async()=>(await json('GET',`${base}/compare?scene=${scene.id}`)).body.comparison;
 const post=(body:object)=>json('POST',base+'/compare',{branch:'main',...body});
 const start=async(extra:object={})=>post({action:'start',scene:scene.id,rev:await rev(),draft,...extra});
 const finish=async()=>{for(let i=0;i<12;i++){const c=await read();if(c.status!=='queued')return c;await runComparison(c.id)}throw Error('Did not finish')};
 return {id,base,card,chapter,scene,petra,write,read,post,start,finish};
}
const ref=(list:any[],words:string,key='text')=>list.find(x=>x[key].includes(words)).ref;
/** A cooperative reader that finds each item by the words the versions actually contain. */
const compared:Reply=ask=>{
 const has=(where:string,words:string)=>ask[where].includes(words)?words:null;
 const words:[string,string,string][]=[['climbs the tower','Petra climbed the tower','Petra climbed the tower'],['salt in the gears','She found salt in the gears','She found salt in the gears'],['rings the bell','the bell rang','the bell rang'],['pocketed','She pocketed the brass key','She pocketed the brass key']];
 const conflict=has('revised','she knew the harbourmaster had stopped the clock');
 return {
  checklist:ask.checklist.map((c:any)=>{const w=words.find(([k])=>c.text.includes(k))!;return {ref:c.ref,saved:has('saved',w[1]),revised:has('revised',w[2])}}),
  dialogue:ask.missingLines.filter((l:any)=>l.line.includes('Nobody I saw')).map((l:any)=>({ref:l.ref,now:'Nobody came past me'})),
  events:has('revised','brass key')?[]:[{text:'Petra pocketed the key.',quote:'She pocketed the brass key'},{text:'Petra lit a lamp.',quote:'She lit a lamp'}],
  knowledge:[...(conflict?[{who:'Petra',text:'Petra knows who stopped the clock too early.',quote:conflict,against:'does not know who stopped the clock'}]:[]),
   {who:'Ivo',text:'Ivo knows about the letter.',quote:'the letter from Orrin',against:'does not know who stopped the clock'}],
  settled:[]};
};
beforeEach(()=>{if(!db.memory)throw Error('Test database must be in memory');sent.length=0;resetPrompts()});
afterEach(()=>vi.unstubAllGlobals());

it('DT-29 • finds lost dialogue, missing beats and inconsistent knowledge with verified passages',async()=>{
 const {id,petra,start,finish}=await salt();
 savePrompt('flow.check','Custom continuity voice.');
 model(compared);
 const state=()=>JSON.stringify([db.prepare('SELECT * FROM cards WHERE novel_id=? ORDER BY id').all(id),db.prepare('SELECT * FROM scene_prose').all(),db.prepare('SELECT count(*) FROM suggestions').get()]);
 const before=state();
 const begun=await start();
 expect(begun.status,JSON.stringify(begun.body)).toBe(200);
 // Exact wording is compared in code, before any model request.
 expect(begun.body.comparison.report.dialogue.map((d:any)=>d.line)).toEqual(['“The clock is seven minutes fast,”','“Nobody I saw,”']);
 expect(sent).toEqual([]);
 const c=await finish();
 expect(c.status,c.error).toBe('ready');
 expect(sent[0].system).toContain('Custom continuity voice.');
 expect(sent[0].prompt).toContain('Petra does not know who stopped the clock.');
 expect(c.report.dialogue).toMatchObject([{status:'lost'},{status:'reworded',now:'Nobody came past me'}]);
 const beat=(words:string)=>c.report.beats.find((b:any)=>b.text.includes(words));
 expect(beat('climbs')).toMatchObject({kind:'beat',status:'kept'});
 expect(beat('salt')).toMatchObject({kind:'beat',status:'lost',saved:'She found salt in the gears'});
 // Something neither version contains was not lost by the revision.
 expect(beat('bell')).toMatchObject({kind:'beat',status:'neither'});
 expect(beat('pocketed')).toMatchObject({kind:'event',status:'lost'});
 expect(c.report.knowledge).toMatchObject([{who:'Petra',existing:false,against:{card:petra.id,title:'Petra',form:'character card'}}]);
 expect(c.report.unverified).toEqual(['Petra lit a lamp.','Ivo knows about the letter.']);
 expect(c.report.gaps).toEqual([]);
 expect(state()).toBe(before);
});

it('DT-29 • does not report a passage as lost when the revised draft still contains it',async()=>{
 const {start,finish}=await salt(['Petra climbs the tower.']);
 model(ask=>({...(compared(ask,'') as object),checklist:ask.checklist.map((c:any)=>({ref:c.ref,saved:'Petra climbed the tower',revised:null})),
  events:[{text:'Petra asks who was there.',quote:'“Who was here?” she asked'}]}));
 await start();
 const {report}=await finish();
 expect(report.beats.map((b:any)=>[b.kind,b.status])).toEqual([['beat','kept']]);
});

it('DT-29 • keeps an unsupported claim about a beat apart from a missing beat',async()=>{
 const {start,finish}=await salt(['Petra climbs the tower.','She finds salt in the gears.']);
 model(ask=>({...(compared(ask,'') as object),checklist:[{ref:ask.checklist[0].ref,saved:'Petra flew up',revised:'Petra flew up'}]}));
 await start();
 const {report}=await finish();
 expect(report.beats.filter((b:any)=>b.kind==='beat').map((b:any)=>b.status)).toEqual(['unverified','unverified']);
});

it('DT-29 • reports an incomplete draft instead of calling its unwritten beats missing',async()=>{
 const {start,finish,post}=await salt();
 model(compared);
 await start({draft:'Petra climbed the tower in the rain.',completed:1});
 const c=await finish();
 expect(c.report.beats.map((b:any)=>b.status)).toEqual(['kept','undrafted','undrafted']);
 expect(c.report.dialogue).toEqual([]);
 expect(c.report.gaps.join()).toMatch(/1 of 3 beats.*3 saved lines of dialogue/s);
 expect(sent[0].ask.checklist).toHaveLength(1);
 expect((await post({action:'repair',id:c.id,rev:c.rev,refs:[c.report.beats[1].ref]})).status).toBe(409);
});

it('DT-29 • names a missing plan, missing summary, empty scene and early ending as gaps',async()=>{
 const {start,finish,card,chapter,base,write,scene}=await salt([]);
 model(ask=>({...(compared(ask,'') as object),knowledge:[]}));
 await start({draft:draft+' She turned toward the'});
 let {report}=await finish();
 expect(report.gaps.join('\n')).toMatch(/no plan or beats/);
 expect(report.gaps.join('\n')).toMatch(/revised draft may stop mid-sentence/);
 // A distant earlier scene with prose but no summary leaves a hole in what characters know.
 const first=await card('chapter','Before',''),early=await card('scene','The letter','',first.id);
 await card('chapter','Between','');
 await write(early.id,'Ivo burned the letter.');
 for(const [i,title] of ['Before','Between','The tide'].entries())db.prepare('UPDATE cards SET position=? WHERE title=? AND novel_id=?').run(i,title,base.split('/')[1]);
 expect(chapter.id).toBeTruthy();
 await start();
 ({report}=await finish());
 expect(report.gaps.join('\n')).toContain('Missing continuity summary for “The letter”');
 await write(scene.id,'');
 await start();
 ({report}=await finish());
 expect(report.gaps.join('\n')).toMatch(/no saved prose/i);
});

it('DT-29 • keeps the exact comparison when the Co-writer cannot finish, then resumes',async()=>{
 const {start,read,post,finish}=await salt();
 vi.stubGlobal('fetch',vi.fn().mockRejectedValue(new Error('offline')));
 await start();
 await runComparison((await read()).id);
 let c=await read();
 expect(c).toMatchObject({status:'failed'});
 expect(c.report.dialogue).toHaveLength(2);
 expect(c.report.checked).toBe(false);
 model(compared);
 expect((await post({action:'resume',id:c.id,rev:c.rev})).status).toBe(200);
 db.prepare("UPDATE theatre_comparisons SET status='running' WHERE id=?").run(c.id);
 recoverComparisons();
 c=await finish();
 expect(c.report.checked).toBe(true);
});

const fixes:[string,string][]=[
 ['Petra climbed the tower in the rain.','Petra climbed the tower in the rain. “The clock is seven minutes fast,” said Ivo.'],
 ['She wiped the dial.','She found salt in the gears and wiped the dial.'],
 [', though she knew the harbourmaster had stopped the clock.','.']];
const repairing=(edits:[string,string][],recheck:Reply=compared):Reply=>(ask,system)=>system.includes('Repair the revised draft')?{edits:edits.map(([find,replace])=>({find,replace}))}:recheck(ask,system);

it('DT-29 • checks a repair against both versions and leaves the scene for the author to save',async()=>{
 const {start,finish,post,scene}=await salt();
 savePrompt('flow.draft','Custom drafting voice.');
 model(repairing(fixes));
 await start();
 let c=await finish();
 const refs=[ref(c.report.dialogue,'seven minutes','line'),ref(c.report.beats,'salt'),c.report.knowledge[0].ref];
 expect((await post({action:'repair',id:c.id,rev:c.rev,refs:['D99']})).status).toBe(400);
 expect((await post({action:'repair',id:c.id,rev:c.rev,refs})).status).toBe(200);
 c=await finish();
 expect(c.status,c.error).toBe('ready');
 const asked=sent.find(s=>s.system.includes('Repair the revised draft'))!;
 expect(asked.system).toContain('Custom drafting voice.');
 expect(asked.ask.repair).toHaveLength(3);
 let expected=draft;for(const [a,b] of fixes)expected=expected.replace(a,b);
 expect(c.repair.text).toBe(expected);
 // The recheck reads the saved scene and the repaired draft, not the model’s account of its own work.
 expect(sent.at(-1)!.ask).toMatchObject({saved,revised:expected});
 expect(c.repair.outcomes).toEqual(refs.map(ref=>({ref,status:'resolved'})));
 expect(c.repair).toMatchObject({changedLines:[],added:{dialogue:[],beats:[],knowledge:[]},verified:true});
 expect((await json('GET',`cards/${scene.id}/prose`)).body.text).toBe(saved);
 expect(db.prepare('SELECT count(*) FROM suggestions').pluck().get()).toBe(0);
});

it('DT-29 • reports what a repair left undone and what it damaged',async()=>{
 const {start,finish,post}=await salt();
 model(repairing([['“Who was here?” she asked','“Anyone?” she asked'],['Petra climbed the tower in the rain.','Petra waited below.']]));
 await start();
 let c=await finish();
 const lost=ref(c.report.dialogue,'seven minutes','line'),conflict=c.report.knowledge[0].ref;
 await post({action:'repair',id:c.id,rev:c.rev,refs:[lost,conflict]});
 c=await finish();
 expect(c.repair.outcomes).toEqual([{ref:lost,status:'remaining'},{ref:conflict,status:'remaining'}]);
 expect(c.repair.changedLines).toEqual(['“Who was here?”']);
 expect(c.repair.added.beats.map((b:any)=>b.text)).toEqual(['Petra climbs the tower.']);
 expect(c.repair.added.dialogue.map((d:any)=>d.line)).toEqual(['“Who was here?”']);
 expect(c.repair.verified).toBe(false);
});

it('DT-29 • rejects a truncated or misplaced repair and keeps the comparison',async()=>{
 const {start,finish,post}=await salt();
 model(repairing([]));
 await start();
 let c=await finish();
 for(const reply of ['{"edits":[{"find":"She wiped the dial.","replace":"She found sa',{edits:[{find:'Words nobody wrote',replace:'More'}]}]){
  model((ask,system)=>system.includes('Repair the revised draft')?reply:compared(ask,system));
  await post({action:c.status==='failed'?'resume':'repair',id:c.id,rev:c.rev,...(c.status==='failed'?{}:{refs:[c.report.dialogue[0].ref]})});
  c=await finish();
  expect(c.status).toBe('failed');
  expect(c.repair?.text).toBeUndefined();
  expect(c.report.dialogue).toHaveLength(2);
 }
});

it('DT-29 • says when a repair could not be checked',async()=>{
 const {start,finish,post}=await salt();
 let down=false;
 model(repairing(fixes,(ask,system)=>{if(down)throw Error('offline');return compared(ask,system)}));
 await start();
 let c=await finish();
 await post({action:'repair',id:c.id,rev:c.rev,refs:[c.report.knowledge[0].ref]});
 down=true;
 c=await finish();
 expect(c.status).toBe('failed');
 expect(c.repair.text).toBeTruthy();
 expect(c.repair.verified).toBe(false);
 down=false;
 await post({action:'resume',id:c.id,rev:c.rev});
 expect((await finish()).repair.verified).toBe(true);
});

it('DT-29 • guards the compared version, the novel and the private copy',async()=>{
 const {start,finish,post,read,write,scene,petra}=await salt();
 model(compared);
 expect((await start({rev:99})).status).toBe(409);
 expect((await start({draft:saved})).status).toBe(400);
 expect((await start({scene:petra.id})).status).toBe(404);
 const other=(await json('POST','novels',{title:'Other'})).body.novel;
 expect((await json('GET',`novels/${other.id}/compare?scene=${scene.id}`)).status).toBe(404);
 await start();
 let c=await finish();
 await write(scene.id,saved+' The bell rang.');
 c=await read();
 expect(c.stale).toBe(true);
 expect((await post({action:'repair',id:c.id,rev:c.rev,refs:[c.report.dialogue[0].ref]})).status).toBe(409);
 // A new comparison replaces the old one, which keeps no copy of the manuscript.
 await start();
 expect(db.prepare('SELECT count(*) FROM theatre_comparisons WHERE scene_id=?').pluck().get(scene.id)).toBe(1);
 c=await read();
 expect((await post({action:'close',id:c.id,rev:c.rev})).body.comparison).toBeNull();
 expect(db.prepare('SELECT count(*) FROM theatre_comparisons WHERE scene_id=?').pluck().get(scene.id)).toBe(0);
});
