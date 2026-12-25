import {base} from './test-server.mjs';
// Build up cards, set up a scene, look for contradictions and loose ends, and work on voice, the way a person would.
// The book is made up and lives only in this test's memory. The model is a local stand-in.
import {chromium,devices} from '@playwright/test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdirSync} from 'node:fs';
const shots=process.env.REEFNOTE_SHOTS||'/tmp/reefnote-build';mkdirSync(shots,{recursive:true});
let broken=false,slow=0;
const answers={
 'Offer three options for this one heading':()=>({options:['He left his brother on the ice and told no one.','He sold the boat his father built.','He heard the bell and did not go.'].map((text,i)=>({text,why:'It gives him reason '+(i+1)+' to stay away.'}))}),
 'Build up this card as a whole':()=>({parts:[{heading:'',text:'The slip floods at every spring tide.',quote:''},{heading:'What it hides',text:'A door below the waterline.\n\n- It opens inward.\n- Only Ines has the key.',quote:''}]}),
 'Describe how this sample is written':()=>({title:'Flat and wet',parts:[{heading:'Do',text:'- Short plain sentences.\n- Name the thing, not the feeling.'}],dialogue:'Clipped.',interior:'Facts only.'}),
 'Offer three styles':()=>({options:[{library:null,title:'Tide',body:'## Do\n\nLet lines run long.',why:'Slow water.'},{library:null,title:'Salt',body:'## Do\n\nCut every adjective.',why:'Dry and hard.'}]}),
 'Set up this scene':()=>({plan:'Ines finds the ninth mark in the ledger and has to choose whether to tell Tam.',pov:'Ines',present:['Tam','The Pilot'],place:'The Slip',features:[],opens:'A wet rope.',closes:'A ninth bell.',preset:null}),
 'Find what this scene contradicts':()=>({answer:'One.',issues:[{quote:'The lamp was out.',source:'The lamp is never put out.',conflicts:'The rule says it always burns.',replace:'The lamp burned low.'}]}),
 'List every setup':c=>({lines:JSON.parse(c).pieces.flatMap(p=>[{piece:p.piece,quote:'She hid the key under the stair.',kind:'setup'}])}),
 'Say which of these are still open':()=>({answer:'The key never comes back.',ends:[{line:1,state:'open',why:'No one uses it again.',ideas:[{title:'The key turns',what:'Tam finds the key and says nothing.',scene:'The reckoning'}]}]}),
 'thinking out loud. Decide':()=>({kind:'build',subject:'The Slip'}),
};
const model=createServer(async(req,res)=>{
 let body='';for await(const part of req)body+=part;
 const {messages=[]}=JSON.parse(body||'{}'),system=messages[0]?.content||'',key=Object.keys(answers).find(k=>system.includes(k));
 if(slow)await new Promise(r=>setTimeout(r,slow));
 res.writeHead(200,{'content-type':'text/event-stream'});
 const out=broken?'Sure! Here you go.':JSON.stringify(key?answers[key](messages.at(-1).content):{});
 res.end('data: '+JSON.stringify({choices:[{delta:{content:out}}]})+'\n\ndata: '+JSON.stringify({choices:[{delta:{},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n');
});
await new Promise(done=>model.listen(0,'127.0.0.1',done));
async function api(path,method='GET',body){
 const r=await fetch(base+'/api/'+path,{method,...(body?{body:JSON.stringify(body),headers:{'content-type':'application/json'}}:{})});
 const data=await r.json();if(!r.ok)throw Error(path+' '+JSON.stringify(data));return data;
}
await api('settings','PUT',{provider:'openai',baseUrl:`http://127.0.0.1:${model.address().port}/v1`,apiKey:'local-test',modelWrite:'writer',modelStruct:'struct',budget:60000});
const novel=(await api('novels','POST',{title:'The Ninth Bell'})).novel.id;
const add=async(type,title,body='',parentId)=>(await api('novels/'+novel+'/cards','POST',{type,title,body,parentId})).card,card=async id=>(await api('cards/'+id)).card;
const tam=await add('character','Tam Marrow','Owes money to the harbour.\n\n## Want\n\nTo get home.\n'),ines=await add('character','Ines Marrow');
const place=await add('setting','The Slip','A stone ramp.');await add('rule','The lamp','The lamp is never put out.');
const chapter=await add('chapter','The lamp'),scene=await add('scene','The reckoning','',chapter.id);
const browser=await chromium.launch({channel:'chrome',headless:true}),problems=[],serverErrors=[],realError=console.error;
console.error=(...a)=>{serverErrors.push(a.map(x=>x?.stack||String(x)).join(' '));realError(...a)};
let current;
function listen(p,where){current=p;p.setDefaultTimeout(8000);p.on('pageerror',e=>problems.push(where+': '+e.stack));p.on('console',m=>{if(['error','warning'].includes(m.type()))problems.push(where+': '+m.text()+' '+(m.location().url||''))});p.on('response',r=>{if(r.status()>=500)problems.push(where+': '+r.status()+' '+r.url())})}
const step=async(name,fn)=>{try{await fn();console.log('PASS',name)}catch(e){await current.screenshot({path:shots+'/failure.png'}).catch(()=>{});console.log('FAIL',name,problems.slice(0,5));throw e}};
const go=(p,where)=>p.goto(`${base}/n/${novel}/${where}`,{waitUntil:'networkidle'});
const set=(p,name)=>p.getByRole('article',{name});
const press=(p,name)=>p.getByRole('button',{name,exact:true}).first().click();
const shot=async(p,name)=>{await p.waitForTimeout(700);await p.screenshot({path:`${shots}/${name}.png`,fullPage:true})};
/** Every control can be tapped, and nothing runs off the side. */
const roomy=async(p,where)=>{
 assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Sideways scrolling: '+where);
 const small=await p.evaluate(()=>[...document.querySelectorAll('main :is(.set,.tool,.tools,.setup,.pick,.end) :is(button,select,textarea,summary)')].filter(e=>{const b=e.getBoundingClientRect();return b.width&&b.height<43.5}).map(e=>e.textContent.trim().slice(0,40)));
 assert.deepEqual(small,[],'Too small to tap: '+where);
};
try{
 const p=await (await browser.newContext({viewport:{width:1360,height:860}})).newPage();listen(p,'computer');
 await step('offer three wounds for Tam, choose one, reword it, keep it, undo it',async()=>{
  await go(p,'night');await press(p,'Build up a card');
  await p.getByLabel('Card',{exact:true}).selectOption({label:'Tam Marrow'});
  const headings=await p.getByLabel('What to work on').locator('option').allInnerTexts();
  assert.equal(headings[0],'The whole card');assert(headings.includes('Wound (empty)')&&headings.includes('Want'),headings.join());
  await p.getByLabel('What to work on').selectOption('Wound');await p.getByLabel('What do you want? You can leave this empty.').fill('a brother');await press(p,'Show me three');
  const s=set(p,'Wound for Tam Marrow');await s.waitFor();
  assert(await s.getByRole('button',{name:/^Keep/}).isDisabled(),'Nothing is chosen yet');
  await s.getByRole('radio').nth(1).check();await s.getByRole('button',{name:/^Keep/}).and(p.locator(':enabled')).waitFor();
  await s.getByRole('button',{name:'Change the words of option 2'}).click();await s.getByRole('textbox').fill('He sold the boat his father built, for less than it was worth.');await press(p,'Use these words');
  await s.getByText('for less than it was worth').waitFor();await shot(p,'1-options');await roomy(p,'options');
  await s.getByRole('button',{name:/^Keep/}).click();await s.getByText('In your book.').waitFor();
  assert.match((await card(tam.id)).body,/## Want\n\nTo get home\.[\s\S]*## Wound\n\nHe sold the boat his father built, for less/);
  await s.getByRole('button',{name:/^Undo/}).click();await s.getByText('Not in your book yet').waitFor();assert.equal((await card(tam.id)).body,tam.body);
  await s.getByRole('button',{name:/^Set aside/}).click();await s.waitFor({state:'detached'});
 });
 await step('build up a place from the chat, leaving one part out',async()=>{
  await p.getByLabel('Think out loud').fill('Fill out the Slip for me');await press(p,'Send');
  const s=set(p,'More for The Slip');await s.waitFor();await s.getByRole('checkbox',{name:'Include Opening text'}).uncheck();await s.locator('section.off').waitFor();
  await s.getByRole('button',{name:/^Keep/}).click();await s.getByText('In your book.').waitFor();
  const body=(await card(place.id)).body;assert(body.startsWith('A stone ramp.')&&body.includes('## What it hides')&&!body.includes('spring tide'));
 });
 await step('learn the book’s voice from a passage, and offer scene styles',async()=>{
  await press(p,'Voice and style');await p.getByLabel('A passage to learn from').fill('The rope was wet. She did not say so.');await press(p,'Find its rules');
  let s=set(p,'From your sample: Flat and wet');await s.waitFor();await s.getByRole('button',{name:/^Keep/}).click();await s.getByText('In your book.').waitFor();
  const style=(await api('novels/'+novel+'/cards')).find(c=>c.type==='style'&&c.subtype==='book');assert.match(style.body,/Sample passages\n\nThe rope was wet/);
  await press(p,'Voice and style');await p.getByLabel('For',{exact:true}).selectOption('preset');await p.getByLabel('What do you want?',{exact:true}).fill('colder');await shot(p,'2-voice');await press(p,'Show me three');
  s=set(p,'Scene styles to choose from');await s.waitFor();await s.getByRole('radio').first().check();await s.getByRole('button',{name:/^Keep/}).and(p.locator(':enabled')).click();await s.getByText('In your book.').waitFor();await roomy(p,'voice');
 });
 await step('a broken answer says so, and stopping works',async()=>{
  broken=true;await press(p,'Build up a card');await p.getByLabel('Card',{exact:true}).selectOption({label:'Ines Marrow'});await press(p,'Build it up');await p.getByRole('alert').waitFor();broken=false;
  slow=6000;await press(p,'Build up a card');await press(p,'Build it up');await press(p,'Stop');await p.getByRole('button',{name:'Send'}).waitFor();slow=0;
 });
 await step('set up a scene in Write, keep it and undo it',async()=>{
  await go(p,'desk?scene='+scene.id);await press(p,'Set up this scene');await p.getByLabel('What should it get right?').fill('Ines, not Tam');await press(p,'Suggest a setup');
  const s=set(p,'Setting up The reckoning');await s.waitFor();await s.getByText('No card yet for The Pilot').waitFor();await shot(p,'3-setup');await roomy(p,'setup');
  await s.getByRole('button',{name:/^Keep/}).click();await s.getByText('In your book.').waitFor();
  await p.locator('.plan').getByText('ninth mark').waitFor();const setup=p.getByRole('region',{name:'Scene setup'});assert.match(await setup.locator('dl').innerText(),/Seen by\s+Ines Marrow[\s\S]*With\s+Tam Marrow[\s\S]*At\s+The Slip/);
  await s.getByRole('button',{name:/^Undo/}).click();await s.getByText('Not in your book yet').waitFor();assert.equal((await card(scene.id)).body,'');
  await s.getByRole('button',{name:/^Keep/}).click();await s.getByText('In your book.').waitFor();
 });
 const prose='The lamp was out. She hid the key under the stair.';
 await step('go from Write to a check, and fix the line',async()=>{
  await api('cards/'+scene.id+'/prose','PUT',{text:prose,baseRev:(await api('cards/'+scene.id+'/prose')).rev});
  await go(p,'desk?scene='+scene.id);await p.getByRole('link',{name:'Check it for contradictions'}).click();
  assert(await p.getByRole('checkbox').first().isChecked());await press(p,'Check');
  await p.getByText('What does not fit').waitFor();await p.getByText('The lamp says: “The lamp is never put out.”').waitFor();await shot(p,'4-clash');await roomy(p,'clash');
  await press(p,'Keep this change');await p.getByText('1 change in your book.').waitFor();assert.match((await api('cards/'+scene.id+'/prose')).text,/burned low/);
  await press(p,'Undo all of it');await press(p,'Keep this change');
 });
 await step('find a loose end and pencil its payoff on the Board',async()=>{
  await press(p,'Loose ends');await press(p,'Find them');await p.getByText('Still open').waitFor();await shot(p,'5-loose');await roomy(p,'loose');
  await p.getByRole('button',{name:'Pencil The key turns on the Board'}).click();await p.getByRole('main').getByRole('link',{name:'Board',exact:true}).last().click();
  await p.getByRole('button',{name:/The key turns/}).first().waitFor();assert.match(await p.locator('.beat').innerText(),/Payoff/);
  await p.getByRole('button',{name:/The key turns/}).first().click();await p.getByRole('button',{name:'Keep The key turns'}).click();await p.locator('.beat:not(.pencil)').waitFor();
 });
 await step('the same on a phone',async()=>{
  const m=await (await browser.newContext({...devices['iPhone 13'],defaultBrowserType:undefined})).newPage();listen(m,'phone');
  await go(m,'night');await roomy(m,'phone night');await m.getByRole('button',{name:'Build up a card',exact:true}).tap();await m.getByLabel('Card',{exact:true}).selectOption({label:'Ines Marrow'});await m.getByLabel('What to work on').selectOption('Want');await m.getByRole('button',{name:'Show me three'}).tap();
  const s=set(m,'Want for Ines Marrow');await s.waitFor();await s.getByRole('radio').first().tap();await roomy(m,'phone options');await shot(m,'6-phone-options');await s.getByRole('button',{name:/^Keep/}).and(m.locator(':enabled')).tap();await s.getByText('In your book.').waitFor();
  await m.getByRole('button',{name:'Voice and style',exact:true}).tap();await roomy(m,'phone voice');
  await go(m,'desk?scene='+scene.id);await m.getByRole('button',{name:'Change the setup'}).tap();await roomy(m,'phone setup');await shot(m,'7-phone-setup');
  await go(m,'stack?scene='+scene.id);await roomy(m,'phone stack');await shot(m,'8-phone-stack');
 });
 await step('no console or server errors',async()=>{assert.deepEqual(problems,[]);assert.deepEqual(serverErrors.filter(x=>!/Desk \((night|setup|stack)\)/.test(x)),[])});
}finally{await browser.close()}
process.exit(0);
