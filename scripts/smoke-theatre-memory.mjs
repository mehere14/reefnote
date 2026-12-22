import {base} from './test-server.mjs';
// Decisions, recall and plot reconstruction, through the real API and a simulated local provider.
import {chromium} from '@playwright/test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdirSync} from 'node:fs';
const sent=[];
const label=(prompt,words)=>'M'+prompt.slice(0,prompt.indexOf(words)).match(/\[M(\d+) ·/g).at(-1).match(/\d+/)[0];
function reply(system,prompt){
 if(system.includes('Reconstruct the complete plot')){
  const at=words=>JSON.parse(prompt).evidence.find(e=>e.text.includes(words)).ref;
  return {threads:[{ref:'T1',title:'The clock',summary:'Petra stops it.',sources:[at('stops the clock')]},{ref:'T2',title:'The promise',summary:'A yearly debt.',sources:[at('promised')]}],
   missing:['What happens to the flooded harbour?'],conflicts:[],assumptions:[],superseded:[]};
 }
 if(system.includes('Translate the approved threads'))return {subplots:[{ref:'P1',title:'The debt',premise:'A town owes the sea.',threads:['T2'],turningPoints:[{ref:'P1.1',text:'Petra learns the price'}]}],
  chapters:[{ref:'H1',title:'Winter',scenes:[
   {ref:'S1',title:'The tally',purpose:'Reveal the debt.',viewpoint:'Petra',beats:['Count','Refuse'],subplot:'P1',turningPoint:'P1.1',threads:['T2'],payoff:[]},
   {ref:'S2',title:'Stillness',purpose:'Stop the clock.',viewpoint:'Petra',beats:['Reach'],threads:['T1'],payoff:['T1']}]}]};
 if(system.includes('Read this part of the novel'))return {items:[
  ...(prompt.includes('one life every winter')?[{text:'Settlers promised the sea a life each winter',quote:'promised the sea one life every winter',message:label(prompt,'one life every winter'),kind:'commitment'}]:[]),
  ...(prompt.includes('stops the clock')?[{text:'Petra stops the clock',quote:'Petra stops the clock',message:label(prompt,'Petra stops the clock'),kind:'commitment'}]:[])]};
 return 'The harbour keeps count.';
}
const fake=createServer(async(req,res)=>{
 let body='';for await(const part of req)body+=part;
 const {messages=[]}=JSON.parse(body||'{}');sent.push(messages);
 const answer=reply(messages[0]?.content||'',messages.at(-1)?.content||'');
 res.writeHead(200,{'content-type':'text/event-stream'});
 res.end('data: '+JSON.stringify({choices:[{delta:{content:typeof answer==='string'?answer:JSON.stringify(answer)}}]})+'\n\ndata: [DONE]\n\n');
});
await new Promise(done=>fake.listen(0,'127.0.0.1',done));
async function api(path,method='GET',body){
 const r=await fetch(base+'/api/'+path,{method,...(body?{body:JSON.stringify(body),headers:{'content-type':'application/json'}}:{})});
 const data=await r.json();if(!r.ok)throw Error(path+' '+JSON.stringify(data));return data;
}
await api('settings','PUT',{provider:'openai',baseUrl:`http://127.0.0.1:${fake.address().port}/v1`,apiKey:'local-test',modelWrite:'writer',modelStruct:'struct',budget:20000});
const {novel}=await api('novels','POST',{title:'The Salt Clock'}),root='novels/'+novel.id;
const {card:chapter}=await api(root+'/cards','POST',{type:'chapter',title:'The tide'});
const {card:scene}=await api(root+'/cards','POST',{type:'scene',title:'Night watch',parentId:chapter.id});
const prose='Petra lifts the hatch. The bell rings below the water.';
const current=await api(`cards/${scene.id}/prose`);
await api(`cards/${scene.id}/prose`,'PUT',{text:prose,baseRev:current.rev});
async function say(text){
 const {turnId}=await api(root+'/theatre-actions','POST',{branch:'main',action:'brainstorm',scope:'world',text});
 await (await fetch(base+'/api/turns/'+turnId+'/stream')).text();
}
await say('The first settlers promised the sea one life every winter.');
// A new chat archives the previous one.
await api(root+'/chats','POST',{scope:'world'});
await say('Petra stops the clock to break the promise.');

const shots='/tmp/reefnote-theatre-memory';mkdirSync(shots,{recursive:true});
const browser=await chromium.launch({channel:'chrome',headless:true});
const errors=[];
try{
 const p=await browser.newPage({viewport:{width:390,height:845}});
 p.setDefaultTimeout(8000);p.on('pageerror',e=>errors.push(e.stack));
 const click=name=>p.getByRole('button',{name,exact:true}).first().click();
 const fits=async where=>assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Horizontal overflow at '+where);
 try{
  await p.goto(`${base}/n/${novel.id}/theatre`);
  // Search across an archived chat. No model request is needed.
  const box=p.getByLabel('Brainstorm',{exact:true});await box.waitFor();
  let requests=sent.length;
  await box.fill('Search everything for settlers winter');await click('Send →');
  await p.getByText(/archived chat/).first().waitFor();
  await p.getByText(/one life every winter/).first().waitFor();
  assert.equal(sent.length,requests);
  // An ordinary question carries the archived evidence.
  await box.fill('What did the settlers promise every winter?');await click('Send →');
  // Earlier replies use the same words, so wait for the new request itself.
  for(let i=0;sent.length===requests&&i<100;i++)await p.waitForTimeout(50);
  await p.getByRole('button',{name:'Send →',exact:true}).waitFor();
  assert(sent.at(-1).some(m=>m.content.includes('archived chat')&&m.content.includes('one life every winter')),'Archived evidence missing from the request');
  console.log('PASS recall from an archived chat');

  // Record, replace and inspect a decision.
  await p.getByText('Decisions',{exact:true}).click();
  const remember=p.getByLabel('Remember',{exact:true});
  await remember.fill('Petra inherits the tower');await click('Remember this');
  await p.locator('.statement').getByText('Petra inherits the tower').waitFor();
  await p.getByText('Reason, scope and earlier decision').click();
  await remember.fill('Ivo inherits the tower');
  await p.getByLabel('Replaces').selectOption({label:'Petra inherits the tower'});
  await click('Remember this');
  await p.locator('.statement').getByText('Ivo inherits the tower').waitFor();
  assert.equal(await p.locator('.statement').getByText('Petra inherits the tower').count(),0);
  await p.locator('label').filter({hasText:/^Show/}).locator('select').selectOption('superseded');
  await p.locator('.statement').getByText('Petra inherits the tower').waitFor();
  await p.getByText('Source and history').first().click();await p.getByText(/^From /).first().waitFor();
  await fits('decisions');await p.screenshot({path:shots+'/decisions.png',fullPage:true});
  console.log('PASS decision history');

  // Reconstruct, choose threads, review the trace, then approve part of the structure.
  await p.getByText('Reconstruct the plot',{exact:true}).click();await click('Read all conversations');
  await p.getByText('What happens to the flooded harbour?').waitFor({timeout:20000});
  await p.getByText(/1 archived/).first().waitFor();
  await p.reload();await p.getByText('What happens to the flooded harbour?').waitFor();
  await fits('outline');await p.screenshot({path:shots+'/outline.png',fullPage:true});
  const count=async()=>(await api(root+'/cards')).length,before=await count();
  await click('Prepare structure from 2 threads');
  await p.getByText('Proposed structure').waitFor({timeout:20000});
  await p.getByText('The promise · No payoff yet').waitFor();
  await p.getByText('The clock · Pays off in Stillness').waitFor();
  assert.equal(await count(),before,'Preview wrote cards');
  await p.getByRole('checkbox',{name:/The tally/}).check();
  assert(await p.getByRole('checkbox',{name:/Winter/}).isChecked(),'A scene brings its new chapter');
  await click('Add 2 selected…');
  assert.equal(await count(),before,'Wrote before confirmation');
  await fits('structure');await p.screenshot({path:shots+'/structure.png',fullPage:true});
  await click('Confirm and add 2');
  await p.getByRole('checkbox',{name:/The tally/}).and(p.locator(':disabled')).waitFor();
  const titles=(await api(root+'/cards')).map(c=>c.title);
  assert(titles.includes('The tally')&&titles.includes('Winter')&&!titles.includes('Stillness'));
  assert.equal((await api(`cards/${scene.id}/prose`)).text,prose);
  await click('Close reconstruction');await p.getByText('Reconstruct the plot',{exact:true}).waitFor();
  console.log('PASS plot reconstruction and selected structure');

  // Locate a chosen decision in the saved prose of the open scene.
  await p.goto(`${base}/n/${novel.id}/theatre?scene=${scene.id}`);
  await click('Brainstorm');
  await p.getByText('Decisions',{exact:true}).click();
  const section=p.locator('section').filter({has:p.locator('.statement',{hasText:'Ivo inherits the tower'})}).last();
  await section.getByText('Source and history').click();
  await section.getByLabel('Exact passage in this scene').fill('The bell rings below the water');
  await section.getByRole('button',{name:'Mark as written here'}).click();
  await section.getByText(/In the manuscript/).waitFor();
  console.log('PASS written passage');
 }catch(e){await p.screenshot({path:shots+'/failure.png',fullPage:true});console.log((await p.locator('body').innerText()).slice(0,2500));throw e}
 assert.deepEqual(errors,[]);
}finally{await browser.close();fake.close()}
