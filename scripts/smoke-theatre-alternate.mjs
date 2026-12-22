import {base} from './test-server.mjs';
// Follow two incompatible explanations through the real API and a simulated local provider.
import {chromium} from '@playwright/test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdirSync} from 'node:fs';
const ref=(prompt,title)=>prompt.match(new RegExp('^\\[([CP]\\d+) [^\\n]*· '+title+'\\]','m'))[1];
const prompts=[];
function reply(prompt,system){
 prompts.push(prompt);
 if(system.includes('weighing two alternate versions'))return {outcomes:[{about:'Motive',left:'A gift of time.',leftQuote:'She wanted the night to last.',right:'A cover-up.',rightQuote:'He hid a late ferry.'}],shared:['The clock stopped at nine.']};
 if(prompt.includes('What would she avoid?'))return {reply:'She would avoid the stair.',changes:[]};
 const who=prompt.includes('Its premise · Petra')?'Petra':'Ivo',why=who==='Petra'?'She wanted the night to last.':'He hid a late ferry.';
 return {reply:`**${who}** stopped the clock. ${why}`,changes:[
  {kind:'edit',target:ref(prompt,'Petra'),part:'notes',find:'Nobody knows who stopped the clock.',text:who+' stopped the clock.',why},
  {kind:'edit',target:ref(prompt,'Night watch'),part:'prose',find:'',text:who+' was already on the stair.',why},
  {kind:'card',ref:'N1',type:'secret',title:'What '+who+' did',text:why,why},
  {kind:'link',from:'N1',label:'kept by',to:ref(prompt,who),why},
  {kind:'edit',target:'C99',part:'notes',find:'',text:'x',why:'Unknown'}]};
}
const fake=createServer(async(req,res)=>{
 let body='';for await(const part of req)body+=part;
 const {messages=[]}=JSON.parse(body||'{}');
 res.writeHead(200,{'content-type':'text/event-stream'});
 res.end('data: '+JSON.stringify({choices:[{delta:{content:JSON.stringify(reply(messages.at(-1)?.content||'',messages[0]?.content||''))}}]})+'\n\ndata: [DONE]\n\n');
});
await new Promise(done=>fake.listen(0,'127.0.0.1',done));
async function api(path,method='GET',body){
 const r=await fetch(base+'/api/'+path,{method,...(body?{body:JSON.stringify(body),headers:{'content-type':'application/json'}}:{})});
 const data=await r.json();if(!r.ok)throw Error(path+' '+JSON.stringify(data));return data;
}
await api('settings','PUT',{provider:'openai',baseUrl:`http://127.0.0.1:${fake.address().port}/v1`,apiKey:'local-test',modelWrite:'writer',modelStruct:'struct',budget:20000});
const {novel}=await api('novels','POST',{title:'The Salt Clock'}),root='novels/'+novel.id;
const add=async(type,title,body,parentId)=>(await api(root+'/cards','POST',{type,title,body,parentId})).card;
const petra=await add('character','Petra','Petra repairs clocks. Nobody knows who stopped the clock.');
await add('character','Ivo','Ivo keeps the harbour lamp.');
const chapter=await add('chapter','The tide',''),scene=await add('scene','Night watch','',chapter.id);
await api(`cards/${scene.id}/prose`,'PUT',{text:'Petra found the clock stopped at nine.',baseRev:(await api(`cards/${scene.id}/prose`)).rev});
const book=async()=>JSON.stringify([(await api(root+'/cards')).map(c=>[c.id,c.rev,c.body]),await api(`cards/${scene.id}/prose`)]),before=await book();

