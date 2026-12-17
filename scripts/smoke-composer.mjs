import {chromium} from '@playwright/test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const dir=mkdtempSync(join(tmpdir(),'reefnote-composer-'));
const port=4332,base=`http://127.0.0.1:${port}`,calls=[];
let browser,app,logs='';
const fake=createServer(async(req,res)=>{
 let raw='';for await(const chunk of req)raw+=chunk;calls.push(JSON.parse(raw));
 res.writeHead(200,{'content-type':'text/event-stream'});
 res.end('data: '+JSON.stringify({choices:[{delta:{content:'The selected card context is here.'}}]})+'\n\ndata: [DONE]\n\n');
});
async function api(path,method='GET',body){const r=await fetch(base+'/api/'+path,{method,...(body?{body:JSON.stringify(body),headers:{'content-type':'application/json'}}:{})});const data=await r.json();assert(r.ok,JSON.stringify(data));return data;}
try{
 await new Promise((resolve,reject)=>{fake.once('error',reject);fake.listen(0,'127.0.0.1',resolve);});
 app=spawn(process.execPath,['scripts/start.mjs'],{env:{...process.env,PORT:String(port),ORIGIN:base,DATA_DIR:dir,NOVEL_STUDIO_DB:join(dir,'test.db')},stdio:['ignore','pipe','pipe']});
 app.stdout.on('data',d=>logs+=d);app.stderr.on('data',d=>logs+=d);
 for(let i=0;i<100;i++){try{await fetch(base);break;}catch{if(i===99)throw new Error(logs);await new Promise(resolve=>setTimeout(resolve,100));}}
 await api('settings','PUT',{provider:'openai',baseUrl:`http://127.0.0.1:${fake.address().port}/v1`,apiKey:'local-test',modelWrite:'test-writer',modelStruct:'test-structure'});
 const {novel}=await api('novels','POST',{title:'Humans of Europa'});
 const {card:target}=await api(`novels/${novel.id}/cards`,'POST',{type:'character',title:'Europan',body:'A watchful traveler.'});
 const {card:reference}=await api(`novels/${novel.id}/cards`,'POST',{type:'group',title:'Humans of Europa',body:'Europan settlers communicate through mirrors.'});
 const {card:chapter}=await api(`novels/${novel.id}/cards`,'POST',{type:'chapter',title:'The arrival'});
 const {card:scene}=await api(`novels/${novel.id}/cards`,'POST',{type:'scene',title:'A signal at dawn',parentId:chapter.id});
 browser=await chromium.launch({headless:true,channel:'chrome'});
 const page=await browser.newPage({viewport:{width:1440,height:1000}});page.setDefaultTimeout(12000);
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(`${base}/n/${novel.id}/characters/${target.id}`);
 const message=page.getByRole('textbox',{name:'Message to co-writer',exact:true});await message.waitFor();
 assert.equal(await page.getByRole('button',{name:'Suggest cards',exact:true}).isVisible(),false);
 const attach=page.getByRole('button',{name:'Attach files',exact:true}),cardButton=page.getByRole('button',{name:'Add card context',exact:true});
 const [attachRect,cardRect]=await Promise.all([attach.boundingBox(),cardButton.boundingBox()]);assert(Math.abs(attachRect.y-cardRect.y)<3,'Attachment and card controls align');
 await page.getByRole('button',{name:'Context and tools',exact:true}).click();
 await page.getByText('Chat context',{exact:true}).click();await page.getByRole('checkbox',{name:'Send card context',exact:true}).uncheck();
 await page.getByRole('button',{name:'Close context and tools'}).click();
 await message.fill('Compare ');await message.pressSequentially('@');
 const picker=page.getByRole('listbox',{name:'Choose a context card'});await picker.waitFor();
 assert(await picker.locator(`option[value="${scene.id}"]`).count(),'Nested scenes are available');
 assert(await picker.locator('optgroup[label="Groups"]').count(),'Shared grouped card selector');
 await page.getByRole('textbox',{name:'Search context cards'}).fill('Humans');
 await picker.selectOption(reference.id);
 await page.getByRole('button',{name:'Remove Humans of Europa from context',exact:true}).waitFor();
 assert.equal(await message.inputValue(),'Compare @Humans of Europa ');
 await page.getByRole('button',{name:'Send',exact:true}).click();
 await page.getByText('The selected card context is here.',{exact:true}).waitFor();
 assert(calls[0].messages.some(m=>typeof m.content==='string'&&m.content.includes('Europan settlers communicate through mirrors.')));
 assert.equal(await page.getByRole('button',{name:'Remove Humans of Europa from context'}).count(),0);
 await page.locator('.cowriter-composer input[type="file"]').setInputFiles({name:'notes.txt',mimeType:'text/plain',buffer:Buffer.from('Story notes')});
 await page.getByRole('button',{name:'Remove notes.txt',exact:true}).waitFor();
 await page.getByRole('button',{name:'Remove notes.txt',exact:true}).click();
 for(const width of [390,320]){
  await page.setViewportSize({width,height:844});await page.getByRole('button',{name:'Chat',exact:true}).last().click();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await message.fill('');await cardButton.click();await picker.waitFor();
  await picker.selectOption(reference.id);
  await page.screenshot({path:`/tmp/reefnote-composer-phone-${width}.png`});
  await page.getByRole('button',{name:'Remove Humans of Europa from context'}).click();
 }
 await message.fill('Draft stays here');await cardButton.click();await picker.waitFor();await message.press('Escape');
 assert.equal(await picker.isVisible(),false);assert.equal(await message.inputValue(),'Draft stays here');
 await page.getByRole('button',{name:'Expand Message to co-writer',exact:true}).click();
 await message.fill('Expanded ');await message.pressSequentially('@');await picker.waitFor();await picker.selectOption(scene.id);
 await page.getByRole('region',{name:'Message to co-writer expanded editor'}).getByRole('button',{name:'Close',exact:true}).click();
 assert.deepEqual(errors,[]);
 console.log('Passed composer: aligned toolbar, collapsed tools, grouped @ picker, search, nested cards, real AI context, attachment removal, Escape, expanded editor, and 390/320px mobile layouts.');
}finally{
 await browser?.close();app?.kill('SIGTERM');
 if(app&&app.exitCode===null)await new Promise(resolve=>app.once('exit',resolve));
 if(fake.listening)await new Promise(resolve=>fake.close(resolve));
 rmSync(dir,{recursive:true,force:true});
}
