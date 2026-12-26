import {beforeEach,expect,it} from 'vitest';
const db=(await import('../src/lib/server/db')).default;
const routes=await import('../src/routes/api/[...path]/+server');
const ai=await import('../src/lib/server/ai/api');
type Write=(prompt:string,call:number)=>string|Error|Promise<string>;
let write:Write,light:Record<string,(content:any)=>unknown>,facts:unknown,asked:{system:string;prompt:string}[],calls:number;
const quietly={'find the places where it leaves':{forks:[]},"Check new prose against the writer's own rules":{hits:[]},'state a rule about how':{rules:[]},'Find what the changes have in common':{rules:[]},'cut a paragraph from this scene':{}};
const provider:any={
 async *stream(o:any){
  const prompt=o.messages[0].content;asked.push({system:o.system,prompt});
  if(o.system.includes('Pick the weather')){yield 'storm';return}
  if(o.system.includes('list what it adds')){if(facts instanceof Error)throw facts;yield JSON.stringify(facts);return}
  if(o.system.includes('one page of notes')){yield 'Decided\nThe lamp stays lit.';return}
  for(const [key,answer] of Object.entries(light))if(o.system.includes(key)){yield JSON.stringify(answer(JSON.parse(prompt)));return}
  for(const [key,empty] of Object.entries(quietly))if(o.system.includes(key)){yield JSON.stringify(empty);return}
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
 light={};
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
  {card:null,type:'relationship',title:'Ines and the bell',line:'She answers to it.',quote:'The ninth bell rang.',why:'Tie'},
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
 expect(s.chat).toEqual({said:[],open:false,messages:1,notes:'Decided\nThe lamp stays lit.'});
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

const bookVoice=(novel:string)=>db.prepare("SELECT * FROM cards WHERE novel_id=? AND type='style' AND subtype='book'").get(novel) as any;
const until=async(check:()=>unknown)=>{for(let i=0;i<400;i++){if(await check())return;await new Promise(r=>setTimeout(r,5))}throw Error('waited too long')};
async function events(turn:string,until:string){
 const reader=(await call('GET','turns/'+turn+'/stream')).body!.getReader(),seen:{event:string;data:any}[]=[];let raw='';
 for(;;){
  const {value,done}=await reader.read();if(done)return seen;
  raw+=new TextDecoder().decode(value);
  for(let at;(at=raw.indexOf('\n\n'))>=0;raw=raw.slice(at+2)){
   const event=raw.slice(0,at).match(/^event: (.*)$/m)?.[1],data=raw.slice(0,at).match(/^data: (.*)$/m)?.[1];
   if(!event)continue;
   seen.push({event,data:data&&JSON.parse(data)});
   if(event===until){await reader.cancel();return seen}
  }
 }
}
it('waits at a fork, writes the answer, and remembers the decision',async()=>{
 light={'find the places where it leaves':()=>({forks:[{beat:2,question:'Who is in the boat?',options:['Tam','Nobody']},{beat:2,question:'Again?',options:['a','b']},{beat:9,question:'One option?',options:['x','y','z','w']}]})};
 const b=await book(),{body}=await b.act({action:'write',scene:b.scene.id});
 const seen=await events(body.turnId,'fork'),fork=seen.at(-1)!.data;
 expect(fork).toMatchObject({question:'Who is in the boat?',options:['Tam','Nobody']});
 await new Promise(r=>setTimeout(r,30));
 expect(calls).toBe(1);
 expect((await b.act({action:'tell',turn:body.turnId,fork:'other',text:'Tam'})).status).toBe(409);
 expect((await b.act({action:'tell',turn:body.turnId,fork:fork.id,text:'Tam'})).body.kind).toBe('answer');
 const s=await b.finish();
 expect(s.draft.status).toBe('pending');
 expect(asked.find(a=>a.prompt.includes('covering Boat'))!.prompt).toContain('Who is in the boat? The writer chose: Tam');
 expect((db.prepare("SELECT text FROM messages WHERE novel_id=? AND text LIKE 'Decided%'").get(b.novel) as any).text).toContain('Tam');
});
it('keeps an open fork through a stop, and asks it again',async()=>{
 light={'find the places where it leaves':()=>({forks:[{beat:1,question:'Rain?',options:['Yes','No']}]})};
 const b=await book(),{body}=await b.act({action:'write',scene:b.scene.id});
 await events(body.turnId,'fork');
 await b.act({action:'stop',turn:body.turnId});await b.finish();
 light={};
 const again=(await b.act({action:'again',turn:body.turnId})).body.turnId,fork=(await events(again,'fork')).at(-1)!.data;
 expect(fork.question).toBe('Rain?');
 await b.act({action:'tell',turn:again,text:'Yes'});
 expect((await b.finish()).draft.status).toBe('pending');
});
it('uses a note from the next beat, and carries on from the last whole sentence after a pause',async()=>{
 const b=await book();let release=()=>{},turn='';
 write=async prompt=>{if(!prompt.includes('covering Boat'))return 'The bell rang.';await new Promise<void>(r=>release=r);return 'Ines rowed. She was col';};
 const slow=provider.stream;
 provider.stream=async function*(o:any){for await(const d of slow(o)){yield d;if(String(d).endsWith('col'))await new Promise((_,no)=>o.signal.addEventListener('abort',()=>no(o.signal.reason)))}};
 try{
  const {body}=await b.act({action:'write',scene:b.scene.id});turn=body.turnId;
  await until(()=>calls===2);
  expect((await b.act({action:'tell',turn,text:'Make it rain.'})).body).toEqual({kind:'note',used:false});
  release();await new Promise(r=>setTimeout(r,30));
  await b.act({action:'stop',turn});
  expect((await b.finish()).draft).toMatchObject({status:'drafting',paused:true,text:'The bell rang.\n\nInes rowed.'});
 }finally{provider.stream=slow}
 write=()=>'She was cold.';
 await b.act({action:'again',turn});
 const s=await b.finish(),last=asked.filter(a=>a.prompt.includes('already begun')).at(-1)!.prompt;
 expect(last).toContain('Make it rain.');
 expect(s.draft.text).toBe('The bell rang.\n\nInes rowed. She was cold.');
});
it('learns a rule the writer states, follows it in the same draft, and can undo it',async()=>{
 light={'state a rule about how':()=>({rules:[{rule:'Never use “suddenly”.',character:null}]}),
  "Check new prose against the writer's own rules":({certain}:any)=>({hits:[...certain.map((h:any)=>({line:h.line,rule:1,new:'The bell rang.'})),{line:'Not in the scene.',rule:1,new:'x'}]})};
 write=prompt=>prompt.includes('covering Boat')?'She waited. Suddenly he spoke.':'Suddenly the bell rang. She stood.';
 const b=await book();
 await b.act({action:'write',scene:b.scene.id,text:'Write it, and never use suddenly.'});
 const s=await b.finish(),rule=s.changes.find((c:any)=>c.type==='style');
 expect(bookVoice(b.novel).body).toContain('## Rules from you\n- Never use “suddenly”.');
 expect(asked.find(a=>a.prompt.includes('covering Bell'))!.system).toContain('Never use “suddenly”.');
 expect(s.draft.text).toBe('The bell rang. She stood.\n\nShe waited. The bell rang.');
 expect(s.draft.strikes).toHaveLength(2);
 expect(rule).toMatchObject({status:'accepted',line:'Never use “suddenly”.'});
 expect((await b.act({action:'undo',id:rule.id})).status).toBe(200);
 expect(bookVoice(b.novel).body).not.toContain('suddenly');
});
it('changes only the lines a note calls for',async()=>{
 const b=await book();
 await b.act({action:'write',scene:b.scene.id});const first=await b.finish();
 await b.act({action:'keep',id:first.draft.id});
 write=()=>JSON.stringify({edits:[{find:'Ines counted it twice.',replace:'Ines did not count.'},{find:'words that are not there',replace:'x'}]});
 expect((await b.act({action:'revise',scene:b.scene.id,text:'She has stopped counting.'})).status).toBe(201);
 const s=await b.finish();
 expect(s.draft).toMatchObject({status:'pending',marks:['Ines did not count.'],text:'The ninth bell rang. Ines did not count.\n\nInes rowed out.'});
 expect(await b.prose()).toBe(first.draft.text);
 // A note that fits nothing leaves the page as it was.
 write=()=>JSON.stringify({edits:[{find:'nothing like this',replace:'x'}]});
 await b.act({action:'revise',scene:b.scene.id,text:'More fog.'});
 const after=await b.finish();
 expect(after.turn.error).toContain('could not find lines');expect(after.draft.text).toBe(s.draft.text);
});
it('cuts, edits and takes back, and offers a rule without adding it',async()=>{
 write=prompt=>prompt.includes('covering Boat')?'Third.\n\nFourth.':'First one here.\n\nSecond one here.';
 light={'cut a paragraph from this scene':({before,after}:any)=>({before,after:after+' Still.'}),
  'Find what the changes have in common':()=>({rules:[{rule:'Keep endings short.',quote:'Fourth, shorter.',why:'You trimmed one.'}]})};
 const b=await book();await b.act({action:'write',scene:b.scene.id});
 const id=(await b.finish()).draft.id,voice=bookVoice(b.novel).body;
 await b.act({action:'cut',id,passage:'Second one here.'});
 let s=await b.state();
 expect(s.draft.text).toBe('First one here.\n\nThird. Still.\n\nFourth.');expect(s.draft.back).toBe('Cut a paragraph');
 await b.act({action:'back',id});
 s=await b.state();expect(s.draft.text).toBe('First one here.\n\nSecond one here.\n\nThird.\n\nFourth.');
 expect((await b.act({action:'edit',id,from:'something older',text:'Lost?'})).status).toBe(409);
 await b.act({action:'edit',id,from:s.draft.text,text:s.draft.text.replace('Fourth.','Fourth, shorter.')});
 s=await b.state();
 expect(s.draft.marks).toEqual(['Fourth, shorter.']);
 const offer=s.changes.find((c:any)=>c.type==='style');
 expect(offer).toMatchObject({status:'pending',line:'Keep endings short.'});
 expect(bookVoice(b.novel).body).toBe(voice);
 await b.act({action:'more',id,passage:'First one here.'});
 expect(bookVoice(b.novel).body).toMatch(/## Sample passages\s+First one here\./);
});
it('tells the writer which gestures the scene already leans on',async()=>{
 write=(_,call)=>call===0?'Her hands. His hands. Hands, hands, hands.':'Second beat.';
 const b=await book();
 await b.act({action:'write',scene:b.scene.id});await b.finish();
 const segments=asked.filter(a=>a.prompt.includes('Write only segment')).map(a=>a.prompt);
 expect(segments[0]).not.toContain('already leans on');
 expect(segments[1]).toContain('already leans on hands (5 times)');
});
it('keeps a detail named in a standing rule from filling a new scene, and says nothing about it',async()=>{
 const worn:any[]=[];
 light={"Check new prose against the writer's own rules":(c:any)=>{worn.push(c.worn);return {hits:[],worn:[...(c.worn||[]).map((w:any,i:number)=>({line:w.line,new:i?'Her hands were still.':'The kettle ticked.'})),{line:'Rain fell.',new:'Snow fell.'}]}}};
 write=prompt=>prompt.includes('covering Boat')?'Rain fell. She closed her hand. Her hands shook.':'Her hands shook on the rail. She hid one hand. He spoke.';
 const b=await book(),voice=bookVoice(b.novel);
 await json('PATCH','cards/'+voice.id,{body:voice.body+'\n## Rules from you\n- Never name a feeling, show it in the hands.\n',baseRev:voice.rev});
 await b.act({action:'write',scene:b.scene.id});const s=await b.finish(),segments=asked.filter(a=>a.prompt.includes('Write only segment')).map(a=>a.prompt);
 // The first beat is told too, before anything has been repeated.
 expect(segments[0]).toContain('not from this scene: hands.');expect(segments[0]).not.toContain('already used');
 expect(segments[1]).toContain('already used: hands');
 expect(worn).toEqual([undefined,[{line:'Her hands shook.',detail:'hands'}]]);
 expect(s.draft.text).toBe('Her hands shook on the rail. She hid one hand. He spoke.\n\nRain fell. She closed her hand. The kettle ticked.');
 expect(s.draft.strikes).toEqual([]);
});
it('lets a scene about the detail use it freely, and refuses a rewrite that keeps it',async()=>{
 const line='Her hands moved.',four='One hand. Two hands. Three hands. '+line;let worn:any;
 light={"Check new prose against the writer's own rules":(c:any)=>{worn=c.worn;return {hits:[],worn:[{line,new:'Her hands were still.'}]}}};
 write=()=>four;
 const b=await book([]),voice=bookVoice(b.novel);
 await json('PATCH','cards/'+voice.id,{body:voice.body+'\n## Rules from you\n- Show feeling in the hands.\n',baseRev:voice.rev});
 await b.act({action:'write',scene:b.scene.id});expect((await b.finish()).draft.text).toBe(four);expect(worn).toHaveLength(1);
 await b.act({action:'write',scene:b.scene.id,text:'Write it again, all about his injured hand.'});await b.finish();
 expect(worn).toBeUndefined();expect(asked.at(-1)&&asked.filter(a=>a.prompt.includes('injured hand')&&a.prompt.includes('come from the rules'))).toEqual([]);
});

const means=(kind:string,sure=true)=>({'Decide what the message is for':()=>({kind,sure})});
async function answered(b:Awaited<ReturnType<typeof book>>){for(let i=0;i<400;i++){const s=await b.state();if(!s.talking)return s;await new Promise(r=>setTimeout(r,5))}throw Error('never answered')}
it('answers a question about the page as it stands, and changes nothing',async()=>{
 const b=await book();await b.act({action:'write',scene:b.scene.id});const first=await b.finish();
 light=means('chat');write=()=>'She would stay quiet.';asked=[];
 const {body}=await b.act({action:'say',scene:b.scene.id,text:'Would she stay quiet?'});expect(body.kind).toBe('chat');
 const s=await answered(b),talk=asked.at(-1)!;
 expect(talk.system).toContain('You cannot change the scene');expect(talk.prompt).toContain('in pencil and not kept yet');expect(talk.prompt).toContain(first.draft.text);
 // The page goes along once. The draft in the chat is not sent a second time.
 expect(talk.prompt.split('Ines counted it twice.')).toHaveLength(2);
 expect(s.draft).toEqual(first.draft);expect(s.changes).toEqual(first.changes);expect(await b.prose()).toBe('');
 expect(s.chat.said.slice(-2)).toMatchObject([{who:'you',text:'Would she stay quiet?'},{who:'reefnote',text:'She would stay quiet.'}]);expect(s.chat.open).toBe(true);
});
it('treats a message as talk whenever it is unsure, or cannot tell',async()=>{
 const b=await book();await b.act({action:'write',scene:b.scene.id});const first=await b.finish();
 for(const reply of [means('change',false),means('fresh',false),{'Decide what the message is for':()=>({kind:'nonsense'})},{'Decide what the message is for':()=>({kind:'change'})}]){
  light=reply;write=()=>'Perhaps.';
  expect((await b.act({action:'say',scene:b.scene.id,text:'Shorter maybe.'})).body.kind).toBe('chat');
  expect((await answered(b)).draft).toEqual(first.draft);
 }
});
it('reads a clear instruction as a change to those lines',async()=>{
 const b=await book();await b.act({action:'write',scene:b.scene.id});await b.finish();
 light=means('change');write=()=>JSON.stringify({edits:[{find:'Ines counted it twice.',replace:'Ines did not count.'}]});
 expect((await b.act({action:'say',scene:b.scene.id,text:'Stop her counting.'})).body.kind).toBe('change');
 expect((await b.finish()).draft.marks).toEqual(['Ines did not count.']);
});
it('updates a kept scene from the whole chat, says what changed, and keeps earlier versions',async()=>{
 const b=await book();await b.act({action:'write',scene:b.scene.id});const first=await b.finish();await b.act({action:'keep',id:first.draft.id});
 light=means('chat');write=()=>'What if she lost count?';
 await b.act({action:'say',scene:b.scene.id,text:'Should she count at all?'});await answered(b);
 await b.act({action:'say',scene:b.scene.id,text:'Yes, she loses count.'});await answered(b);
 light={};asked=[];let tries=0;
 const good={note:'Ines loses count.',edits:[{find:'Ines counted it twice.',replace:'Ines lost count.'}]};
 write=()=>JSON.stringify({changes:[good,{note:'Tam shouts.',edits:[{find:'Ines rowed out.',replace:'Tam shouted. Ines rowed out.'},{find:tries++?'Never there.':'Not there.',replace:'x'}]}]});
 expect((await b.act({action:'say',scene:b.scene.id,text:'Okay, update the scene.'})).body.kind).toBe('update');
 const s=await b.finish(),prompt=asked.find(a=>a.prompt.includes('You and the writer have been talking'))!.prompt;
 // Asked in the plainest words, it is not sent to be read first.
 expect(asked.some(a=>a.system.includes('Decide what the message is for'))).toBe(false);
 for(const words of ['Should she count at all?','What if she lost count?','Yes, she loses count.'])expect(prompt).toContain(words);
 // A decision that only half fits is left out whole, and said so.
 expect(tries).toBe(2);expect(s.draft.text).toBe('The ninth bell rang. Ines lost count.\n\nInes rowed out.');
 expect(s.chat.said.at(-1)).toMatchObject({who:'scene',told:['Ines loses count.','I could not fit this in: Tam shouts.']});
 expect(s.chat.open).toBe(false);expect(await b.prose()).toBe(first.draft.text);
 expect(s.versions).toMatchObject([{kept:true,words:11}]);
 expect((await b.act({action:'version',scene:b.scene.id,id:s.versions[0].id})).status).toBe(200);
 const back=await b.state();expect(back.draft).toMatchObject({status:'pending',text:first.draft.text});expect(back.versions).toMatchObject([{asked:'Ines loses count.',kept:false}]);
 expect(await b.prose()).toBe(first.draft.text);
});
it('changes nothing when the chat settled nothing',async()=>{
 const b=await book();await b.act({action:'write',scene:b.scene.id});const first=await b.finish();
 write=()=>'{"changes":[]}';
 await b.act({action:'update',scene:b.scene.id});const s=await b.finish();
 expect(s.turn.error).toContain('nothing changed');expect(s.draft).toEqual(first.draft);
});
it('writes a new version from the plan and the talk, without the old one in front of it',async()=>{
 const b=await book();await b.act({action:'write',scene:b.scene.id});const first=await b.finish();
 light=means('chat');write=()=>'Then start in the boat.';await b.act({action:'say',scene:b.scene.id,text:'The opening is slow.'});await answered(b);
 light={};asked=[];write=prompt=>prompt.includes('covering Boat')?'Oars.':'Salt.';
 expect((await b.act({action:'say',scene:b.scene.id,text:'Write it fresh.'})).body.kind).toBe('fresh');
 const s=await b.finish(),segment=asked.find(a=>a.prompt.includes('covering Bell'))!.prompt;
 expect(segment).toContain('brand new version');expect(segment).toContain('The opening is slow.');expect(segment).toContain('Then start in the boat.');expect(segment).not.toContain('Ines counted it twice.');
 expect(s.draft.text).toBe('Salt.\n\nOars.');
 // Back and forward again. Both are kept.
 await b.act({action:'version',scene:b.scene.id,id:s.versions[0].id});const back=await b.state();expect(back.draft.text).toBe(first.draft.text);
 await b.act({action:'version',scene:b.scene.id,id:back.versions[0].id});expect((await b.state()).draft.text).toBe('Salt.\n\nOars.');
 expect((await b.act({action:'keep',id:(await b.state()).draft.id})).status).toBe(200);expect(await b.prose()).toBe('Salt.\n\nOars.');
});
it('shows the Write chat in Story bible, and says which chat was answered last',async()=>{
 const b=await book(['Bell']);await b.act({action:'write',scene:b.scene.id,text:'Write it.'});await b.finish();
 const chapter=(await json('GET','cards/'+b.scene.id)).body.ancestors.find((a:any)=>a.type==='chapter').id;
 const used=async()=>(await json('GET',`novels/${b.novel}/chats?scopes=${chapter},${b.scene.id}`)).body.map((c:any)=>c.scope);
 expect(await used()).toEqual([b.scene.id]);
 const {body}=await json('GET',`novels/${b.novel}/messages?scope=${b.scene.id}`);
 expect(body.at(-1)).toMatchObject({role:'assistant',note:'Wrote the scene, in pencil.',text:expect.stringContaining('ninth bell')});
 expect(body[0]).not.toHaveProperty('note');
 await new Promise(r=>setTimeout(r,5));await json('POST',`novels/${b.novel}/chats`,{scope:chapter});
 // A chat with no answer yet, such as a stopped draft, does not take over from the talk in Write.
 expect(await used()).toEqual([b.scene.id,chapter]);
 const turn=(await json('POST',`novels/${b.novel}/turns`,{scope:chapter,flow:'card_chat',text:'What is this for?'})).body.turnId;
 expect(await used()).toEqual([b.scene.id,chapter]);
 db.prepare("INSERT INTO messages(id,novel_id,scope,role,text,turn_id,created_at) VALUES('answer',?,?,'assistant','A turn.',?,?)").run(b.novel,chapter,turn,Date.now()+5);
 expect(await used()).toEqual([chapter,b.scene.id]);
});
