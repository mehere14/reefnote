import {base} from './test-server.mjs';
// Think a made-up book through at the night table the way a person would. The model is a local stand-in.
import {chromium,devices} from '@playwright/test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdirSync} from 'node:fs';

const shots=process.env.REEFNOTE_SHOTS||'/tmp/reefnote-night';mkdirSync(shots,{recursive:true});
const wait=ms=>new Promise(r=>setTimeout(r,ms));
let kind='ideas',pace=150,broken=false,current;
const sets=[[['The bell counts the living','It rings once for every person left on the island. Nine means someone has come back.'],['Sel rings it','There is no bell under the water. Sel strikes a rail in the net-shed, and has for twelve years.'],['The ledger is the bell','Whatever gets written down is what happens. Her mother stopped writing nine to stop it coming.']],
 [['She writes a nine','Ines puts the nine in the book herself, to see what it does.'],['The page is a forgery','Sel wrote the missing page. Her mother never saw a nine.'],['Tam heard ten','Tam was already on the water, and heard one more than she did.']]];
let round=0;
const model=createServer(async(req,res)=>{
 let body='';for await(const part of req)body+=part;
 const {messages=[]}=JSON.parse(body||'{}'),system=messages[0]?.content||'';
 res.writeHead(200,{'content-type':'text/event-stream'});await wait(pace);
 const answer=v=>res.end('data: '+JSON.stringify({choices:[{delta:{content:typeof v==='string'?v:JSON.stringify(v)}}]})+'\n\ndata: '+JSON.stringify({choices:[{delta:{},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n');
 if(system.includes('thinking out loud. Decide'))return answer({kind,subject:kind==='check'?'Can a bell be heard through forty feet of water?':''});
 if(system.includes('exactly three short ideas'))return answer(broken?'I would love to help!':{ideas:sets[round++%2].map(([title,idea])=>({title,idea}))});
 if(system.includes('Join these two ideas'))return answer({title:'The count is a roll call',idea:'The bell counts the living, and Sel has been striking the extra one by hand so nobody notices who is missing.'});
 if(system.includes('Turn this idea into one card'))return answer({title:'The roll call',body:'## What it does\nThe bell rings once for each person alive on Corran.\n\n## What it costs\nAnyone who hears a wrong count has to say so.'});
 if(system.includes('telling you about the people'))return answer(messages.at(-1).content.includes('Sel’s fear')?{people:[{name:'Sel',card:null,parts:[{heading:'Fear',text:'She fears the tenth bell.',quote:'the tenth bell'}]}],links:[]}:
  {people:[{name:'Sel',card:null,summary:'She mends nets on Corran.',quote:'mends nets',parts:[{heading:'Want',text:'To stop the bell for good.',quote:'wants to stop the bell'},{heading:'Wound',text:'She heard her mother’s name in the count, and said nothing.',quote:''}]},{name:'Joss Whitlow-Featheringstone',card:null,parts:[]},{name:'Pip',card:null,parts:[]},{name:'Nell',card:null,parts:[]}],
   links:[['Sel','wife of','Joss Whitlow-Featheringstone',1],['Sel','mother of','Pip',1],['Sel','mother of','Nell',1],['Joss Whitlow-Featheringstone','father of','Pip',0],['Joss Whitlow-Featheringstone','father of','Nell',0]].map(([from,label,to,q])=>({from,label,to,quote:q?label:''}))});
 if(system.includes('Suggest eight names'))return answer({names:[['Tom','plain'],['Oriel','a window, and a bird'],['Wick','from the lamp'],['Corin','an island sound']].map(([name,why])=>({name,why}))});
 if(system.includes('own book, using only'))return answer({answer:'Tam owes money on the mainland. The book does not say to whom.',sources:[{card:'x',quote:'owes money on the mainland'}]});
 if(system.includes('own words while thinking out loud'))return answer({items:[{card:null,type:'rule',title:'Spring tides',line:'The bell only rings at spring tide.',quote:'the bell only rings at spring tide'}]});
 if(system.includes('one page of notes'))return answer('## Decided\n- The bell only rings at spring tide.');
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
const say=async(text,page=p)=>{await page.getByLabel('Think out loud').fill(text);await button('Send',page).click()};
const step=async(name,fn)=>{try{await fn();console.log('PASS',name)}catch(e){await current.screenshot({path:shots+'/failure.png',fullPage:true}).catch(()=>{});console.log('FAIL',name,problems.slice(0,5));throw e}};
const novel=(await api('novels','POST',{title:'The Ninth Bell'})).novel.id,cards=async()=>(await api('novels/'+novel+'/cards')).cards??(await api('novels/'+novel+'/cards'));
const url=`${base}/n/${novel}/night`;
try{
 await step('an empty book asks what it is about',async()=>{
  await p.goto(url);await heading('What is it about?').waitFor();await p.screenshot({path:shots+'/1-empty.png'});
 });
 const tam=(await api('novels/'+novel+'/cards','POST',{type:'character',title:'Tam Marrow',body:'Tam owes money on the mainland.'})).card;
 await step('it is reached from the book menu',async()=>{
  await p.goto(`${base}/n/${novel}/premise`,{waitUntil:'networkidle'});
  const entry=p.getByRole('button',{name:'Brainstorm',exact:true});
  if(!await entry.first().isVisible().catch(()=>false))await p.locator('button[aria-haspopup],button:has-text("Views")').first().click();
  await p.locator('button:visible',{hasText:/^Brainstorm$/}).first().click();await p.waitForURL(/\/night$/);
 });
 await step('three ideas arrive while it works',async()=>{
  await say('Why does the bell ring? I think the bell only rings at spring tide.');
  await button('Stop').waitFor();await heading('Sel rings it').waitFor();
  assert.equal(await p.locator('article.slip').count(),3);await p.waitForTimeout(700);await p.screenshot({path:shots+'/2-ideas.png'});
 });
 await step('drag one idea onto another to join them, then take them apart',async()=>{
  await p.locator('article',{hasText:'The bell counts the living'}).dragTo(p.locator('article',{hasText:'Sel rings it'}));
  await heading('The count is a roll call').waitFor();assert.equal(await p.locator('article.slip').count(),2);
  await p.waitForTimeout(700);await p.screenshot({path:shots+'/3-joined.png'});
  await button('Take The count is a roll call apart').click();await heading('Sel rings it').waitFor();
  await button('Join The bell counts the living').click();await button('Join with Sel rings it').click();await heading('The count is a roll call').waitFor();
 });
 await step('set one aside and bring it back',async()=>{
  await button('Set aside The ledger is the bell').click();await p.getByText('Set aside (1)').click();
  await button('Bring back The ledger is the bell').click();await heading('The ledger is the bell').waitFor();
 });
 await step('make a card, keep it, undo it',async()=>{
  const before=(await cards()).length;
  await button('Make a card from The count is a roll call').click();await button('Rule').click();
  await heading('The roll call').waitFor();await p.waitForTimeout(700);await p.screenshot({path:shots+'/4-card.png',fullPage:true});assert.equal((await cards()).length,before);
  await button('Keep The roll call').click();await p.getByText('“The roll call” is in your book.').waitFor();assert.equal((await cards()).length,before+1);
  await button('Undo The roll call').click();await p.getByText('Undone.').waitFor();assert.equal((await cards()).length,before);
 });
 const family='Create Sel, who mends nets and wants to stop the bell. She is the wife of Joss Whitlow-Featheringstone and mother of Pip, and mother of Nell.';
 await step('one message makes a family and its links, checked before it is kept',async()=>{
  kind='people';const before=(await cards()).length;await say(family);await p.getByRole('heading',{name:/^Sel, Joss/}).waitFor();
  assert.equal(await p.getByRole('region',{name:'Links and relationships'}).getByRole('checkbox').count(),5);await p.waitForTimeout(700);await p.screenshot({path:shots+'/9-people.png',fullPage:true});
  await p.getByLabel('Include Wound for Sel').uncheck();await p.waitForLoadState('networkidle');assert.equal((await cards()).length,before);
  await p.getByRole('button',{name:/^Keep Sel/}).click();await p.getByText('In your book.').waitFor();assert.equal((await cards()).length,before+4);
  await p.waitForTimeout(400);await p.screenshot({path:shots+'/10-kept.png',fullPage:true});
  await p.getByRole('button',{name:/^Undo Sel/}).click();await p.getByText('Undone. It is back in pencil.').waitFor();assert.equal((await cards()).length,before);
  await p.getByRole('button',{name:/^Keep Sel/}).click();await p.getByText('In your book.').waitFor();
 });
 await step('build on a card later, and see it in the legacy view',async()=>{
  await say('Sel’s fear is the tenth bell.');await p.getByRole('button',{name:'Keep Sel',exact:true}).click();await p.getByRole('link',{name:'Sel',exact:true}).first().waitFor();
  const sel=(await cards()).find(c=>c.title==='Sel');assert.match((await api('cards/'+sel.id)).card.body,/## Want[^#]*## Fear\n\nShe fears the tenth bell/);
  const v=await context.newPage();listen(v,'legacy');await v.goto(`${base}/n/${novel}/characters/${sel.id}`,{waitUntil:'networkidle'});await v.getByText('She fears the tenth bell.').first().waitFor();await v.screenshot({path:shots+'/11-legacy.png'});await v.close();current=p;
  for(const title of ['Sel','Sel, Joss Whitlow-Featheringstone, Pip, Nell'])await p.getByRole('button',{name:'Undo '+title,exact:true}).click(),await p.getByRole('button',{name:'Set aside '+title,exact:true}).click(),await p.getByRole('heading',{name:title,exact:true}).waitFor({state:'detached'});
 });
 await step('settings says how often each tool was used',async()=>{
  const v=await context.newPage();listen(v,'settings');await v.goto(base+'/settings',{waitUntil:'networkidle'});const row=v.getByRole('table',{name:'Tool use'}).getByRole('row',{name:/Make characters and links/});
  assert.match(await row.innerText(),/Make characters and links\s+2\s+2/);assert(await v.getByText('Brainstorm · Make characters and links').count());await v.getByRole('heading',{name:'Tool use'}).scrollIntoViewIfNeeded();await v.screenshot({path:shots+'/12-tools.png'});
  await v.setViewportSize({width:390,height:844});assert(await fits(v),'Sideways scrolling in settings: '+await v.evaluate(()=>[...document.querySelectorAll('main *')].filter(e=>e.getBoundingClientRect().right>391&&!e.closest('.request-log-scroll')).map(e=>e.tagName+'.'+e.className).slice(0,6).join(' ')));await v.getByRole('heading',{name:'Tool use'}).scrollIntoViewIfNeeded();await v.screenshot({path:shots+'/13-tools-phone.png'});await v.close();current=p;
 });
 await step('names, with the clash marked, and one used',async()=>{
  kind='names';await say('What should the brother be called?');await heading('Oriel').waitFor();
  assert.equal(await p.getByText('Close to Tam Marrow').count(),1);
  await button('Use Oriel').click();await p.getByLabel('Whose name is it?').selectOption(tam.id);await p.waitForTimeout(600);await p.screenshot({path:shots+'/5-names.png',fullPage:true});
  await button('Rename the card').click();await p.getByText('In use.').waitFor();
  assert.equal((await api('cards/'+tam.id)).card.title,'Oriel');await button('Undo').click();await p.getByText('In use.').waitFor({state:'detached'});
 });
 await step('ask about the book, and follow the source',async()=>{
  kind='answer';await say('Who does Tam owe?');await p.getByText('“owes money on the mainland”').waitFor();await p.waitForTimeout(600);await p.screenshot({path:shots+'/6-answer.png',fullPage:true});
  await p.getByRole('link',{name:'Tam Marrow'}).click();await p.waitForURL(/characters/);await p.getByLabel('Think out loud').waitFor({state:'detached'});await p.waitForLoadState('networkidle');await p.goBack();await p.waitForURL(/night$/);await p.getByText('“owes money on the mainland”').waitFor();
 });
 await step('a fact check says there is no search set up',async()=>{
  kind='check';await say('Could you really hear it?');await p.waitForFunction(async n=>(await (await fetch('/api/novels/'+n+'/night')).json()).reply.includes('No web search'),novel);
  await p.getByText('No web search is set up').first().waitFor();
 });
 await step('file what was decided',async()=>{
  await button('File what we decided').click();await heading('Spring tides').waitFor();
 });
 await step('a broken answer says so and loses nothing',async()=>{
  kind='ideas';broken=true;const before=await p.locator('article.slip').count();await say('And then?');await p.getByRole('alert').waitFor();
  assert.match(await p.getByRole('alert').innerText(),/broken twice/);assert.equal(await p.locator('article.slip').count(),before);broken=false;
 });
 await step('close the page while it works, and find it waiting',async()=>{
  pace=700;await say('What does Ines do?');await button('Stop').waitFor();await p.goto('about:blank');await wait(2200);await p.goto(url);
  await heading('She writes a nine').waitFor();pace=60;
 });
 await step('the last button can be scrolled to',async()=>{await p.setViewportSize({width:1024,height:600});await reachesEnd(button('File what we decided'))});
 await step('a new chat keeps the notes',async()=>{
  await button('New chat').click();await p.getByText('Notes from the last chat').click();await p.getByText('The bell only rings at spring tide.').first().waitFor();
 });
 await step('facts hang under their idea',async()=>{
  // No search service exists in a test, so only this answer to the page is pretended.
  await p.route('**/night',async r=>{if(r.request().method()!=='GET'||r.request().resourceType()==='document')return r.fallback();const real=await (await r.fetch()).json();
   r.fulfill({json:{...real,web:'Google Search',slips:[{id:'a',status:'slip',kind:'idea',title:'The rock carries it',body:'She hears it through her feet, not her ears.'},{id:'b',status:'slip',kind:'fact',title:'q',about:'a',body:'',web:{parts:[{text:'Sound travels faster in rock than in water.',sources:[1]},{text:' Water damps a bell quickly.',sources:[1,2]},{text:' A knock would be easier to believe than a note.',sources:[]}],sources:[{title:'Sound in solids',url:'https://example.com/rock'},{title:'Bells under water',url:'https://example.com/bell'}],suggestions:'<style>a{font:14px sans-serif;border:1px solid;border-radius:16px;padding:8px}</style><p><a href="https://www.google.com/search?q=bell">bell under water</a></p>'}},{id:'c',status:'slip',kind:'search',title:'Look this up?',body:'Can a bell be heard through forty feet of water?'}]}})});
  await p.goto(url);await p.getByRole('link',{name:'Source 2, Bells under water'}).waitFor();await p.frameLocator('iframe[title="Google Search suggestions"]').getByText('bell under water').waitFor();await p.waitForTimeout(700);await p.screenshot({path:shots+'/7-facts.png',fullPage:true});await p.unrouteAll();
 });
 await step('keyboard alone, with motion off',async()=>{
  const still=await browser.newContext({viewport:{width:1100,height:760},reducedMotion:'reduce'}),k=await still.newPage();listen(k,'keyboard');
  await k.goto(url);await k.getByLabel('Think out loud').waitFor();
  const reach=async name=>{for(let i=0;i<70;i++){await k.keyboard.press('Tab');if(await k.evaluate(n=>{const a=document.activeElement;return (a?.getAttribute('aria-label')||a?.textContent||'').trim()===n},name))return}throw Error('Tab never reached '+name)};
  await reach('Think out loud');await k.keyboard.type('Go on.');await k.keyboard.press('Enter');await heading('Sel rings it',k).waitFor();
  await reach('Join The bell counts the living');await k.keyboard.press('Enter');await reach('Join with Sel rings it');await k.keyboard.press('Enter');await heading('The count is a roll call',k).waitFor();
  assert.equal(await k.evaluate(()=>document.getAnimations().filter(a=>a.playState==='running').length),0,'Something still moves');
  await still.close();current=p;
 });
 await step('on a phone',async()=>{
  const phone=await browser.newContext({...devices['iPhone 13'],defaultBrowserType:undefined}),m=await phone.newPage();listen(m,'phone');
  await m.goto(url);await heading('The count is a roll call',m).waitFor();await m.waitForTimeout(700);await m.screenshot({path:shots+'/8-phone.png'});assert(await fits(m),'Sideways scrolling on a phone');
  kind='names';await say('Names for the ferry?',m);await heading('Oriel',m).waitFor();assert(await fits(m),'Sideways scrolling with names');
  kind='people';await say(family,m);await m.getByRole('heading',{name:/^Sel, Joss/}).waitFor();await m.waitForTimeout(900);await m.screenshot({path:shots+'/14-people-phone.png',fullPage:true});assert(await fits(m),'Sideways scrolling with people');await m.getByLabel('Include Pip').tap();await m.getByRole('button',{name:/^Keep Sel/}).tap();await m.getByText('In your book.').waitFor();assert.equal((await cards()).filter(c=>c.title==='Pip').length,0);await phone.close();current=p;
 });
 assert(await fits(),'Sideways scrolling');
 assert.deepEqual(problems.filter(x=>!x.includes('/settings/models')),[],'Browser console');assert.deepEqual(serverErrors.filter(x=>!/Desk \(night\):/.test(x)),[],'Server log');
 console.log('PASS no console or server errors',serverErrors);
}finally{await browser.close();model.closeAllConnections();model.close()}
process.exit(0);
