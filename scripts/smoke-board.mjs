import {base} from './test-server.mjs';
// Shape a made-up plot on the board the way a person would. The model is a local stand-in.
import {chromium,devices} from '@playwright/test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdirSync} from 'node:fs';

const shots=process.env.REEFNOTE_SHOTS||'/tmp/reefnote-board';mkdirSync(shots,{recursive:true});
const wait=ms=>new Promise(r=>setTimeout(r,ms));
let kind='beats',pace=150,broken=false,current,ids={};
const beats=()=>[['Nine bells','Ines counts the bell from the lamp room, and it does not stop at eight.','ines','The count','One bell too many'],['The missing page','A leaf has been cut from her mother’s ledger, three January days gone.','ledger','The count','One bell too many'],
 ['Tam rows out','He takes the skiff over the drowned steeple after the last bell.','tam','What Sel knew','The slip'],['Sel stands on the rope','He will not give her the ferry until she hears why.','sel','What Sel knew','The slip'],
 ['The flat water','The sea goes smooth over the church, and her oars stop.','ines','Over the steeple','Under the perch'],['Ten','Tam says he heard ten.','tam','Over the steeple','Under the perch']]
 .map(([title,what,lane,chapter,scene])=>({title,what,lane:ids[lane],chapter:null,chapter_title:chapter,scene}));
