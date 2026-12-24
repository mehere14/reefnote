import {beforeEach,expect,it} from 'vitest';
const db=(await import('../src/lib/server/db')).default;
const routes=await import('../src/routes/api/[...path]/+server');
const ai=await import('../src/lib/server/ai/api');
const {newChat}=await import('../src/lib/server/ai/chats');
let answers:Record<string,(content:string)=>unknown>,asked:{system:string;content:string}[];
const provider:any={async *stream(o:any){
 const content=o.messages[0].content;asked.push({system:o.system,content});
 for(const [key,answer] of Object.entries(answers))if(o.system.includes(key)){const out=await answer(content);yield typeof out==='string'?out:JSON.stringify(out);return}
 throw Error('Unexpected request: '+o.system.slice(0,80));
}};
async function json(method:string,path:string,body?:unknown){
 const url=new URL('http://localhost/api/'+path),request=new Request(url,{method,...(body===undefined?{}:{body:JSON.stringify(body),headers:{'content-type':'application/json'}})});
 const r:Response=await (routes as any)[method]({request,url,params:{path:url.pathname.slice(5)}});return {status:r.status,body:await r.json()};
}
async function book(){
 const id=(await json('POST','novels',{title:'The Ninth Bell'})).body.novel.id,root='novels/'+id;
 const add=async(type:string,title:string,body='')=>(await json('POST',root+'/cards',{type,title,body})).body.card;
 const ines=await add('character','Ines Marrow','Keeps the light.'),tam=await add('character','Tam Marrow','Owes money.'),one=await add('chapter','The count');
 const state=async()=>(await json('GET',root+'/board')).body,act=(body:object)=>json('POST',root+'/board',body);
 const settled=async()=>{for(let i=0;i<400;i++){const s=await state();if(!s.working)return s;await new Promise(r=>setTimeout(r,5))}throw Error('never finished')};
 answers['Break the plot into beats']=()=>({beats:[
  {title:'Nine bells',what:'Ines hears a ninth.',lane:ines.id,chapter:one.id,scene:'One too many'},
  {title:'Tam rows out',what:'He goes anyway.',lane:tam.id,chapter:null,chapter_title:'The channel',scene:'The slip'},
  {title:'Sel stops her',what:'He stands on the rope.',lane:'made up',chapter:null,chapter_title:'the channel',scene:'The slip'}]});
 return {id,root,ines,tam,one,state,act,settled,run:async(action:string)=>{expect((await act({action})).status).toBe(200);return settled()}};
}
const types=(id:string)=>Object.fromEntries((db.prepare('SELECT type,count(*) n FROM cards WHERE novel_id=? GROUP BY type').all(id) as any[]).map(r=>[r.type,r.n]));
beforeEach(()=>{
 if(!db.memory)throw Error('Test database must be in memory');
 asked=[];answers={};ai.setProviderFactory(()=>provider);
 db.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES('ai',?)").run(JSON.stringify({provider:'openai',modelWrite:'writer',modelStruct:'light'}));
});
it('lays beats in pencil, and Keep gives each its lane, chapter and scene, with one Undo',async()=>{
 const b=await book(),before=types(b.id);
 let s=await b.run('beats');
 expect(s.beats.map((x:any)=>[x.title,x.pencil,x.lane])).toEqual([['Nine bells',true,b.ines.id],['Tam rows out',true,b.tam.id],['Sel stops her',true,null]]);
 expect(s.chapters.map((c:any)=>[c.title,c.pencil])).toEqual([['The count',false],['The channel',true],['the channel',true]]);
 expect(types(b.id)).toEqual(before);
 await b.act({action:'move',id:s.beats[2].id,lane:b.tam.id,chapter:'new:The channel'});
 expect((await b.act({action:'keep',ids:s.beats.map((x:any)=>x.id)})).status).toBe(200);
 s=await b.state();
 expect(s.chapters.map((c:any)=>[c.title,c.pencil])).toEqual([['The count',false],['The channel',false]]);
 expect(s.beats.every((x:any)=>!x.pencil&&x.lane&&x.scene)).toBe(true);
 // Beats that happen together share one scene.
 expect(s.beats[1].scene.id).toBe(s.beats[2].scene.id);expect(types(b.id)).toMatchObject({chapter:2,scene:2,beat:3});
 expect(s.next.title).toBe('One too many');
 expect((await json('GET',b.root+'/desk?scene='+s.next.scene)).body.scene.id).toBe(s.next.scene);
 expect((await b.act({action:'undo-keep',batch:s.lastKept})).status).toBe(200);
 expect(types(b.id)).toEqual(before);
 s=await b.state();expect(s.beats).toHaveLength(3);expect(s.beats.every((x:any)=>x.pencil)).toBe(true);expect(s.lanes).toHaveLength(2);
});
it('undo refuses to lose a beat the writer has changed',async()=>{
 const b=await book();let s=await b.run('beats');
 await b.act({action:'keep',ids:[s.beats[0].id]});s=await b.state();
 const beat=s.beats.find((x:any)=>!x.pencil),card=(await json('GET','cards/'+beat.id)).body.card;
 await json('PATCH','cards/'+beat.id,{body:'My words.',baseRev:card.rev});
 expect((await b.act({action:'undo-keep',batch:s.lastKept})).status).toBe(409);
 expect((await json('GET','cards/'+beat.id)).body.card.body).toBe('My words.');
});
it('moves a kept beat with its scene, and gives a beat that leaves company a scene of its own',async()=>{
 const b=await book();let s=await b.run('beats');
 await b.act({action:'move',id:s.beats[2].id,lane:b.tam.id,chapter:'new:The channel'});
 await b.act({action:'keep',ids:s.beats.map((x:any)=>x.id)});s=await b.state();
 const channel=s.chapters[1].id,[nine,tam,sel]=s.beats,scene=nine.scene.id;
 expect((await b.act({action:'move',id:nine.id,lane:b.tam.id,chapter:channel})).status).toBe(200);
 s=await b.state();let now=s.beats.find((x:any)=>x.id===nine.id);
 expect([now.chapter,now.lane,now.scene.id]).toEqual([channel,b.tam.id,scene]);
 await b.act({action:'move',id:sel.id,lane:b.ines.id,chapter:b.one.id});
 s=await b.state();now=s.beats.find((x:any)=>x.id===sel.id);
 expect([now.chapter,now.lane]).toEqual([b.one.id,b.ines.id]);
 expect(now.scene.id).not.toBe(tam.scene.id);expect(s.beats.find((x:any)=>x.id===tam.id).scene.id).toBe(tam.scene.id);
});
it('judges the structure without changing it, and drops a note once its beat is rewritten',async()=>{
 const b=await book();let s=await b.run('beats');
 await b.act({action:'keep',ids:s.beats.map((x:any)=>x.id)});s=await b.state();
 const before=types(b.id),[first,second]=s.beats;
 answers['Judge the structure']=()=>({summary:'The middle sags.',notes:[{beat:first.id,verdict:'strong',why:'It starts everything.',fix:''},{beat:second.id,verdict:'weak',why:'Nothing follows.',fix:'Let him see the page.'},{beat:'nobody',verdict:'weak',why:'x',fix:''}]});
 s=await b.run('review');
 expect(s.review.body).toBe('The middle sags.');expect(s.beats.map((x:any)=>x.note?.verdict)).toEqual(['strong','weak',undefined]);expect(types(b.id)).toEqual(before);
 const card=(await json('GET','cards/'+second.id)).body.card;
 await json('PATCH','cards/'+second.id,{body:'Rewritten.',baseRev:card.rev});
 expect((await b.state()).beats.find((x:any)=>x.id===second.id).note).toBeUndefined();
});
it('pulls one plot from old chats, checks every quote, and lists what was left out',async()=>{
 const b=await book();
 const say=(text:string)=>{const chat=newChat(b.id,'plots');db.prepare("INSERT INTO messages(id,novel_id,scope,role,text,chat_id,created_at) VALUES(?,?,'plots','user',?,?,?)").run('m'+Math.random(),b.id,text,chat.id,Date.now())};
 say('The bell rings nine because the sea took nine.');say('Sel kept the page her mother cut out.');
 answers['List what it settles']=content=>content.includes('nine')?{points:[{text:'Nine drowned.',quote:'the sea took nine'},{text:'Invented.',quote:'never said at all'}]}:{points:[{text:'Sel has the page.',quote:'Sel kept the page'}]};
 answers['into one plot']=()=>({title:'The count',paragraphs:[{text:'Nine drowned, and the bell counts them.',from:[1,9]}],left_out:[]});
 const s=await b.run('plot');
 expect(s.chats).toBe(2);
 expect(s.plot).toMatchObject({status:'pending',title:'The count',paragraphs:[{from:[1]}],left:[{point:2,why:'Not used'}],unread:0});
 expect(s.plot.points).toHaveLength(2);
 expect((await json('POST',b.root+'/desk',{action:'keep',id:s.plot.id})).status).toBe(200);
 expect((db.prepare("SELECT body FROM cards WHERE novel_id=? AND type='plot'").get(b.id) as any).body).toBe('Nine drowned, and the bell counts them.');
 expect((await json('POST',b.root+'/desk',{action:'undo',id:s.plot.id})).status).toBe(200);
 expect(types(b.id).plot).toBeUndefined();
});
it('says plainly when there is nothing to work from',async()=>{
 const b=await book();
 expect((await b.run('plot')).error).toContain('no old chats');expect((await b.run('review')).error).toContain('not enough on the board');
});

