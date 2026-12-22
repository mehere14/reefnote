import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {mergeBodies,getSection} from '../src/lib/markdown-sections';
const db=(await import('../src/lib/server/db')).default;
const routes=await import('../src/routes/api/[...path]/+server');
const {storeSuggestion}=await import('../src/lib/server/ai/structure');
const {savePrompt,resetPrompts}=await import('../src/lib/server/ai/prompts');

const sent:any[]=[];
async function json(method:string,path:string,body?:unknown){
 const url=new URL('http://localhost/api/'+path);
 const request=new Request(url,{method,...(body===undefined?{}:{body:JSON.stringify(body),headers:{'content-type':'application/json'}})});
 const r=await (routes as any)[method]({request,url,params:{path:url.pathname.slice(5)}}) as Response;
 return {status:r.status,body:await r.json()};
}
function model(reply:unknown){
 vi.stubGlobal('fetch',vi.fn(async(_:string,init:RequestInit)=>{
  sent.push(JSON.parse(init.body as string));
  return new Response('data: '+JSON.stringify({choices:[{delta:{content:JSON.stringify(reply)}}]})+'\n\ndata: [DONE]\n\n');
 }));
}
const provider=()=>json('PUT','settings',{provider:'openai',apiKey:'fictional',modelWrite:'writer',modelStruct:'struct',budget:20000});
async function dials(){
 const {id}=(await json('POST','novels',{title:'The Salt Clock'})).body.novel,base='novels/'+id;
 const card=async(input:object)=>(await json('POST',base+'/cards',input)).body.card;
 const from=await card({type:'object',subtype:'heirloom',title:'Old dial',aliases:['The brass face'],fields:{maker:'Orrin',metal:'brass'},
  body:'A brass dial.\nIt runs seven minutes fast.\n\n## Secrets\n\nSalt hides behind the glass.'});
 const into=await card({type:'object',title:'Tower dial',fields:{metal:'brass',height:'Nine metres'},body:'A brass dial.\nIt faces the harbour.\n\n## Secrets\n\nPetra scratched her name on it.'});
 const petra=await card({type:'character',title:'Petra',body:'Repairs clocks.'}),ivo=await card({type:'character',title:'Ivo',body:'Keeps watch.'});
 const link=(fromId:string,toId:string,label:string)=>json('POST','links',{fromId,toId,label});
 await link(petra.id,from.id,'winds');await link(petra.id,into.id,'winds');await link(ivo.id,from.id,'guards');await link(from.id,into.id,'replaced by');
 const chapter=await card({type:'chapter',title:'The tide'}),scene=await card({type:'scene',title:'Night watch',parentId:chapter.id});
 await json('PUT',`cards/${scene.id}/prose`,{text:'Petra wound the Old dial.',baseRev:(await json('GET',`cards/${scene.id}/prose`)).body.rev});
 const overlap=(extra:object={})=>json('POST',base+'/card-overlap',{branch:'main',remove:from.id,into:into.id,...extra});
 const batch=(action:string,extra:object={})=>json('POST',base+'/theatre-batch',{branch:'main',action,remove:from.id,into:into.id,...extra});
 const state=()=>JSON.stringify(['cards','links'].map(t=>db.prepare(`SELECT * FROM ${t} WHERE novel_id=? ORDER BY id`).all(id)));
 return {id,base,card,from,into,petra,ivo,scene,link,overlap,batch,state};
}
beforeEach(()=>{if(!db.memory)throw Error('Test database must be in memory');sent.length=0;resetPrompts()});
afterEach(()=>vi.unstubAllGlobals());

it('DT-30 • lists shared facts, unique details and inbound links without a model request',async()=>{
 const {overlap,state,scene}=await dials();
 const before=state();
 vi.stubGlobal('fetch',vi.fn());
 const {status,body}=await overlap();
 expect(status,JSON.stringify(body)).toBe(200);
 expect(body.shared).toEqual([{section:'',text:'A brass dial.'},{section:'metal',text:'brass'}]);
 expect(body.onlyRemoved).toEqual([{section:'',text:'It runs seven minutes fast.'},{section:'Secrets',text:'Salt hides behind the glass.'},
  {section:'maker',text:'Orrin'},{section:'Also called',text:'Old dial'},{section:'Also called',text:'The brass face'},{section:'Kind',text:'heirloom'}]);
 expect(body.onlyKept).toEqual([{section:'',text:'It faces the harbour.'},{section:'Secrets',text:'Petra scratched her name on it.'},{section:'height',text:'Nine metres'}]);
 expect(body.links.map((l:any)=>[l.text,l.outcome])).toEqual([['Petra → winds → Old dial','duplicate'],['Ivo → guards → Old dial','moves'],['Old dial → replaced by → Tower dial','ends']]);
 expect(body.scenes).toEqual([{id:scene.id,title:'Night watch'}]);
 expect(body.conflicts).toEqual([]);
 expect(body.blocked).toBeNull();
 expect(fetch).not.toHaveBeenCalled();
 expect(state()).toBe(before);
});

