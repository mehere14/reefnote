import {afterEach,beforeEach,expect,it,vi} from 'vitest';
const db=(await import('../src/lib/server/db')).default;
const routes=await import('../src/routes/api/[...path]/+server');
const {resetPrompts}=await import('../src/lib/server/ai/prompts');
const {runAlternate}=await import('../src/lib/server/ai/theatre-alternate');
const {approve,addTP,getSubplot}=await import('../src/lib/server/subplots/service');

const sent:any[]=[];
async function json(method:string,path:string,body?:unknown){
 const url=new URL('http://localhost/api/'+path);
 const request=new Request(url,{method,...(body===undefined?{}:{body:JSON.stringify(body),headers:{'content-type':'application/json'}})});
 const r=await (routes as any)[method]({request,url,params:{path:url.pathname.slice(5)}}) as Response;
 return {status:r.status,body:await r.json()};
}
function model(reply:(prompt:string)=>unknown){
 vi.stubGlobal('fetch',vi.fn(async(_:string,init:RequestInit)=>{
  const body=JSON.parse(init.body as string);sent.push(body);
  return new Response('data: '+JSON.stringify({choices:[{delta:{content:JSON.stringify(reply(body.messages[1].content))}}]})+'\n\ndata: [DONE]\n\n');
 }));
}
const ref=(prompt:string,title:string)=>prompt.match(new RegExp('^\\[([CP]\\d+) [^\\n]*· '+title+'\\]','m'))![1];
const guilty=(who:string,why:string)=>(prompt:string)=>({reply:who+' stopped it. '+why,changes:[
 {kind:'edit',target:ref(prompt,'Petra'),part:'notes',find:'Nobody knows who stopped the tower clock.',text:who+' stopped the tower clock.',why},
 {kind:'edit',target:ref(prompt,'Night watch'),part:'prose',find:'',text:who+' was already on the stair.',why},
 {kind:'card',ref:'N1',type:'secret',title:'What '+who+' did',text:why,why},
 {kind:'link',from:'N1',label:'kept by',to:ref(prompt,who),why},
 {kind:'plot',target:ref(prompt,'Who stopped the clock'),part:'premise',text:who+' stopped the clock.',why},
 {kind:'point',target:ref(prompt,'Who stopped the clock'),text:who+' confesses.',why},
 {kind:'card',ref:'N2',type:'scene',target:ref(prompt,'The tide'),title:'The confession',text:who+' talks.',why},
 {kind:'edit',target:'N2',part:'prose',find:'',text:'It was me, said '+who+'.',why}]});
async function salt(){
 await json('PUT','settings',{provider:'openai',apiKey:'fictional',modelWrite:'writer',modelStruct:'struct',budget:20000});
 const {id}=(await json('POST','novels',{title:'The Salt Clock'})).body.novel,base='novels/'+id;
 const card=async(type:string,title:string,body:string,parentId?:string)=>(await json('POST',base+'/cards',{type,title,body,parentId})).body.card;
 const petra=await card('character','Petra','Petra repairs clocks. Nobody knows who stopped the tower clock.');
 const ivo=await card('character','Ivo','Ivo keeps the harbour lamp.');
 const chapter=await card('chapter','The tide',''),scene=await card('scene','Night watch','Petra climbs the tower.',chapter.id);
 const get=async(key:string)=>(await json('GET','cards/'+key)).body.card,prose=async(key:string)=>(await json('GET',`cards/${key}/prose`)).body;
 const write=async(key:string,text:string)=>{const r=await json('PUT',`cards/${key}/prose`,{text,baseRev:(await prose(key)).rev});expect(r.status).toBe(200)};
 const edit=async(key:string,body:string)=>{const r=await json('PATCH','cards/'+key,{body,baseRev:(await get(key)).rev});expect(r.status).toBe(200)};
 await write(scene.id,'Petra found the clock stopped at nine.');
 const made=(await json('POST',base+'/subplots',{title:'Who stopped the clock',premise:'Nobody will say.',theme:'',start_state:'',end_state:''})).body;
 const plot=made.id||made.subplot?.id;
 approve('subplot',plot,getSubplot(plot).rev);
 const point=addTP(plot,{text:'Petra finds the clock stopped.'});approve('turning_point',point.id,point.rev);
 const post=(body:object)=>json('POST',base+'/alternates',body);
 const read=async(key:string)=>(await json('GET',base+'/alternates?id='+key)).body.alternate;
 const found=async(key:string)=>(await json('GET',base+`/alternates?id=${key}&view=discoveries`)).body.discoveries as any[];
 const finish=async(key:string)=>{const a=await read(key);await runAlternate(a.steps.at(-1).id);return read(key)};
 const explain=async(who:string,why:string)=>{
  model(guilty(who,why));
  let x=(await post({action:'start',title:who+' did it',premise:who+' stopped the clock.'})).body.alternate;
  x=await finish(x.id);
  expect(x.steps[0].blocked).toEqual([]);
  const r=await post({action:'keep',id:x.id,rev:x.rev,step:x.steps[0].id,items:x.steps[0].changes.map((c:any)=>c.ref)});
  expect(r.status,JSON.stringify(r.body)).toBe(200);
  return r.body.alternate;
 };
 const merge=async(x:any,items:object[])=>{
  const preview=await post({action:'preview',id:x.id,rev:x.rev,items});
  expect(preview.status,JSON.stringify(preview.body)).toBe(200);
  const done=await post({action:'merge',id:x.id,rev:x.rev,items,token:preview.body.preview.token,confirmed:true});
  expect(done.status,JSON.stringify(done.body)).toBe(200);
  return {preview:preview.body.preview,alternate:done.body.alternate};
 };
 return {id,base,petra,ivo,chapter,scene,plot,point,get,prose,write,edit,post,read,found,finish,explain,merge};
}
/** What the author would see, without revisions, dates and version history, which move forward on an undo. */
const story=(novel:string)=>JSON.stringify([
 db.prepare('SELECT id,type,title,body,fields,aliases,parent_id,position FROM cards WHERE novel_id=? ORDER BY id').all(novel),
 db.prepare('SELECT p.scene_id,p.text FROM scene_prose p JOIN cards c ON c.id=p.scene_id WHERE c.novel_id=? ORDER BY 1').all(novel),
 db.prepare('SELECT from_id,label,to_id FROM links WHERE novel_id=? ORDER BY 1,2,3').all(novel),
 db.prepare('SELECT id,title,premise,start_state,end_state,status FROM subplots WHERE novel_id=? ORDER BY id').all(novel),
 db.prepare('SELECT t.id,t.text,t.status,t.review_reason FROM turning_points t JOIN subplots s ON s.id=t.subplot_id WHERE s.novel_id=? ORDER BY t.id').all(novel)]);
