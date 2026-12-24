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
 ['The flat water','The sea goes smooth over the church, and her oars stop. '+'She waits for the next stroke and counts her own breath instead, and nothing under the boat moves at all. '.repeat(9),'ines','Over the steeple','Under the perch'],['Ten','Tam says he heard ten.','tam','Over the steeple','Under the perch']]
 .map(([title,what,lane,chapter,scene])=>({title,what,lane:ids[lane],chapter:null,chapter_title:chapter,scene}));
const model=createServer(async(req,res)=>{
 let body='';for await(const part of req)body+=part;
 const {messages=[]}=JSON.parse(body||'{}'),system=messages[0]?.content||'',prompt=messages.at(-1)?.content||'';
 res.writeHead(200,{'content-type':'text/event-stream'});await wait(pace);
 const answer=v=>res.end('data: '+JSON.stringify({choices:[{delta:{content:typeof v==='string'?v:JSON.stringify(v)}}]})+'\n\ndata: '+JSON.stringify({choices:[{delta:{},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n');
 if(system.includes('thinking out loud. Decide'))return answer({kind:'ideas'});if(system.includes('exactly three short ideas'))return answer({ideas:[{title:'An idea',idea:'Something.'}]});
 if(system.includes('looking at the board'))return answer({kind});
 if(system.includes('Break the plot into beats')&&prompt.includes('Spread these fourteen')){
  if(broken)return answer('Sure!');
  const typed=[...prompt.slice(prompt.indexOf('in numbered pieces:')).matchAll(/^(\d+)\. (.*)$/gm)].map(m=>m[2]),chapters=JSON.parse(prompt.slice(prompt.lastIndexOf('The board:\n')+11,prompt.indexOf('\n\nWhat the novelist just typed'))).chapters;
  return answer({beats:Array.from({length:14},(_,i)=>{const at=typed.indexOf('Tide '+(i+1)+' comes in.')+1;return {title:'Tide '+(i+1),what:'Short.',words:[at,at+3],lane:ids.ines,chapter:i%4===3?null:chapters[i%4%chapters.length].id,chapter_title:i%4===3?'The last tide':'',scene:'Tide scene '+(i+1)}})});
 }
 if(system.includes('Break the plot into beats')&&prompt.includes('Call this The cold rail'))return answer({beats:[{title:'The cold rail',what:'Shortened.',words:[2,prompt.trim().match(/(\d+)\. .*$/)[1]],lane:ids.ines,chapter_title:'The count',scene:'The rail'}]});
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
const fits=(page=p)=>page.evaluate(()=>[document.documentElement,document.querySelector('main')].every(e=>!e||e.scrollWidth<=e.clientWidth));
/** Turn the wheel the way a person does, then see that the last thing on the page clears the bar at the bottom. */
const reachesEnd=async(last,page=p)=>{
 let scrolled=0;
 for(const [width,height] of [[1360,860],[1680,937],[1024,600]]){
  await page.setViewportSize({width,height});await page.waitForTimeout(700);await page.evaluate(()=>document.querySelector('main').scrollTo(0,0));
  const tall=await page.evaluate(()=>{const m=document.querySelector('main');return m.scrollHeight-m.clientHeight});scrolled=Math.max(scrolled,tall);
  await page.mouse.move(width/2,height/2);for(let i=0;i<30;i++)await page.mouse.wheel(0,400);await page.waitForTimeout(300);
  const box=await last.boundingBox(),bar=await page.locator('form').last().boundingBox();assert(box&&box.y>=0&&box.y+box.height<=bar.y+1,'Cannot be reached at '+width+' by '+height);
 }
 assert(scrolled>100,'Nothing was long enough to scroll');await page.setViewportSize({width:1360,height:860});
};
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
 await step('a long beat can be scrolled to its buttons, on computers and a phone',async()=>{
  await title('The flat water').click();const last=button('Move The flat water');await last.click();await reachesEnd(button('Move it here'));await p.waitForTimeout(300);await p.screenshot({path:shots+'/7-long.png'});
  await last.click();await title('The flat water').click();
  const phone=await browser.newContext({...devices['iPhone 13'],defaultBrowserType:undefined}),m=await phone.newPage();listen(m,'phone');await m.goto(url);await title('The flat water',m).tap();
  const cdp=await phone.newCDPSession(m);for(let i=0;i<8;i++)await cdp.send('Input.synthesizeScrollGesture',{x:180,y:400,yDistance:-500,speed:3000});
  const box=await button('Move The flat water',m).boundingBox(),bar=await m.locator('form').last().boundingBox();assert(box.y+box.height<=bar.y+1,'Hidden behind the bar on a phone');assert(await fits(m),'Sideways scrolling on a phone');await phone.close();current=p;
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
 await step('scenes are listed under their plots, and a beat can join one in another plot',async()=>{
  const plot=async(name,scenes)=>{let q=await api('novels/'+novel+'/subplots','POST',{title:name,premise:name+' matters.'});await api('subplots/'+q.id+'/approve','POST',{baseRev:q.rev});for(const t of scenes)await api('subplots/'+q.id+'/elements','POST',{title:t})};
  await plot('The bell',['The rope room','The last stroke']);await plot('The ferry',['The crossing']);
  const was=(await state()).beats.find(b=>b.title==='Ten');await p.reload();await title('Ten').click();await button('Move Ten').click();
  const pick=p.getByLabel('Scene',{exact:false}).last(),groups=await pick.locator('optgroup').evaluateAll(all=>all.map(g=>[g.label,...[...g.children].map(o=>o.textContent.trim())]));
  assert.deepEqual(groups.slice(0,2),[['The bell','The rope room','The last stroke'],['The ferry','The crossing']]);assert.equal(groups.at(-1)[0],'Not in a plot yet');
  await p.waitForTimeout(300);{const b=await button('Move it here').boundingBox();assert(b.y+b.height<=(await p.locator('form').last().boundingBox()).y,'The pickers opened out of sight')}await pick.selectOption({label:'The crossing'});await p.getByText('This scene is not in a chapter yet').waitFor();await p.screenshot({path:shots+'/8-plots.png'});await button('Move it here').click();await p.getByText('Moved.').waitFor();
  const now=(await state()).beats.find(b=>b.title==='Ten');assert.equal(now.scene.title,'The crossing');assert.equal(now.chapter,'');
  await button('Move Ten').click();await p.getByLabel('Scene',{exact:false}).last().selectOption((await state()).scenes.find(x=>x.chapter===was.chapter).id);await button('Move it here').click();await p.waitForTimeout(600);
  assert.equal((await state()).beats.find(b=>b.title==='Ten').chapter,was.chapter);await p.reload();
  for(const at of ['desk','stack','theatre']){await p.goto(`${base}/n/${novel}/${at}`);if(at==='stack')await button('Bring back lines').click().catch(()=>{});
   if(at!=='stack')await p.locator('select optgroup[label="The ferry"]').first().waitFor({state:'attached'})}
  await p.goto(url);await title('Ten').waitFor();
 });
 await step('a description typed on the board is kept word for word',async()=>{
  const mine='Ines puts her palm on the rail, and it is two degrees colder than the air. Nobody else would feel it.\n\nShe does not tell Tam.',before=(await state()).beats.length;
  await p.getByLabel('Talk about the plot').fill('Call this The cold rail: '+mine);await button('Send').click();await title('The cold rail').waitFor();
  const now=(await state()).beats;assert.equal(now.length,before+1);assert.equal(now.find(b=>b.title==='The cold rail').body,mine);
  await title('The cold rail').click();assert.equal(await p.locator('.beat p').first().innerText(),mine);await p.screenshot({path:shots+'/9-words.png'});await p.locator('.beat').getByText('Set aside').click();await title('The cold rail').waitFor({state:'detached'});
 });
 await step('fourteen typed beats spread over chapters, and a failure gives the text back',async()=>{
  const told=Array.from({length:14},(_,i)=>`Tide ${i+1} comes in. Ines marks it, ${i} inches over the last, and says nothing.`),all='Spread these fourteen beats across the chapters wherever each one fits best.\n\n'+told.join('\n\n'),was=(await state()).beats.length,box=p.getByLabel('Talk about the plot');
  broken=true;await box.fill(all);await button('Send').click();await p.waitForFunction(t=>document.querySelector('textarea').value===t&&document.querySelector('form .problem'),all);broken=false;
  await button('Send').click();await title('Tide 14').waitFor();await p.getByText('Not put in any beat: “Spread these fourteen').waitFor();
  const now=(await state()).beats.filter(b=>b.pencil);assert.equal(now.length,14);told.forEach((t,i)=>assert.equal(now.find(b=>b.title==='Tide '+(i+1)).body,t));assert.equal(new Set(now.map(b=>b.chapter)).size,4);assert.equal((await state()).beats.length,was+14);
  await p.evaluate(()=>document.querySelector('main').scrollTo(0,0));await p.screenshot({path:shots+'/10-many.png'});
  for(const b of now)await api('novels/'+novel+'/board','POST',{action:'drop',id:b.id});await p.goto(url);await title('Ten').waitFor();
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