const shots='/tmp/reefnote-theatre-alternate';mkdirSync(shots,{recursive:true});
const browser=await chromium.launch({channel:'chrome',headless:true}),errors=[];
try{
 const p=await browser.newPage({viewport:{width:390,height:845}});
 p.setDefaultTimeout(8000);p.on('pageerror',e=>errors.push(e.stack));
 const panel=p.locator('.alternate'),click=name=>panel.getByRole('button',{name,exact:true}).first().click();
 const fits=async()=>assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Horizontal overflow');
 const explain=async(name,premise,why)=>{
  await panel.getByLabel('Name',{exact:true}).fill(name);await panel.getByLabel('What is different?',{exact:true}).fill(premise);
  await click('Start this alternate');
  await panel.locator('.change').first().waitFor({timeout:20000});
  assert(await panel.getByText(why).count());
  assert.equal(await panel.getByRole('checkbox').count(),4);
  for(const box of await panel.getByRole('checkbox').all())await box.check();
  await fits();if(name==='Petra did it')await panel.screenshot({path:shots+'/offer.png'});
  await click('Keep 4 in this alternate');await panel.getByText('✓ Kept in this alternate').nth(3).waitFor();
 };
 try{
  await p.goto(`${base}/n/${novel.id}/theatre`);
  await panel.getByText('Try an alternate story').click();
  await explain('Petra did it','Petra stopped the clock herself.','She wanted the night to last.');
  await click('All alternates');await panel.getByText('Try an alternate story · 1 open').waitFor();
  if(!await panel.getByLabel('Name',{exact:true}).isVisible())await panel.getByText('Try an alternate story · 1 open').click();
  await explain('Ivo did it','Ivo stopped the clock to hide a delay.','He hid a late ferry.');
  assert.equal(await book(),before,'An alternate changed the book');
  console.log('PASS two incompatible explanations, book unchanged');
  // A later visit continues the first one.
  await p.reload();await panel.getByText('Try an alternate story · 2 open').click();
  await panel.getByRole('button',{name:/^Petra did it/}).click();
  await panel.getByLabel('Ask about this alternate',{exact:true}).fill('What would she avoid?');await click('Explore →');
  await panel.getByText('She would avoid the stair.').waitFor({timeout:20000});
  assert(prompts.at(-1).includes('Petra was already on the stair.')&&!prompts.at(-1).includes('late ferry'));
  await panel.getByText('Read this version of the book').click();
  await panel.getByLabel('Card or scene').selectOption(scene.id);
  await panel.getByRole('button',{name:'Prose',exact:true}).click();
  const page=panel.getByLabel('Prose in this alternate',{exact:true});
  assert.equal(await page.inputValue(),'Petra found the clock stopped at nine.\n\nPetra was already on the stair.');
  await page.fill('Petra stopped the clock at nine.');await click('Save in this alternate');
  await panel.getByText('Where it started').click();await panel.getByText('Petra found the clock stopped at nine.',{exact:true}).waitFor();
  await fits();await panel.screenshot({path:shots+'/read.png'});
  assert.equal(await book(),before,'Writing in an alternate changed the book');
  await api('cards/'+petra.id,'PATCH',{body:'Petra sells clocks.',baseRev:(await api('cards/'+petra.id)).card.rev});
  await p.reload();await panel.getByText('Try an alternate story · 2 open').click();
  await panel.getByRole('button',{name:/^Petra did it/}).click();
  await panel.getByText('Your book has changed since · 1').click();await panel.getByText('Petra · edited').waitFor();
  // Compare, replay an earlier choice, then bring back only what is wanted.
  await panel.getByText('Compare with another alternate').click();
  await panel.getByLabel('Compare with').selectOption({label:'Ivo did it'});await click('Show the differences');
  await panel.getByText('Only in Ivo did it').first().waitFor();await click('Ask where each one leads');
  await panel.getByText('A cover-up.').waitFor({timeout:20000});await fits();await panel.screenshot({path:shots+'/compare.png'});
  await panel.getByText('Go back to an earlier choice').click();
  await panel.getByRole('radio').nth(1).check();await panel.getByLabel('Name the new alternate',{exact:true}).fill('Petra stays silent');
  await fits();await click('Start again from here');await panel.getByText(/^Replayed from “Petra did it” · after choice 1/).waitFor();
  console.log('PASS comparison and replay from an earlier choice');
  await panel.getByText('Bring discoveries into your book').click();await click('Choose discoveries');
  const notes=panel.locator('.item').filter({hasText:'Your book changed here'});
  await notes.getByRole('checkbox').check();
  assert(await panel.getByRole('button',{name:'Preview 1 selected',exact:true}).isDisabled(),'A conflict was not settled');
  await notes.getByLabel('Wording to use').selectOption('own');
  await notes.getByLabel('Your wording',{exact:true}).fill('Petra sells clocks. She stopped the tower clock.');
  await panel.locator('.item').filter({hasText:'New card'}).filter({hasText:'What Petra did'}).getByRole('checkbox').check();
  await fits();await panel.screenshot({path:shots+'/merge.png'});
  const held=await book();
  await click('Preview 2 selected');await panel.getByText('This is what will change in your book').waitFor();
  assert.equal(await book(),held,'The preview changed the book');await panel.screenshot({path:shots+'/preview.png'});
  await click('Bring 2 into my book');await panel.getByText('Brought into your book').waitFor();
  const stored=await api(root+'/cards');
  assert.equal(stored.find(c=>c.id===petra.id).body,'Petra sells clocks. She stopped the tower clock.');
  assert(stored.some(c=>c.title==='What Petra did'));
  assert.equal((await api(`cards/${scene.id}/prose`)).text,'Petra found the clock stopped at nine.','An unselected discovery reached the book');
  await click('Undo');await click('Yes, undo this');await panel.getByText('· undone').waitFor();
  const back=await api(root+'/cards');
  assert.equal(back.find(c=>c.id===petra.id).body,'Petra sells clocks.');assert(!back.some(c=>c.title==='What Petra did'));
  await fits();
  console.log('PASS selective merge with a conflict, preview and undo');
  await click('Set aside');await panel.getByRole('button',{name:'Reopen',exact:true}).waitFor();
  await click('All alternates');await panel.getByText('Try an alternate story · 2 open').waitFor();
  console.log('PASS later visit, own wording, changed book and set aside');
 }catch(e){await p.screenshot({path:shots+'/failure.png',fullPage:true});console.log((await p.locator('body').innerText()).slice(0,3000));throw e}
 assert.deepEqual(errors,[]);
}finally{await browser.close();fake.close()}