beforeEach(()=>{if(!db.memory)throw Error('Test database must be in memory');sent.length=0;resetPrompts()});
afterEach(()=>vi.unstubAllGlobals());
const key=(list:any[],kind:string,title:string)=>{const d=list.find(d=>d.kind===kind&&d.title.includes(title));if(!d)throw Error('No '+kind+' '+title+' in '+JSON.stringify(list));return d};

it('DT-38 • brings in only the selected discoveries after a preview, then restores the book',async()=>{
 const {id,petra,scene,plot,found,explain,merge,post,get,prose,read}=await salt();
 const x=await explain('Petra','She wanted the night to last.'),before=story(id),list=await found(x.id);
 expect(list.map(d=>d.state)).toEqual(list.map(()=>'ready'));
 const items=[key(list,'notes','Petra'),key(list,'card','What Petra did'),key(list,'link','What Petra did')].map(d=>({key:d.key}));
 const preview=await post({action:'preview',id:x.id,rev:x.rev,items});
 expect(preview.body.preview.changes).toContainEqual({kind:'notes',title:'Petra',before:'Petra repairs clocks. Nobody knows who stopped the tower clock.',after:'Petra repairs clocks. Petra stopped the tower clock.'});
 expect(story(id)).toBe(before);
 expect((await post({action:'merge',id:x.id,rev:x.rev,items,token:preview.body.preview.token})).status).toBe(400);
 const {alternate}=await merge(x,items);
 expect((await get(petra.id)).body).toBe('Petra repairs clocks. Petra stopped the tower clock.');
 const secret=db.prepare("SELECT id FROM cards WHERE novel_id=? AND title='What Petra did'").pluck().get(id);
 expect(db.prepare('SELECT label FROM links WHERE from_id=? AND to_id=?').pluck().get(secret,petra.id)).toBe('kept by');
 // Everything left unselected stays out of the book.
 expect((await prose(scene.id)).text).toBe('Petra found the clock stopped at nine.');
 expect(getSubplot(plot).premise).toBe('Nobody will say.');
 expect(db.prepare("SELECT count(*) FROM cards WHERE novel_id=? AND title='The confession'").pluck().get(id)).toBe(0);
 const after=await found(x.id);
 for(const {key:k} of items)expect(after.find(d=>d.key===k)?.state).toBe('same');
 const decision=()=>db.prepare('SELECT status,state FROM theatre_memory WHERE novel_id=? ORDER BY rowid DESC').get(id) as any;
 expect(decision().status).toBe('chosen');
 const undone=await post({action:'restore',id:x.id,rev:alternate.rev,merge:alternate.merges[0].id,confirmed:true});
 expect(undone.status,JSON.stringify(undone.body)).toBe(200);
 expect(story(id)).toBe(before);
 expect(decision().status).toBe('open');
 expect((await read(x.id)).merges[0].restored).toBe(true);
 expect((await post({action:'restore',id:x.id,rev:undone.body.alternate.rev,merge:alternate.merges[0].id,confirmed:true})).status).toBe(409);
});

