import {beforeEach,expect,it} from 'vitest';
const db=(await import('../src/lib/server/db')).default;
const routes=await import('../src/routes/api/[...path]/+server');
const ai=await import('../src/lib/server/ai/api');
let answers:Record<string,(content:string)=>unknown>,asked:{system:string;content:string}[];
const provider:any={async *stream(o:any){
 const content=o.messages[0].content;asked.push({system:o.system,content});
 for(const [key,answer] of Object.entries(answers))if(o.system.includes(key)){const out=await answer(content);yield typeof out==='string'?out:JSON.stringify(out);return}
 throw Error('Unexpected request: '+o.system.slice(-300));
}};
async function json(method:string,path:string,body?:unknown){
 const url=new URL('http://localhost/api/'+path),request=new Request(url,{method,...(body===undefined?{}:{body:JSON.stringify(body),headers:{'content-type':'application/json'}})});
 const r:Response=await (routes as any)[method]({request,url,params:{path:url.pathname.slice(5)}});return {status:r.status,body:await r.json()};
}
async function book(){
 const id=(await json('POST','novels',{title:'The Ninth Bell'})).body.novel.id,root='novels/'+id;
 const add=async(type:string,title:string,body='',parentId?:string,more:object={})=>(await json('POST',root+'/cards',{type,title,body,parentId,...more})).body.card;
 const at=(place:string)=>{
  const state=async(q='')=>(await json('GET',root+'/'+place+q)).body,act=(body:object)=>json('POST',root+'/'+place,body);
  const settled=async(q='')=>{for(let i=0;i<400;i++){const s=await state(q);if(!s.working)return s;await new Promise(r=>setTimeout(r,5))}throw Error('never finished')};
  return {state,act,settled,ask:async(body:object,q='')=>{const r=await act(body);expect([r.status,r.body.error]).toEqual([200,undefined]);return settled(q)}};
 };
 const card=async(x:string)=>(await json('GET','cards/'+x)).body.card;
 const prose=async(x:string)=>(await json('GET','cards/'+x+'/prose')).body.text;
 const put=async(x:string,text:string)=>{const {rev}=(await json('GET','cards/'+x+'/prose')).body;expect((await json('PUT','cards/'+x+'/prose',{text,baseRev:rev})).status).toBe(200)};
 return {id,root,add,night:at('night'),setup:at('setup'),stack:at('stack'),board:at('board'),card,prose,put};
}
const linksOf=(from:string)=>(db.prepare('SELECT l.label,b.title t FROM links l JOIN cards b ON b.id=l.to_id WHERE l.from_id=? ORDER BY l.label,b.title').all(from) as any[]).map(l=>l.label+' '+l.t);
beforeEach(()=>{
 if(!db.memory)throw Error('Test database must be in memory');
 asked=[];answers={};ai.setProviderFactory(()=>provider);
 db.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES('ai',?)").run(JSON.stringify({provider:'openai',modelWrite:'writer',modelStruct:'light'}));
});

