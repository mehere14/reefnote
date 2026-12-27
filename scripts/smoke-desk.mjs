import {base} from './test-server.mjs';
// Write a scene at the living desk the way a person would, then break things on purpose.
// The book is made up and lives only in this test's memory. The model is a local stand-in.
import {chromium,devices} from '@playwright/test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdirSync} from 'node:fs';
import {beats,facts,parts} from './fixtures/ninth-bell.mjs';

const full=parts.join('\n\n'),shots=process.env.REEFNOTE_SHOTS||'/tmp/reefnote-desk';mkdirSync(shots,{recursive:true});
const talks=[],updates=[];
let current,question=false,mode='',pace=3,failures=0,ids={};
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const model=createServer(async(req,res)=>{
 let body='';for await(const part of req)body+=part;
 const {messages=[]}=JSON.parse(body||'{}'),system=messages[0]?.content||'',prompt=messages.at(-1)?.content||'';
 res.writeHead(200,{'content-type':'text/event-stream'});
 const say=text=>res.write('data: '+JSON.stringify({choices:[{delta:{content:text}}]})+'\n\n');
 const end=(reason='stop')=>res.end('data: '+JSON.stringify({choices:[{delta:{},finish_reason:reason}]})+'\n\ndata: [DONE]\n\n');
 if(system.includes('You plan for a novelist')){say('{}');return end()}
 if(system.includes('Pick the weather')){say('storm');return end()}
 if(system.includes('list what it adds')){say(JSON.stringify({items:facts.items.map(f=>({...f,card:ids[f.card]||null}))}));return end()}
 if(system.includes('one page of notes')){say('## Decided\n- The lamp stays lit.\n\n## Still open\n- Why Tam wants the lamp out.');return end()}
 const answer=value=>{say(JSON.stringify(value));return end()};
 if(system.includes('find the places where it leaves'))return answer({forks:question?[{beat:2,question:'Does Ines trust what she finds in the ledger?',options:['Yes, at once','Only when she sees the name']}]:[]});
 if(system.includes('state a rule about how'))return answer({rules:[{rule:'Never use “very”.',character:null}]});
 if(system.includes("against the writer's own rules"))return answer({hits:JSON.parse(prompt).certain.map(h=>({...h,new:h.line.replace(/very /g,'')}))});
 if(system.includes('Find what the changes have in common'))return answer({rules:[{rule:'End on an action, not a comment.',quote:'She ran.',why:'You cut the comment at the end.'}]});
 if(system.includes('cut a paragraph from this scene')){const {before,after}=JSON.parse(prompt);return answer({before,after})}
 if(system.includes('Decide what the message is for')){const {message}=JSON.parse(prompt);return answer({kind:/fresh|start over|colder|once more/i.test(message)?'fresh':/\?$|maybe/.test(message)?'chat':'change',sure:true})}
 if(system.includes('talking with the novelist about one scene')){talks.push(prompt);for(const word of 'She would, I think. She says “You never looked at the water” to herself, so silence is how she copes.\n\nIf the dog stays by the door, the ending lands harder. **Update scene** will put that in.'.match(/\S+\s*/g)){if(res.destroyed)return;say(word);await wait(pace*4)}return end()}
 if(prompt.includes('You and the writer have been talking')){updates.push(prompt);return answer({changes:[{note:'The dog now stays by the door.',edits:[{find:'It was the dog that made her look.',replace:'It was the dog, still by the door, that made her look.'}]}]})}
 if(prompt.includes('Revise the scene below'))return answer({edits:prompt.includes('Change only this passage')?[{find:'Two. Three.',replace:'Two. Then three, sooner than it should have been.'}]:[{find:'It was the dog that made her look.',replace:'It was the dog, in the end, that made her look.'}]});
 const at=beats.findIndex(([title])=>prompt.includes('covering '+title)),begun=prompt.split('do not repeat any of it:\n')[1],text=begun?parts[at]?.slice(begun.trimEnd().length).trimStart():parts[at];
 if(at<0){say('The kettle had gone cold again.');return end()}
 const failing=at===1&&failures>0&&mode;
 if(failing)failures--;
 if(failing==='blank')return end();
 let sent=0;
 for(const word of text.match(/\S+\s*/g)){
  if(res.destroyed)return;
  say(word);if(pace&&++sent%2===0)await wait(pace);
  if(failing&&sent>60)return failing==='cut'?end('length'):res.destroy();
 }
 end();
});
await new Promise(done=>model.listen(0,'127.0.0.1',done));
async function api(path,method='GET',body){
 const r=await fetch(base+'/api/'+path,{method,...(body?{body:JSON.stringify(body),headers:{'content-type':'application/json'}}:{})});
 const data=await r.json();if(!r.ok)throw Error(path+' '+JSON.stringify(data));return data;
}
await api('settings','PUT',{provider:'openai',baseUrl:`http://127.0.0.1:${model.address().port}/v1`,apiKey:'local-test',modelWrite:'writer',modelStruct:'struct',budget:60000});