it('is given what the cards say and the ideas still open, not just their titles',async()=>{
 const b=await book();
 const slip=(id:string,status:string,title:string)=>db.prepare("INSERT INTO suggestions(id,novel_id,origin,scope,action,payload,what,why,preview,fingerprint,status,created_at) VALUES(?,?,'ai','night','create_card',?,'','','',?,?,1)").run(id+b.id,b.id,JSON.stringify({kind:'idea',title,body:'The church hid it.'}),'slip:'+id+b.id,status);
 slip('open','slip','The struck bell');slip('gone','aside','The refused idea');
 asked=[];await b.run('beats');
 const sent=asked.at(-1)!.content;
 expect(sent).toContain('“Ines Marrow”: Keeps the light.');expect(sent).toContain('“Tam Marrow”: Owes money.');
 expect(sent).toContain('The struck bell: The church hid it.');expect(sent).not.toContain('The refused idea');
});
it('shares the room fairly when there are many cards',async()=>{
 const {everyCard}=await import('../src/lib/server/desk/table'),b=await book();
 for(let i=0;i<60;i++)await json('POST',b.root+'/cards',{type:'setting',title:'Place '+i,body:'x'.repeat(3000)});
 const text=everyCard(b.id);
 expect(text.length).toBeLessThan(30000);expect(text).toContain('“Place 59”');expect(text.indexOf('Ines Marrow')).toBeLessThan(text.indexOf('Place 0'));
});