it('offers three wounds for a card that exists, keeps the one chosen, and puts it back',async()=>{
 answers['Offer three options for this one heading']=()=>({options:['He left his brother.','He lied to his father.','He ran.'].map(text=>({text,why:'It hurts.'}))});
 const b=await book(),tam=await b.add('character','Tam Marrow','Owes money.\n\n## Want\n\nTo get home.\n');
 let s=await b.night.ask({action:'build',card:tam.id,heading:'Wound',text:'about family'}),slip=s.slips[0];
 expect(slip).toMatchObject({kind:'edits',status:'slip',choice:true});expect(slip.edits).toHaveLength(3);
 expect(asked[0].content).toContain('about family');expect(asked[0].content).toContain('To get home');
 // Nothing is chosen for them, so there is nothing to keep yet.
 expect((await b.night.act({action:'edit-keep',id:slip.id})).status).toBe(409);
 await b.night.act({action:'edit-tick',id:slip.id,index:0,off:false});await b.night.act({action:'edit-tick',id:slip.id,index:1,off:false});
 s=await b.night.state();expect(s.slips[0].edits.map((e:any)=>!e.off)).toEqual([false,true,false]);
 await b.night.act({action:'edit-text',id:slip.id,index:1,text:'He lied to his father, once.'});
 expect((await b.night.act({action:'edit-keep',id:slip.id})).status).toBe(200);
 expect((await b.card(tam.id)).body).toBe('Owes money.\n\n## Want\n\nTo get home.\n\n## Wound\n\nHe lied to his father, once.\n\n');
 expect((await b.night.act({action:'edit-undo',id:slip.id})).status).toBe(200);
 expect((await b.card(tam.id)).body).toBe(tam.body);
 // Asking again shows it what was not chosen, so it can go somewhere new.
 await b.night.ask({action:'build',card:tam.id,heading:'Wound'});expect(asked.at(-1)!.content).toContain('He ran.');
});
it('never replaces a heading the writer has changed meanwhile, or undoes past their words',async()=>{
 answers['Offer three options for this one heading']=()=>({options:[{text:'To be forgiven.'}]});
 const b=await book(),tam=await b.add('character','Tam','## Want\n\nMoney.\n');
 const s=await b.night.ask({action:'build',card:tam.id,heading:'Want'}),id=s.slips[0].id;
 expect(s.slips[0].edits[0]).toMatchObject({how:'replace',was:'Money.'});
 await b.night.act({action:'edit-tick',id,index:0,off:false});
 await json('PATCH','cards/'+tam.id,{body:'## Want\n\nMy own words.\n',baseRev:tam.rev});
 expect((await b.night.act({action:'edit-keep',id})).status).toBe(409);expect((await b.card(tam.id)).body).toContain('My own words.');
 await json('PATCH','cards/'+tam.id,{body:'## Want\n\nMoney.\n',baseRev:(await b.card(tam.id)).rev});
 expect((await b.night.act({action:'edit-keep',id})).status).toBe(200);
 const kept=await b.card(tam.id);await json('PATCH','cards/'+tam.id,{body:kept.body+'More of mine.',baseRev:kept.rev});
 expect((await b.night.act({action:'edit-undo',id})).status).toBe(409);expect((await b.card(tam.id)).body).toContain('More of mine.');
});
it('builds up a whole card of any kind from the chat, adding to what is there',async()=>{
 answers['thinking out loud. Decide']=()=>({kind:'build',subject:'the salt tax'});
 answers['Build up this card as a whole']=()=>({parts:[{heading:'',text:'It is paid in fish.',quote:'paid in fish'},{heading:'Who pays',text:'Everyone but the keeper.',quote:''}]});
 const b=await book(),rule=await b.add('rule','The Salt Tax','A tenth of the catch.\n\n## Who pays\n\nThe boats.\n');
 let s=await b.night.ask({action:'think',text:'Fill out the salt tax. It is paid in fish.'});
 expect(s.slips[0].edits.map((e:any)=>[e.heading,e.how,e.yours])).toEqual([['','add',true],['Who pays','add',false]]);
 await b.night.act({action:'edit-tick',id:s.slips[0].id,index:0,off:true});await b.night.act({action:'edit-keep',id:s.slips[0].id});
 expect((await b.card(rule.id)).body).toBe('A tenth of the catch.\n\n## Who pays\n\nThe boats.\n\nEveryone but the keeper.\n\n');
 answers['thinking out loud. Decide']=()=>({kind:'build',subject:'nothing here'});
 s=await b.night.ask({action:'think',text:'Fill out the thing.'});expect(s.reply).toContain('Build up a card');
});
it('builds up the premise with the legacy craft prompt, and refuses scenes',async()=>{
 answers['Build up this card as a whole']=()=>({parts:[{heading:'',text:'A bell counts the living.'}]});
 const b=await book(),premise=await b.add('premise','Premise','A harbour town.');expect((await b.night.state()).builds.map((c:any)=>c.id)).toContain(premise.id);
 const s=await b.night.ask({action:'build',card:premise.id});expect(asked[0].system).toContain('Expand the premise or outline');
 await b.night.act({action:'edit-keep',id:s.slips[0].id});expect((await b.card(premise.id)).body).toContain('A bell counts the living.');
 const chapter=await b.add('chapter','One'),scene=await b.add('scene','Lamp','',chapter.id);
 expect((await b.night.act({action:'build',card:scene.id})).status).toBe(400);
});

