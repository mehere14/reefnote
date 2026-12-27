import {beforeEach,expect,it} from 'vitest';
const db=(await import('../src/lib/server/db')).default;
const routes=await import('../src/routes/api/[...path]/+server');
const ai=await import('../src/lib/server/ai/api');
const {wordSearch}=await import('../src/lib/server/desk/find');
let answers:Record<string,(content:string)=>unknown>,asked:{system:string;content:string}[],hold:Promise<void>|undefined;
const provider:any={async *stream(o:any){
 const content=o.messages[0].content;asked.push({system:o.system,content});
 for(const [key,answer] of Object.entries(answers))if(o.system.includes(key)){if(key!==planner)await hold;const out=await answer(content);if(out instanceof Error)throw out;yield typeof out==='string'?out:JSON.stringify(out);return}
 throw Error('Unexpected request: '+o.system.slice(0,80));
}};
const planner='You plan for a novelist',changer='asks for changes to the cards',finder='own book, using only';
async function json(method:string,path:string,body?:unknown){
 const url=new URL('http://localhost/api/'+path),request=new Request(url,{method,...(body===undefined?{}:{body:JSON.stringify(body),headers:{'content-type':'application/json'}})});
 const r:Response=await (routes as any)[method]({request,url,params:{path:url.pathname.slice(5)}});return {status:r.status,body:await r.json()};
}
/** An invented island book. */
async function book(){
 const id=(await json('POST','novels',{title:'The Lamp Tax'})).body.novel.id,root='novels/'+id;
 const add=async(type:string,title:string,body:string,more:object={})=>(await json('POST',root+'/cards',{type,title,body,...more})).body.card;
 const link=(fromId:string,toId:string,label:string)=>json('POST','links',{fromId,toId,label});
 const orla=await add('character','Orla Venn','## Want\nTo stop the lamp tax.\n\n## Fear\nThe harbour at night.'),wick=await add('group','Wick Street','Lamplighters who pay a tax on every flame.'),smoor=await add('rule','Smooring','Banked fires are not taxed.');
 const chapter=await add('chapter','One',''),scene=await add('scene','The first lamp','Orla lights a lamp without paying.',{parentId:chapter.id}),later=await add('scene','The count','',{parentId:chapter.id});
 await json('PUT','cards/'+scene.id+'/prose',{text:'Orla smoored the fire and counted the lamps on Wick Street.',baseRev:1});
 const state=async(at='night',s='')=>(await json('GET',root+'/plan?at='+at+'&scene='+s)).body,act=(body:object)=>json('POST',root+'/plan',body);
 const settled=async(at='night',s='')=>{for(let i=0;i<400;i++){const x=await state(at,s);if(!x.working)return x;await new Promise(r=>setTimeout(r,5))}throw Error('never finished')};
 const ask=(at:string,text:string,s='')=>act({action:'ask',at,scene:s,text});
 const quiet=async(place:string)=>{for(let i=0;i<400;i++){if(!(await json('GET',root+'/'+place)).body.working)return;await new Promise(r=>setTimeout(r,5))}throw Error('never finished')};
 const messages=(scope:string)=>(db.prepare('SELECT role,text FROM messages WHERE novel_id=? AND scope=? ORDER BY created_at,rowid').all(id,scope) as any[]);
 return {id,root,add,link,orla,wick,smoor,chapter,scene,later,state,act,settled,ask,quiet,messages};
}
const card=(id:string)=>db.prepare('SELECT * FROM cards WHERE id=?').get(id) as any;
const step=(tool:string,more:object={})=>({tool,ask:'',scene:null,scenes:[],cards:[],words:[],...more});
const plan=(steps:object[],more:object={})=>{answers[planner]=()=>({steps,sure:true,why:'',brief:{topic:'The tax',decided:['Banked fires are not taxed.'],open:['Who counts the lamps?'],cards:['Smooring']},...more})};
const change=(...changes:object[])=>{plan([step('any.cards')]);answers[changer]=()=>({changes})};
/** Everything the book holds, so an Undo can be held to it. Revision numbers, dates and history grow, as they should. */
const whole=(novel:string)=>JSON.stringify([
 db.prepare('SELECT id,type,title,aliases,body,fields,parent_id FROM cards WHERE novel_id=? ORDER BY id').all(novel),db.prepare('SELECT from_id,to_id,label FROM links WHERE novel_id=? ORDER BY from_id,to_id,label').all(novel),
 db.prepare('SELECT id,card_id FROM lanes WHERE novel_id=? ORDER BY id').all(novel),db.prepare('SELECT card_id,kind,text FROM fts WHERE novel_id=? ORDER BY card_id,kind').all(novel),
 db.prepare('SELECT scope,archived_at IS NULL live FROM chats WHERE novel_id=? AND length(scope)>20 ORDER BY scope').all(novel)]);
