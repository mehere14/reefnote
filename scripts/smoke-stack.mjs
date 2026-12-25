import {base} from './test-server.mjs';
// Work across a made-up book in the stack the way a person would. The model is a local stand-in.
import {chromium,devices} from '@playwright/test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdirSync} from 'node:fs';

const shots=process.env.REEFNOTE_SHOTS||'/tmp/reefnote-stack';mkdirSync(shots,{recursive:true});
const wait=ms=>new Promise(r=>setTimeout(r,ms));
let pace=150,broken=false,current;
const model=createServer(async(req,res)=>{
 let body='';for await(const part of req)body+=part;
 const {messages=[]}=JSON.parse(body||'{}'),system=messages[0]?.content||'',prompt=messages.at(-1)?.content||'';
 res.writeHead(200,{'content-type':'text/event-stream'});await wait(pace);
 const answer=v=>res.end('data: '+JSON.stringify({choices:[{delta:{content:typeof v==='string'?v:JSON.stringify(v)}}]})+'\n\ndata: '+JSON.stringify({choices:[{delta:{},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n');
 if(system.includes('names one fact or decision'))return answer(broken?'Of course!':{lines:JSON.parse(prompt).pieces.flatMap(p=>(p.text.match(/[^.]*(?:thirty-eight|forty|is 38)[^.]*\./g)||[]).map(q=>({piece:p.piece,quote:q.trim(),says:'her age'})))});
 if(system.includes('find the lines that disagree')){const l=JSON.parse(prompt).lines.find(l=>l.text.includes('forty'));return answer({answer:'Ines is thirty-eight everywhere except on the slip, where Sel calls her forty.',odd:[{line:l.line,why:'Two years too old',replace:l.text.replace('forty','thirty-eight')}]})}
 if(system.includes('has made a decision'))return answer({answer:'Every mention of her age changes.',odd:JSON.parse(prompt).lines.map(l=>({line:l.line,why:'Her age',replace:l.text.replace(/thirty-eight|forty/,'forty-one').replace('38','41')}))});
 if(system.includes('Rewrite this scene in the voice'))return answer(prompt.slice(prompt.lastIndexOf('”:\n')+3).trim().replace('The lamp','That lamp').replace('The rope','That rope').replace('The water','That water'));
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
const novel=(await api('novels','POST',{title:'The Ninth Bell'})).novel.id,url=`${base}/n/${novel}/stack`;
const add=async(type,title,body='',parentId)=>(await api('novels/'+novel+'/cards','POST',{type,title,body,...(parentId?{parentId}:{})})).card.id;
const prose=async id=>(await api('cards/'+id+'/prose')).text;
const put=async(id,text)=>{const {rev}=await api('cards/'+id+'/prose');await api('cards/'+id+'/prose','PUT',{text,baseRev:rev})};
const status=(text,page=p)=>page.getByText(text).first().waitFor();
try{
 await step('with nothing written, it says so, and it is in the book menu',async()=>{
  await p.goto(`${base}/n/${novel}/premise`,{waitUntil:'networkidle'});
  if(!await p.locator('button:visible',{hasText:/^Across the book$/}).count())await p.locator('button[aria-haspopup],button:has-text("Views")').first().click();
  await p.locator('button:visible',{hasText:/^Across the book$/}).first().click();await p.waitForURL(/\/stack$/);await status('There are no written scenes yet.');
 });
 const ines=await add('character','Ines Marrow','Ines is 38. She keeps the light.'),chapter=await add('chapter','The count'),lamp=await add('scene','One bell too many','',chapter),slip=await add('scene','The slip','',chapter),water=await add('scene','Under the perch','',chapter);
 const first={lamp:'She was thirty-eight that winter. The lamp burned without a sound.\n\nThe spoons rang once in their jar.',slip:'You are forty and you still cannot tie a knot, said Sel. The rope was wet.',water:'The water went flat over the steeple. Tam stopped rowing.'};
 await put(lamp,first.lamp);await put(slip,first.slip);await put(water,first.water);
 await step('check a fact, see every line, fix the odd one, and undo',async()=>{
  await p.reload();await p.getByLabel('Check a fact').fill('How old is Ines?');await button('Check').click();await button('Stop').waitFor();await p.screenshot({path:shots+'/1-looking.png'});
  await status('except on the slip');assert.equal(await p.locator('.hit').count(),3);assert.equal(await p.locator('.odd').count(),1);await p.waitForTimeout(600);await p.screenshot({path:shots+'/2-fact.png'});
  assert.equal(await prose(slip),first.slip);await button('Keep this change').click();await status('Kept, as one change.');assert.match(await prose(slip),/You are thirty-eight/);
  await button('Undo all of it').click();await status('Everything is as it was.');assert.equal(await prose(slip),first.slip);
 });
 await step('carry a decision, leave one line, keep as one and undo as one',async()=>{
  await button('Carry a decision').click();await p.getByRole('textbox',{name:'Carry a decision'}).fill('Ines is 41.');await button('Carry it').click();await status('Every mention of her age changes.');
  await p.waitForTimeout(600);await p.screenshot({path:shots+'/3-decision.png'});await button('Leave this line in The slip').click();await button('Change this line in The slip').waitFor();
  await button('Keep all 3 changes').click();await status('Kept, as one change.');assert.match(await prose(lamp),/forty-one/);assert.equal(await prose(slip),first.slip);assert.match((await api('cards/'+ines)).card.body,/41/);
  await button('Undo all of it').click();await status('Everything is as it was.');assert.equal(await prose(lamp),first.lamp);assert.match((await api('cards/'+ines)).card.body,/38/);
 });
 await step('the last line can be scrolled to',async()=>reachesEnd(p.locator('.hit').last()));
 await step('nothing is kept when a scene changed meanwhile',async()=>{
  await put(slip,'Mine now.');await button('Keep all 3 changes').click();await p.getByRole('alert').waitFor();assert.match(await p.getByRole('alert').innerText(),/nothing was kept/);assert.equal(await prose(lamp),first.lamp);await status('This has changed since.');await put(slip,first.slip);
 });
 await step('rewrite many scenes, one sample first',async()=>{
  await button('Rewrite many scenes').click();await button('Choose all').click();await p.getByRole('textbox',{name:'Rewrite many scenes'}).fill('Closer, plainer.');await button('Try one').click();
  await status('2 scenes still to go.');assert.equal(await prose(lamp),first.lamp);await p.waitForTimeout(600);await p.screenshot({path:shots+'/4-sample.png'});
  await button('Yes, do the rest').click();await status('Every chosen scene is ready.');await button('Keep all 3 changes').click();await status('Kept, as one change.');assert.match(await prose(water),/^That water/);
  await button('Undo all of it').click();await status('Everything is as it was.');assert.equal(await prose(water),first.water);
 });
 await step('bring lost lines back from an earlier version',async()=>{
  await put(lamp,'She was thirty-eight that winter. The lamp burned without a sound.');await button('Bring back lines').click();await p.getByLabel('Scene',{exact:false}).selectOption(lamp);
  const versions=p.getByLabel('Earlier version',{exact:false});await versions.waitFor();await versions.selectOption({index:1});await button('The spoons rang once in their jar.').click();await p.waitForTimeout(600);await p.screenshot({path:shots+'/5-back.png'});
  await button('Bring back 1 line').click();await status('Brought back.');assert.equal(await prose(lamp),first.lamp);await button('Undo').click();await status('Undone.');assert.doesNotMatch(await prose(lamp),/spoons/);
 });
 await step('a broken answer says so and changes nothing',async()=>{
  broken=true;await button('Check a fact').click();await p.getByRole('textbox',{name:'Check a fact'}).fill('Again?');await button('Check').click();await p.getByRole('alert').waitFor();assert.match(await p.getByRole('alert').innerText(),/broken/);broken=false;
 });
 await step('close the page while it works, and find it waiting',async()=>{
  pace=700;await p.getByRole('textbox',{name:'Check a fact'}).fill('How old is Ines?');await button('Check').click();await button('Stop').waitFor();await p.goto('about:blank');await wait(2200);await p.goto(url);await status('except on the slip');pace=60;
 });
 await step('keyboard alone, with motion off',async()=>{
  const still=await browser.newContext({viewport:{width:1100,height:760},reducedMotion:'reduce'}),k=await still.newPage();listen(k,'keyboard');await k.goto(url);await status('except on the slip',k);
  const reach=async name=>{for(let i=0;i<70;i++){await k.keyboard.press('Tab');if(await k.evaluate(n=>{const a=document.activeElement;return (a?.getAttribute('aria-label')||a?.textContent||'').trim()===n},name))return}throw Error('Tab never reached '+name)};
  await reach('Keep this change');await k.keyboard.press('Enter');await status('Kept, as one change.',k);await reach('Undo all of it');await k.keyboard.press('Enter');await status('Everything is as it was.',k);
  assert.equal(await k.evaluate(()=>document.getAnimations().filter(a=>a.playState==='running').length),0,'Something still moves');await still.close();current=p;
 });
 await step('on a phone',async()=>{
  const phone=await browser.newContext({...devices['iPhone 13'],defaultBrowserType:undefined}),m=await phone.newPage();listen(m,'phone');await m.goto(url);await status('except on the slip',m);await m.waitForTimeout(600);assert(await fits(m),'Sideways scrolling on a phone');await m.screenshot({path:shots+'/6-phone.png'});
  await button('Bring back lines',m).tap();await m.getByLabel('Scene',{exact:false}).selectOption(lamp);await m.getByLabel('Earlier version',{exact:false}).selectOption({index:1});await m.getByRole('heading',{name:'Then'}).waitFor();assert(await fits(m),'Sideways scrolling with versions');await phone.close();current=p;
 });
 await step('change novel from the top right, and lose nothing',async()=>{
  const other=(await api('novels','POST',{title:'A Second Book With Rather A Long Title'})).novel.id,phone=await browser.newContext({...devices['iPhone 13'],defaultBrowserType:undefined}),m=await phone.newPage();listen(m,'phone');
  for(const page of [p,m])for(const at of ['desk','board','night','stack']){
   await page.goto(`${base}/n/${novel}/${at}`,{waitUntil:'networkidle'});const box=page.locator('form textarea').last(),list=page.getByLabel('Change novel');
   const r=await list.boundingBox(),w=page.viewportSize().width;assert(r.x+r.width>w-90&&r.y<30,`${at}: not in the corner`);
   await box.fill('Half a thought');await list.selectOption(other);await page.waitForURL(new RegExp(other+'/'+at));await page.waitForLoadState('networkidle');
   assert.equal(await list.inputValue(),other);if(at!=='desk')assert.equal(await box.inputValue(),'');assert(await fits(page),'Sideways scrolling');await page.screenshot({path:shots+`/novel-${at}-${page===m?'phone':'computer'}.png`});
   await list.selectOption(novel);await page.waitForURL(new RegExp(novel+'/'+at));await page.waitForLoadState('networkidle');assert.equal(await box.inputValue(),'Half a thought');await box.fill('');
  }
  await phone.close();current=p;
 });
 await step('every place reaches every other, on a computer and a phone',async()=>{
  const places={desk:'Write',board:'Board',night:'Brainstorm',stack:'Across the book'},phone=await browser.newContext({...devices['iPhone 13'],defaultBrowserType:undefined}),m=await phone.newPage();listen(m,'phone');
  for(const page of [p,m])for(const from of Object.keys(places)){
   await page.goto(`${base}/n/${novel}/${from}`,{waitUntil:'networkidle'});const nav=page.getByRole('navigation',{name:'Places'});if(page===m)await nav.getByRole('button',{name:'Menu'}).tap();
   assert.equal(await nav.locator('[aria-current=page]').innerText(),places[from]);assert(await fits(page),'Sideways scrolling at '+from);
   for(const [to,name] of Object.entries(places))if(to!==from)assert.equal(await nav.getByRole('link',{name,exact:true}).getAttribute('href'),`/n/${novel}/${to}`);
   assert(await nav.getByRole('link',{name:'Story bible',exact:true}).isVisible());
   // Every tab says what it is for, by mouse and by finger, inside the window.
   for(const name of [...Object.values(places),'Story bible']){
    const tip=nav.getByRole('button',{name:`What is ${name} for?`,exact:true});if(page===m)await tip.tap();else await tip.hover();
    const box=await page.getByRole('tooltip').boundingBox(),size=page.viewportSize();assert(box&&box.x>=0&&box.y>=0&&box.x+box.width<=size.width&&box.y+box.height<=size.height,'The text for '+name+' is cut off');
    if(name==='Board')await page.screenshot({path:shots+`/tip-${from}-${page===m?'phone':'computer'}.png`});
    if(page===m){await tip.tap();await page.getByRole('tooltip').waitFor({state:'detached'})}
   }
   if(page===p){await p.mouse.move(5,400);await p.setViewportSize({width:1010,height:800});assert(await fits(p),'Tabs do not fit at 1010');const corner=await p.getByLabel('Change novel').boundingBox();assert(corner.y<30&&corner.x+corner.width>920,'The novel list left the corner');if(from==='desk')await p.screenshot({path:shots+'/nav-1010.png'});await p.setViewportSize({width:1360,height:860})}await page.screenshot({path:shots+`/nav-${from}-${page===m?'phone':'computer'}.png`});
  }
  await p.goto(`${base}/n/${novel}/desk`,{waitUntil:'networkidle'});await p.getByRole('link',{name:'Board',exact:true}).click();await p.waitForURL(/\/board$/);await phone.close();
 });
 assert(await fits(),'Sideways scrolling');
 // One refused Keep was asked for on purpose, and the browser logs it.
 assert.deepEqual(problems.filter(x=>!/status of 409/.test(x)),[],'Browser console');assert.deepEqual(serverErrors.filter(x=>!/Desk \(stack\):/.test(x)),[],'Server log');
 console.log('PASS no console or server errors');
}finally{await browser.close();model.closeAllConnections();model.close()}
process.exit(0);
