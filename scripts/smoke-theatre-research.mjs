import {base} from './test-server.mjs';
// Bring in a file and a pasted dossier on a phone, through the real API and a simulated local provider.
import {chromium} from '@playwright/test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdirSync} from 'node:fs';
const label=(prompt,at)=>[...prompt.slice(0,at).matchAll(/\[([MK]\d+) ·/g)].at(-1)[1];
const items=[['The harbour clock loses four minutes at spring tide','Harbour clock','object','evidence'],['Petra is 41','Petra','character','fiction'],
 ['Salt creeps into brass bearings within a year','Harbour clock','object','evidence'],['A tower clock could stop within a decade','Harbour clock','object','extrapolation'],['Ivo keeps the tide tables','Ivo','character','fiction']];
function reply(system,prompt){
 if(system.includes('state the same fact'))return {duplicates:[]};
 if(system.includes('Compare these findings')){
  const {facts}=JSON.parse(prompt.slice(0,prompt.indexOf('\n\n'))),at=prompt.indexOf('Petra is 34');
  const petra=facts.find(f=>f.text.includes('41'));
  return {matches:petra&&at>0?[{finding:petra.ref,card:label(prompt,at),quote:'Petra is 34',relation:'conflicts',why:'The ages differ.'}]:[]};
 }
 return {items:items.flatMap(([quote,subject,type,basis])=>[...prompt.matchAll(new RegExp(quote,'g'))].map(m=>({text:quote,quote,subject,type,basis,source:label(prompt,m.index)})))};
}
const fake=createServer(async(req,res)=>{
 let body='';for await(const part of req)body+=part;
 const {messages=[]}=JSON.parse(body||'{}');
 res.writeHead(200,{'content-type':'text/event-stream'});
 res.end('data: '+JSON.stringify({choices:[{delta:{content:JSON.stringify(reply(messages[0]?.content||'',messages.at(-1)?.content||''))}}]})+'\n\ndata: [DONE]\n\n');
});
await new Promise(done=>fake.listen(0,'127.0.0.1',done));
async function api(path,method='GET',body){
 const r=await fetch(base+'/api/'+path,{method,...(body?{body:JSON.stringify(body),headers:{'content-type':'application/json'}}:{})});
 const data=await r.json();if(!r.ok)throw Error(path+' '+JSON.stringify(data));return data;
}
await api('settings','PUT',{provider:'openai',baseUrl:`http://127.0.0.1:${fake.address().port}/v1`,apiKey:'local-test',modelWrite:'writer',modelStruct:'struct',budget:20000});
const {novel}=await api('novels','POST',{title:'The Salt Clock'}),root='novels/'+novel.id;
const add=async(type,title,body,parentId)=>(await api(root+'/cards','POST',{type,title,body,parentId})).card;
const petra=await add('character','Petra','Petra is 34. She repairs clocks.'),clock=await add('object','Harbour clock','A brass clock on the pier.');
const chapter=await add('chapter','The tide',''),scene=await add('scene','Night watch','',chapter.id);
await api(`cards/${scene.id}/prose`,'PUT',{text:'Petra winds the clock.',baseRev:(await api(`cards/${scene.id}/prose`)).rev});
const cards=async()=>JSON.stringify((await api(root+'/cards')).map(c=>[c.id,c.rev,c.body])),before=await cards();

const shots='/tmp/reefnote-theatre-research';mkdirSync(shots,{recursive:true});
const browser=await chromium.launch({channel:'chrome',headless:true}),errors=[];
try{
 const p=await browser.newPage({viewport:{width:390,height:845}});
 p.setDefaultTimeout(8000);p.on('pageerror',e=>errors.push(e.stack));
 const click=name=>p.getByRole('button',{name,exact:true}).first().click();
 const fits=async()=>assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&document.querySelector('.theatre').scrollWidth<=innerWidth),'Horizontal overflow');
 const panel=p.locator('.research');
 try{
  await p.goto(`${base}/n/${novel.id}/theatre`);
  await p.getByText('Bring in research',{exact:true}).click();
  await panel.locator('input[type=file]').setInputFiles({name:'tides.md',mimeType:'text/markdown',buffer:Buffer.from('The harbour clock loses four minutes at spring tide. Petra is 41. Salt creeps into brass bearings within a year. A tower clock could stop within a decade.')});
  await panel.getByText('tides.md').waitFor();
  await panel.getByLabel('Paste a dossier').fill('Salt creeps into brass bearings within a year. Ivo keeps the tide tables.');
  await panel.getByLabel('Where is it from?').fill('Letter from Sten');
  await click('Read this material');
  await p.getByText('5 findings about 3 subjects · 1 in conflict with your cards').waitFor({timeout:20000});
  await panel.getByText('Conflicts with Petra').waitFor();
  await panel.getByText('2 sources').click();
  await panel.locator('details[open]').getByText('Letter from Sten · pasted text',{exact:true}).waitFor();
  await fits();
  assert.equal(await cards(),before,'Reading material changed a card');
  await panel.screenshot({path:shots+'/findings.png'});
  await p.reload();await panel.getByText('Conflicts with Petra').waitFor();
  console.log('PASS file and dossier, separate subjects, shared source and card conflict');
 }catch(e){await p.screenshot({path:shots+'/failure.png',fullPage:true});console.log((await p.locator('body').innerText()).slice(0,2500));throw e}
 assert.deepEqual(errors,[]);
}finally{await browser.close();fake.close()}
