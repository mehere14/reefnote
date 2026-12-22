import {base} from './test-server.mjs';
// Compare two versions of a scene, repair the draft and save it, then merge two overlapping cards, through the real API and a simulated local provider.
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
 if(system.includes('Two story cards'))return {shared:[{text:'Both keep fast time.',removed:'It runs seven minutes fast',kept:'Always seven minutes ahead'},{text:'Both are silver.',removed:'made of silver',kept:'made of silver'}],conflicts:[]};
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
 if(!prompt.includes('\nMATERIAL\n')&&!messages[0]?.content.includes('Two story cards')){res.writeHead(200,{'content-type':'text/event-stream'});return res.end('data: {"choices":[{"delta":{"content":"A quiet scene."}}]}\n\ndata: [DONE]\n\n')}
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
const add=async(type,title,body,parentId,fields)=>(await api(root+'/cards','POST',{type,title,body,parentId,fields})).card;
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
  // Later scenes are offered for a check only when there are some, and nothing runs until asked.
  const offer=p.getByText('Later scenes may still rely on what you changed here.');
  assert.equal(await offer.count(),0,'Offered a check with no later scene');
  await add('scene','Morning','Ivo returns.',chapter.id);
  await p.reload();await click('Revise saved scene');
  await p.getByText('Direct a revision or protect lines').click();
  await p.getByLabel('Revision direction').fill('Petra throws the key into the sea.');
  await click('Revise working copy');await p.getByRole('button',{name:'Undo revision'}).waitFor();
  await click('Review before saving');await click('Confirm and save full scene');await offer.waitFor();await fits();
  await click('Check later scenes');
  assert.equal(await p.getByLabel('What changes').inputValue(),'In “Night watch”: Petra throws the key into the sea.');
  assert.equal((await api(root+'/pass')).pass,null,'A check started without being asked');
  await fits();await p.reload();await p.getByText('Scene saved.').waitFor({state:'detached'});
  await api(`cards/${scene.id}/prose`,'PUT',{text:repaired,baseRev:(await api(`cards/${scene.id}/prose`)).rev});
  console.log('PASS later scenes offered after a rewrite');
  // List what two cards share, settle a conflict and approve the merge.
  const from=await add('object','Old dial','A brass dial.\nIt runs seven minutes fast.\n\n## Secrets\n\nSalt hides behind the glass.',undefined,{metal:'brass'});
  const into=await add('object','Tower dial','A brass dial.\nAlways seven minutes ahead.',undefined,{metal:'bronze'});
  await api('links','POST',{fromId:petra.id,toId:from.id,label:'winds'});
  const both=async()=>JSON.stringify((await api(root+'/cards')).filter(c=>[from.id,into.id].includes(c.id)).map(c=>[c.id,c.rev,c.title,c.body,c.fields,c.aliases]));
  const before=await both();
  await p.goto(`${base}/n/${novel.id}/theatre`);
  await click('Organize cards');
  await p.getByText('Merge or delete a standalone card').click();
  await p.getByLabel('Card to remove').selectOption(from.id);
  await p.getByLabel('Merge destination').selectOption(into.id);
  const merge=p.locator('.merge');
  await merge.getByText('Salt hides behind the glass.').waitFor();
  await merge.getByText('Petra → winds → Old dial').waitFor();
  await click('Look for facts worded differently');
  await merge.getByText('Both keep fast time.').waitFor({timeout:20000});
  await merge.getByText('Set aside without a matching quotation').click();await merge.getByText('Both are silver.').waitFor();
  // A preview waits until the conflicting field is settled.
  await click('Preview 1 selected →');
  await p.getByText(/Both cards fill in metal differently/).waitFor();
  await merge.getByLabel('metal').selectOption('both');
  await fits();await merge.screenshot({path:shots+'/merge.png'});
  await click('Preview 1 selected →');
  await p.getByText(/Added from Old dial/).waitFor();
  await fits();await p.screenshot({path:shots+'/merge-preview.png',fullPage:true});
  assert.equal(await both(),before,'Preview changed a card');
  await p.getByRole('button',{name:/^Approve 1/}).click();
  await p.getByText('Undo last card batch').waitFor();
  const {card}=await api('cards/'+into.id);
  for(const words of ['It runs seven minutes fast.','Salt hides behind the glass.','Always seven minutes ahead.'])assert(card.body.includes(words),'Merge lost '+words);
  assert.equal(card.fields.metal,'bronze\nbrass');
  assert((await api(`cards/${into.id}/links`)).some(l=>l.label==='winds'&&l.other.id===petra.id));
  await p.getByText('Undo last card batch').click();await click('Restore cards and links together');
  await p.getByText('Restored the previous cards and relationships.').waitFor();
  assert.equal((await api('cards/'+from.id)).card.body,from.body);
  assert.equal((await api('cards/'+into.id)).card.fields.metal,'bronze');
  console.log('PASS merge listing, settled conflict, approval and restore');
 }catch(e){await p.screenshot({path:shots+'/failure.png',fullPage:true});console.log((await p.locator('body').innerText()).slice(0,3000));throw e}
 assert.deepEqual(errors,[]);
}finally{await browser.close();fake.close()}