const browser=await chromium.launch({channel:'chrome',headless:true}),problems=[];
const serverErrors=[],realError=console.error;
console.error=(...a)=>{serverErrors.push(a.map(x=>x?.stack||String(x)).join(' '));realError(...a)};
/** Refusals the test asks for on purpose are listed; anything else in the console fails the run. */
function listen(p,where){
 current=p;
 p.setDefaultTimeout(9000);
 p.on('pageerror',e=>problems.push(where+': '+e.stack));
 p.on('console',m=>{if(['error','warning'].includes(m.type()))problems.push(where+': '+m.text()+' '+(m.location().url||''))});
 p.on('response',r=>{if(r.status()>=500)problems.push(where+': '+r.status()+' '+r.url())});
}
const context=await browser.newContext({viewport:{width:1360,height:860}});
const p=await context.newPage();listen(p,'computer');
const button=(name,page=p)=>page.getByRole('button',{name,exact:true}).first();
const ask=async(words,page=p)=>{await page.getByLabel('Talk to the Co-writer').fill(words);await button('Send',page).click()};
const fits=(page=p)=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth);
const step=async(name,fn)=>{try{await fn();console.log('PASS',name)}catch(e){await current.screenshot({path:shots+'/failure.png'}).catch(()=>{});console.log('FAIL',name,problems.slice(0,5));throw e}};
const done=(page=p)=>page.getByText('Done. Keep the scene if you like it, or ask for it another way.').waitFor({timeout:20000});
let novel,scene,second,desk;
const prose=async(id=scene.id)=>(await api('cards/'+id+'/prose')).text;
try{
 await step('start a new book from the first page',async()=>{
  await p.goto(base+'/',{waitUntil:'networkidle'});
  await p.getByRole('button',{name:/new novel/i}).first().click();
  await p.locator('#newtitle').fill('The Ninth Bell');
  await p.locator('#premise').fill('A lighthouse keeper hears one bell too many from the drowned town.');
  await button('Create novel').click();
  await p.waitForURL(/\/n\/[^/]+\/premise/);
  novel=new URL(p.url()).pathname.split('/')[2];
 });
 await step('the desk says what to do in a book with no scenes',async()=>{
  await button('Write').click();
  await p.getByRole('heading',{name:'Nothing to write yet'}).waitFor();
  await p.getByRole('link',{name:'Add a scene',exact:true}).click();
  await p.waitForURL(/chapters/);
 });
 const root='novels/'+novel,add=async(type,title,body,parentId)=>(await api(root+'/cards','POST',{type,title,body,parentId})).card;
 const ines=await add('character','Ines Marrow','Ines keeps the light on Corran.\n\n## Voice\nDry, plain, short sentences.');
 const tam=await add('character','Tam Marrow','Ines’s younger brother. He starts everything too fast.');
 const aldous=await add('character','Sel Aldous','Runs the ferry. Everyone trusts him.');
 const bell=await add('object','The drowned bell','It hangs in the church under the channel.');
 const rule=await add('rule','Nobody rows after the eighth bell','Boats stay in until morning.');
 const place=await add('setting','Corran Light','A lamp room above one kitchen. The lamp has never been dark.');
 ids={'Sel Aldous':aldous.id};
 const chapter=await add('chapter','The count','');
 scene=await add('scene','One bell too many','Ines hears a ninth stroke, and her brother rows out.',chapter.id);
 for(const [title,body] of beats)await add('beat',title,body,scene.id);
 second=await add('scene','Under the perch','Ines catches up with Tam.',chapter.id);
 for(const card of [ines,tam,aldous,bell,rule,place])await api('links','POST',{fromId:scene.id,toId:card.id,label:'In this scene'});
 desk=`${base}/n/${novel}/desk?scene=${scene.id}`;

 await step('take a scene to the desk from its card',async()=>{
  await p.goto(`${base}/n/${novel}/chapters/${scene.id}`);
  await button('Open in Write').click();
  await p.getByRole('heading',{name:'One bell too many'}).waitFor();
  await p.screenshot({path:shots+'/1-empty.png'});
 });
 await step('write it from one plain request',async()=>{
  await p.getByLabel('Talk to the Co-writer').fill('Write this scene. Keep Ines dry about it.');
  await p.keyboard.press('Enter');
  await p.locator('.threads path').first().waitFor({state:'attached',timeout:20000});await wait(700);
  await p.screenshot({path:shots+'/2-writing.png'});
  assert.equal(await prose(),'','Writing changed the saved scene');
  await done();
  const shown=(await p.locator('.prose p').allInnerTexts()).join(' ').replace(/\s+/g,' ').trim();
  assert.equal(shown,full.replace(/\*([^*]+)\*/g,'$1').replace(/\s+/g,' ').trim());
  assert(full.split(/\s+/).length>=1500);
  assert.equal(await prose(),'','The scene was saved before Keep');
  await p.screenshot({path:shots+'/3-pencil.png'});
 });
 await step('every card on the left was in the stored list of what was read',async()=>{
  const state=await api(`${root}/desk?scene=${scene.id}`);
  const kept=new Set(state.read.map(c=>c.title));
  const shown=[...await p.locator('.edge:not(.right) .slip b').allTextContents(),...(await p.locator('.more button').allTextContents()).map(t=>t.replace(/ \S+$/,''))];
  assert(shown.length>=5,'Too few cards: '+shown);
  for(const title of shown)assert([...kept].some(k=>k.startsWith(title)),'Not in the stored list: '+title);
  assert(['Ines Marrow','Tam Marrow','Sel Aldous'].every(n=>shown.includes(n)),shown.join());
 });
 await step('changes on the right are backed by words in the scene',async()=>{
  assert.deepEqual((await p.locator('.edge.right .slip>b').allTextContents()).sort(),['Sel Aldous','The tide ledgers']);
  await button('Show where Sel Aldous comes from').click();
  await p.locator('mark.hot').filter({hasText:'painted out on the stern'}).waitFor();
  await p.waitForTimeout(1000);
  await p.screenshot({path:shots+'/4-thread.png'});
  await button('Keep Sel Aldous').click();
  await p.getByText('“Sel Aldous” is in your book.').waitFor();
  assert.match((await api('cards/'+aldous.id)).card.body,/Runs the ferry[\s\S]*painted out on the stern/);
  await button('Undo Sel Aldous').click();await p.getByText('Undone.').waitFor();
  assert.equal((await api('cards/'+aldous.id)).card.body,'Runs the ferry. Everyone trusts him.');
  await button('Hand back The tide ledgers').click();
  await button('Undo The tide ledgers').waitFor();
 });
 await step('keep, undo and keep again',async()=>{
  await button('Keep this scene').click();await p.getByText('Kept. It is part of your book now.').waitFor();
  assert.equal(await prose(),full);
  await button('Undo').click();await p.getByText(/^Undone\. Your earlier text is back/).waitFor();
  assert.equal(await prose(),'');
  await button('Keep this scene').click();await p.getByText('Kept. It is part of your book now.').waitFor();
 });
 await step('read the book',async()=>{
  await button('Read the book').click();
  await p.getByText('The bell began at ten past four').last().waitFor();
  await p.waitForTimeout(400);await p.screenshot({path:shots+'/5-read.png'});
  await p.keyboard.press('Escape');await button('New chat').waitFor();
 });
 await step('new chat keeps notes and can go back',async()=>{
  await button('New chat').click();
  await p.getByText(/^New chat\. It starts from a page of notes/).waitFor();
  await p.getByText('Notes from the last chat').click();await p.getByText('The lamp stays lit.').waitFor();
  assert.equal(await prose(),full);
  await button('Earlier chats').click();
  await p.locator('.chats button').first().click();
  await p.getByText('Carrying on that chat.').waitFor();
 });
 await step('open the desk by its address',async()=>{
  assert.equal((await fetch(desk)).status,200);
  await p.reload();await button('New chat').waitFor();
 });
 await step('close the page mid-scene and lose nothing',async()=>{
  await p.getByLabel('Talk to the Co-writer').fill('Again, colder.');await button('Send').click();
  await p.waitForFunction(()=>document.querySelector('.prose')?.innerText.length>400);
  await p.goto('about:blank');await p.waitForTimeout(300);
  await p.goto(desk);await button('Pause').waitFor();
  await done();
  await button('Show the saved scene').click();await p.getByText('This is your saved scene.').waitFor();
  await button('Show the new one').click();
 });
 await step('an edit made elsewhere is never overwritten by accident',async()=>{
  const now=await api('cards/'+scene.id+'/prose');
  await api('cards/'+scene.id+'/prose','PUT',{text:'My own words, typed elsewhere.',baseRev:now.rev});
  await button('Keep this scene').click();
  await p.getByText(/You changed this scene after the draft began/).waitFor();
  assert.equal(await prose(),'My own words, typed elsewhere.');
  await button('Hand it back').click();await p.getByText(/^Handed back/).waitFor();
  assert.equal(await prose(),'My own words, typed elsewhere.');
 });
 pace=1;
 for(const [kind,name] of [['blank','a blank reply'],['cut','a cut-off scene'],['drop','a lost connection to the model']]){
  await step(name+' once is mended without asking',async()=>{
   mode=kind;failures=1;
   await ask('Write it fresh.');await done();
   assert.equal((await api(`${root}/desk?scene=${scene.id}`)).draft.text,full);
  });
 }
 await step('failing twice keeps the finished part, and Try again finishes it',async()=>{
  mode='cut';failures=2;
  await ask('Write it fresh.');
  await p.getByRole('alert').waitFor({timeout:30000});
  await button('Try again').waitFor();
  await p.screenshot({path:shots+'/6-failed.png'});
  assert((await p.locator('.prose').innerText()).includes('nine were a thing it had always done'));
  assert.equal(await prose(),'My own words, typed elsewhere.');
  await button('Try again').click();await done();
  assert.equal((await api(`${root}/desk?scene=${scene.id}`)).draft.text,full);
 });
 await step('pause, and carry on from the same sentence',async()=>{
  pace=4;await ask('Write it fresh.');await button('Pause').waitFor();
  await p.waitForFunction(()=>document.querySelector('.prose')?.innerText.length>400);
  await button('Pause').click();await button('Carry on').waitFor();
  const before=(await api(`${root}/desk?scene=${scene.id}`)).draft.text;
  assert(before.length>100&&full.startsWith(before),'The pause lost words');
  pace=1;await button('Carry on').click();await done();
  assert.equal((await api(`${root}/desk?scene=${scene.id}`)).draft.text,full);
 });
 await step('answer a question on the page, and leave a note while it writes',async()=>{
  question=true;pace=3;await ask('Write it fresh.');
  await p.getByText('Does Ines trust what she finds in the ledger?').waitFor({timeout:20000});
  await p.waitForTimeout(500);await p.screenshot({path:shots+'/10-choice.png'});
  // Leave and come back. The question is still there, and nothing was guessed.
  await p.reload();await button('Only when she sees the name').click();question=false;
  await p.waitForFunction(()=>!document.querySelector('.fork'));
  await p.getByLabel('Talk to the Co-writer').fill('More wind at the window.');await button('Add note').click();
  await p.getByText('Your note: More wind at the window.').waitFor();
  await p.screenshot({path:shots+'/11-note.png'});
  await done();
 });
 const draftNow=async()=>(await api(`${root}/desk?scene=${scene.id}`)).draft;
 await step('change one line in place, and nothing else',async()=>{
  await p.getByLabel('Talk to the Co-writer').fill('Slow the dog down a touch.');await button('Send').click();await done();
  assert.equal((await draftNow()).text,full.replace('It was the dog that made','It was the dog, in the end, that made'));
  assert.deepEqual(await p.locator('.prose ins').allTextContents(),['It was the dog, in the end, that made her look.']);
  await p.locator('.prose ins').scrollIntoViewIfNeeded();await p.screenshot({path:shots+'/12-changed.png'});
 });
 await step('ask a question, and the scene does not move',async()=>{
  const before=await draftNow();
  await ask('Would Ines really stay quiet here?');
  await button('Stop').waitFor();await p.waitForTimeout(350);await p.screenshot({path:shots+'/16-answering.png'});
  await button('Update scene').waitFor({timeout:20000});
  assert.deepEqual(await draftNow(),before,'Talking changed the scene');
  assert(talks.at(-1).includes('It was the dog, in the end, that made her look.'),'It did not see the page as it stands');
  await p.locator('.said.reefnote').last().getByText(/silence is how she copes/).waitFor();
  await p.screenshot({path:shots+'/17-answered.png'});
 });
 await step('stop an answer, and lose nothing',async()=>{
  const old=pace;pace=40;await ask('Maybe the lamp gutters?');await button('Stop').click();
  await p.getByText('You stopped this.').waitFor();pace=old;
  assert.equal(await p.getByLabel('Talk to the Co-writer').inputValue(),'');
 });
 await step('leave while it answers, and find the answer waiting',async()=>{
  const old=pace;pace=12;await ask('Maybe the dog stays by the door?');await button('Stop').waitFor();
  await p.reload();await button('Stop').waitFor();pace=old;await button('Update scene').waitFor({timeout:20000});
  assert.equal(await p.locator('.said.you').filter({hasText:'Maybe the dog stays by the door?'}).count(),1);
 });
 await step('update the scene from the whole chat, and say what changed',async()=>{
  const known=await prose(),old=(await draftNow()).text;
  // Put the first wording back, so the stand-in has the line it wants to change.
  await button('Edit the words').click();const box=p.getByLabel('Edit the scene');await box.fill(old.replace('It was the dog, in the end, that','It was the dog that'));await button('Done editing').click();await p.getByText(/^Your edits are in/).waitFor();
  await button('Update scene').click();await done();
  for(const words of ['Would Ines really stay quiet here?','silence is how she copes','Maybe the dog stays by the door?'])assert(updates.at(-1).includes(words),'The update did not read: '+words);
  assert.equal((await draftNow()).text,old.replace('It was the dog, in the end, that','It was the dog, still by the door, that'));
  await p.locator('.said.scene li').getByText('The dog now stays by the door.').waitFor();
  assert.equal(await button('Update scene').count(),0,'Update scene stays with nothing new to use');
  assert.equal(await prose(),known,'The book changed without Keep');
  await p.locator('.prose ins').first().scrollIntoViewIfNeeded();await p.screenshot({path:shots+'/18-updated.png'});
 });
 await step('go back to an earlier version, and forward again',async()=>{
  const now=(await draftNow()).text;
  await p.getByText(/^Earlier versions \(/).click();await p.locator('.versions li').first().waitFor();
  await p.locator('.versions').scrollIntoViewIfNeeded();await p.screenshot({path:shots+'/19-versions.png'});
  await p.locator('.versions li button').first().click();await p.getByText('That version is back, in pencil.').waitFor();
  assert.notEqual((await draftNow()).text,now);
  const list=(await api(`${root}/desk?scene=${scene.id}`)).versions;assert(list.some(v=>v.asked==='The dog now stays by the door.'));
  await p.getByRole('button',{name:'Use the version: The dog now stays by the door.'}).click();await p.waitForFunction(()=>document.querySelector('.prose').innerText.includes('still by the door'));
  assert.equal((await draftNow()).text,now);
  // The next steps look for the first wording.
  await button('Edit the words').click();const box=p.getByLabel('Edit the scene');await box.fill(now.replace('It was the dog, still by the door, that','It was the dog, in the end, that'));await button('Done editing').click();await p.getByText(/^Your edits are in/).waitFor();
 });
 await step('react to a paragraph, then take it back',async()=>{
  const para=p.locator('.para').filter({hasText:/^Two\. Three\./});
  await para.getByRole('button').first().click();await button('Tell it why').click();
  await p.screenshot({path:shots+'/13-react.png'});
  await p.getByLabel('What is wrong with this paragraph?').fill('Too even.');await button('Rewrite it').click();
  await p.locator('.prose ins').filter({hasText:'sooner than it should'}).waitFor({timeout:20000});await done();
  const before=await draftNow();
  await p.locator('.para').filter({hasText:/^Five\. Six\./}).getByRole('button').first().click();await button('Cut it').click();
  await p.getByText('Cut.',{exact:true}).waitFor();
  assert(!(await draftNow()).text.includes('Five. Six.'));
  await button('Take back: cut a paragraph').click();await p.getByText('Taken back.').waitFor();
  assert.equal((await draftNow()).text,before.text);
 });
 await step('edit the words, and get a rule offered',async()=>{
  await button('Edit the words').click();
  const box=p.getByLabel('Edit the scene'),old=await box.inputValue();
  await box.fill(old.replace(/ The oars rose and fell\. He did not hurry now\./,'')+'\n\nShe ran.');
  await button('Done editing').click();
  await p.getByText('End on an action, not a comment.').waitFor();
  await p.waitForTimeout(700);await p.screenshot({path:shots+'/14-rule.png'});
  await button('Hand back Book voice').click();await p.getByText(/^Handed back\. It will/).waitFor();
 });
 await step('teach a rule and see the next draft follow it',async()=>{
  await p.getByLabel('Talk to the Co-writer').fill('Start over, and never use the word very.');await button('Send').click();
  await p.locator('.prose del').first().waitFor({timeout:20000});await p.screenshot({path:shots+'/15-struck.png'});
  await done();
  assert(!/\bvery\b/.test((await draftNow()).text),'The rule was broken');
  await p.getByText('Lines it changed for your rules').waitFor();
 });
 await step('the browser goes offline and catches up',async()=>{
  pace=5;await ask('Write it fresh.');
  await p.waitForFunction(()=>document.querySelector('.prose')?.innerText.length>300);
  const known=problems.length;
  await context.setOffline(true);await p.waitForTimeout(600);await context.setOffline(false);
  await done();
  problems.splice(known,problems.length-known,...problems.slice(known).filter(x=>!/ERR_INTERNET_DISCONNECTED|ERR_NETWORK/.test(x)));
  assert.equal((await p.locator('.prose p').count()),full.split('\n\n').length);
  for(const known of problems.splice(0))if(!/ERR_INTERNET|ERR_NETWORK/.test(known))problems.push(known);
 });
 await step('keyboard alone, with motion off',async()=>{
  const still=await browser.newContext({viewport:{width:1100,height:760},reducedMotion:'reduce'}),k=await still.newPage();listen(k,'keyboard');
  await k.goto(`${base}/n/${novel}/desk?scene=${second.id}`);await k.getByRole('heading',{name:'Under the perch'}).waitFor();
  const reach=async name=>{for(let i=0;i<70;i++){await k.keyboard.press('Tab');if(await k.evaluate(n=>{const a=document.activeElement;return (a?.getAttribute('aria-label')||a?.textContent||'').trim()===n},name))return}throw Error('Tab never reached '+name)};
  await reach('Talk to the Co-writer');await k.keyboard.type('Write it.');await k.keyboard.press('Enter');
  await done(k);
  await reach('Keep this scene');await k.keyboard.press('Enter');
  await k.getByText('Kept. It is part of your book now.').waitFor();
  assert.equal(await prose(second.id),'The kettle had gone cold again.');
  assert.equal(await k.evaluate(()=>document.getAnimations().filter(a=>a.playState==='running').length),0,'Something still moves');
  await still.close();current=p;
 });
 await step('the chat on the right, at any width',async()=>{
  const s=await context.newPage();listen(s,'split');const box=q=>s.locator(q).boundingBox(),divider=s.getByRole('separator',{name:'Chat width'});
  const overlap=()=>s.evaluate(()=>{const b=q=>[...document.querySelectorAll(q)].map(e=>e.getBoundingClientRect()).filter(r=>r.width&&r.height);const parts=['main > header','.sheet','.edge:not(.right)','.edge.right','.chat','main > form'].flatMap(b);return parts.some((x,i)=>parts.some((y,j)=>j>i&&x.left<y.right-1&&y.left<x.right-1&&x.top<y.bottom-1&&y.top<x.bottom-1))});
  await s.goto(desk);await button('Keep this scene',s).waitFor();await s.waitForTimeout(700);
  const threads=async where=>{const names=await s.locator('.edge .slip[id]').evaluateAll(list=>list.map(e=>e.id));let drawn=0;for(const id of names){await s.evaluate(id=>document.querySelector('.sheet [data-tie~="'+id.slice(5)+'"]')?.scrollIntoView({block:'center'}),id);await s.locator('#'+id).scrollIntoViewIfNeeded();await s.locator('#'+id).hover();await s.waitForTimeout(80);drawn+=await s.locator('.threads path').count()}assert(drawn>=2,'Only '+drawn+' threads '+where);return drawn};
  for(const [width,height] of [[1680,945],[1360,860],[1180,800],[1000,700]]){
   await s.setViewportSize({width,height});await s.waitForTimeout(150);
   const bar=await box('main > header'),chat=await box('.chat'),form=await box('main > form'),page=await box('.sheet');
   assert(await fits(s),'Sideways scrolling at '+width);assert(!await overlap(),'Something overlaps at '+width);
   assert(Math.abs(chat.y-bar.y-bar.height)<2&&Math.abs(form.y+form.height-height)<2&&Math.abs(chat.x+chat.width-width)<2,'The chat is not full height on the right at '+width);
   assert(page.width>=320&&page.height>200,'The page is too small at '+width+': '+JSON.stringify(page));
   await threads('at '+width);await s.screenshot({path:shots+'/30-both-'+width+'.png'});
  }
  await s.setViewportSize({width:1360,height:860});
  // Drag it, and find it the same after coming back.
  const d=await divider.boundingBox(),before=(await box('.chat')).width;
  await s.mouse.move(d.x+7,400);await s.mouse.down();await s.mouse.move(d.x-140,420,{steps:8});await s.mouse.up();
  const wider=(await box('.chat')).width;assert(Math.abs(wider-before-147)<4,'Dragged from '+before+' to '+wider);await threads('beside a wide chat');await s.screenshot({path:shots+'/31-wide-chat.png'});
  await s.mouse.move(700,400);await divider.focus();await s.keyboard.press('ArrowRight');assert(Math.abs((await box('.chat')).width-wider+32)<2);
  await s.reload();await button('Keep this scene',s).waitFor();assert(Math.abs((await box('.chat')).width-wider+32)<2,'The width was forgotten');
  await divider.focus();await s.keyboard.press('End');assert(Math.abs((await box('.chat')).width-320)<16);await s.keyboard.press('Home');assert((await box('.sheet')).width>=320);assert(!await overlap());await threads('beside the widest chat');await s.screenshot({path:shots+'/32-narrow-page.png'});
  await divider.dblclick();assert(Math.abs((await box('.chat')).width-before)<2,'A double click does not reset it');
  // One side alone, and the place in the scene kept.
  await s.locator('.sheet').evaluate(e=>e.scrollTop=500);
  await button('Chat',s).click();assert.equal(await s.locator('.sheet').isVisible(),false);assert(!await overlap());await s.screenshot({path:shots+'/33-chat-only.png'});
  await button('Scene',s).click();assert.equal(await s.locator('.chat').isVisible(),false);await s.waitForTimeout(100);assert(Math.abs(await s.locator('.sheet').evaluate(e=>e.scrollTop)-500)<3,'The place in the scene was lost');
  assert(!await overlap());await threads('with the page alone');await s.screenshot({path:shots+'/34-scene-only.png'});
  await s.reload();await button('Keep this scene',s).waitFor();assert.equal(await s.locator('.chat').isVisible(),false,'The view was forgotten');
  // A question asked from the page alone opens the chat for its answer.
  await ask('Is that enough?',s);await s.locator('.said.reefnote').last().waitFor();assert(await s.locator('.sheet').isVisible());await button('Update scene',s).waitFor({timeout:20000});
  await s.reload();await button('Keep this scene',s).waitFor();assert.equal(await s.locator('.chat').isVisible(),false,'Opening by itself was remembered');
  await button('Both',s).click();await s.close();current=p;
 });
 await step('on a phone',async()=>{
  const phone=await browser.newContext({...devices['iPhone 13'],defaultBrowserType:undefined}),m=await phone.newPage();listen(m,'phone');
  const steady=()=>m.evaluate(async()=>{let worst=0;for(let i=0;i<60;i++){await new Promise(requestAnimationFrame);const h=document.querySelector('main > header').getBoundingClientRect(),f=document.querySelector('main > form').getBoundingClientRect();worst=Math.max(worst,Math.abs(h.top),Math.abs(f.bottom-innerHeight))}return worst});
  await m.goto(desk);await button('Keep this scene',m).waitFor();
  assert(await fits(m),'Sideways scrolling on a phone');
  await m.screenshot({path:shots+'/7-phone.png'});
  // Real touches: a script can move a page that a finger cannot.
  const cdp=await phone.newCDPSession(m),swipe=async y=>{await cdp.send('Input.synthesizeScrollGesture',{x:190,y:y<0?500:250,yDistance:y,speed:1600,gestureSourceType:'touch'});await m.waitForTimeout(400)};
  const seen=()=>m.evaluate(()=>['main > header','main > form'].map(s=>{const b=document.querySelector(s).getBoundingClientRect();return b.bottom>1&&b.top<innerHeight-1&&getComputedStyle(document.querySelector(s)).opacity!=='0'}));
  const room=await m.evaluate(()=>(document.querySelector('main > form').getBoundingClientRect().top-document.querySelector('main > header').getBoundingClientRect().bottom)/innerHeight);
  assert(room>.7,'The bars leave only '+room+' of a phone screen');
  await swipe(-300);assert(await m.evaluate(()=>scrollY)>200,'A finger cannot scroll the page');assert.deepEqual(await seen(),[false,false],'The bars stay while reading');
  await m.screenshot({path:shots+'/7b-phone-reading.png'});
  await swipe(120);assert.deepEqual(await seen(),[true,true],'The bars do not come back');
  for(let i=0;i<14;i++)await swipe(-700);assert.deepEqual(await seen(),[true,true],'No message box at the end');
  const verdict=await button('Keep this scene',m).boundingBox(),bar=await m.locator('main > form').boundingBox();assert(verdict.y+verdict.height<=bar.y+1,'Hidden behind the message box');
  await button('Menu',m).tap();await button('Read the book',m).waitFor();assert(await fits(m),'Sideways scrolling with the menu');await m.screenshot({path:shots+'/7c-phone-menu.png'});await button('Menu',m).tap();
  // An iPhone lays its keyboard over the page and only the visual viewport shrinks, so the box has to be lifted above it.
  const kb=await phone.newPage();listen(kb,'phone with keyboard');
  await kb.addInitScript(()=>{const view=new EventTarget();Object.assign(view,{height:innerHeight,offsetTop:0,scale:1});Object.defineProperty(window,'visualViewport',{value:view});window.keyboard=(h,top=0)=>{view.height=document.documentElement.clientHeight-h;view.offsetTop=top;view.dispatchEvent(new Event('resize'))}});
  await kb.goto(desk);await button('Keep this scene',kb).waitFor();const box=kb.getByLabel('Talk to the Co-writer'),foot=()=>kb.evaluate(()=>{const v=visualViewport,b=document.querySelector('main > form').getBoundingClientRect();return Math.round(v.offsetTop+v.height-b.bottom)});
  await box.tap();await kb.evaluate(()=>keyboard(300));assert.equal(await foot(),0,'The keyboard covers the message box');
  await kb.evaluate(()=>keyboard(300,120));assert.equal(await foot(),0,'The message box is lost when the page pans');
  await kb.evaluate(()=>{keyboard(0);document.activeElement.blur()});assert.equal(await foot(),0,'The message box stays in the air');await kb.close();
  // The chat starts out of sight on a phone and opens for an answer.
  assert.equal(await m.locator('.thread').isVisible(),false);await m.getByLabel('Talk to the Co-writer').fill('Would she wait?');const place=await m.evaluate(()=>scrollY);await button('Send',m).tap();
  await button('Stop',m).waitFor();const sway=await steady();assert(sway<2,'The bars move by '+sway+' during an answer');
  await button('Update scene',m).waitFor({timeout:20000});await m.waitForTimeout(300);assert(await m.evaluate(()=>{const l=[...document.querySelectorAll('.said')].at(-1).getBoundingClientRect(),f=document.querySelector('main > form').getBoundingClientRect();return l.bottom<=f.top+1&&l.bottom>f.top-60}),'The answer is not just above the message box');await m.screenshot({path:shots+'/20-phone-chat.png'});assert(await fits(m),'Sideways scrolling with the chat');
  assert.equal(await m.locator('.sheet').isVisible(),false,'A phone shows one side at a time');
  const tall=await m.evaluate(()=>document.querySelector('main > form').getBoundingClientRect().height/innerHeight);assert(tall<.3,'The message box takes '+tall+' of a phone');
  // The scene comes back where it was left, and the chat is one tap away.
  await button('Scene',m).tap();await m.locator('.sheet').waitFor();await m.waitForTimeout(100);assert.equal(await m.locator('.thread').isVisible(),false);
  const now=await m.evaluate(()=>scrollY);assert(Math.abs(now-place)<3,'The scene came back at '+now+', not '+place);
  await m.setViewportSize({width:360,height:664});assert(await fits(m),'Too wide for a small phone');assert(await m.evaluate(()=>[...document.querySelectorAll('main > form button')].every(b=>{const r=b.getBoundingClientRect();return b.scrollWidth<=b.clientWidth+1&&r.left>=0&&r.right<=innerWidth})),'The buttons do not fit a small phone');await m.screenshot({path:shots+'/21-small-phone.png'});await m.setViewportSize({width:390,height:664});
  pace=4;await m.getByLabel('Talk to the Co-writer').fill('Once more, slower.');await button('Send',m).tap();
  await m.waitForFunction(()=>document.querySelector('.prose')?.innerText.length>900);
  const drift=await steady();
  assert(drift<2,'The bars move by '+drift+' while it writes');
  await m.screenshot({path:shots+'/8-phone-writing.png'});
  assert(await fits(m),'Sideways scrolling while writing');
  await done(m);await button('Keep this scene',m).tap();
  await m.waitForFunction(()=>document.body.innerText.includes('changed this scene')||document.body.innerText.includes('Kept. It is'));
  await m.screenshot({path:shots+'/9-phone-kept.png'});
  await phone.close();current=p;
 });
 assert(await fits(),'Sideways scrolling');
 // A refused Keep is logged by the browser as a failed request. It was asked for once above.
 // Playwright, not the app, listens for touchstart and says so when it taps a page that is still moving.
 const unexpected=problems.filter(x=>!/status of 409|cancel a touchstart/.test(x));
 assert.deepEqual(unexpected,[],'Browser console');
 assert.deepEqual(serverErrors,[],'Server log');
 console.log('PASS no console or server errors');
}finally{await browser.close();model.closeAllConnections();model.close()}
process.exit(0);