it('keeps a review through Keep, says when the board has moved on, and drops it once its beats are gone',async()=>{
 const b=await book();let s=await b.run('beats');const first=s.beats[0];
 answers['Judge the structure']=()=>({summary:'The middle sags.',notes:[{beat:first.id,verdict:'strong',why:'It starts everything.',fix:''}]});
 s=await b.run('review');expect(s.review.changed).toBe(false);
 await b.act({action:'keep',ids:s.beats.map((x:any)=>x.id)});s=await b.state();
 expect(s.review.changed).toBe(false);expect(s.beats.find((x:any)=>x.title==='Nine bells').note.verdict).toBe('strong');
 await b.act({action:'undo-keep',batch:s.lastKept});s=await b.state();expect(s.review.changed).toBe(false);
 await b.act({action:'drop',id:s.beats[2].id});s=await b.state();expect(s.review.changed).toBe(true);
 await b.act({action:'drop',id:s.beats[1].id});s=await b.state();expect(s.review).toBeNull();expect(s.beats[0].note).toBeUndefined();
});

it('puts a beat in a scene that already exists, from pencil or after Keep, and leaves the scene alone on Undo',async()=>{
 const b=await book(),old=(await json('POST',b.root+'/cards',{type:'scene',title:'The old scene',parentId:b.one.id})).body.card;
 await json('PUT','cards/'+old.id+'/prose',{text:'Mine.',baseRev:(await json('GET','cards/'+old.id+'/prose')).body.rev});
 let s=await b.run('beats');const [nine,tam]=s.beats;
 expect(s.scenes).toEqual([{id:old.id,title:'The old scene',chapter:b.one.id,inside:'The count'}]);expect(s.plots).toEqual([]);
 expect((await b.act({action:'move',id:nine.id,lane:b.ines.id,chapter:b.one.id,scene:old.id})).status).toBe(200);
 expect((await b.act({action:'move',id:tam.id,lane:b.tam.id,chapter:'new:The channel',scene:old.id})).status).toBe(409);
 const before=types(b.id);
 await b.act({action:'keep',ids:[nine.id]});s=await b.state();
 expect(types(b.id)).toEqual({...before,beat:1});expect(s.beats.find((x:any)=>x.title==='Nine bells').scene.id).toBe(old.id);
 await b.act({action:'undo-keep',batch:s.lastKept});s=await b.state();
 expect(types(b.id)).toEqual(before);expect((await json('GET','cards/'+old.id+'/prose')).body.text).toBe('Mine.');
 // Dragged to another chapter, a pencil beat lets go of the scene it was going to join.
 await b.act({action:'move',id:nine.id,lane:b.ines.id,chapter:'new:The channel'});s=await b.state();
 expect(s.beats.find((x:any)=>x.id===nine.id).scene).toEqual({id:'',title:'Nine bells'});
 // After Keep it can still join. The empty scene the board made for it goes.
 await b.act({action:'move',id:nine.id,lane:b.ines.id,chapter:b.one.id});await b.act({action:'keep',ids:[nine.id,tam.id]});s=await b.state();
 const kept=s.beats.find((x:any)=>x.title==='Nine bells'),two=s.beats.find((x:any)=>x.title==='Tam rows out');expect(kept.scene.id).not.toBe(old.id);
 expect((await b.act({action:'move',id:kept.id,lane:b.ines.id,chapter:b.one.id,scene:old.id})).status).toBe(200);
 await b.act({action:'move',id:two.id,lane:b.tam.id,chapter:b.one.id,scene:old.id});s=await b.state();
 expect(s.scenes.map((x:any)=>x.id)).toEqual([old.id]);expect(s.beats.filter((x:any)=>x.scene?.id===old.id)).toHaveLength(2);
 expect([two.id,kept.id].map(i=>s.beats.find((x:any)=>x.id===i).chapter)).toEqual([b.one.id,b.one.id]);
 // And out again, to a scene of its own, even as the last beat to leave.
 await b.act({action:'move',id:kept.id,lane:b.ines.id,chapter:b.one.id,scene:'own'});
 await b.act({action:'move',id:two.id,lane:b.tam.id,chapter:b.one.id,scene:'own'});s=await b.state();
 const out=s.beats.find((x:any)=>x.id===two.id);expect(out.scene.id).not.toBe(old.id);expect(out.chapter).toBe(b.one.id);expect(s.beats.some((x:any)=>x.scene?.id===old.id)).toBe(false);expect(s.scenes.some((x:any)=>x.id===old.id)).toBe(true);
 expect((await json('GET','cards/'+old.id+'/prose')).body.text).toBe('Mine.');
});
it('never clears away a scene the writer has started, or one the board did not make',async()=>{
 const b=await book(),mine=(await json('POST',b.root+'/cards',{type:'scene',title:'Mine',parentId:b.one.id})).body.card;
 let s=await b.run('beats');await b.act({action:'keep',ids:[s.beats[0].id]});s=await b.state();
 const beat=s.beats.find((x:any)=>!x.pencil),first=beat.scene.id;
 await json('PUT','cards/'+first+'/prose',{text:'Begun.',baseRev:(await json('GET','cards/'+first+'/prose')).body.rev});
 await b.act({action:'move',id:beat.id,lane:b.ines.id,chapter:b.one.id,scene:mine.id});
 await b.act({action:'move',id:beat.id,lane:b.ines.id,chapter:b.one.id,scene:first});
 expect((await b.state()).scenes.map((x:any)=>x.id).sort()).toEqual([first,mine.id].sort());
});

