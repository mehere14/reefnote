import {base} from './test-server.mjs';
// Compare two versions of a scene, repair the draft and save it, through the real API and a simulated local provider.
import {chromium} from '@playwright/test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdirSync} from 'node:fs';
const saved='Petra climbed the tower. “The clock is seven minutes fast,” said Ivo.\n\nShe found salt in the gears. “Who was here?” she asked.';
const draft='Petra climbed the tower in the rain.\n\nShe wiped the dial. “Who was here?” she asked, though she knew the harbourmaster had stopped the clock.';
const fixes=[['in the rain.','in the rain. “The clock is seven minutes fast,” said Ivo.'],['She wiped the dial.','She found salt in the gears and wiped the dial.'],[', though she knew the harbourmaster had stopped the clock.','.']];
const repaired=fixes.reduce((text,[a,b])=>text.replace(a,b),draft);
let offline=false;
function reply(system,ask){
 if(system.includes('Repair the revised draft'))return {edits:fixes.map(([find,replace])=>({find,replace}))};
 const has=(where,words)=>ask[where].includes(words)?words:null,knew='she knew the harbourmaster had stopped the clock';
 const words={climbs:'Petra climbed the tower',salt:'She found salt in the gears',bell:'the bell rang'};
 return {checklist:ask.checklist.map(c=>{const w=words[Object.keys(words).find(k=>c.text.includes(k))];return {ref:c.ref,saved:has('saved',w),revised:has('revised',w)}}),
  dialogue:[],events:[{text:'Petra lit a lamp.',quote:'She lit a lamp by the stairs'}],settled:[],
  knowledge:has('revised',knew)?[{who:'Petra',text:'Petra knows who stopped the clock too early.',quote:knew,against:'does not know who stopped the clock'}]:[]};
}
const fake=createServer(async(req,res)=>{
 let body='';for await(const part of req)body+=part;
 const {messages=[]}=JSON.parse(body||'{}'),prompt=messages.at(-1)?.content||'';
 if(!prompt.includes('\nMATERIAL\n')){res.writeHead(200,{'content-type':'text/event-stream'});return res.end('data: {"choices":[{"delta":{"content":"A quiet scene."}}]}\n\ndata: [DONE]\n\n')}
 if(offline){res.writeHead(500);return res.end('offline')}
 res.writeHead(200,{'content-type':'text/event-stream'});
 res.end('data: '+JSON.stringify({choices:[{delta:{content:JSON.stringify(reply(messages[0].content,JSON.parse(prompt.split('\nMATERIAL\n').at(-1).split('\nReturn complete')[0])))}}]})+'\n\ndata: [DONE]\n\n');
});
await new Promise(done=>fake.listen(0,'127.0.0.1',done));
async function api(path,method='GET',body){
 const r=await fetch(base+'/api/'+path,{method,...(body?{body:JSON.stringify(body),headers:{'content-type':'application/json'}}:{})});
 const data=await r.json();if(!r.ok)throw Error(path+' '+JSON.stringify(data));return data;
}
await api('settings','PUT',{provider:'openai',baseUrl:`http://127.0.0.1:${fake.address().port}/v1`,apiKey:'local-test',modelWrite:'writer',modelStruct:'struct',budget:20000});
const {novel}=await api('novels','POST',{title:'The Salt Clock'}),root='novels/'+novel.id;
const add=async(type,title,body,parentId)=>(await api(root+'/cards','POST',{type,title,body,parentId})).card;
const petra=await add('character','Petra','Petra does not know who stopped the clock.');
const chapter=await add('chapter','The tide',''),scene=await add('scene','Night watch','Petra inspects the clock.',chapter.id);
for(const [i,b] of ['Petra climbs the tower.','She finds salt in the gears.','Sten rings the bell.'].entries())await add('beat','Beat '+(i+1),b,scene.id);
await api('links','POST',{fromId:scene.id,toId:petra.id,label:'present'});
await api(`cards/${scene.id}/prose`,'PUT',{text:saved,baseRev:(await api(`cards/${scene.id}/prose`)).rev});
const prose=async()=>(await api(`cards/${scene.id}/prose`)).text;

const shots='/tmp/reefnote-theatre-drafts';mkdirSync(shots,{recursive:true});
const browser=await chromium.launch({channel:'chrome',headless:true}),errors=[];
try{
 const p=await browser.newPage({viewport:{width:390,height:845}});
 p.setDefaultTimeout(8000);p.on('pageerror',e=>errors.push(e.stack));
 const click=name=>p.getByRole('button',{name,exact:true}).first().click();
 const fits=async()=>assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Horizontal overflow');
 try{
  await p.goto(`${base}/n/${novel.id}/theatre?scene=${scene.id}`);
  await click('Revise saved scene');await click('Edit draft');
  await p.getByLabel('Working draft').fill(draft);
  const panel=p.locator('.compare');
  offline=true;
  await click('Compare the two versions');
  // Exact dialogue is still compared when the provider is unavailable.
  await panel.getByText('“The clock is seven minutes fast,”').waitFor();
  await panel.getByRole('button',{name:'Retry'}).waitFor({timeout:20000});
  offline=false;
  await click('Retry');
  await panel.getByText('Petra knows who stopped the clock too early.').waitFor({timeout:20000});
  assert.deepEqual(await panel.locator('h3').allTextContents(),['Lost dialogue','Dropped from the scene','Planned, but in neither version','Inconsistent knowledge']);
  await panel.getByText('does not know who stopped the clock').waitFor();
  await panel.getByText('Set aside without a matching quotation').click();await panel.getByText('Petra lit a lamp.').waitFor();
  await fits();await panel.screenshot({path:shots+'/compare.png'});
  assert.equal(await prose(),saved,'Comparing changed the scene');
  console.log('PASS comparison with verified passages and an offline retry');
  await panel.getByLabel('“The clock is seven minutes fast,”').check();
  await panel.getByLabel(/She finds salt in the gears/).check();
  await panel.getByLabel(/Petra knows who stopped/).check();
  await click('Suggest a repair for 3 selected');
  await panel.getByText('Checked against the saved scene and your draft. No new problems found.').waitFor({timeout:20000});
  await fits();await panel.screenshot({path:shots+'/repair.png'});
  // The repair and the author’s draft both survive a reload.
  await p.reload();
  await panel.getByText('Suggested repair').waitFor();
  assert.equal(await prose(),saved,'Preparing a repair changed the scene');
  await click('Use this repair in my draft');
  await p.getByText('This repair is in your working copy.').waitFor();
  assert.equal(await prose(),saved,'Using a repair changed the scene');
  await click('Undo revision');await click('Edit draft');
  assert.equal(await p.getByLabel('Working draft').inputValue(),draft);
  await click('Use this repair in my draft');
  await click('Review before saving');await click('Confirm and save full scene');
  await p.getByText('Scene saved.').waitFor();
  assert.equal(await prose(),repaired);
  console.log('PASS repair checked against both versions, reversible and saved only on confirmation');
 }catch(e){await p.screenshot({path:shots+'/failure.png',fullPage:true});console.log((await p.locator('body').innerText()).slice(0,3000));throw e}
 assert.deepEqual(errors,[]);
}finally{await browser.close();fake.close()}
