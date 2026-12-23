import {beforeEach,expect,it} from 'vitest';
const db=(await import('../src/lib/server/db')).default;
const routes=await import('../src/routes/api/[...path]/+server');
const ai=await import('../src/lib/server/ai/api');
type Write=(prompt:string,call:number)=>string|Error|Promise<string>;
let write:Write,facts:unknown,asked:{system:string;prompt:string}[],calls:number;
const provider:any={
 async *stream(o:any){
  const prompt=o.messages[0].content;asked.push({system:o.system,prompt});
  if(o.system.includes('Pick the weather')){yield 'storm';return}
  if(o.system.includes('list what it adds')){if(facts instanceof Error)throw facts;yield JSON.stringify(facts);return}
  if(o.system.includes('one page of notes')){yield 'Decided\nThe lamp stays lit.';return}
  const out=await write(prompt,calls++);
  if(out instanceof Error){yield 'Half a sen';throw out}
  for(const part of out.match(/[\s\S]{1,20}/g)||[]){o.signal?.throwIfAborted();yield part}
 }
};
async function call(method:string,path:string,body?:unknown){
 const url=new URL('http://localhost/api/'+path),request=new Request(url,{method,...(body===undefined?{}:{body:JSON.stringify(body),headers:{'content-type':'application/json'}})});
 return (routes as any)[method]({request,url,params:{path:url.pathname.slice(5)}}) as Promise<Response>;
}
async function json(method:string,path:string,body?:unknown){const r=await call(method,path,body);return {status:r.status,body:await r.json()}}
async function book(beats=['Bell','Boat']){
 const novel=(await json('POST','novels',{title:'The Ninth Bell'})).body.novel.id,desk='novels/'+novel+'/desk';
 const add=async(type:string,title:string,body:string,parentId?:string)=>(await json('POST','novels/'+novel+'/cards',{type,title,body,parentId})).body.card;
 const ines=await add('character','Ines Marrow','Ines keeps the light.\n\n## Voice\nShort sentences.');
 const chapter=await add('chapter','One',''),scene=await add('scene','The bell','Ines hears a bell under the water.',chapter.id);
 for(const title of beats)await add('beat',title,title+' happens.',scene.id);
 await json('POST','links',{fromId:scene.id,toId:ines.id,label:'POV'});
 const state=async()=>(await json('GET',desk+'?scene='+scene.id)).body;
 const act=(body:object)=>json('POST',desk,body);
 async function finish(){for(let i=0;i<400;i++){const s=await state();if(!['writing','structuring'].includes(s.turn.status))return s;await new Promise(r=>setTimeout(r,5))}throw Error('never finished')}
 const prose=async()=>(await json('GET','cards/'+scene.id+'/prose')).body.text;
 return {novel,desk,add,ines,scene,state,act,finish,prose};
}
beforeEach(()=>{
 if(!db.memory)throw Error('Test database must be in memory');
 asked=[];calls=0;facts={items:[]};
 write=prompt=>prompt.includes('covering Boat')?'Ines rowed out.':'The ninth bell rang. Ines counted it twice.';
 db.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES('ai',?)").run(JSON.stringify({provider:'openai',modelWrite:'writer',modelStruct:'light'}));
 ai.setProviderFactory(()=>provider);
});