const plan={plan:'Ines finds the ninth mark.',pov:'Ines',present:['Tam','Ines','Nobody Known'],place:'The Slip',features:['Ledger'],opens:'A wet rope.',closes:'A ninth bell.',preset:'Close and cold'};
it('sets up a scene with its plan, people, place, hooks and style, as one change',async()=>{
 answers['Set up this scene']=()=>plan;
 const b=await book(),ines=await b.add('character','Ines Marrow'),tam=await b.add('character','Tam');await b.add('setting','The Slip');await b.add('object','Ledger');await b.add('style','Close and cold','Short lines.',undefined,{subtype:'preset'});
 const chapter=await b.add('chapter','One'),scene=await b.add('scene','Lamp','',chapter.id),q='?scene='+scene.id;
 expect((await b.setup.state(q)).now).toMatchObject({pov:'',present:[],place:''});
 await json('POST','links',{fromId:scene.id,toId:tam.id,label:'POV'});
 const before=linksOf(scene.id),s=await b.setup.ask({action:'plan',scene:scene.id,text:'Ines, not Tam.'},q),slip=s.slip;
 expect(slip.edits.map((e:any)=>e.heading)).toEqual(['Scene plan','Point of view','There','Place','In the scene','Chapter opens on','Chapter closes on','Style']);
 expect(slip.body).toContain('Nobody Known');expect(linksOf(scene.id)).toEqual(before);
 expect((await b.setup.act({action:'edit-keep',id:slip.id})).status).toBe(200);
 expect(linksOf(scene.id)).toEqual(['POV Ines Marrow','features Ledger','present Tam','set in The Slip','uses_style Close and cold']);
 expect((await b.card(scene.id)).body).toBe(plan.plan);expect((await b.card(chapter.id)).fields).toMatchObject({opens:'A wet rope.',closes:'A ninth bell.'});
 expect((await b.setup.state(q)).now).toMatchObject({pov:'Ines Marrow',present:['Tam'],place:'The Slip',opens:'A wet rope.',style:'Close and cold'});
 expect((await b.setup.act({action:'edit-undo',id:slip.id})).status).toBe(200);
 expect(linksOf(scene.id)).toEqual(before);expect((await b.card(scene.id)).body).toBe('');expect((await b.card(scene.id)).fields).toEqual(scene.fields);expect((await b.card(chapter.id)).fields).toEqual(chapter.fields);
 expect(ines.id).toBeTruthy();
});
it('keeps a point of view the writer picked after a Keep',async()=>{
 answers['Set up this scene']=()=>({...plan,plan:'',present:[],place:null,features:[],opens:'',closes:'',preset:null});
 const b=await book();await b.add('character','Ines');const tam=await b.add('character','Tam'),chapter=await b.add('chapter','One'),scene=await b.add('scene','Lamp','',chapter.id);
 const s=await b.setup.ask({action:'plan',scene:scene.id},'?scene='+scene.id);await b.setup.act({action:'edit-keep',id:s.slip.id});expect(linksOf(scene.id)).toEqual(['POV Ines']);
 await json('POST','links',{fromId:scene.id,toId:tam.id,label:'POV'});
 expect((await b.setup.act({action:'edit-undo',id:s.slip.id})).status).toBe(409);expect(linksOf(scene.id)).toEqual(['POV Tam']);
});

it('finds a contradiction only when both sides are really in the book, and fixes the line',async()=>{
 answers['Find what this scene contradicts']=()=>({answer:'One thing does not fit.',issues:[
  {quote:'The lamp was out.',source:'The lamp is never put out.',conflicts:'The rule says it always burns.',replace:'The lamp burned low.'},
  {quote:'The rope was wet.',source:'Ropes are always dry here.',conflicts:'Made up.',replace:'The rope was dry.'},
  {quote:'Not in the scene.',source:'The lamp is never put out.',conflicts:'x',replace:'y'}]});
 const b=await book();await b.add('rule','The lamp','The lamp is never put out.');const chapter=await b.add('chapter','One'),scene=await b.add('scene','Lamp','',chapter.id);
 const first='The lamp was out. The rope was wet.';await b.put(scene.id,first);
 const s=await b.stack.ask({action:'clash',scenes:[scene.id]});
 expect(s.head.found).toHaveLength(1);expect(s.head.found[0]).toMatchObject({quote:'The lamp was out.',against:{title:'The lamp',quote:'The lamp is never put out.'}});expect(s.head.clash).toBe(true);
 expect(await b.prose(scene.id)).toBe(first);
 await b.stack.act({action:'keep',batch:s.head.batch});expect(await b.prose(scene.id)).toBe('The lamp burned low. The rope was wet.');
 await b.stack.act({action:'undo',batch:s.head.batch});expect(await b.prose(scene.id)).toBe(first);
 answers['Find what this scene contradicts']=()=>({answer:'Fine.',issues:[]});
 expect((await b.stack.ask({action:'clash',scenes:[scene.id]})).reply).toContain('no contradiction');
});
it('lists loose ends from quoted lines, and pencils a payoff onto the board',async()=>{
 answers['List every setup']=content=>({lines:JSON.parse(content).pieces.flatMap((p:any)=>p.title==='Lamp'?[{piece:p.piece,quote:'She hid the key under the stair.',kind:'setup'},{piece:p.piece,quote:'Never written.',kind:'setup'}]:[{piece:p.piece,quote:'The rope snapped and he fell free.',kind:'escape'}])});
 answers['Say which of these are still open']=content=>{const {lines}=JSON.parse(content);expect(lines).toHaveLength(2);return {answer:'The key never comes back.',ends:[{line:1,state:'open',why:'No one uses it.',ideas:[{title:'The key turns',what:'Tam finds the key.',scene:'Slip'}]},{line:2,state:'unearned',why:'No one frayed the rope.',ideas:[]}]}};
 const b=await book(),chapter=await b.add('chapter','One'),lamp=await b.add('scene','Lamp','',chapter.id),slip=await b.add('scene','Slip','',chapter.id);
 await b.put(lamp.id,'She hid the key under the stair.');await b.put(slip.id,'The rope snapped and he fell free.');
 let s=await b.stack.ask({action:'loose'});
 expect(s.head.ends.map((e:any)=>[e.title,e.kind,e.state])).toEqual([['Lamp','setup','open'],['Slip','escape','unearned']]);
 const pin={action:'pin',id:s.head.id,end:0,idea:0};
 expect((await b.stack.act(pin)).status).toBe(200);expect((await b.stack.act(pin)).status).toBe(409);
 const beat=(await b.board.state()).beats[0];expect(beat).toMatchObject({title:'The key turns',body:'Tam finds the key.',pencil:true,kind:'payoff',scene:{id:slip.id}});
 expect((await b.board.act({action:'keep',ids:[beat.id]})).status).toBe(200);
 expect(db.prepare("SELECT subtype,parent_id FROM cards WHERE novel_id=? AND type='beat'").get(b.id)).toEqual({subtype:'payoff',parent_id:slip.id});
 s=await b.stack.state();expect(s.head.ends[0].ideas[0].pinned).toBe(true);
});

