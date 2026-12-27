import {base} from './test-server.mjs';
// Talk in Write, then find the same chat in Story bible. The book is made up and lives only in memory.
import {chromium} from '@playwright/test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdirSync} from 'node:fs';
const shots=process.env.REEFNOTE_SHOTS||'/tmp/reefnote-desk';mkdirSync(shots,{recursive:true});
const asked=[];
const model=createServer(async(req,res)=>{
 let body='';for await(const part of req)body+=part;
 const {messages=[]}=JSON.parse(body||'{}'),system=messages[0]?.content||'',prompt=messages.map(m=>m.content).join('\n');asked.push(prompt);
 const text=system.includes('You plan for a novelist')?'{}':system.includes('Decide what the message is for')?JSON.stringify({kind:'chat',sure:true}):system.includes('talking with the novelist about one scene')?'She would wait, I think.':'From Story bible: the lamp is the reason.';
 res.writeHead(200,{'content-type':'text/event-stream'});
 res.end('data: '+JSON.stringify({choices:[{delta:{content:text}}]})+'\n\ndata: '+JSON.stringify({choices:[{delta:{},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n');
});
await new Promise(done=>model.listen(0,'127.0.0.1',done));
async function api(path,method='GET',body){const r=await fetch(base+'/api/'+path,{method,...(body?{body:JSON.stringify(body),headers:{'content-type':'application/json'}}:{})});const data=await r.json();assert(r.ok,path+' '+JSON.stringify(data));return data;}
await api('settings','PUT',{provider:'openai',baseUrl:`http://127.0.0.1:${model.address().port}/v1`,apiKey:'local-test',modelWrite:'writer',modelStruct:'struct'});
const {novel}=await api('novels','POST',{title:'The Ninth Bell'}),root='novels/'+novel.id;
const add=async(type,title,parentId)=>(await api(root+'/cards','POST',{type,title,body:'',parentId})).card;
// A chapter and its only scene often share a name, which is what made the two chats hard to tell apart.
const chapter=await add('chapter','The count'),scene=await add('scene','The count',chapter.id),other=await add('scene','Under the perch',chapter.id),beat=await add('beat','The count',scene.id);
await api('cards/'+scene.id+'/prose','PUT',{text:'Ines counted nine.',baseRev:(await api('cards/'+scene.id+'/prose')).rev});
const browser=await chromium.launch({channel:'chrome',headless:true}),problems=[];
const p=await (await browser.newContext({viewport:{width:1360,height:860}})).newPage();p.setDefaultTimeout(9000);
p.on('pageerror',e=>problems.push(e.stack));p.on('console',m=>['error','warning'].includes(m.type())&&problems.push(m.text()));
const step=async(name,fn)=>{try{await fn();console.log('PASS',name)}catch(e){await p.screenshot({path:shots+'/failure.png'}).catch(()=>{});console.log('FAIL',name,problems);throw e}};
const picker=p.getByLabel('Which chat to show'),shows=()=>picker.evaluate(s=>s.selectedOptions[0].textContent);
const box=p.getByRole('textbox',{name:'Message to co-writer',exact:true}),send=()=>p.getByRole('button',{name:'Send',exact:true}).click();
const open=card=>p.goto(`${base}/n/${novel.id}/chapters/${card.id}`);
try{
 await step('talk about a scene in Write',async()=>{
  await p.goto(`${base}/n/${novel.id}/desk?scene=${scene.id}`);
  await p.getByLabel('Talk to the Co-writer').fill('Would she wait?');await send();
  await p.getByText('She would wait, I think.').first().waitFor();
 });
 await step('the chapter page shows that chat, and says what it is',async()=>{
  await open(chapter);await p.getByText('She would wait, I think.').waitFor();
  assert.equal(await shows(),'Scene chat · The count');
  await p.getByText('This is the same chat you see in Write.').waitFor();
  assert.deepEqual(await picker.locator('option').allTextContents(),['Scene chat · The count','Scene chat · Under the perch','Chapter chat · The count']);
  await p.screenshot({path:shots+'/bible-chapter.png'});
 });
 await step('answer it from the chapter page, about the scene',async()=>{
  await box.fill('And why is the lamp lit?');await send();await p.getByText('the lamp is the reason').waitFor();
  assert(asked.at(-1).includes('She would wait, I think.'));
  assert.equal((await api(`${root}/messages?scope=${chapter.id}`)).length,0);
  assert.equal((await api(`${root}/messages?scope=${scene.id}`)).at(-1).scope,scene.id);
 });
 await step('the chapter keeps a chat of its own',async()=>{
  await picker.selectOption({label:'Chapter chat · The count'});await p.getByText('She would wait, I think.').waitFor({state:'detached'});
  assert.equal(await p.getByText('This is the same chat you see in Write.').count(),0);
  await box.fill('What is this chapter for?');await send();await p.getByText('What is this chapter for?').first().waitFor();await p.getByText('the lamp is the reason').waitFor();
  assert.equal((await api(`${root}/messages?scope=${chapter.id}`)).length,2);
  assert.equal((await api(`${root}/messages?scope=${scene.id}`)).length,4);
 });
 await step('the chapter opens on the chat used last, and the scene always on its own',async()=>{
  await open(chapter);await p.getByText('What is this chapter for?').waitFor();assert.equal(await shows(),'Chapter chat · The count');
  await open(scene);await p.getByText('She would wait, I think.').waitFor();assert.equal(await shows(),'Scene chat · The count');
  assert.deepEqual(await picker.locator('option').allTextContents(),['Scene chat · The count','Chapter chat · The count']);
 });
 await step('a beat opens on the chat of its scene, and can be talked about there',async()=>{
  await open(beat);await p.getByText('She would wait, I think.').waitFor();assert.equal(await shows(),'Scene chat · The count');
  await box.fill('Is this beat too long?');await send();await p.getByText('Is this beat too long?').first().waitFor();await p.getByText('the lamp is the reason').nth(1).waitFor();
  assert.equal((await api(`${root}/messages?scope=${scene.id}`)).length,6);
 });
 await step('chat history points to the other chats on the page',async()=>{
  await picker.selectOption({label:'Chapter chat · The count'});await p.getByText('What is this chapter for?').waitFor();
  await p.getByRole('button',{name:'Chat history'}).click();await p.getByText('No earlier chats here yet.').waitFor();
  await p.screenshot({path:shots+'/bible-history.png'});
  await p.locator('.history-panel').getByRole('button',{name:/Scene chat · The count/}).click();await p.getByText('She would wait, I think.').waitFor();
  assert.equal(await shows(),'Scene chat · The count');
 });
 await step('Write has what was said in Story bible',async()=>{
  await p.goto(`${base}/n/${novel.id}/desk?scene=${scene.id}`);await p.getByText('And why is the lamp lit?').waitFor();
 });
 await step('on a phone',async()=>{
  await p.setViewportSize({width:390,height:844});await open(scene);await p.getByRole('button',{name:'Chat',exact:true}).last().click();await picker.waitFor();
  assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));assert((await picker.boundingBox()).height>=44);
  await p.waitForTimeout(600);
  await p.screenshot({path:shots+'/bible-phone.png'});
 });
 assert.deepEqual(problems,[]);console.log('PASS no browser problems');
}finally{await browser.close();model.closeAllConnections();model.close();}