it('finishes with nobody watching, and changes nothing until Keep',async()=>{
 const b=await book();
 const {body}=await b.act({action:'write',scene:b.scene.id,text:'Write it.'});
 // Open the stream and leave at once, like closing the page.
 const reader=(await call('GET','turns/'+body.turnId+'/stream')).body!.getReader();
 await reader.read();await reader.cancel();
 const s=await b.finish();
 expect(s.draft).toMatchObject({status:'pending',text:'The ninth bell rang. Ines counted it twice.\n\nInes rowed out.',mood:'storm'});
 expect(await b.prose()).toBe('');
 expect((await b.act({action:'keep',id:s.draft.id})).status).toBe(200);
 expect(await b.prose()).toBe(s.draft.text);
});
it('undo restores the exact earlier text, and refuses to lose later edits',async()=>{
 const b=await book(),old='Old  text.\n\n\n*Kept* exactly.\n';
 await json('PUT','cards/'+b.scene.id+'/prose',{text:old,baseRev:1});
 await b.act({action:'write',scene:b.scene.id});
 const s=await b.finish(),id=s.draft.id;
 await b.act({action:'keep',id});
 expect((await b.act({action:'undo',id})).status).toBe(200);
 expect(await b.prose()).toBe(old);
 expect((await b.state()).draft.status).toBe('pending');
 // A second keep still goes back to what was there just before it.
 const rev=(await json('GET','cards/'+b.scene.id+'/prose')).body.rev;
 await json('PUT','cards/'+b.scene.id+'/prose',{text:'Newer.',baseRev:rev});
 expect((await b.act({action:'keep',id})).status).toBe(409);
 expect((await b.act({action:'keep',id,force:true})).status).toBe(200);
 await b.act({action:'undo',id});
 expect(await b.prose()).toBe('Newer.');
 await b.act({action:'keep',id});
 const now=(await json('GET','cards/'+b.scene.id+'/prose')).body;
 await json('PUT','cards/'+b.scene.id+'/prose',{text:now.text+' Mine.',baseRev:now.rev});
 expect((await b.act({action:'undo',id})).status).toBe(409);
 expect(await b.prose()).toBe(now.text+' Mine.');
});
it('shows only cards whose words were sent, and matches the stored list',async()=>{
 const b=await book();
 await b.add('object','Unused lantern','Never mentioned.');
 await b.act({action:'write',scene:b.scene.id});
 const s=await b.finish();
 const stored=(await json('GET','turns/'+s.draft.turn)).body.context_manifest.filter((m:any)=>!['omitted','ref'].includes(m.form)).map((m:any)=>m.card_id);
 expect(s.read.map((c:any)=>c.title)).toContain('Ines Marrow');
 expect(s.read.map((c:any)=>c.title)).not.toContain('Unused lantern');
 for(const c of s.read.filter((c:any)=>c.type!=='style'))expect(stored).toContain(c.id);
});
it('tries a cut-off beat once more, without leaving the broken words behind',async()=>{
 write=(_,call)=>call===1?Error('fetch failed'):call===0?'First beat.':'Second beat.';
 const b=await book();
 await b.act({action:'write',scene:b.scene.id});
 expect((await b.finish()).draft).toMatchObject({status:'pending',text:'First beat.\n\nSecond beat.'});
});
it('keeps the finished part after a second failure and picks up from there',async()=>{
 write=(_,call)=>call?Error('fetch failed'):'First beat.';
 const b=await book();
 await b.act({action:'write',scene:b.scene.id});
 const s=await b.finish();
 expect(s.turn.status).toBe('error');
 expect(s.draft).toMatchObject({status:'drafting',text:'First beat.\n\nHalf a sen'});
 expect((await b.act({action:'keep',id:s.draft.id})).status).toBe(409);
 let seen=0;write=()=>{seen++;return 'Second beat.'};
 await b.act({action:'again',turn:s.turn.id});
 expect((await b.finish()).draft).toMatchObject({status:'pending',text:'First beat.\n\nSecond beat.'});
 expect(seen).toBe(1);
});
it('stop keeps the words so far',async()=>{
 write=(_,call)=>call?new Promise(r=>setTimeout(()=>r('Second.'),40)):'First beat.';
 const b=await book(),{body}=await b.act({action:'write',scene:b.scene.id});
 await new Promise(r=>setTimeout(r,20));
 await b.act({action:'stop',turn:body.turnId});
 const s=await b.finish();
 expect(s.turn.error).toBe('Stopped.');expect(s.draft.text).toBe('First beat.');
});
it('offers new and changed cards that quote the scene, keeps them on request and undoes them',async()=>{
 const b=await book();
 facts={items:[
  {card:b.ines.id,line:'Ines counts everything twice.',quote:'Ines counted it twice.',why:'Habit'},
  {card:null,type:'object',title:'The ninth bell',line:'A bell nobody hung.',quote:'The ninth bell rang.',why:'New'},
  {card:null,type:'character',title:'Ghost',line:'Made up.',quote:'words that are not there',why:''}]};
 await b.act({action:'write',scene:b.scene.id});
 const {changes}=await b.finish();
 expect(changes.map((c:any)=>[c.kind,c.title,c.line])).toEqual(expect.arrayContaining([['changed','Ines Marrow','Ines counts everything twice.'],['new','The ninth bell','A bell nobody hung.']]));
 expect(changes).toHaveLength(2);
 for(const c of changes)expect((await b.act({action:'keep',id:c.id})).status).toBe(200);
 const body=async()=>(await json('GET','cards/'+b.ines.id)).body.card.body;
 expect(await body()).toBe('Ines keeps the light.\n\nInes counts everything twice.\n\n## Voice\nShort sentences.');
 for(const c of changes)expect((await b.act({action:'undo',id:c.id})).status).toBe(200);
 expect(await body()).toBe('Ines keeps the light.\n\n## Voice\nShort sentences.');
 expect((await json('GET','novels/'+b.novel+'/cards')).body.some((c:any)=>c.title==='The ninth bell')).toBe(false);
});
it('does not offer a change again after it was handed back',async()=>{
 const b=await book();
 facts={items:[{card:b.ines.id,line:'Ines counts everything twice.',quote:'Ines counted it twice.',why:''}]};
 await b.act({action:'write',scene:b.scene.id});
 await b.act({action:'return',id:(await b.finish()).changes[0].id});
 await b.act({action:'write',scene:b.scene.id});
 expect((await b.finish()).changes).toHaveLength(0);
});
it('keeps the scene when the card check fails',async()=>{
 facts=Error('fetch failed');
 const b=await book();await b.act({action:'write',scene:b.scene.id});
 const s=await b.finish();
 expect(s.draft.status).toBe('pending');expect(s.turn.error).toContain('could not check');
});
it('starts a new chat from a page of notes and keeps the old one whole',async()=>{
 const b=await book();
 await b.act({action:'write',scene:b.scene.id,text:'Keep the lamp lit.'});await b.finish();
 expect((await b.act({action:'new-chat',scene:b.scene.id})).body.notes).toBe(true);
 const s=await b.state();
 expect(s.chat).toEqual({messages:1,notes:'Decided\nThe lamp stays lit.'});
 expect(s.draft.status).toBe('pending');
 const old=(await json('GET','novels/'+b.novel+'/chats?scope='+b.scene.id)).body;
 expect(old[0].message_count).toBe(2);
 asked=[];await b.act({action:'write',scene:b.scene.id});await b.finish();
 const prompt=asked.find(a=>a.prompt.includes('Write only segment'))!.prompt;
 expect(prompt).toContain('The lamp stays lit.');expect(prompt).not.toContain('Keep the lamp lit.');
});
it('refuses another book’s scene and a second draft at the same time',async()=>{
 const a=await book(),b=await book();
 expect((await a.act({action:'write',scene:b.scene.id})).status).toBe(404);
 write=()=>new Promise(r=>setTimeout(()=>r('Slow.'),30));
 await a.act({action:'write',scene:a.scene.id});
 expect((await a.act({action:'write',scene:a.scene.id})).status).toBe(409);
 const s=await a.finish();
 expect((await b.act({action:'keep',id:s.draft.id})).status).toBe(404);
});

it('keeps writing in a long chat, where old drafts have filled the request',async()=>{
 const b=await book(),long='The tide turned under the boat and Ines said nothing about it. '.repeat(55);
 db.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES('ai',?)").run(JSON.stringify({provider:'openai',modelWrite:'writer',modelStruct:'light',budget:9000}));
 write=(prompt,call)=>'Version '+call+'. '+long;
 for(let i=0;i<8;i++){
  expect((await b.act({action:'write',scene:b.scene.id,text:'Take '+i})).status).toBe(201);
  const s=await b.finish();
  expect(s.turn.error).toBeNull();expect(s.draft.status).toBe('pending');
 }
 // The request in hand and the last version survive the squeeze.
 const last=asked.filter(a=>a.prompt.includes('covering Boat')).at(-1)!.prompt;
 expect(last).toContain('Take 7');expect(last).toContain('Version 13');
});
