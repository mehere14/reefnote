import {base} from './test-server.mjs';
// Carry one change through seven scenes on a phone, through the real API and a simulated local provider.
import {chromium} from '@playwright/test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdirSync} from 'node:fs';
const story=[
 ['Low water','Nerin slept until the bell rang. The clock read four.','Nerin slept until the bell rang.'],
 ['The net loft','Petra found him curled in the nets, eyes shut. “Leave the lamp,” she said.','Petra found him curled in the nets, eyes shut.'],
 ['Salt stairs','Nerin yawned and asked for a blanket. The stairs were wet.','Nerin yawned and asked for a blanket.'],
 ['The long night','Nobody watched the door, because the diver was dreaming.','Nobody watched the door, because the diver was dreaming.'],
 ['Borrowed bed','Ivo gave up his bed to the guest from the reef. He took the floor.','Ivo gave up his bed to the guest from the reef.'],
 ['Second bell','She shook Nerin awake at the second bell.','She shook Nerin awake at the second bell.'],
 ['The witness','“I saw nothing. I was asleep,” said Nerin. The clerk wrote it down.','“I saw nothing. I was asleep,” said Nerin.'],
 ['The orchard','Petra’s cat slept among the pears.','']
];
const quotes=story.map(s=>s[2]).filter(Boolean);
const labelled=prompt=>[...prompt.matchAll(/^\[(B\d+) · scene prose \d+ · (.+)\]\n([\s\S]*?)(?=\n\n\[B|\n*$(?![\s\S]))/gm)].map(m=>({source:m[1],text:m[3]}));
const drafted=[];
let broken=true;
function reply(system,prompt){
 if(system.includes('Give a verdict on every scene'))return {scenes:labelled(prompt).map(({source,text})=>{
  const found=quotes.filter(q=>text.includes(q));
  return {source,affected:!!found.length,why:found.length?'It shows one of the Tidefolk asleep.':'Only a cat sleeps here.',quotes:found};
 })};
 if(system.includes('Recheck the revised sequence')){
  const revised=JSON.parse(prompt.match(/^Revised passages: (.+)$/m)[1]),words='They sleep at slack tide';
  assert(prompt.includes('Nerin stood in the brine'),'The recheck read the saved text');
  return {issues:[{edit:revised[0].ref,source:'B'+prompt.slice(0,prompt.indexOf(words,prompt.indexOf('\n[B'))).match(/\[B(\d+) ·/g).at(-1).match(/\d+/)[0],quote:words,text:'The group card still says they sleep.',why:'The scene shows him awake.',assumptions:[]}]};
 }
 const scene=prompt.slice(prompt.lastIndexOf('<scene>')+7,prompt.lastIndexOf('</scene>'));
 drafted.push(scene.trim());
 if(broken&&scene.includes('yawned'))return {cut:true};
 return {edits:[...(scene.includes('Leave the lamp')?[{find:'“Leave the lamp,” she said.',replace:'“Leave it,” she said.',kind:'style',why:'Shorter.'}]:[]),...quotes.filter(q=>scene.includes(q)).map(find=>({find,replace:find+' His eyes stayed open.',kind:'fact',why:'Tidefolk do not sleep.'}))]};
}
const fake=createServer(async(req,res)=>{
 let body='';for await(const part of req)body+=part;
 const {messages=[]}=JSON.parse(body||'{}');
 const value=reply(messages[0]?.content||'',messages.at(-1)?.content||'');
 res.writeHead(200,{'content-type':'text/event-stream'});
 res.end('data: '+JSON.stringify({choices:[{delta:{content:JSON.stringify(value)},finish_reason:value.cut?'length':'stop'}]})+'\n\ndata: [DONE]\n\n');
});
await new Promise(done=>fake.listen(0,'127.0.0.1',done));
async function api(path,method='GET',body){
 const r=await fetch(base+'/api/'+path,{method,...(body?{body:JSON.stringify(body),headers:{'content-type':'application/json'}}:{})});
 const data=await r.json();if(!r.ok)throw Error(path+' '+JSON.stringify(data));return data;
}
await api('settings','PUT',{provider:'openai',baseUrl:`http://127.0.0.1:${fake.address().port}/v1`,apiKey:'local-test',modelWrite:'writer',modelStruct:'struct',budget:20000});
const {novel}=await api('novels','POST',{title:'The Salt Clock'}),root='novels/'+novel.id;
const add=async(type,title,body,parentId)=>(await api(root+'/cards','POST',{type,title,body,parentId})).card;
const tidefolk=await add('group','Tidefolk','People of the reef. They sleep at slack tide.'),nerin=await add('character','Nerin','A diver.');
await api('links','POST',{fromId:nerin.id,toId:tidefolk.id,label:'member_of'});
const chapter=await add('chapter','The tide',''),scenes={};
const prose=async title=>api(`cards/${scenes[title]}/prose`);
const write=async(title,text)=>api(`cards/${scenes[title]}/prose`,'PUT',{text,baseRev:(await prose(title)).rev});
for(const [title,text] of story){scenes[title]=(await add('scene',title,'',chapter.id)).id;await write(title,text)}
const book=async()=>JSON.stringify(await Promise.all(story.map(([title])=>prose(title).then(p=>p.text)))),original=await book();

const shots='/tmp/reefnote-theatre-pass';mkdirSync(shots,{recursive:true});
const browser=await chromium.launch({channel:'chrome',headless:true}),errors=[];
try{
 const p=await browser.newPage({viewport:{width:390,height:845}});
 p.setDefaultTimeout(8000);p.on('pageerror',e=>errors.push(e.stack));
 const panel=p.locator('.pass'),click=name=>panel.getByRole('button',{name,exact:true}).first().click();
 const fits=async()=>assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Horizontal overflow');
 try{
  await p.goto(`${base}/n/${novel.id}/theatre`);
  await p.getByText('Carry a change through the book',{exact:true}).click();
  await panel.getByLabel('What changes',{exact:true}).fill('Tidefolk never sleep. They rest standing in salt water.');
  await panel.getByLabel(/^Who or what/).selectOption(tidefolk.id);
  await click('Find the affected scenes');
  await panel.getByText('One sample · Low water').waitFor({timeout:20000});
  assert.equal(await panel.locator('section input[type=checkbox]').count(),7);
  await panel.getByText('1 scene not affected').click();await panel.getByText('Only a cat sleeps here.').waitFor();
  assert.equal(drafted.length,1,'More than the sample was drafted');
  await fits();await panel.screenshot({path:shots+'/scope.png'});
  await panel.getByRole('checkbox',{name:'The witness'}).uncheck();
  await p.waitForFunction(()=>document.querySelectorAll('.pass input:checked').length===6);
  await p.reload();await panel.getByText('One sample · Low water').waitFor();
  assert.equal(await panel.getByRole('checkbox',{name:'The witness'}).isChecked(),false,'The narrowed scope was lost');
  assert.equal(await book(),original,'Finding scenes changed the book');
  console.log('PASS seven matches, one exclusion, one sample and a narrowed scope');
 // Prepare the narrowed scope. One scene is cut off and retried without repeating the others.
  const save=panel.getByRole('button',{name:/^Save /});
  await panel.getByLabel(/^Protected passages/).fill('The clock read four.');
  await click('Prepare 6 scenes');
  await panel.getByText(/output limit.*The other scenes are unaffected/).waitFor({timeout:20000});
  assert.equal(drafted.length,7);assert.equal(await save.count(),0);
  broken=false;await click('Retry Salt stairs');
  await p.waitForFunction(()=>document.querySelectorAll('.pass .passage').length===7,null,{timeout:20000});
  assert.equal(drafted.length,8,'A finished scene was generated again');
  assert(!drafted.slice(1).some(t=>t.includes('I was asleep')),'A scene outside the scope was drafted');
  const loft=panel.getByRole('region',{name:'The net loft'});
  assert.deepEqual(await loft.locator('h4').allTextContents(),['Style','Factual corrections']);
  await fits();await loft.screenshot({path:shots+'/passages.png'});
  await loft.locator('.passage').first().getByRole('button',{name:'Leave out'}).click();
  const low=panel.getByRole('region',{name:'Low water'});
  await low.getByRole('button',{name:'Revise'}).click();
  await low.getByLabel('Your wording').fill('Nerin stood in the brine until the bell rang.');
  await low.getByRole('button',{name:'Use this wording'}).click();
  await low.getByText(/Accepted · Your wording/).waitFor();
  await click('Accept 5 corrections');
  await save.waitFor();
  assert.equal(await book(),original,'Reviewing changed the book');
  assert.equal(await save.textContent(),'Save 6 passages in 6 scenes');
  console.log('PASS one failed scene retried, style and facts apart, a decision for each passage');
  await click('Recheck continuity');
  await panel.getByText('The group card still says they sleep.').waitFor({timeout:20000});
  await panel.getByText('Rechecked against the whole book.').waitFor();
  assert.equal(await book(),original,'Rechecking changed the book');
  await fits();
  // Edit a scene in Studio meanwhile. Saving from this page must not overwrite it.
  await write('Second bell',story[5][1]+' Rain fell.');
  await save.click();await panel.getByText(/^Changed since this pass was prepared · Second bell/).waitFor();
  assert.equal((await prose('Second bell')).text,story[5][1]+' Rain fell.');
  assert.equal((await prose('Low water')).text,story[0][1],'A refused save wrote another scene');
  // The way forward appears without a reload.
  await click('Review Second bell again');
  const bell=panel.getByRole('region',{name:'Second bell'});
  await bell.getByText(/^Undecided/).waitFor({timeout:20000});
  assert.equal(drafted.length,9);
  await bell.getByRole('button',{name:'Accept'}).click();
  await panel.getByText(/Something has changed since the last recheck/).waitFor();
  await fits();await bell.screenshot({path:shots+'/fresh-review.png'});
  console.log('PASS recheck and a Studio edit kept');
  await save.click();await panel.getByText(/^Saved\./).waitFor();
  assert.equal((await prose('Low water')).text,'Nerin stood in the brine until the bell rang. The clock read four.');
  assert((await prose('The net loft')).text.includes('“Leave the lamp,” she said.'));
  assert.equal((await prose('The witness')).text,story[6][1]);
  assert.equal((await prose('Second bell')).text,story[5][1]+' His eyes stayed open. Rain fell.');
  console.log('PASS accepted passages saved');
  // Later work in a revised scene and elsewhere survives the restore.
  await write('Low water',(await prose('Low water')).text+' A gull landed.');
  await write('The orchard','Plums now.');
  await write('Salt stairs','The stairs were gone.');
  await p.reload();await panel.getByText(/^1 passage rewritten since saving/).waitFor();
  await fits();await p.screenshot({path:shots+'/saved.png'});
  await click('Restore 5 passages to the earlier wording');await panel.getByText(/^Restored\./).waitFor();
  assert.equal((await prose('Low water')).text,story[0][1]+' A gull landed.');
  assert.equal((await prose('Second bell')).text,story[5][1]+' Rain fell.');
  assert.equal((await prose('Salt stairs')).text,'The stairs were gone.');
  assert.equal((await prose('The orchard')).text,'Plums now.');
  assert.equal((await prose('Borrowed bed')).text,story[4][1]);
  await click('Finish this pass');await p.getByText('Carry a change through the book',{exact:true}).waitFor();
  console.log('PASS batch restored in one action, later work kept');
 }catch(e){await p.screenshot({path:shots+'/failure.png',fullPage:true});console.log((await p.locator('body').innerText()).slice(0,2500));throw e}
 assert.deepEqual(errors,[]);
}finally{await browser.close();fake.close()}