it('DT-38 • merges prose, a new scene and plot changes, and undo clears the review flags they raised',async()=>{
 const {id,scene,plot,point,chapter,found,explain,merge,post,prose}=await salt();
 const x=await explain('Petra','She wanted the night to last.'),before=story(id),list=await found(x.id);
 // A new scene’s prose needs the scene.
 const words=list.find(d=>d.kind==='prose'&&d.title==='The confession');
 const lone=await post({action:'preview',id:x.id,rev:x.rev,items:[{key:words.key}]});
 expect([lone.status,lone.body.error]).toEqual([409,'Include “The confession” as well.']);
 const {alternate}=await merge(x,list.map(d=>({key:d.key})));
 expect((await prose(scene.id)).text).toBe('Petra found the clock stopped at nine.\n\nPetra was already on the stair.');
 const added=db.prepare("SELECT id,parent_id FROM cards WHERE novel_id=? AND title='The confession'").get(id) as any;
 expect(added.parent_id).toBe(chapter.id);
 expect((await prose(added.id)).text).toBe('It was me, said Petra.');
 expect(getSubplot(plot)).toMatchObject({premise:'Petra stopped the clock.',status:'approved'});
 expect(db.prepare('SELECT text FROM turning_points WHERE subplot_id=? ORDER BY position').pluck().all(plot)).toEqual(['Petra finds the clock stopped.','Petra confesses.']);
 // The earlier turning point may no longer fit the new premise.
 expect(db.prepare('SELECT status FROM turning_points WHERE id=?').pluck().get(point.id)).toBe('needs_review');
 const undone=await post({action:'restore',id:x.id,rev:alternate.rev,merge:alternate.merges[0].id,confirmed:true});
 expect(undone.status,JSON.stringify(undone.body)).toBe(200);
 expect(story(id)).toBe(before);
});

it('DT-38 • asks before touching anything that changed in the book, and undo never erases later work',async()=>{
 const {id,petra,ivo,scene,edit,write,get,prose,found,explain,merge,post}=await salt();
 const x=await explain('Ivo','He hid a late ferry.');
 await edit(petra.id,'Petra repairs clocks and sells rope. Nobody knows who stopped the tower clock.');
 await write(scene.id,'A new opening.');
 await json('DELETE','cards/'+ivo.id);
 const list=await found(x.id),notes=key(list,'notes','Petra'),link=key(list,'link','What Ivo did');
 expect(notes).toMatchObject({state:'changed',start:'Petra repairs clocks. Nobody knows who stopped the tower clock.',
  alternate:'Petra repairs clocks. Ivo stopped the tower clock.',book:'Petra repairs clocks and sells rope. Nobody knows who stopped the tower clock.',
  combined:'Petra repairs clocks and sells rope. Ivo stopped the tower clock.'});
 expect(link).toMatchObject({state:'blocked'});
 const before=story(id);
 const refused=await post({action:'preview',id:x.id,rev:x.rev,items:[{key:notes.key}]});
 expect(refused.status).toBe(409);expect(refused.body.error).toContain('Petra');
 expect((await post({action:'preview',id:x.id,rev:x.rev,items:[{key:link.key}]})).status).toBe(409);
 // A preview is void once the book moves again.
 const items=[{key:notes.key,use:'combined'}];
 const preview=(await post({action:'preview',id:x.id,rev:x.rev,items})).body.preview;
 await write(scene.id,'Another opening.');
 expect((await post({action:'merge',id:x.id,rev:x.rev,items,token:preview.token,confirmed:true})).status).toBe(409);
 await write(scene.id,'A new opening.');
 expect(story(id)).toBe(before);
 const {alternate}=await merge(x,items);
 expect((await get(petra.id)).body).toBe('Petra repairs clocks and sells rope. Ivo stopped the tower clock.');
 // The author keeps writing on that card. Undo names it and leaves everything alone.
 await edit(petra.id,'Petra left town.');
 const now=story(id),undo=await post({action:'restore',id:x.id,rev:alternate.rev,merge:alternate.merges[0].id,confirmed:true});
 expect(undo.status).toBe(409);expect(undo.body.error).toContain('Petra');
 expect(story(id)).toBe(now);
 expect((await prose(scene.id)).text).toBe('A new opening.');
});