it('DT-30 • previews a merge that keeps every unique detail and leaves both cards alone',async()=>{
 const {batch,state,into,from,scene,overlap}=await dials();
 const before=state();
 const preview=await batch('preview');
 expect(preview.status,JSON.stringify(preview.body)).toBe(200);
 expect(state()).toBe(before);
 const after=preview.body.changes.find((c:any)=>c.id===into.id).after;
 for(const {text} of (await overlap()).body.onlyRemoved)expect([after.body,after.fields,after.aliases].join('\n')).toContain(text);
 expect(getSection(after.body,'secrets')).toContain('Salt hides behind the glass.');
 expect(after.body.match(/A brass dial\./g)).toHaveLength(1);
 expect(preview.body.linksAfter.filter((l:string)=>l==='Petra → winds → Tower dial')).toHaveLength(1);
 expect(preview.body.linksAfter).toContain('Ivo → guards → Tower dial');
 // Approve, then restore. Scene mentions of the old name follow the merged card.
 const mentions=()=>db.prepare('SELECT card_id FROM mentions WHERE element_id=? AND end_offset-start_offset=8').pluck().all(scene.id);
 expect(mentions()).toEqual([from.id]);
 const applied=await batch('apply',{token:preview.body.token,confirmed:true});
 expect(applied.status,JSON.stringify(applied.body)).toBe(200);
 expect((await json('GET','cards/'+from.id)).status).toBe(404);
 expect(mentions()).toEqual([into.id]);
 expect((await batch('restore',{token:applied.body.batch,confirmed:true})).body).toEqual({restored:true});
 expect((await json('GET','cards/'+from.id)).body.card).toMatchObject({title:'Old dial',subtype:'heirloom',body:from.body});
 expect((await json('GET','cards/'+into.id)).body.card).toMatchObject({body:into.body,fields:into.fields,aliases:[]});
 expect(mentions()).toEqual([from.id]);
});

it('DT-30 • asks the author to settle conflicting fields and can keep both values',async()=>{
 const {batch,overlap,into,from,state}=await dials();
 await json('PATCH','cards/'+into.id,{fields:{metal:'bronze'},baseRev:(await json('GET','cards/'+into.id)).body.card.rev});
 expect((await overlap()).body.conflicts).toEqual([{field:'metal',removed:'brass',kept:'bronze'}]);
 expect((await batch('preview')).status).toBe(409);
 const before=state();
 const field=async(choice:string)=>JSON.parse((await batch('preview',{resolve:{metal:choice}})).body.changes.find((c:any)=>c.id===into.id).after.fields).metal;
 expect(await field('both')).toBe('bronze\nbrass');
 expect(await field('kept')).toBe('bronze');
 expect(await field('removed')).toBe('brass');
 const dropped=async(choice:string)=>(await batch('preview',{resolve:{metal:choice}})).body.merge.dropped;
 expect(await dropped('both')).toEqual([]);
 expect(await dropped('kept')).toEqual([{section:'metal',text:'brass',card:'Old dial'}]);
 expect(await dropped('removed')).toEqual([{section:'metal',text:'bronze',card:'Tower dial'}]);
 // Changing the choice after a preview needs a fresh preview.
 const {token}=(await batch('preview',{resolve:{metal:'both'}})).body;
 expect((await batch('apply',{resolve:{metal:'kept'},token,confirmed:true})).status).toBe(409);
 expect(state()).toBe(before);
 expect((await json('GET','cards/'+from.id)).status).toBe(200);
});

it('DT-30 • finds facts worded differently only with a quotation from each card',async()=>{
 await provider();
 const {overlap,state}=await dials();
 savePrompt('flow.check','Custom continuity voice.');
 const before=state();
 model({shared:[{text:'Both are brass.',removed:'A brass dial',kept:'A brass dial'},{text:'Both face water.',removed:'It overlooks the sea',kept:'It faces the harbour'}],
  conflicts:[{text:'One is fast, one is slow.',removed:'It runs seven minutes fast',kept:'It runs slow'},{text:'Salt and scratches.',removed:'Salt hides behind the glass',kept:'Petra scratched her name'}]});
 const {status,body}=await overlap({read:true});
 expect(status,JSON.stringify(body)).toBe(200);
 expect(sent[0].messages[0].content).toContain('Custom continuity voice.');
 expect(body.read).toBe(true);
 // The first pair repeats a line the app already matched exactly.
 expect(body.alike).toEqual([]);
 expect(body.disagree).toEqual([{text:'Salt and scratches.',removed:'Salt hides behind the glass',kept:'Petra scratched her name'}]);
 expect(body.unverified).toEqual(['Both face water.','One is fast, one is slow.']);
 expect(state()).toBe(before);
});

