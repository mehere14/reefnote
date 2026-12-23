import {beforeEach,expect,it} from 'vitest';
const db=(await import('../src/lib/server/db')).default;
const routes=await import('../src/routes/api/[...path]/+server');
const ai=await import('../src/lib/server/ai/api');
const {bringBack,exactly,lostLines}=await import('../src/lib/desk');
let answers:Record<string,(content:string)=>unknown>;
const provider:any={async *stream(o:any){
 for(const [key,answer] of Object.entries(answers))if(o.system.includes(key)){const out=await answer(o.messages[0].content);yield typeof out==='string'?out:JSON.stringify(out);return}
 throw Error('Unexpected request: '+o.system.slice(0,80));
}};
async function json(method:string,path:string,body?:unknown){
 const url=new URL('http://localhost/api/'+path),request=new Request(url,{method,...(body===undefined?{}:{body:JSON.stringify(body),headers:{'content-type':'application/json'}})});
 const r:Response=await (routes as any)[method]({request,url,params:{path:url.pathname.slice(5)}});return {status:r.status,body:await r.json()};
}
async function book(){
 const id=(await json('POST','novels',{title:'The Ninth Bell'})).body.novel.id,root='novels/'+id;
 const add=async(type:string,title:string,body='',parentId?:string)=>(await json('POST',root+'/cards',{type,title,body,parentId})).body.card;
 const ines=await add('character','Ines Marrow','Ines is 38. She keeps the light.'),chapter=await add('chapter','One');
 const put=async(sceneId:string,text:string)=>{const p=(await json('GET','cards/'+sceneId+'/prose')).body;expect((await json('PUT','cards/'+sceneId+'/prose',{text,baseRev:p.rev})).status).toBe(200)};
 const scene=async(title:string,text:string)=>{const s=await add('scene',title,'',chapter.id);await put(s.id,text);return s};
 const a=await scene('Lamp','She was thirty-eight that winter. The lamp burned.'),b=await scene('Slip','“You’re forty,” said Sel. The rope was wet.');
 const state=async(q='')=>(await json('GET',root+'/stack'+q)).body,act=(body:object)=>json('POST',root+'/stack',body);
 const settled=async()=>{for(let i=0;i<400;i++){const s=await state();if(!s.working)return s;await new Promise(r=>setTimeout(r,5))}throw Error('never finished')};
 const prose=async(x:string)=>(await json('GET','cards/'+x+'/prose')).body.text;
 return {id,root,ines,a,b,put,state,act,settled,prose,body:async()=>(await json('GET','cards/'+ines.id)).body.card.body};
}
beforeEach(()=>{
 if(!db.memory)throw Error('Test database must be in memory');
 ai.setProviderFactory(()=>provider);
 db.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES('ai',?)").run(JSON.stringify({provider:'openai',modelWrite:'writer',modelStruct:'light'}));
 answers={'names one fact or decision':content=>({lines:JSON.parse(content).pieces.flatMap((p:any)=>p.title==='Ines Marrow'?[{piece:p.piece,quote:'Ines is 38.',says:'38'}]:p.title==='Lamp'?[{piece:p.piece,quote:'She was thirty-eight that winter.',says:'38'},{piece:p.piece,quote:'Never written.',says:'x'}]:p.title==='Slip'?[{piece:p.piece,quote:'"You\'re forty," said Sel.',says:'40'}]:[])})};
});
it('quotes every line about a fact, lights the odd one, and keeps and undoes the fix',async()=>{
 answers['find the lines that disagree']=content=>({answer:'Ines is 38, but Sel says forty.',odd:[{line:JSON.parse(content).lines.find((l:any)=>l.from==='Slip').line,why:'He says 40',replace:'“You’re thirty-eight,” said Sel.'}]});
 const b=await book();await b.act({action:'check',text:'How old is Ines?'});let s=await b.settled();
 expect(s.head.found.map((l:any)=>[l.title,l.odd])).toEqual([['Ines Marrow',false],['Lamp',false],['Slip',true]]);
 expect(s.head.found[2].quote).toBe('“You’re forty,” said Sel.');expect(await b.prose(b.b.id)).toContain('forty');
 expect((await b.act({action:'keep',batch:s.head.batch})).status).toBe(200);
 expect(await b.prose(b.b.id)).toBe('“You’re thirty-eight,” said Sel. The rope was wet.');
 expect((await b.act({action:'undo',batch:s.head.batch})).status).toBe(200);
 expect(await b.prose(b.b.id)).toBe('“You’re forty,” said Sel. The rope was wet.');
});
it('carries a decision into cards and scenes as one change, minus a line the writer left out',async()=>{
 answers['has made a decision']=()=>({answer:'Three lines change.',odd:[{line:1,why:'age',replace:'Ines is 41.'},{line:2,why:'age',replace:'She was forty-one that winter.'},{line:3,why:'age',replace:'“You’re forty-one,” said Sel.'}]});
 const b=await book();await b.act({action:'carry',text:'Ines is 41.'});let s=await b.settled();
 expect(s.set).toHaveLength(3);const lamp=s.set.find((x:any)=>x.title==='Lamp');
 await b.act({action:'swap',id:lamp.id,index:0,off:true});
 await b.act({action:'keep',batch:s.head.batch});
 expect(await b.body()).toBe('Ines is 41. She keeps the light.');expect(await b.prose(b.b.id)).toContain('forty-one');expect(await b.prose(b.a.id)).toContain('thirty-eight');
 await b.act({action:'undo',batch:s.head.batch});
 expect(await b.body()).toBe('Ines is 38. She keeps the light.');expect(await b.prose(b.b.id)).toContain('“You’re forty,”');
});
it('changes everything or nothing when a scene was edited meanwhile',async()=>{
 answers['has made a decision']=()=>({answer:'Two.',odd:[{line:1,replace:'Ines is 41.'},{line:3,replace:'“You’re forty-one,” said Sel.'}]});
 const b=await book();await b.act({action:'carry',text:'Ines is 41.'});let s=await b.settled();
 await b.put(b.b.id,'Mine now.');
 expect((await b.state()).set.find((x:any)=>x.title==='Slip').stale).toBe(true);
 expect((await b.act({action:'keep',batch:s.head.batch})).status).toBe(409);
 expect(await b.body()).toContain('38');expect(await b.prose(b.b.id)).toBe('Mine now.');
 await b.act({action:'drop',id:s.set.find((x:any)=>x.title==='Slip').id});
 expect((await b.act({action:'keep',batch:s.head.batch})).status).toBe(200);expect(await b.body()).toContain('41');
 const card=(await json('GET','cards/'+b.ines.id)).body.card;await json('PATCH','cards/'+b.ines.id,{body:'Rewritten.',baseRev:card.rev});
 expect((await b.act({action:'undo',batch:s.head.batch})).status).toBe(409);expect(await b.body()).toBe('Rewritten.');
});
it('rewrites one sample first, then the rest, and never keeps a scene that lost its middle',async()=>{
 let short=0;
 answers['Rewrite this scene in the voice']=content=>content.includes('“Slip”')&&short-->0?'Too short.':content.includes('“Lamp”')?'That winter she was thirty-eight, and the lamp burned.':'Sel said she was forty. The rope, he said, was wet.';
 const b=await book();await b.act({action:'voice',text:'Quieter.',scenes:[b.a.id,b.b.id]});let s=await b.settled();
 expect(s.set.map((x:any)=>x.title)).toEqual(['Lamp']);expect(s.head.left).toBe(1);
 short=2;await b.act({action:'go-on',id:s.head.id});s=await b.settled();
 expect(s.error).toContain('parts missing');expect(s.set).toHaveLength(1);expect(s.head.left).toBe(1);
 short=1;await b.act({action:'go-on',id:s.head.id});s=await b.settled();
 expect(s.set).toHaveLength(2);expect(s.head.left).toBe(0);expect(await b.prose(b.a.id)).toContain('She was thirty-eight');
 await b.act({action:'keep',batch:s.head.batch});expect(await b.prose(b.a.id)).toContain('That winter');expect(await b.prose(b.b.id)).toContain('Sel said');
 await b.act({action:'undo',batch:s.head.batch});expect(await b.prose(b.a.id)).toBe('She was thirty-eight that winter. The lamp burned.');
});
it('brings chosen lines back from an earlier version, and undoes that',async()=>{
 const b=await book();await b.put(b.a.id,'The lamp burned low.');
 let s=await b.state('?scene='+b.a.id);
 const version=s.versions.find((v:any)=>v.lost===2);expect(version).toBeTruthy();
 s=await b.state('?scene='+b.a.id+'&version='+version.id);
 expect(s.earlier.lost.map((l:any)=>l.text)).toEqual(['She was thirty-eight that winter.','The lamp burned.']);
 const r=await b.act({action:'back',scene:b.a.id,version:version.id,lines:[0]});
 expect(await b.prose(b.a.id)).toBe('She was thirty-eight that winter.\n\nThe lamp burned low.');
 await b.act({action:'undo',batch:r.body.batch});expect(await b.prose(b.a.id)).toBe('The lamp burned low.');
 expect((await b.act({action:'back',scene:b.b.id,version:version.id,lines:[0]})).status).toBe(404);
});
it('finds words despite quote marks, and puts lost lines where they stood',()=>{
 expect(exactly('He said “no.” Then “yes.”','"No."')).toBe('“no.”');expect(exactly('a. a.','a.')).toBe('');
 const old='One. Two. Three.\n\nFour.\n\nFive.';
 expect(lostLines(old,'One. Three.\n\nFive.').map(l=>l.text)).toEqual(['Two.','Four.']);
 expect(bringBack(old,'One. Three.\n\nFive.',[0,1])).toBe(old);
 expect(bringBack(old,'One. Three.\n\nFive.',[1])).toBe('One. Three.\n\nFour.\n\nFive.');
});