it('lists scenes under their plots, and lets a beat join one that has no chapter yet',async()=>{
 const plots=await import('../src/lib/server/subplots/service'),{byPlot}=await import('../src/lib/desk');
 const b=await book(),plot=(title:string)=>{const p=plots.createSubplot(b.id,{title,premise:title+' happens.'});return plots.approve('subplot',p.id,p.rev) as any};
 const bell=plot('The bell'),ferry=plot('The ferry'),rope=plots.addElement(bell.id,{title:'The rope room'}) as any,crossing=plots.addElement(ferry.id,{title:'The crossing'}) as any;
 const loose=(await json('POST',b.root+'/cards',{type:'scene',title:'Breakfast',parentId:b.one.id})).body.card;
 let s=await b.run('beats');
 const shown=()=>byPlot(s.scenes as {id:string;title:string}[],s.plots).map(g=>[g.title,g.scenes.map(x=>x.title+(x.also.length?' + '+x.also.join():''))]);
 expect(shown()).toEqual([['The bell',['The rope room']],['The ferry',['The crossing']],['Not in a plot yet',['Breakfast']]]);
 // The beat waits in pencil where the scene is, and Keep makes no chapter for it.
 const nine=s.beats.find((x:any)=>x.title==='Nine bells'),chapters=types(b.id).chapter;
 expect((await b.act({action:'move',id:nine.id,lane:b.ines.id,chapter:'',scene:crossing.scene_id})).status).toBe(200);s=await b.state();
 expect(s.beats.find((x:any)=>x.id===nine.id)).toMatchObject({chapter:'',scene:{id:crossing.scene_id,title:'The crossing'}});
 expect((await b.act({action:'keep',ids:[nine.id]})).status).toBe(200);s=await b.state();
 let kept=s.beats.find((x:any)=>x.title==='Nine bells');expect(kept).toMatchObject({pencil:false,chapter:'',lane:b.ines.id,scene:{id:crossing.scene_id}});expect(types(b.id).chapter).toBe(chapters);
 // A kept beat crosses to a scene in another plot, and to one with a chapter and back.
 for(const [scene,chapter] of [[rope.scene_id,''],[loose.id,b.one.id],[crossing.scene_id,'']]){
  expect((await b.act({action:'move',id:kept.id,lane:b.ines.id,chapter,scene})).status).toBe(200);s=await b.state();
  kept=s.beats.find((x:any)=>x.id===kept.id);expect(kept).toMatchObject({chapter,scene:{id:scene}});
 }
 expect(s.scenes.map((x:any)=>x.title).sort()).toEqual(['Breakfast','The crossing','The rope room']);
 expect((await b.act({action:'move',id:kept.id,lane:b.ines.id,chapter:''})).status).toBe(400);
 // A scene with no plot of its own takes the plot of its beats, and is listed once when they disagree.
 const point=(id:string,text:string)=>(plots.addTP(id,{text}) as any).id,add=async(title:string)=>(await json('POST',b.root+'/cards',{type:'beat',title,parentId:loose.id})).body.card.id;
 for(const [id,text] of [[bell.id,'It rings.'],[ferry.id,'It sinks.']])db.prepare('INSERT INTO turning_point_beats VALUES(?,?)').run(point(id,text),await add(text));
 s=await b.state();expect(shown()).toEqual([['The bell',['The rope room','Breakfast + The ferry']],['The ferry',['The crossing']]]);
 expect((await json('GET',b.root+'/scene-plots')).body).toEqual(s.plots);
});