const model=createServer(async(req,res)=>{
 let body='';for await(const part of req)body+=part;
 const {messages=[]}=JSON.parse(body||'{}'),system=messages[0]?.content||'',prompt=messages.at(-1)?.content||'';
 res.writeHead(200,{'content-type':'text/event-stream'});await wait(pace);
 const answer=v=>res.end('data: '+JSON.stringify({choices:[{delta:{content:typeof v==='string'?v:JSON.stringify(v)}}]})+'\n\ndata: '+JSON.stringify({choices:[{delta:{},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n');
 if(system.includes('thinking out loud. Decide'))return answer({kind:'ideas'});if(system.includes('exactly three short ideas'))return answer({ideas:[{title:'An idea',idea:'Something.'}]});
 if(system.includes('looking at the board'))return answer({kind});
 if(system.includes('Break the plot into beats'))return answer(broken?'Sure!':{beats:beats()});
 if(system.includes('Judge the structure')){const find=t=>JSON.parse(prompt.slice(prompt.lastIndexOf('The board:')+11)).beats.find(b=>b.title===t).id;
  return answer({summary:'The bell and the page work together. The ending arrives before Tam has a reason to be out there.',notes:[{beat:find('Nine bells'),verdict:'strong',why:'One extra stroke starts everything.',fix:''},{beat:find('Tam rows out'),verdict:'weak',why:'We never learn why he goes.',fix:'Let him see the cut page first.'}]})}
 if(system.includes('List what it settles'))return answer({points:prompt.includes('nine')?[{text:'Nine people drowned when the church went under.',quote:'nine of them never got out of the church'},{text:'Sel was once in love with the mother.',quote:'maybe Sel loved her mother'}]:[{text:'Tam goes out on purpose.',quote:'Tam rows out because he wants to be counted'}]});
 if(system.includes('into one plot'))return answer({title:'The count',paragraphs:[{text:'Nine people drowned with the church, and the bell still counts them.',from:[1]},{text:'Tam rows out because he wants to be counted too.',from:[3]}],left_out:[{point:2,why:'Never settled'}]});
 if(system.includes('Write only')||prompt.includes('Write only'))return answer('The bell stopped at nine.');
 answer('{}');
});
await new Promise(done=>model.listen(0,'127.0.0.1',done));
async function api(path,method='GET',body){
 const r=await fetch(base+'/api/'+path,{method,...(body?{body:JSON.stringify(body),headers:{'content-type':'application/json'}}:{})});
 const data=await r.json();if(!r.ok)throw Error(path+' '+JSON.stringify(data));return data;
}
await api('settings','PUT',{provider:'openai',baseUrl:`http://127.0.0.1:${model.address().port}/v1`,apiKey:'local-test',modelWrite:'writer',modelStruct:'struct',budget:60000});
const browser=await chromium.launch({channel:'chrome',headless:true}),problems=[],serverErrors=[],realError=console.error,realWarn=console.warn;
console.error=(...a)=>{serverErrors.push(a.map(String).join(' '));realError(...a)};console.warn=(...a)=>{serverErrors.push(a.map(String).join(' '));realWarn(...a)};
function listen(p,where){
 current=p;p.setDefaultTimeout(9000);
 p.on('pageerror',e=>problems.push(where+': '+e.stack));
 p.on('console',m=>{if(['error','warning'].includes(m.type()))problems.push(where+': '+m.text()+' '+(m.location().url||''))});
 p.on('response',r=>{if(r.status()>=500)problems.push(where+': '+r.status()+' '+r.url())});
}
const context=await browser.newContext({viewport:{width:1360,height:860}}),p=await context.newPage();listen(p,'computer');
const button=(name,page=p)=>page.getByRole('button',{name,exact:true}).first();
const fits=(page=p)=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth);
const heading=(name,page=p)=>page.getByRole('heading',{name,exact:true}).first();
const say=async(text,page=p)=>{await page.getByLabel('Talk about the plot').fill(text);await button('Send',page).click()};
const step=async(name,fn)=>{try{await fn();console.log('PASS',name)}catch(e){await current.screenshot({path:shots+'/failure.png',fullPage:true}).catch(()=>{});console.log('FAIL',name,problems.slice(0,5));throw e}};
const novel=(await api('novels','POST',{title:'The Ninth Bell'})).novel.id,url=`${base}/n/${novel}/board`;
const add=async(type,title,body)=>(await api('novels/'+novel+'/cards','POST',{type,title,body})).card.id;
const state=()=>api('novels/'+novel+'/board');
const title=(name,page=p)=>page.locator('.beat .title',{hasText:name}).first();
try{
 await step('an empty board says what to do, and is reached from the book menu',async()=>{
  await p.goto(`${base}/n/${novel}/premise`,{waitUntil:'networkidle'});
  if(!await p.locator('button:visible',{hasText:/^Board$/}).count())await p.locator('button[aria-haspopup],button:has-text("Views")').first().click();
  await p.locator('button:visible',{hasText:/^Board$/}).first().click();await p.waitForURL(/\/board$/);await p.getByText('The board is empty.').waitFor();
 });
 ids={ines:await add('character','Ines Marrow','Keeps the light.'),tam:await add('character','Tam Marrow','Her brother.'),sel:await add('character','Sel Aldous','Runs the ferry.'),ledger:await add('object','The tide ledgers','Her mother’s counts.')};
 await step('beats land in their lanes and chapters, in pencil',async()=>{
  await button('Suggest beats').click();await button('Stop').waitFor();await title('Ten').waitFor();
  assert.equal(await p.locator('.beat.pencil').count(),6);assert.equal((await state()).chapters.length,3);await p.waitForTimeout(700);await p.screenshot({path:shots+'/1-pencil.png'});
 });
 await step('drag a beat to another lane',async()=>{
  const cells=p.locator('.cell');await title('The missing page').scrollIntoViewIfNeeded();
  const to=await cells.nth(0).boundingBox();assert(to);await p.locator('.beat',{hasText:'The missing page'}).dragTo(cells.nth(0));await p.getByText('Moved.').waitFor();
  assert.equal((await state()).beats.find(b=>b.title==='The missing page').lane,(await state()).lanes[0].id);
 });
 await step('keep all, undo, and keep again',async()=>{
  await button('Keep all').click();await p.getByText('Kept. Each beat has its chapter and scene.').waitFor();assert.equal(await p.locator('.beat.pencil').count(),0);
  await button('Undo').click();await p.getByText('Undone. The beats are back in pencil.').waitFor();assert.equal(await p.locator('.beat.pencil').count(),6);
  await button('Keep all').click();await p.getByText('Kept. Each beat').waitFor();
 });
 await step('move a kept beat with the menus',async()=>{
  await title('The flat water').click();await button('Move The flat water').click();await p.getByLabel('Lane',{exact:false}).last().selectOption({label:'Sel Aldous'});await button('Move it here').click();await p.getByText('Moved.').waitFor();
  assert.equal((await state()).beats.find(b=>b.title==='The flat water').lane,ids.sel);await title('The flat water').click();
 });
 await step('put a beat in a scene that already exists, then in one of its own',async()=>{
  const beat=async()=>(await state()).beats.find(b=>b.title==='The flat water'),was=await beat(),other=(await state()).scenes.find(x=>x.chapter===was.chapter&&x.id!==was.scene.id)
   ||(await api('novels/'+novel+'/cards','POST',{type:'scene',title:'An older scene',parentId:was.chapter})).card;
  await p.reload();await title('The flat water').click();await p.getByText('Scene: '+was.scene.title).first().waitFor();await button('Move The flat water').click();
  await p.getByLabel('Scene',{exact:false}).last().selectOption(other.id);await p.waitForTimeout(500);await p.screenshot({path:shots+'/6-scene.png'});await button('Move it here').click();await p.getByText('Moved.').waitFor();
  assert.equal((await beat()).scene.id,other.id);await p.getByText('Scene: '+other.title).first().waitFor();
  await button('Move The flat water').click();await p.getByLabel('Scene',{exact:false}).last().selectOption('own');await button('Move it here').click();await p.getByText('Moved.').waitFor();
  const own=(await beat()).scene;assert(own.id&&own.id!==other.id,'It is still in the other scene');assert((await state()).scenes.some(x=>x.id===other.id),'The older scene has gone');await title('The flat water').click();
 });
 await step('judge the structure, and see why',async()=>{
  await button('Judge the structure').click();await p.getByRole('heading',{name:'The structure'}).waitFor();
  assert.equal(await p.locator('.beat.weak').count(),1);await title('Tam rows out').click();await p.getByText('We never learn why he goes.').waitFor();await p.waitForTimeout(700);await p.screenshot({path:shots+'/2-judged.png'});
 });
 await step('a broken answer says so and loses nothing',async()=>{
  broken=true;await p.getByLabel('Talk about the plot').fill('More in the middle.');await button('Send').click();await p.getByRole('alert').waitFor();assert.match(await p.getByRole('alert').innerText(),/broken twice/);assert.equal(await p.locator('.beat').count(),6);broken=false;
 });
 await step('pull the plot out of old chats',async()=>{
  const db=(t,scope)=>api('novels/'+novel+'/night','POST',{action:'think',text:t});
  await db('I think nine of them never got out of the church, and maybe Sel loved her mother.');for(let i=0;i<60&&(await api('novels/'+novel+'/night')).working;i++)await wait(100);
  await p.reload();await p.getByRole('button',{name:/^Pull the plot from 1 old chat$/}).click();await p.getByRole('heading',{name:'The count',exact:true}).last().waitFor();
  await p.locator('.para').first().click();assert.equal(await p.locator('.points .lit').count(),1);await p.getByRole('heading',{name:'Left out'}).scrollIntoViewIfNeeded();await p.waitForTimeout(500);await p.screenshot({path:shots+'/3-plot.png'});
  await button('Keep as a plot').click();await p.getByText('In your book.').waitFor();await button('Undo the plot').click();await button('Keep as a plot').waitFor();
 });
 await step('close the page while it works, and find it waiting',async()=>{
  pace=700;await button('Judge the structure').click();await button('Stop').waitFor();await p.goto('about:blank');await wait(1800);await p.goto(url);await p.getByRole('heading',{name:'The structure'}).waitFor();pace=60;
 });
 await step('write the next one opens the page on that scene',async()=>{
  await p.getByRole('link',{name:/^Write the next one: One bell too many/}).click();await p.waitForURL(/desk\?scene=/);await p.getByRole('heading',{name:'One bell too many'}).first().waitFor();await p.waitForLoadState('networkidle');await p.screenshot({path:shots+'/4-next.png'});
 });
 await step('keyboard alone, with motion off',async()=>{
  const still=await browser.newContext({viewport:{width:1100,height:760},reducedMotion:'reduce'}),k=await still.newPage();listen(k,'keyboard');await k.goto(url);await title('Ten',k).waitFor();
  const reach=async name=>{for(let i=0;i<70;i++){await k.keyboard.press('Tab');if(await k.evaluate(n=>{const a=document.activeElement;return (a?.getAttribute('aria-label')||a?.textContent||'').trim()===n},name))return}throw Error('Tab never reached '+name)};
  await reach('Ten');await k.keyboard.press('Enter');await reach('Move Ten');await k.keyboard.press('Enter');await k.keyboard.press('Tab');await k.keyboard.type('Ines');await reach('Move it here');await k.keyboard.press('Enter');await k.getByText('Moved.').waitFor();
  assert.equal((await state()).beats.find(b=>b.title==='Ten').lane,ids.ines);assert.equal(await k.evaluate(()=>document.getAnimations().filter(a=>a.playState==='running').length),0,'Something still moves');await still.close();current=p;
 });
 await step('on a phone',async()=>{
  const phone=await browser.newContext({...devices['iPhone 13'],defaultBrowserType:undefined}),m=await phone.newPage();listen(m,'phone');await m.goto(url);await title('Ten',m).waitFor();await m.waitForTimeout(700);assert(await fits(m),'Sideways scrolling on a phone');
  const y=async l=>(await l.boundingBox()).y;assert(await y(title('Nine bells',m))<await y(m.locator('.chapter').nth(1)),'Beats are not under their own chapter');
  await m.locator('.chapter').first().scrollIntoViewIfNeeded();await m.screenshot({path:shots+'/5-phone.png'});await title('Nine bells',m).tap();await m.getByText('One extra stroke starts everything.').waitFor();await phone.close();current=p;
 });
 assert(await fits(),'Sideways scrolling');
 assert.deepEqual(problems,[],'Browser console');assert.deepEqual(serverErrors.filter(x=>!/Desk \(board\):/.test(x)),[],'Server log');
 console.log('PASS no console or server errors');
}finally{await browser.close();model.closeAllConnections();model.close()}
process.exit(0);
