import {base} from './test-server.mjs';
import {chromium} from '@playwright/test';
const b=await chromium.launch({channel:'chrome',headless:true})
try{
const p=await b.newPage({viewport:{width:390,height:845}})
p.setDefaultTimeout(6000)
p.on('pageerror',e=>console.log(e.message))
let reply='',applied=0,prose='One.\n\nTwo.',history=[]
await p.route('**/api/**',async r=>{
 const req=r.request(),u=new URL(req.url()).pathname
 let json=[{id:'fixture',title:'The Salt Clock'}]
 if(u.endsWith('/memory'))json={decisions:[]}
 else if(u.endsWith('/trace'))json={trace:null}
 else if(u.endsWith('/compare'))json={comparison:null}
 else if(u.endsWith('/alternates'))json={alternates:[]}
 else if(u.endsWith('/pass'))json={pass:null}
 else if(u.endsWith('/research'))json={research:null,access:{web:false,tool:null}}
 else if(u.endsWith('/plot-outline'))json={outline:null}
 else if(u.endsWith('/links'))json={link:{id:'l'}}
 else if(u.endsWith('/cards'))json=[{id:'ch',type:'chapter',title:'Tide'},{id:'s',parent_id:'ch',title:'Test scene',type:'scene'},{id:'h',title:'Bellwater pilots',type:'group'}]
 else if(u.endsWith('/prose')){
 if(req.method()==='PUT')prose=req.postDataJSON().text
 json={text:prose,rev:1}
 }else if(u.endsWith('/messages'))json=history
 else if(u.endsWith('/theatre-actions')&&req.postDataJSON().action!=='suggest'){
 const t=req.postDataJSON().text
 reply=req.postDataJSON().action==='theatre_plan'?JSON.stringify({title:'The hidden stair',purpose:'Find the key',viewpoint:'Petra',beats:['Turn back','Lift a tile']}):req.postDataJSON().action==='theatre_draft'?'## Draft\nOpening.\n\nClosing.':t.includes('Audition')?'[{"title":"Mystery","text":"Middle."},{"title":"Reversal","text":"Turn."}]':t.includes('Interpret only')?'[1]':'Practice\n→ Follow Petra\n→ Stay ashore'
 history.push({role:'user',text:t},{role:'assistant',text:reply})
 json={turnId:'id'}
 }else if(u.endsWith('/stream'))return r.fulfill({contentType:'text/event-stream',body:'event: text\ndata: '+JSON.stringify(reply)+'\n\nevent: done\ndata: {}\n\n'})
 else if(u.endsWith('/suggestions'))json=[]
 else if(u.endsWith('/theatre-actions'))json={suggestions:[{id:'x',action:'update_card',target_card_id:'h',payload:{field:'body',mode:'append',text:'A custom'},what:'Update Mars',why:'Practice'}]}
 else if(u.endsWith('/accept'))applied++
 return r.fulfill({json})
})
await p.goto(base+'/n/fixture/theatre?scene=s')
const click=name=>p.getByRole('button',{name,exact:true}).first().click()
try{
await click('Rewrite full scene')
await p.getByText(/Opening/).first().waitFor()
await click('Edit draft')
await p.getByLabel('Working draft').fill('Reviewed.')
await click('Brainstorm')
const send=async t=>{await p.getByLabel('Brainstorm',{exact:true}).fill(t);await click('Send →')}
await send('Just brainstorm in two sentences')
await p.getByRole('button',{name:'Show suggestions'}).waitFor()
await p.getByRole("button",{name:"Send →"}).waitFor()
if(await p.getByText("Suggest cards",{exact:true}).count()||await p.getByText("Suggest links",{exact:true}).count())throw Error("filing visible")
await send('Later')
await p.getByText(/Set aside/).waitFor()
await p.reload()
await p.locator('article').getByText('Reviewed.',{exact:true}).first().waitFor().catch(async()=>{await p.getByText('Reviewed.',{exact:true}).first().waitFor()})
console.log('PASS quiet mode, deferral, draft detour reload')
await click('Review before saving')
if(prose!=='One.\n\nTwo.')throw Error('changed early')
await click('Confirm and save full scene')
await p.getByText('Scene saved.').waitFor()
if(prose!=='Reviewed.')throw Error('failed save')
await click('Undo prose save')
await p.getByText('One.').waitFor()
await click('Brainstorm')
await click('Show suggestions')
await send('Revise this')
await p.getByText(/Which part should/).waitFor()
await send('Keep exploring')
await p.getByText('Practice',{exact:true}).and(p.locator(':not(label)')).last().waitFor()
await click('Link cards')
await p.getByLabel('Relationship',{exact:true}).fill('present')
await p.locator('.linker select').last().selectOption('h')
await click('Create link')
await p.getByText('Test scene → present → Bellwater pilots').waitFor()
if(applied)throw Error('Unexpected approval')
await click('Resume scene')
await p.locator('.para').first().click()
await p.getByText(/Audition three takes/).first().click()
await p.getByText('Combine takes').click()
const inputs=p.getByPlaceholder('What should survive from this take?')
await inputs.first().fill('opening')
await inputs.last().fill('gesture')
await click('Preview combined take')
await p.getByLabel('Insert here').waitFor()
await p.reload()
await p.getByLabel('Insert here').waitFor()
if(prose!=='One.\n\nTwo.')throw Error('Preview changed manuscript')
console.log('PASS combined take and insert recovery')
prose='*One* more.\n\nTwo.'
// The page saves its place as it closes, so clear that from elsewhere.
await p.goto(base+'/settings')
await p.evaluate(()=>localStorage.clear())
await p.goto(base+'/n/fixture/theatre?scene=s')
await p.locator('.para em').getByText('One',{exact:true}).waitFor()
if((await p.locator('.para').first().innerText()).includes('*'))throw Error('Raw italic markers')
await click('Plan a scene after this')
await p.getByLabel('Title',{exact:true}).waitFor()
if(await p.getByLabel('Title',{exact:true}).inputValue()!=='The hidden stair'||await p.getByLabel('Beat 2').inputValue()!=='Lift a tile')throw Error('Plan not shown')
if(prose!=='*One* more.\n\nTwo.')throw Error('Formatting changed manuscript')
console.log('PASS italics and scene plan')
console.log('Pass: review, explicit save, undo, chat link')
}catch(e){console.log((await p.locator('body').innerText()).slice(0,550));throw e}
}finally{await b.close()}