it('puts a description the writer typed into the beat word for word, through Keep',async()=>{
 const b=await book(),about='Ines climbs to the lamp room; the glass is two degrees too warm, and nobody below has noticed.\n\n“It rang,” she says. '+'The stairs count themselves, slowly. '.repeat(190).trim();
 const said='Call this The warm glass, put it with Ines. The description is the following: '+about;
 let words:unknown;const reply=(title:string)=>(content:string)=>{
  const typed=[...content.slice(content.indexOf('in numbered pieces:')).matchAll(/^(\d+)\. (.*)$/gm)],first=typed.findIndex(m=>m[2].startsWith('Ines climbs'))+1;
  return {beats:[{title,what:'Ines finds the lamp warm.',words:words===undefined?[first,typed.length]:words,lane:b.ines.id,chapter:b.one.id,scene:'The lamp room'}]};
 };
 answers['Decide what they want']=()=>({kind:'beats'});answers['Break the plot into beats']=reply('The warm glass');
 const ask=async(text=said)=>{expect((await b.act({action:'ask',text})).status).toBe(200);return b.settled()};
 let s=await ask();expect(s.beats).toHaveLength(1);expect(s.beats[0]).toMatchObject({title:'The warm glass',body:about,lane:b.ines.id,chapter:b.one.id});
 // Sent twice, it is there once. Another description under the same title is not lost.
 s=await ask();expect(s.beats).toHaveLength(1);
 s=await ask('Call this The warm glass: Ines climbs down again.');expect(s.beats.map((x:any)=>x.body)).toEqual([about,'Ines climbs down again.']);
 await b.act({action:'keep',ids:[s.beats[0].id]});s=await b.state();expect(s.beats.find((x:any)=>!x.pencil).body).toBe(about);
 // Numbers that point at nothing fall back to what the model wrote.
 for(const [i,bad] of [null,[0,3],[4,2],[1,999],'all'].entries()){words=bad;answers['Break the plot into beats']=reply('Try '+i);s=await ask('Suggest one more.');expect(s.beats.find((x:any)=>x.title==='Try '+i).body).toBe('Ines finds the lamp warm.')}
});

