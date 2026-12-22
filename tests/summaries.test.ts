import {afterEach,beforeEach,expect,it,vi} from 'vitest';
const db=(await import('../src/lib/server/db')).default;
const core=await import('../src/lib/server/core');
const {saveConfig}=await import('../src/lib/server/ai/settings');
const {createProvider}=await import('../src/lib/server/ai/providers');
const {setProviderFactory}=await import('../src/lib/server/ai/api');
const {assemble}=await import('../src/lib/server/ai/context');
const {enqueue,registerJob}=await import('../src/lib/server/queue');
const original=globalThis.fetch;
const config={provider:'google',apiKey:'k',modelWrite:'gemini-4-neon',modelStruct:'gemini-flash-latest'};
const sse=(text:string,finishReason:string)=>new Response('data: '+JSON.stringify({candidates:[{content:{parts:[{text}]},finishReason}]})+'\n\n');
const digest=(id:string)=>db.prepare('SELECT digest,digest_rev,rev FROM cards WHERE id=?').get(id) as {digest:string;digest_rev:number;rev:number};
const settle=async(ms:number)=>{await vi.advanceTimersByTimeAsync(ms)};
beforeEach(()=>{
 vi.useFakeTimers({toFake:['setTimeout','clearTimeout']});
 db.prepare('DELETE FROM novels').run();
 db.prepare("INSERT INTO novels(id,title,created_at,updated_at) VALUES('n','Bell','1','1')").run();
 saveConfig(config);setProviderFactory(createProvider);
});
afterEach(()=>{vi.useRealTimers();globalThis.fetch=original});

it('gives a thinking Gemini model room to think on top of the reply',async()=>{
 const limits:Record<string,number>={};
 globalThis.fetch=async(url,init)=>{limits[/models\/([^:]+)/.exec(String(url))![1]]=JSON.parse(String(init!.body)).generationConfig.maxOutputTokens;return sse('Done.','STOP')};
 for(const model of ['gemini-flash-latest','gemini-2.5-flash','gemini-2.0-flash'])
  for await(const _ of createProvider(config).stream({model,system:'',messages:[{role:'user',content:'Hi'}],maxTokens:220,temperature:0})){}
 expect(limits['gemini-flash-latest']).toBeGreaterThanOrEqual(40000);
 expect(limits['gemini-flash-latest']-220+16000).toBeLessThanOrEqual(65536);
 expect(limits['gemini-2.5-flash']).toBeGreaterThanOrEqual(8000);
 // Older models do not think, and refuse a larger ceiling.
 expect(limits['gemini-2.0-flash']).toBe(220);
});

it('never saves a summary that was cut off',async()=>{
 globalThis.fetch=async()=>sse('**Who:** Petra. **What','MAX_TOKENS');
 const card=core.createCard('n',{type:'character',title:'Petra',body:'A clock mechanic.'});
 vi.spyOn(console,'error').mockImplementation(()=>{});
 await settle(40000);
 expect(digest(card.id).digest).toBe('');
 globalThis.fetch=async()=>sse('Petra repairs the harbour clock and trusts the official report','STOP');
 core.updateCard(card.id,{body:'A harbour clock mechanic.'});
 await settle(40000);
 expect(digest(card.id).digest).toBe('Petra repairs the harbour clock and trusts the official report.');
});

it('ignores a broken summary saved earlier, uses the card and replaces the summary',async()=>{
 globalThis.fetch=async()=>sse('Ivo piloted the Lark and saw it disappear before the inquiry.','STOP');
 const other=core.createCard('n',{type:'character',title:'Petra',body:'She waits.'}),card=core.createCard('n',{type:'rule',title:'Ferry law',body:'No ferry sails after the ninth bell.'});
 await settle(40000);
 for(const broken of ['**Who:** A former','clock/ferry). *','**Who:** Petra. ']){
  db.prepare('UPDATE cards SET digest=?,digest_rev=rev WHERE id=?').run(broken,card.id);
  const {text}=assemble('n',other.id,'brainstorm','What happens?',{...config,budget:60000});
  expect(text).toContain('No ferry sails after the ninth bell.');
  expect(text).not.toContain(broken.trim());
  await settle(40000);
  expect(digest(card.id).digest).toBe('Ivo piloted the Lark and saw it disappear before the inquiry.');
 }
});

it('keeps a short summary that is complete',async()=>{
 const {usable}=await import('../src/lib/server/ai/context/continuity');
 expect(usable('A storm was foretold.')).toBe('A storm was foretold.');
 expect(usable('*When*: Night through dawn,')).toBe('');
});

it('prepares a missing summary when a draft needs it',async()=>{
 globalThis.fetch=async()=>sse('Petra hears the bell of a ferry that sank years ago.','STOP');
 const chapters=['One','Two','Three'].map(title=>core.createCard('n',{type:'chapter',title}));
 const [early,,late]=chapters.map(ch=>core.createCard('n',{type:'scene',title:'Scene of '+ch.title,parentId:ch.id}));
 core.saveProse(early.id,{text:'The bell rang.',baseRev:1});
 await settle(100000);
 db.prepare("UPDATE cards SET digest='**Who:** Petra. **What',digest_rev=rev WHERE type IN ('chapter','scene')").run();
 const draft=()=>assemble('n',late.id,'draft','Draft',{...config,budget:60000}).text;
 expect(draft).toThrow('being prepared now');
 await settle(100000);
 expect(draft()).toContain('Petra hears the bell of a ferry that sank years ago.');
});

it('refreshes a chapter summary after one of its scenes changes',async()=>{
 let reply='The first version of these events is complete.';
 globalThis.fetch=async()=>sse(reply,'STOP');
 const chapter=core.createCard('n',{type:'chapter',title:'One'}),scene=core.createCard('n',{type:'scene',title:'Night',parentId:chapter.id,body:'She waits.'});
 await settle(80000);
 expect(digest(chapter.id).digest).toBe(reply);
 reply='The second version of these events is complete.';
 core.updateCard(scene.id,{body:'She leaves.'});
 await settle(80000);
 expect(digest(chapter.id).digest).toBe(reply);
});

it('says when the provider account has reached its spending limit',async()=>{
 const {providerError}=await import('../src/lib/server/ai/providers');
 expect(providerError(Error('429: Your project is temporarily rate-limited to prevent exceeding its monthly spending cap.'))).toContain('spending limit');
 expect(providerError(Error('429: Too many requests'))).toContain('Try again in a minute');
});

it('lets short work pass a long reading, one run per item at a time',async()=>{
 const log:string[]=[],release:Array<()=>void>=[];
 registerJob('slow',(name:string)=>new Promise<void>(done=>{log.push('start '+name);release.push(()=>{log.push('end '+name);done()})}));
 registerJob('quick',(name:string)=>{log.push(name)});
 enqueue('slow','slow:a','a',0);await settle(5);
 enqueue('slow','slow:a','a2',0);enqueue('quick','quick:1','quick',0);await settle(5);
 expect(log).toEqual(['start a','quick']);
 release[0]();await settle(5);
 expect(log).toEqual(['start a','quick','end a','start a2']);
 for(const name of ['b','c','d'])enqueue('slow','slow:'+name,name,0);
 await settle(5);
 // At most three at once.
 expect(log.filter(l=>l.startsWith('start'))).toHaveLength(4);
 while(release.length>1&&log.filter(l=>l.startsWith('end')).length<5){release.splice(1).forEach(f=>f());await settle(5)}
 expect(log).toContain('end d');
});
