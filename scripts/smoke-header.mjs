import {base} from './test-server.mjs';
// The tabs and the novel list stay in the same place whichever tab is open. The book is made up and lives only in memory.
import {chromium} from '@playwright/test';
import assert from 'node:assert/strict';
import {mkdirSync} from 'node:fs';
const shots=process.env.REEFNOTE_SHOTS||'/tmp/reefnote-header';mkdirSync(shots,{recursive:true});
async function api(path,method='GET',body){
 const r=await fetch(base+'/api/'+path,{method,...(body?{body:JSON.stringify(body),headers:{'content-type':'application/json'}}:{})});
 const data=await r.json();if(!r.ok)throw Error(path+' '+JSON.stringify(data));return data;
}
const novel=(await api('novels','POST',{title:'The Ninth Bell of the Long Harbour'})).novel.id;
const add=async(type,title,parentId)=>(await api('novels/'+novel+'/cards','POST',{type,title,parentId})).card;
const chapter=await add('chapter','The lamp');
// Enough on the board and in the scene list to make some pages scroll and others not.
for(let i=1;i<=12;i++)await add('beat','Beat '+i,(await add('scene','A scene with a fairly long name '+i,chapter.id)).id);
const browser=await chromium.launch({channel:'chrome',headless:true,ignoreDefaultArgs:['--hide-scrollbars']}),problems=[];
const tabs=['desk','board','night','stack'];
try{
 for(const width of [1920,1680,1500,1360,1240,1100,1000,820,600,390]){
  const small=width<1000,page=await browser.newPage({viewport:{width,height:860}});
  page.on('pageerror',e=>problems.push(e.stack));page.on('console',m=>{if(['error','warning'].includes(m.type()))problems.push(m.text())});
  let first;
  for(const tab of tabs){
   await page.goto(`${base}/n/${novel}/${tab}`);
   const book=page.getByRole('combobox',{name:'Change novel'});
   const measure=()=>page.evaluate(()=>{
    const all=[...document.querySelectorAll('main > header .tab, main > header .toggle, main > header .book')].map(e=>{const b=e.getBoundingClientRect();return {left:Math.round(b.left*10)/10,top:Math.round(b.top*10)/10,width:Math.round(b.width*10)/10,right:Math.round(b.right)}}).filter(b=>b.width);
    return {all,background:getComputedStyle(document.querySelector('main > header')).backgroundColor,fits:document.documentElement.scrollWidth<=innerWidth};
   });
   await book.waitFor();const early=await measure();
   await page.waitForLoadState('networkidle');const now=await measure();
   assert.deepEqual(early.all,now.all,`The bar moved while ${tab} was loading at ${width}`);
   assert.equal(now.all.length,small?2:6);assert(now.fits,`Sideways scrolling on ${tab} at ${width}`);
   assert(now.all.every(b=>b.left>=0&&b.right<=width),`Something is cut off on ${tab} at ${width}`);
   assert.equal(now.background,'rgba(0, 0, 0, 0)');
   first||=now.all;assert.deepEqual(now.all,first,`The bar is in another place on ${tab} at ${width}`);
   // Nothing in the bar lies over anything else.
   const over=await page.evaluate(()=>{const e=[...document.querySelectorAll('main > header :is(.tab,.toggle,.book,.tools>*,.pick select)')].map(x=>x.getBoundingClientRect()).filter(b=>b.width);return e.some((a,i)=>e.some((b,j)=>j>i&&a.left<b.right-1&&b.left<a.right-1&&a.top<b.bottom-1&&b.top<a.bottom-1))});
   assert(!over,`Buttons overlap on ${tab} at ${width}`);
   if([1680,1100,390].includes(width))await page.screenshot({path:`${shots}/${width}-${tab}.png`,clip:{x:0,y:0,width,height:150}});
   if(small){await page.getByRole('button',{name:'Menu'}).click();const p=await page.locator('main > header .panel').boundingBox();assert.equal(Math.round(p.x),0);await page.keyboard.press('Escape')}
  }
  console.log('PASS same place on every tab at',width);await page.close();
 }
 assert.deepEqual(problems,[]);
}finally{await browser.close()}
process.exit(0);
