import {base} from './test-server.mjs';
// Work through one invented book by typing, and let the planner choose the tab. The model is a local stand-in.
import {chromium,devices} from '@playwright/test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdirSync} from 'node:fs';

const shots=process.env.REEFNOTE_SHOTS||'/tmp/reefnote-planner';mkdirSync(shots,{recursive:true});
const wait=ms=>new Promise(r=>setTimeout(r,ms));
let steps=[],more={},pace=120,current,asked=[],changes=[];
const step1=(tool,o={})=>({tool,ask:'',scene:null,scenes:[],cards:[],words:[],...o});
const brief={topic:'What smooring looks like',decided:['Banked fires are not taxed.'],open:['Does the glow show from the street?'],cards:['Smooring']};
const plan=(list,o={})=>{steps=list;more=o};
const model=createServer(async(req,res)=>{
 let body='';for await(const part of req)body+=part;
 const {messages=[]}=JSON.parse(body||'{}'),system=messages[0]?.content||'',prompt=messages.at(-1)?.content||'';asked.push({system,prompt});
 res.writeHead(200,{'content-type':'text/event-stream'});await wait(pace);
 const answer=v=>res.end('data: '+JSON.stringify({choices:[{delta:{content:typeof v==='string'?v:JSON.stringify(v)}}]})+'\n\ndata: '+JSON.stringify({choices:[{delta:{},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n');
 if(system.includes('You plan for a novelist'))return answer({steps,sure:true,why:'',brief,...more});
 if(system.includes('own book, using only'))return answer({answer:'Smooring is on its own rule card and in one scene. It is not on the Wick Street card.',sources:[{card:'x',quote:'Banked fires are not taxed'},{card:'x',quote:'smoored the fire and counted'}]});
 if(system.includes('exactly three short ideas'))return answer({ideas:[['Green embers','A smoored fire glows green through the ash.'],['No glow at all','A smoored fire looks dead, and only the warmth gives it away.'],['Salt crust','Lamplighters pack the embers in salt, which cracks in the morning.']].map(([title,idea])=>({title,idea}))});
 if(system.includes('asks for changes to the cards'))return answer({changes});
 if(system.includes('list what it adds'))return answer({items:[]});
 if(system.includes('Pick the weather'))return answer('calm');
 if(system.includes('talking with the novelist about one scene'))return answer('The counting is what makes it tense.');
 if(prompt.includes('Revise the scene below'))return answer({edits:[{find:'Orla smoored the fire',replace:'Orla smoored the fire until it glowed green'}]});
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
}
const context=await browser.newContext({viewport:{width:1440,height:900}}),p=await context.newPage();listen(p,'computer');
const button=(name,page=p)=>page.getByRole('button',{name,exact:true}).first();
const heading=(name,page=p)=>page.getByRole('heading',{name,exact:true}).first();
const strip=(page=p)=>page.getByRole('region',{name:'Where this went'});
const fits=(page=p)=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth);
const say=async(text,page=p)=>{await page.locator('form textarea').last().fill(text);await page.locator('form button.go').click()};
const step=async(name,fn)=>{try{await fn();console.log('PASS',name)}catch(e){await current.screenshot({path:shots+'/failure.png'}).catch(()=>{});console.log('FAIL',name,problems.slice(0,5),serverErrors.slice(-3));throw e}};
const novel=(await api('novels','POST',{title:'The Lamp Tax'})).novel.id,root='novels/'+novel;
const add=async(type,title,body,o={})=>(await api(root+'/cards','POST',{type,title,body,...o})).card,cardOf=async id=>(await api('cards/'+id)).card;
const smoor=await add('rule','Smooring','Banked fires are not taxed.');await add('group','Wick Street','Lamplighters who pay a tax on every flame.');
const orla=await add('character','Orla Venn','## Want\nTo stop the lamp tax.'),chapter=await add('chapter','One',''),scene=await add('scene','The first lamp','Orla lights a lamp without paying.',{parentId:chapter.id});
await api('cards/'+scene.id+'/prose','PUT',{text:'Orla smoored the fire and counted the lamps on Wick Street. There were nine.\n\nShe lit a tenth.',baseRev:1});
const at=tab=>`${base}/n/${novel}/${tab}`,header=async(page=p)=>page.locator('header nav').first().boundingBox();
try{
 await step('a question is answered in Write, with lines that open their card',async()=>{
  await p.goto(at('desk')+'?scene='+scene.id,{waitUntil:'networkidle'});plan([step1('any.find',{words:['smoor']})]);
  await say('Is smooring on the Wick Street card?');await p.getByText('It is not on the Wick Street card.').waitFor();
  assert.match(p.url(),/\/desk/);assert.equal(await p.getByRole('link',{name:'Smooring'}).getAttribute('href'),`/n/${novel}/world/${smoor.id}`);
  await p.screenshot({path:shots+'/planner-1-find.png'});
 });
 const nav=await header();
 await step('new thinking moves to Brainstorm with a reason and a brief',async()=>{
  plan([step1('night.ideas',{ask:'Work out what a smoored fire looks like.'})],{why:'Working out something new belongs in Brainstorm.'});
  await say('Let us work out what it looks like');await p.waitForURL(/\/night$/);await strip().getByText('Moved here from Write · The first lamp.').waitFor();await heading('Green embers').waitFor();
  assert.deepEqual(await header(),nav,'The tabs moved');assert(await fits());await p.waitForTimeout(700);await p.screenshot({path:shots+'/planner-2-moved.png'});
 });
 await step('what it carried can be opened and corrected',async()=>{
  await button('What I brought').click();const decided=p.getByLabel('Decided, one on each line');assert.equal(await decided.inputValue(),'Banked fires are not taxed.');
  await p.screenshot({path:shots+'/planner-3-brief.png'});await decided.fill('Banked fires are not taxed.\nThe glow is green.');await button('Save and ask again').click();
  await p.waitForFunction(()=>document.querySelectorAll('article.slip').length===6);assert(asked.at(-1).prompt.includes('The glow is green.'));
 });
 await step('Go back returns to the scene, with what was typed elsewhere still there',async()=>{
  await p.locator('form textarea').last().fill('half a thought');await button('Go back').click();await p.waitForURL(u=>u.pathname.endsWith('/desk')&&u.search.includes(scene.id));await heading('The first lamp').waitFor();
  await p.goto(at('night'));await p.waitForFunction(()=>document.querySelector('form textarea').value==='half a thought');await p.locator('form textarea').last().fill('');
 });
 await step('a change to a card waits for Keep, and Undo takes it back',async()=>{
  changes=[{do:'add',card:'Smooring',text:'A smoored fire glows green.',quote:'glows green'},{do:'rename',card:'Orla Venn',text:'Orla Fenn'}];plan([step1('any.cards')]);
  await say('Add that it glows green to Smooring, and call her Orla Fenn');await heading('Changes to Smooring, Orla Venn').waitFor();assert.equal((await cardOf(smoor.id)).body,'Banked fires are not taxed.');
  await p.screenshot({path:shots+'/planner-4-changes.png'});await p.getByRole('button',{name:/^Keep Changes/}).click();await p.getByRole('button',{name:/^Undo Changes/}).waitFor();
  assert((await cardOf(smoor.id)).body.includes('glows green'));assert.equal((await cardOf(orla.id)).title,'Orla Fenn');
  await p.getByRole('button',{name:/^Undo Changes/}).click();await p.getByRole('button',{name:/^Keep Changes/}).waitFor();assert.equal((await cardOf(orla.id)).title,'Orla Venn');
  await p.getByRole('button',{name:/^Set aside Changes/}).click();await strip().waitFor({state:'detached'});
 });
 await step('deleting asks once more',async()=>{
  changes=[{do:'delete',card:'Orla Venn'}];await say('Delete Orla');await heading('Delete “Orla Venn”').waitFor();
  const keep=p.getByRole('button',{name:'Keep Changes to Orla Venn'});await keep.click();await p.getByText('Are you sure?').waitFor();assert.equal((await cardOf(orla.id)).title,'Orla Venn');await p.screenshot({path:shots+'/planner-5-delete.png'});
  await keep.click();await p.getByRole('button',{name:/^Undo Changes/}).click();await keep.waitFor();assert.equal((await cardOf(orla.id)).title,'Orla Venn');await p.getByRole('button',{name:/^Set aside Changes/}).click();
 });
 await step('when unsure it offers, and stays if told to',async()=>{
  await p.goto(at('board'),{waitUntil:'networkidle'});plan([step1('night.ideas')],{sure:false,why:'It sounds like you are still wondering.'});
  await say('A lamp that never goes out');await strip().getByText('This may belong in Brainstorm.').waitFor();assert.match(p.url(),/\/board$/);await p.screenshot({path:shots+'/planner-6-offer.png'});
  await button('Take it there').click();await p.waitForURL(/\/night$/);await heading('Salt crust').waitFor();
 });
 await step('two requests are done one after the other, ending in pencil in the scene',async()=>{
  changes=[{do:'add',card:'Smooring',text:'A smoored fire glows green.'}];plan([step1('any.cards'),step1('desk.revise',{ask:'Say that the fire glowed green.',scene:1})],{why:'The scene is in Write.'});
  await p.goto(at('stack'),{waitUntil:'networkidle'});await say('Add it to Smooring, then fix the scene');await p.getByRole('button',{name:/^Keep Changes/}).click();
  await button('Next: Say that the fire glowed green.').click();await p.waitForURL(/\/desk\?scene=/);await p.getByText('until it glowed green').first().waitFor();await button('Keep this scene').waitFor();
  assert(!(await api('cards/'+scene.id+'/prose')).text.includes('green'));await p.waitForTimeout(700);await p.screenshot({path:shots+'/planner-7-pencil.png'});
 });
 await step('on a phone',async()=>{
  const phone=await browser.newContext({...devices['iPhone 13'],defaultBrowserType:undefined}),m=await phone.newPage();listen(m,'phone');
  await m.goto(at('desk')+'?scene='+scene.id,{waitUntil:'networkidle'});plan([step1('night.ideas')],{why:'Working out something new belongs in Brainstorm.'});
  await say('What could it smell like?',m);await m.waitForURL(/\/night$/);await strip(m).getByText('Moved here from Write · The first lamp.').waitFor();await m.waitForTimeout(700);assert(await fits(m));await m.screenshot({path:shots+'/planner-8-phone.png'});
  plan([step1('any.cards')]);await say('Add the smell',m);await m.getByRole('button',{name:/^Keep Changes/}).waitFor();await m.waitForTimeout(400);assert(await fits(m));
  const box=await m.locator('form textarea').last().boundingBox();assert(box.y+box.height<=664,'The message box is off the screen');await m.screenshot({path:shots+'/planner-9-phone-changes.png'});
 });
 await step('nothing went wrong behind the scenes',async()=>{assert.deepEqual(problems,[]);assert.deepEqual(serverErrors,[])});
}finally{await browser.close();model.close()}
process.exit(0);
