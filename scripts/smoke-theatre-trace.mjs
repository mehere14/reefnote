import {base} from './test-server.mjs';
// Try a change in a working copy, trace it and approve it, through the real API and a simulated local provider.
import {chromium} from '@playwright/test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdirSync} from 'node:fs';
const quotes=[['two years younger than his sister Petra','age'],['crossed the strait thirty years ago','movement'],['Petra remembers the crossing','memory'],['Her knees ached on the tower stair','physical']];
const label=(prompt,words)=>'B'+prompt.slice(0,prompt.indexOf(words,prompt.indexOf('[B'))).match(/\[B(\d+) ·/g).at(-1).match(/\d+/)[0];
const local=['Ivo is the youngest in the third harbour house','every lamp is left to burn out','Ivo promised to meet Sten','Sten waits at the pier after dusk'];
function reply(system,prompt){
 if(prompt.includes('follow this practice'))return {items:local.filter(q=>prompt.includes(q)).map(quote=>({text:quote,quote,source:label(prompt,quote),kind:'other'}))};
 if(system.includes('Follow the practice')){
  const at=words=>JSON.parse(prompt).facts.find(f=>f.quote.includes(words)).ref;
  return {paths:[{title:'The lamp keeps Ivo home',steps:[{stage:'household',text:'Ivo tends the lamp.',facts:[at('youngest in the third')]},{stage:'relationship',text:'He cannot keep his promise.',facts:[at('promised')]},{stage:'scene',text:'Sten waits alone.',facts:[at('pier')]}],
    people:[{name:'Ivo',basis:at('youngest in the third')}],offer:'Sten sees the lamp still lit and boards without him.',motives:['Does Ivo use the lamp as an excuse to stay?'],assumptions:[]},
   {title:'Sten keeps a lamp too',steps:[{stage:'scene',text:'He is late.',facts:[at('pier')]}],people:[{name:'Sten',basis:null}],offer:'Sten arrives late.',motives:[],assumptions:[]}],
   exceptions:[{text:'Hill families let lamps burn out.',people:['Sten'],facts:[at('burn out')]}]};
 }
 if(!system.includes('Trace the consequences'))return {items:quotes.filter(([q])=>prompt.includes(q)).map(([quote,kind])=>({text:quote,quote,source:label(prompt,quote),kind}))};
 const at=words=>JSON.parse(prompt).facts.find(f=>f.quote.includes(words)).ref;
 return {consequences:[
  {text:'Ivo becomes 22.',why:'24 − 2 = 22.',category:'family',effect:'shifts',facts:[at('two years younger')],assumptions:[]},
  {text:'Petra cannot remember the crossing.',why:'It happened 30 years ago and she is now 24.',category:'memory',effect:'contradicts',facts:[at('thirty years ago'),at('remembers')],assumptions:[]},
  {text:'Her aching knees may read as out of place.',why:'She is younger now.',category:'physical',effect:'contradicts',facts:[at('knees')],assumptions:['The ache comes from age rather than an injury.']}]};
}
const fake=createServer(async(req,res)=>{
 let body='';for await(const part of req)body+=part;
 const {messages=[]}=JSON.parse(body||'{}');
 res.writeHead(200,{'content-type':'text/event-stream'});
 res.end('data: '+JSON.stringify({choices:[{delta:{content:JSON.stringify(reply(messages[0]?.content||'',messages.at(-1)?.content||''))}}]})+'\n\ndata: [DONE]\n\n');
});
await new Promise(done=>fake.listen(0,'127.0.0.1',done));
async function api(path,method='GET',body){
 const r=await fetch(base+'/api/'+path,{method,...(body?{body:JSON.stringify(body),headers:{'content-type':'application/json'}}:{})});
 const data=await r.json();if(!r.ok)throw Error(path+' '+JSON.stringify(data));return data;
}
await api('settings','PUT',{provider:'openai',baseUrl:`http://127.0.0.1:${fake.address().port}/v1`,apiKey:'local-test',modelWrite:'writer',modelStruct:'struct',budget:20000});
const {novel}=await api('novels','POST',{title:'The Salt Clock'}),root='novels/'+novel.id;
const add=async(type,title,body,parentId)=>(await api(root+'/cards','POST',{type,title,body,parentId})).card;
const old='Petra is 34. She repairs clocks.',young='Petra is 24. She repairs clocks.';
const petra=await add('character','Petra',old);
await add('character','Ivo','Ivo is two years younger than his sister Petra.');
await add('event','The crossing','The family crossed the strait thirty years ago.');
const chapter=await add('chapter','The tide',''),scene=await add('scene','Night watch','',chapter.id);
await api(`cards/${scene.id}/prose`,'PUT',{text:'Petra remembers the crossing. Her knees ached on the tower stair.',baseRev:(await api(`cards/${scene.id}/prose`)).rev});
const saved=async()=>(await api('cards/'+petra.id)).card.body;

const shots='/tmp/reefnote-theatre-trace';mkdirSync(shots,{recursive:true});
const browser=await chromium.launch({channel:'chrome',headless:true}),errors=[];
try{
 const p=await browser.newPage({viewport:{width:390,height:845}});
 p.setDefaultTimeout(8000);p.on('pageerror',e=>errors.push(e.stack));
 const click=name=>p.getByRole('button',{name,exact:true}).first().click();
 try{
  await p.goto(`${base}/n/${novel.id}/theatre`);
  await p.getByText('Try a change',{exact:true}).click();
  const panel=p.locator('.trace');
  await panel.getByLabel(/^Card/).selectOption(petra.id);
  const copy=panel.getByLabel('Working copy',{exact:true});
  await p.waitForFunction(text=>document.querySelector('.trace textarea')?.value===text,old);
  await copy.fill(young);await click('Trace the consequences');
  await p.getByText('Petra cannot remember the crossing.').waitFor({timeout:20000});
  assert.equal(await saved(),old,'The trace changed the card');
  // The assumption stays with the uncertain inference, away from what the text establishes.
  const headings=await panel.locator('h3').allTextContents();
  assert.deepEqual(headings,['Established by the text','Possible, but assumed']);
  await panel.getByText('Assumes · The ache comes from age rather than an injury.').waitFor();
  await panel.getByText('2 passages').click();await panel.getByText('crossed the strait thirty years ago').waitFor();
  assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Horizontal overflow');
  await panel.screenshot({path:shots+'/trace.png'});
  console.log('PASS trace with cited passages, card unchanged');
  await p.reload();await p.getByText('Petra cannot remember the crossing.').waitFor();
  await click('Revise the working copy');
  await p.waitForFunction(text=>document.querySelector('.trace textarea')?.value===text,young);
  await click('Trace the consequences');await p.getByText('Petra cannot remember the crossing.').waitFor({timeout:20000});
  await click('Prepare this change for review');
  await click('Preview 1 selected →');
  await p.getByRole('button',{name:/^Approve 1/}).waitFor();
  assert.equal(await saved(),old,'Preview changed the card');
  await p.getByRole('button',{name:/^Approve 1/}).click();
  for(let i=0;await saved()!==young&&i<60;i++)await p.waitForTimeout(50);
  assert.equal(await saved(),young);
  await p.goto(`${base}/n/${novel.id}/theatre`);
  await p.getByText(/This version is now saved on the card/).waitFor();
  await click('Discard trace');await p.getByText('Try a change',{exact:true}).waitFor();
  console.log('PASS revise, review and approve');
  // Follow a local practice. Only a quoted resident counts as keeping it.
  const houses=await add('setting','The harbour houses','Homes by the water.');
  await add('object','The third lamp','Ivo is the youngest in the third harbour house.');
  await add('character','Sten','Sten grew up on the hill, where every lamp is left to burn out.');
  await add('relationship','Ivo and Sten','Ivo promised to meet Sten.');
  await add('scene','The last ferry','Sten waits at the pier after dusk.',chapter.id);
  const cards=async()=>JSON.stringify((await api(root+'/cards')).map(c=>[c.id,c.rev,c.body])),before=await cards();
  await p.goto(`${base}/n/${novel.id}/theatre`);
  await p.getByText('Follow a practice',{exact:true}).click();
  await panel.getByLabel(/^Belongs to/).selectOption(houses.id);
  await panel.getByLabel('Practice',{exact:true}).fill('After dusk the youngest tends the lamp and may not leave it.');
  await click('Follow this practice');
  await p.getByText('Sten sees the lamp still lit and boards without him.').waitFor({timeout:20000});
  assert.deepEqual(await panel.locator('h3').allTextContents(),['Supported by the text','Possible, but assumed','Who does things differently']);
  await p.getByText('Assumes · Sten follows this practice').waitFor();
  assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Horizontal overflow');
  await panel.screenshot({path:shots+'/practice.png'});
  await click('Keep as a possibility');await p.getByText('Kept under Decisions').waitFor();
  const {decisions}=await api(root+'/memory');
  assert(decisions.some(d=>d.status==='open'&&d.statement.includes('excuse to stay'))&&decisions.some(d=>d.status==='imagined'&&d.statement.startsWith('Sten sees')));
  assert.equal(await cards(),before,'Following a practice changed a card');
  await click('Explore this');
  assert((await p.getByLabel('Brainstorm',{exact:true}).inputValue()).includes('boards without him'));
  await click('Change the practice');
  await p.waitForFunction(()=>[...document.querySelectorAll('.trace textarea')].some(t=>t.value.startsWith('After dusk')));
  console.log('PASS local practice, exceptions and kept possibility');
 }catch(e){await p.screenshot({path:shots+'/failure.png',fullPage:true});console.log((await p.locator('body').innerText()).slice(0,2500));throw e}
 assert.deepEqual(errors,[]);
}finally{await browser.close();fake.close()}