it('lays every one of many typed beats, word for word, across chapters old and new, and says what it left out',async()=>{
 const b=await book(),two=(await json('POST',b.root+'/cards',{type:'chapter',title:'The channel'})).body.card,homes=[[b.one.id,''],[two.id,''],[null,'Over the steeple'],[null,'']] as const;
 const told=Array.from({length:30},(_,i)=>`Moment ${i+1}, and the tide is ${i} feet; Ines writes it down. Nobody asks her why.`);
 const intro='Spread these beats over several chapters in the order you think works best.',said=intro+'\n\n'+told.map((t,i)=>(i+1)+'. '+t).join('\n');
 let edit=(beats:any[])=>beats;
 answers['Decide what they want']=()=>({kind:'beats'});
 answers['Break the plot into beats']=content=>{
  expect(content).toContain('"number":2');
  const typed=[...content.slice(content.indexOf('in numbered pieces:')).matchAll(/^(\d+)\. (.*)$/gm)].map(m=>m[2]);
  return {beats:edit(told.map((_,i)=>{const [chapter,chapter_title]=homes[i%4],first=typed.findIndex(t=>t==='Moment '+(i+1)+',')+1;return {title:'Moment '+(i+1),what:'Short.',words:[first,first+4-1],lane:b.ines.id,chapter,chapter_title,scene:'Scene '+(i+1)}}))};
 };
 const ask=async()=>{expect((await b.act({action:'ask',text:said})).status).toBe(200);return b.settled()};
 let s=await ask();
 for(const [i,t] of told.entries())expect(s.beats.find((x:any)=>x.title==='Moment '+(i+1)).body).toBe(t);
 expect(s.beats).toHaveLength(30);expect(new Set(s.beats.map((x:any)=>x.chapter)).size).toBeGreaterThan(3);expect(s.reply).toBe('Not put in any beat: “'+intro+'”');expect(s.reply).not.toContain('Moment');
 await b.act({action:'keep',ids:s.beats.map((x:any)=>x.id)});s=await b.state();
 expect(s.beats.map((x:any)=>x.body).sort()).toEqual([...told].sort());expect(s.beats.every((x:any)=>!x.pencil&&x.scene)).toBe(true);expect(s.reply).toBe('');
 await b.act({action:'undo-keep',batch:s.lastKept});for(const x of (await b.state()).beats)await b.act({action:'drop',id:x.id});
 // One the model forgets is named, and one that reaches into the next beat does not swallow it.
 edit=beats=>beats.filter((_,i)=>i!==4).map((x,i)=>i===1?{...x,words:[x.words[0]-1,x.words[1]]}:i===0?{...x,words:[x.words[0],x.words[1]]}:x);s=await ask();
 expect(s.beats).toHaveLength(29);expect(s.reply).toContain(told[4]);
 // A tail the model cut off mid-sentence is named however short it is.
 for(const x of s.beats)await b.act({action:'drop',id:x.id});
 edit=beats=>beats.map((x,i)=>i===7?{...x,words:[x.words[0],x.words[0]+1]}:x);s=await ask();expect(s.reply).toContain('“Ines writes it down. Nobody asks her why.”');
 expect((await b.act({action:'ask',text:'a'.repeat(20001)})).status).toBe(400);
});