it('DT-38 • the author can reword a discovery on the way in',async()=>{
 const {id,petra,get,found,explain,merge}=await salt();
 const x=await explain('Petra','She wanted the night to last.'),list=await found(x.id);
 await merge(x,[{key:key(list,'notes','Petra').key,text:'Petra repairs clocks. She will not say who stopped this one.'}]);
 expect((await get(petra.id)).body).toBe('Petra repairs clocks. She will not say who stopped this one.');
 expect(db.prepare('SELECT note FROM versions WHERE card_id=? ORDER BY created_at DESC,id DESC').pluck().get(petra.id)).toContain('Petra did it');
 expect(id).toBeTruthy();
});

it('DT-38 • replays from an earlier choice and leaves the first alternate as it was',async()=>{
 const {id,petra,base,explain,post,read,finish}=await salt();
 let x=await explain('Petra','She wanted the night to last.');
 x=(await post({action:'write',id:x.id,rev:x.rev,item:petra.id,part:'notes',text:'Petra confesses at dawn.'})).body.alternate;
 model(()=>({reply:'A later thought.',changes:[]}));
 await post({action:'ask',id:x.id,rev:x.rev,text:'And then?'});
 x=await finish(x.id);
 expect(x.choices.map((c:any)=>c.by)).toEqual(['co-writer','author']);
 const before=story(id),notes=async(key:string)=>(await json('GET',`${base}/alternates?id=${key}&item=${petra.id}`)).body.item.notes;
 const again=await post({action:'branch',id:x.id,rev:x.rev,upto:1,title:'Petra stays silent'});
 expect(again.status,JSON.stringify(again.body)).toBe(200);
 const y=again.body.alternate;
 expect(y).toMatchObject({title:'Petra stays silent',premise:x.premise,from:{title:'Petra did it',choices:1}});
 expect(y.id).not.toBe(x.id);
 // It keeps the first choice and the exchange behind it, and nothing that came later.
 expect(await notes(y.id)).toBe('Petra repairs clocks. Petra stopped the tower clock.');
 expect(y.steps.map((s:any)=>s.reply)).toEqual(['Petra stopped it. She wanted the night to last.']);
 expect(y.steps[0].changes.every((c:any)=>c.kept)).toBe(true);
 const zero=(await post({action:'branch',id:x.id,rev:x.rev,upto:0,title:'From the start'})).body.alternate;
 expect([zero.kept,zero.steps.length]).toEqual([0,0]);
 expect(await notes(zero.id)).toContain('Nobody knows');
 expect((await post({action:'branch',id:x.id,rev:x.rev,upto:3,title:'Too far'})).status).toBe(400);
 expect(await notes(x.id)).toBe('Petra confesses at dawn.');
 expect((await read(x.id)).steps).toHaveLength(2);
 expect(story(id)).toBe(before);
});

it('DT-38 • compares two alternates and quotes each side for what follows',async()=>{
 const {id,base,explain,post}=await salt();
 const a=await explain('Petra','She wanted the night to last.'),b=await explain('Ivo','He hid a late ferry.');
 const before=story(id);
 const {comparison}=(await json('GET',`${base}/alternates?id=${a.id}&with=${b.id}`)).body;
 expect(comparison).toMatchObject({left:'Petra did it',right:'Ivo did it',sameStart:true});
 expect(comparison.items).toContainEqual({kind:'notes',title:'Petra',start:'Petra repairs clocks. Nobody knows who stopped the tower clock.',
  left:'Petra repairs clocks. Petra stopped the tower clock.',right:'Petra repairs clocks. Ivo stopped the tower clock.'});
 expect(comparison.items).toContainEqual(expect.objectContaining({kind:'card',title:'What Ivo did',left:null}));
 sent.length=0;
 model(()=>({outcomes:[
  {about:'Motive',left:'A gift of time',leftQuote:'She wanted the night to last.',right:'A cover-up',rightQuote:'He hid a late ferry.'},
  {about:'Invented',left:'x',leftQuote:'Petra sailed away.',right:'y',rightQuote:'He hid a late ferry.'}],shared:[]}));
 const r=await post({action:'contrast',id:a.id,rev:a.rev,with:b.id});
 expect(r.status,JSON.stringify(r.body)).toBe(200);
 expect(r.body.contrast.outcomes.map((o:any)=>o.about)).toEqual(['Motive']);
 expect(r.body.contrast.unverified).toEqual(['Invented']);
 expect(sent).toHaveLength(1);
 expect(story(id)).toBe(before);
 const other=(await json('POST','novels',{title:'Other'})).body.novel;
 expect((await json('GET',`novels/${other.id}/alternates?id=${a.id}&with=${b.id}`)).status).toBe(404);
});