const sample='The rope was wet. She did not say so. Nobody did.';
it('learns rules from a sample for the book, a character and a new scene style',async()=>{
 answers['Describe how this sample is written']=()=>({title:'Flat and wet',parts:[{heading:'Do',text:'Short plain sentences.'},{heading:'Don\'t',text:'Explain feelings.'}],dialogue:'Clipped.',interior:'She states facts.'});
 const b=await book(),style=db.prepare("SELECT * FROM cards WHERE novel_id=? AND type='style' AND subtype='book'").get(b.id) as any,ines=await b.add('character','Ines');
 let s=await b.night.ask({action:'style',for:'book',sample});await b.night.act({action:'edit-keep',id:s.slips.at(-1).id});
 let body=(await b.card(style.id)).body;expect(body).toMatch(/## Do\n\nShort plain sentences\.[\s\S]*## Sample passages\n\nThe rope was wet\. She did not say so\. Nobody did\./);
 await b.night.act({action:'edit-undo',id:s.slips.at(-1).id});expect((await b.card(style.id)).body).toBe(style.body);
 s=await b.night.ask({action:'style',for:ines.id,sample});await b.night.act({action:'edit-keep',id:s.slips.at(-1).id});
 expect((await b.card(ines.id)).body).toBe('## Voice\n\n### Dialogue\n\nClipped.\n\n### Interior\n\nShe states facts.\n\n');
 s=await b.night.ask({action:'style',for:'preset',sample});await b.night.act({action:'edit-keep',id:s.slips.at(-1).id});
 const made=db.prepare("SELECT * FROM cards WHERE novel_id=? AND type='style' AND subtype='preset'").get(b.id) as any;expect(made.title).toBe('Flat and wet');expect(made.body).toContain(sample);
 expect((await b.night.act({action:'edit-undo',id:s.slips.at(-1).id})).status).toBe(200);expect(db.prepare('SELECT 1 FROM cards WHERE id=?').get(made.id)).toBeUndefined();
});
it('recommends scene styles, taking library text exactly',async()=>{
 const {libraryList}=await import('../src/lib/server/style/library'),entry=libraryList().find(e=>e.category==='scene-presets')!;
 answers['Offer three styles']=()=>({options:[{library:entry.category+'/'+entry.slug,why:'It fits.'},{library:'scene-presets/not-real',why:'x'},{library:null,title:'Tide',body:'## Do\n\nLet lines run long.',why:'Yours.'}]});
 const b=await book(),s=await b.night.ask({action:'style',for:'preset',text:'colder'}),slip=s.slips.at(-1);
 expect(slip.choice).toBe(true);expect(slip.edits.map((e:any)=>[e.title,e.text])).toEqual([[entry.title,entry.body.trim()],['Tide','## Do\n\nLet lines run long.']]);
});