beforeEach(()=>{
 if(!db.memory)throw Error('Test database must be in memory');
 asked=[];hold=undefined;ai.setProviderFactory(()=>provider);
 db.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES('ai',?)").run(JSON.stringify({provider:'openai',modelWrite:'writer',modelStruct:'light'}));
 answers={'exactly three short ideas':()=>({ideas:['One','Two','Three'].map(t=>({title:t,idea:t+' idea.'}))}),'thinking out loud. Decide':()=>({kind:'ideas',subject:''}),
  [finder]:()=>({answer:'It is in the rule Smooring and in one scene.',sources:[{card:'x',quote:'Banked fires are not taxed'},{card:'y',quote:'smoored the fire and counted'},{card:'z',quote:'words that are nowhere'}]})};
});

it('finds every place a word is written, by code',async()=>{
 const b=await book(),[found]=wordSearch(b.id,['smoor']);
 expect(found.found_in.map(f=>[f.title,f.where]).sort()).toEqual([['Smooring','card'],['The first lamp','scene text']]);
 expect(wordSearch(b.id,['oring'])[0].places).toBe(0);
});
it('answers where they are, with only the quotes that are really there',async()=>{
 const b=await book(),before=whole(b.id);plan([step('any.find',{ask:'Is smooring on the Wick Street card?',words:['smoor']})]);
 expect((await b.ask('board','is that on wick street?')).body).toEqual({do:'wait'});
 const {trip}=await b.settled('board');
 expect(trip.kind).toBe('found');expect(trip.sources.map((s:any)=>s.title)).toEqual(['Smooring','The first lamp']);
 const sent=asked.at(-1)!.content;expect(sent).toContain('exact_search');expect(sent).toContain('Lamplighters who pay a tax');
 expect(b.messages('board').map(m=>m.role)).toEqual(['user','assistant']);expect(whole(b.id)).toBe(before);
 // In Write the scene's own chat holds the answer, with links.
 await b.ask('desk','is that on wick street?',b.scene.id);expect((await b.settled('desk',b.scene.id)).trip).toBeNull();
 expect(b.messages(b.scene.id).at(-1).text).toContain('](/n/'+b.id+'/world/'+b.smoor.id+')');
});
it('moves with a brief, can be corrected, and goes back',async()=>{
 const b=await book();plan([step('night.ideas',{ask:'Work out what smooring looks like.'})],{why:'This is new thinking.'});
 let release!:()=>void;hold=new Promise(r=>release=r);
 const went=(await b.ask('desk','let us work out what it looks like',b.scene.id)).body;
 expect(went).toMatchObject({do:'go',url:'/n/'+b.id+'/night'});
 let s=await b.state();expect(s.trip).toMatchObject({kind:'moved',from:'Write · The first lamp',why:'This is new thinking.',brief:{decided:['Banked fires are not taxed.'],cards:['Smooring'],scenes:['The first lamp']}});
 expect(b.messages('night').map(m=>m.role)).toEqual(['assistant','user']);expect(b.messages('night')[0].text).toContain('Banked fires are not taxed.');
 // Going back while it still works means it was the wrong place, so the words come home.
 const back=(await b.act({action:'back',id:s.trip.id})).body;expect(back).toMatchObject({at:'desk',scene:b.scene.id,said:'let us work out what it looks like'});
 release();await b.quiet('night');hold=undefined;expect((await b.state()).trip).toBeNull();
 await b.ask('desk','let us work out what it looks like',b.scene.id);await b.quiet('night');
 expect(asked.filter(a=>a.system.includes('thinking out loud. Decide'))).toHaveLength(0);
 s=await b.state();const brief={topic:'Smooring',decided:['Smoored fires glow green.'],open:[]};
 expect((await b.act({action:'brief',id:s.trip.id,brief,again:true})).status).toBe(200);await b.quiet('night');
 expect(b.messages('night').some(m=>m.text.includes('glow green'))).toBe(true);expect(asked.at(-1)!.content).toContain('glow green');
 // The next message starts from the corrected brief.
 plan([step('night.names')]);answers['Suggest eight names']=()=>({names:[{name:'Tamsin'}]});await b.ask('night','what should we call it?');await b.quiet('night');
 expect(asked.filter(a=>a.system.includes(planner)).at(-1)!.content).toContain('glow green');expect((await json('GET',b.root+'/night')).body.slips.some((x:any)=>x.title==='Tamsin')).toBe(true);
 expect((await b.act({action:'back',id:s.trip.id})).body.said).toBeUndefined();
});
it('asks before it moves when it is not sure, and falls back to the tab',async()=>{
 const b=await book();plan([step('night.ideas')],{sure:false});
 expect((await b.ask('board','a lamp that never goes out')).body).toEqual({do:'offer'});
 const {trip}=await b.state('board');expect(trip).toMatchObject({kind:'offer',to:'Brainstorm'});expect(b.messages('night')).toHaveLength(0);
 expect((await b.act({action:'stay',id:trip.id})).body).toEqual({do:'here',said:'a lamp that never goes out'});
 await b.ask('board','a lamp that never goes out');expect((await b.act({action:'go',id:(await b.state('board')).trip.id})).body.do).toBe('go');await b.quiet('night');
 for(const out of [()=>'no idea',()=>({}),()=>Error('down')]){answers[planner]=out;expect((await b.ask('board','hello')).body).toEqual({do:'here'})}
 const n=asked.length;expect((await b.ask('desk','Update the scene',b.scene.id)).body).toEqual({do:'here'});expect(asked).toHaveLength(n);
 plan([step('desk.revise')],{sure:false});expect((await b.ask('desk','is it too long?',b.scene.id)).body).toEqual({do:'here',kind:'chat'});
 plan([step('desk.revise')]);expect((await b.ask('desk','make it shorter',b.scene.id)).body).toEqual({do:'here',kind:'change'});
 expect((await b.ask('board','make it shorter')).body.error).toMatch(/Which scene/);
 // Thinking about a scene that is not written goes to Brainstorm, and never writes it.
 plan([step('desk.talk',{scene:2})]);expect((await b.ask('desk','what would make this work?',b.later.id)).body.at).toBe('night');await b.quiet('night');
});
it('stays put when the other tab is busy, and leaves nothing behind there',async()=>{
 const b=await book();let release!:()=>void;hold=new Promise(r=>release=r);plan([step('night.ideas')]);
 await b.ask('board','one');const before=b.messages('night').length,r=await b.ask('stack','two');
 expect(r.status).toBe(409);expect(r.body.error).toContain('Brainstorm is still working');expect(b.messages('night')).toHaveLength(before);
 release();await b.quiet('night');
});
it('checks the scenes against what was only just decided',async()=>{
 const b=await book();
 plan([step('stack.clash',{ask:'Does that break anything?'})],{brief:{topic:'',decided:['Orla cannot count.'],open:[],cards:[]}});
 answers['Find what this scene contradicts']=()=>({answer:'One.',issues:[{quote:'Orla smoored the fire and counted the lamps on Wick Street.',source:'Orla cannot count.',conflicts:'She counts.',replace:''}]});
 expect((await b.ask('night','does that break anything?')).body.at).toBe('stack');await b.quiet('stack');
 expect((await json('GET',b.root+'/stack')).body.head.found[0].against).toMatchObject({title:'What you are deciding',quote:'Orla cannot count.'});
});
it('does several things one at a time, and takes a change back to its scene in pencil',async()=>{
 const b=await book();plan([step('any.cards',{ask:'Add green glow to Smooring.'}),step('desk.revise',{ask:'Make the fire green.',scene:1})]);
 answers[changer]=()=>({changes:[{do:'add',card:'Smooring',text:'Smoored fires glow green.',quote:'green'}]});
 await b.ask('stack','add it to smooring then fix the first one');let {trip}=await b.settled('stack');
 expect(trip).toMatchObject({kind:'changes',next:'Make the fire green.'});expect(card(b.smoor.id).body).not.toContain('green');
 const went=(await b.act({action:'next',id:trip.id})).body;expect(went.url).toBe('/n/'+b.id+'/desk?scene='+b.scene.id);
 const desk=(await json('GET',b.root+'/desk?scene='+b.scene.id)).body;expect(desk.turn).toBeTruthy();expect(b.messages(b.scene.id).filter(m=>m.role==='user').map(m=>m.text)).toEqual(['Make the fire green.']);expect(desk.scene.prose).toContain('smoored the fire');
 expect((await b.state('desk',b.scene.id)).trip.kind).toBe('moved');
});