it('DT-30 • still lists the cards and says so when they could not be read for meaning',async()=>{
 await provider();
 const {overlap}=await dials();
 vi.stubGlobal('fetch',vi.fn().mockRejectedValue(new Error('offline')));
 const {status,body}=await overlap({read:true});
 expect(status).toBe(200);
 expect(body.onlyRemoved).toHaveLength(6);
 expect(body).toMatchObject({read:false,gap:expect.stringContaining('worded differently')});
});

it('DT-30 • refuses unrelated cards and explains a card that cannot be removed',async()=>{
 const {overlap,petra,from,into,card,base,batch}=await dials();
 expect((await overlap({into:petra.id})).status).toBe(409);
 expect((await overlap({into:from.id})).status).toBe(409);
 const other=(await json('POST','novels',{title:'Other'})).body.novel;
 expect((await json('POST',`novels/${other.id}/card-overlap`,{branch:'main',remove:from.id,into:into.id})).status).toBe(409);
 const guild=await card({type:'group',title:'Bellwater pilots'}),sten=await card({type:'character',title:'Sten'});
 await json('POST','links',{fromId:sten.id,toId:guild.id,label:'member_of'});
 const {body}=await json('POST',base+'/card-overlap',{branch:'main',remove:sten.id,into:petra.id});
 expect(body.blocked).toContain('special links');
 expect((await batch('preview',{remove:sten.id,into:petra.id})).status).toBe(409);
});

it('DT-30 • keeps a unique line under its own subheading when bodies merge',()=>{
 const merged=mergeBodies('## Voice\n\n### Dialogue\n\nShort.\n\n### Interior\n\nDry.','## Voice\n\n### Dialogue\n\nShort.\nDry.\n\n### Interior\n\nAnxious.');
 const voice=getSection(merged,'voice');
 // “Dry.” is about interior thought in one card and speech in the other.
 expect(voice).toMatch(/### Dialogue\s+Dry\.\s+### Interior\s+Anxious\.$/);
 expect(voice.match(/Short\./g)).toHaveLength(1);
 expect(mergeBodies('## Voice\n\n### Dialogue\n\nShort.','## Voice\n\n### Dialogue\n\nShort.')).toBe('## Voice\n\n### Dialogue\n\nShort.');
});

it('merges a card with settled suggestions, restores their history and waits for pending ones',async()=>{
 const {id,base,from,into,overlap,batch}=await dials();
 const suggest=(text:string)=>storeSuggestion(id,from.id,'update_card',{card_id:from.id,field:'body',mode:'append',text},'Add a detail','',from.id)!;
 // One approved in Theatre, one rejected.
 const approved=suggest('It hums at low water.'),rejected=suggest('Gulls nest behind it.');
 expect((await json('POST',base+'/confirm-changes',{branch:'main',confirmed:true,items:[{id:approved.id}]})).status).toBe(200);
 expect((await json('POST','suggestions/'+rejected.id+'/reject',{})).status).toBe(200);
 const history=()=>JSON.stringify([db.prepare('SELECT * FROM suggestions WHERE novel_id=? ORDER BY id').all(id),db.prepare('SELECT * FROM theatre_receipts ORDER BY suggestion').all()]);
 const before=history();
 expect(JSON.parse(before).map((rows:any[])=>rows.length)).toEqual([2,1]);
 expect((await overlap()).body.blocked).toBeNull();
 const preview=await batch('preview');
 expect(preview.status,JSON.stringify(preview.body)).toBe(200);
 expect(history()).toBe(before);
 const applied=await batch('apply',{token:preview.body.token,confirmed:true});
 expect(applied.status,JSON.stringify(applied.body)).toBe(200);
 expect((await json('GET','cards/'+into.id)).body.card.body).toContain('It hums at low water.');
 expect((await batch('restore',{token:applied.body.batch,confirmed:true})).body).toEqual({restored:true});
 expect(history()).toBe(before);
 // An undecided suggestion would be lost, so the author settles it first.
 suggest('Its key is missing.');
 expect((await overlap()).body.blocked).toBe('Review or dismiss the pending suggestion for “Old dial” first.');
 expect((await batch('preview')).status).toBe(409);
});