async function keepAndUndo(b:Awaited<ReturnType<typeof book>>,check:()=>void){
 const before=whole(b.id);await b.ask('night','please');const {trip,error}=await b.settled();
 expect(error).toBe('');expect(whole(b.id)).toBe(before);
 expect(await b.act({action:'edit-keep',id:trip.slip.id})).toMatchObject({status:200});check();
 expect(JSON.stringify((await b.state()).trip)).not.toContain('"gone"');
 expect(await b.act({action:'edit-undo',id:trip.slip.id})).toMatchObject({status:200});expect(whole(b.id)).toBe(before);
 expect(db.pragma('foreign_key_check')).toEqual([]);
 return trip;
}
it('rewords, renames, links and unlinks, and Undo puts all of it back',async()=>{
 const b=await book();await b.link(b.orla.id,b.wick.id,'lives on');
 change({do:'reword',card:'Orla Venn',old:'To stop the lamp tax.',text:'To collect the lamp tax.'},{do:'rename',card:'Orla',text:'Orla Fenn'},{do:'also',card:'Orla Venn',text:'the Collector'},
  {do:'unlink',card:'Wick Street',to:'Orla Venn'},{do:'link',card:'Smooring',to:'Wick Street',label:'protects'},{do:'new',card:'The Snuffer',type:'object',text:'A brass cap.'});
 await keepAndUndo(b,()=>{
  const o=card(b.orla.id);expect([o.title,o.body.includes('To collect'),o.body.includes('## Fear'),o.aliases]).toEqual(['Orla Fenn',true,true,'["the Collector"]']);
  expect(db.prepare('SELECT label FROM links WHERE novel_id=?').all(b.id)).toEqual([{label:'protects'}]);
  expect((db.prepare('SELECT note FROM versions WHERE card_id=?').all(b.orla.id) as any[]).some(v=>v.note.includes('Asked in Brainstorm'))).toBe(true);
 });
});
it('merges two cards without losing a word, and takes it apart again',async()=>{
 const b=await book(),twin=await b.add('character','Miss Venn','## Fear\nDeep water.\n\n## Wound\nA fire in the net loft.');
 await b.link(twin.id,b.wick.id,'pays');await b.link(b.scene.id,twin.id,'POV');await b.link(twin.id,b.orla.id,'same as');
 db.prepare('INSERT INTO lanes(id,novel_id,card_id,position,created_at) VALUES(?,?,?,0,0)').run('lane-'+twin.id,b.id,twin.id);
 db.prepare("INSERT INTO chats(id,novel_id,scope,card_type,card_name,created_at) VALUES(?,?,?,'character','Miss Venn',0)").run('chat-'+twin.id,b.id,twin.id);
 const history=(db.prepare('SELECT count(*) n FROM versions WHERE card_id=?').get(twin.id) as any).n;
 change({do:'merge',card:'Miss Venn',to:'Orla Venn'});
 await keepAndUndo(b,()=>{
  expect(card(twin.id)).toBeUndefined();const o=card(b.orla.id);
  for(const words of ['harbour at night','Deep water','net loft'])expect(o.body).toContain(words);expect(o.aliases).toContain('Miss Venn');
  expect((db.prepare('SELECT label FROM links WHERE from_id=? OR to_id=? ORDER BY label').all(b.orla.id,b.orla.id) as any[]).map(l=>l.label)).toEqual(['POV','pays']);
  expect((db.prepare('SELECT card_id FROM lanes WHERE id=?').get('lane-'+twin.id) as any).card_id).toBe(b.orla.id);
 });
 expect((db.prepare('SELECT count(*) n FROM versions WHERE card_id=?').get(twin.id) as any).n).toBeGreaterThanOrEqual(history);
});
it('deletes a card only on Keep, restores it whole, and never deletes a scene',async()=>{
 const b=await book();await b.link(b.scene.id,b.orla.id,'POV');await b.link(b.orla.id,b.wick.id,'lives on');
 change({do:'delete',card:'Orla Venn'},{do:'delete',card:'The first lamp'},{do:'delete',card:'Nobody'});
 const trip=await keepAndUndo(b,()=>expect(card(b.orla.id)).toBeUndefined());
 expect(trip.slip.edits).toHaveLength(1);expect(trip.slip.edits[0].text).toContain('2 links');expect(trip.slip.body).toContain('story bible');
 expect((db.prepare("SELECT count(*) n FROM suggestions WHERE novel_id=? AND action='flag_issue' AND status='pending'").get(b.id) as any).n).toBe(0);
 change({do:'delete',card:'Orla Venn'},{do:'rename',card:'Orla Venn',text:'Orla'});await b.ask('night','x');const s=await b.settled();
 expect((await b.act({action:'edit-keep',id:s.trip.slip.id})).body.error).toContain('still needs it');expect(card(b.orla.id).title).toBe('Orla Venn');
});
it('refuses a change to words that moved, and an Undo after the writer edited',async()=>{
 const b=await book();change({do:'reword',card:'Smooring',old:'Banked fires',text:'Covered fires'});
 await b.ask('night','x');const {trip}=await b.settled();
 await json('PATCH','cards/'+b.smoor.id,{body:'All fires are taxed.',baseRev:card(b.smoor.id).rev});
 expect((await b.act({action:'edit-keep',id:trip.slip.id})).status).toBe(409);
 await json('PATCH','cards/'+b.smoor.id,{body:'Banked fires are free.',baseRev:card(b.smoor.id).rev});
 expect((await b.act({action:'edit-keep',id:trip.slip.id})).status).toBe(200);
 await json('PATCH','cards/'+b.smoor.id,{body:'Mine.',baseRev:card(b.smoor.id).rev});
 expect((await b.act({action:'edit-undo',id:trip.slip.id})).status).toBe(409);expect(card(b.smoor.id).body).toBe('Mine.');
 change({do:'reword',card:'Smooring',old:'not there',text:'x'});await b.ask('night','y');expect((await b.settled()).error).toContain('exact words');
});
it('asks for little thinking on a quick choice, and does without where a model refuses that',async()=>{
 const {createProvider}=await import('../src/lib/server/ai/providers');
 const real=globalThis.fetch,sent:any[]=[];
 try{
  globalThis.fetch=async(_url,init)=>{
   const body=JSON.parse(String(init?.body));sent.push(body.generationConfig.thinkingConfig);
   return body.generationConfig.thinkingConfig?new Response('unknown field',{status:400}):new Response('data: '+JSON.stringify({candidates:[{content:{parts:[{text:'ok'}]},finishReason:'STOP'}]})+'\n');
  };
  const provider=createProvider({provider:'google',modelWrite:'old',modelStruct:'old'} as any);let text='';
  for await(const d of provider.stream({model:'old',system:'',messages:[{role:'user',content:'x'}],maxTokens:10,temperature:0,quick:true}))text+=d;
  expect(text).toBe('ok');expect(sent).toEqual([{thinkingLevel:'LOW'},undefined]);
 }finally{globalThis.fetch=real}
});
