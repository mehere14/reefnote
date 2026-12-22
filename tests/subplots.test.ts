import {engineersBetrayal} from './fixtures/engineers-betrayal';
import {beforeEach,expect,it,vi} from 'vitest';
process.env.NOVEL_STUDIO_DB=':memory:';
const db=(await import('../src/lib/server/db')).default;
const c=await import('../src/lib/server/core');
const s=await import('../src/lib/server/subplots/service');
const r=await import('../src/lib/server/subplots/review');
const g=await import('../src/lib/server/subplots/generation');
const idx=await import('../src/lib/server/subplots/indexing');
const {migrateSubplots}=await import('../src/lib/server/db/subplot-schema');
const {handleSubplots}=await import('../src/lib/server/subplots/api');
let responses:any[]=[];
beforeEach(()=>{db.prepare('DELETE FROM novels').run();db.prepare('DELETE FROM settings').run();db.prepare('INSERT INTO novels(id,title,created_at,updated_at) VALUES(?,?,?,?)').run('n','The Engineer’s Betrayal',1,1);responses=[];db.prepare('INSERT INTO settings(key,value) VALUES(?,?)').run('ai',JSON.stringify({provider:'test',modelWrite:'write',modelStruct:'struct'}));g.setSubplotProvider(()=>({structured:async(o:any)=>o.schema.parse(responses.shift()),stream:async function*(){},listModels:async()=>[],test:async()=>({ok:true,msg:''})}));});
function fixture(){let p=s.createSubplot('n',{title:engineersBetrayal.title,premise:engineersBetrayal.premise});p=s.approve('subplot',p.id,p.rev);const tps=engineersBetrayal.turningPoints.map(text=>{const tp=s.addTP(p.id,{text});s.approve('turning_point',tp.id,tp.rev);return tp;});const t=tps[2];const j=c.createCard('n',{type:'character',title:'Joss',body:'Friendly, talkative.'}),m=c.createCard('n',{type:'character',title:'Mira',body:'Chief engineer and saboteur.'}),bay=c.createCard('n',{type:'setting',title:'Engine bay'}),logs=c.createCard('n',{type:'object',title:'Power logs'}),secret=c.createCard('n',{type:'secret',title:'Mira is the saboteur'});const es=['Joss notices strange power logs','Mira blames a faulty sensor','Joss keeps a copy of the logs'].map((purpose,i)=>{let e=s.addElement(p.id,{title:'3'+String.fromCharCode(97+i),turning_point_id:t.id});e=s.saveSpec(e.scene_id,{baseVersion:e.version,purpose,target_length:[1500,1200,800][i],cards:[j,m,bay,logs,secret].map(card=>({card_id:card.id,role:'on_stage',...(card.type==='secret'?{secret_action:'hinted'}:{})}))});e=s.approve('element',e.scene_id,e.version);c.saveProse(e.scene_id,{text:`Joss smiled at Mira in the Engine bay.\n\nThe Power logs glowed.\n\nUnchanged ending ${i}.`,baseRev:1});db.prepare('UPDATE elements SET summary=? WHERE scene_id=?').run(`Summary for ${i}`,e.scene_id);return s.getElement(e.scene_id);});return {p,t,j,m,bay,logs,secret,es};}
function setFor(e:any,before:string,after:string,start=0){const id=r.reserveSet(e.novel_id,'Joss: cold, suspicious','manual','',[e.scene_id]);r.addReplacements(id,e.scene_id,[{start,end:start+before.length,before,after,ai_note:'Changes Joss’s action.'}],e.prose.text,e.prose.rev);db.prepare("UPDATE change_sets SET run_status='done' WHERE id=?").run(id);return id;}
it('keeps chapterless elements in the shared scene store and supports premise-only development',()=>{let p=s.createSubplot('n',{title:'No turning points',premise:'A promise is broken.'});expect(()=>s.addElement(p.id,{title:'A'})).toThrow('Approve');p=s.approve('subplot',p.id,p.rev);const e=s.addElement(p.id,{title:'A'});expect(c.getCard(e.scene_id).parent_id).toBeNull();expect(e.turning_point_id).toBeNull();expect(db.prepare('SELECT scene_id FROM scene_prose WHERE scene_id=?').get(e.scene_id)).toBeTruthy();});
it('migrates idempotently without changing existing chapters, prose, or revisions',()=>{const ch=c.createCard('n',{type:'chapter',title:'Chapter'}),scene=c.createCard('n',{type:'scene',title:'Scene',parentId:ch.id});c.saveProse(scene.id,{text:'Original prose.',baseRev:1});const before=c.cardDetail(scene.id);migrateSubplots(db);migrateSubplots(db);expect(c.cardDetail(scene.id)).toEqual(before);});
it('copies plots explicitly and preserves original cards',()=>{const plot=c.createCard('n',{type:'plot',title:'Thread',body:'Original plot.'});const p=s.createSubplot('n',{plot_id:plot.id});expect(p.premise).toBe(plot.body);expect(c.getCard(plot.id)).toEqual(plot);});
it('enforces spec approval and logs every actual assembled generation request',async()=>{const {es}=fixture();const e=es[1];s.saveSpec(e.scene_id,{baseVersion:e.version,purpose:'Changed',cards:[]});await expect(g.generate('prose',e.scene_id,{})).rejects.toThrow('Approve');const current=s.getElement(e.scene_id);s.approve('element',e.scene_id,current.version);responses.push({text:'A new scene.'});const proposal=await g.generate('prose',e.scene_id,{});expect(s.getElement(e.scene_id).prose.text).toBe(e.prose.text);const log=db.prepare("SELECT * FROM subplot_requests WHERE kind='prose'").get() as any;expect(JSON.parse(log.context).model).toBe('write');g.acceptProposal(proposal.id,{});expect(s.getElement(e.scene_id).prose.text).toBe('A new scene.');});
it('includes every plot scene with full prose and plans in story order',()=>{const {es,j,m,bay,logs,secret}=fixture();const pack=g.proseContext(es[1].scene_id);expect(pack.plot_scenes.map(x=>x.id)).toEqual(es.map(e=>e.scene_id));expect(pack.plot_scenes.map(x=>x.relation)).toEqual(['before','target','after']);for(const [index,scene] of pack.plot_scenes.entries()){expect(scene.prose).toBe(es[index].prose.text);expect(scene.purpose).toBe(es[index].purpose);}expect(pack.previous?.summary).toBe('Summary for 0');expect(pack.next?.purpose).toBe(es[2].purpose);for(const card of [j,m,bay,logs,secret])expect(pack.cards).toContain(card.title);});
it('allows on-stage card context overflow and records it',()=>{const {es,j}=fixture();c.updateCard(j.id,{baseRev:j.rev,body:'word '.repeat(1100)});const pack=g.proseContext(es[0].scene_id);expect(pack.card_budget_overflow).toContain('exceed');expect(pack.cards).toContain('word '.repeat(100));});
it('indexes Unicode with UTF-16 offsets, dedupes aliases, and refreshes after manual edits',()=>{const {es}=fixture();const rao=c.createCard('n',{type:'character',title:'Captain Rao',aliases:['Rao'],body:'Captain'});const text='🚀 Rao meets Joss.';c.saveProse(es[0].scene_id,{text,baseRev:es[0].prose.rev});const mention=db.prepare('SELECT * FROM mentions WHERE element_id=? AND card_id=?').get(es[0].scene_id,rao.id) as any;expect(mention.start_offset).toBe(3);expect(text.slice(mention.start_offset,mention.end_offset)).toBe('Rao');expect(s.getElement(es[0].scene_id).mention_rev).toBe(3);c.saveProse(es[0].scene_id,{text:'Nobody is here.',baseRev:3});expect(db.prepare('SELECT * FROM mentions WHERE element_id=?').all(es[0].scene_id)).toHaveLength(0);});
it('shows planned-but-missing cards and on-stage impacts without changing prose',async()=>{const {es,j,secret}=fixture();const rows=s.impact(j.id);expect(rows).toHaveLength(3);expect(rows.every(r=>r.role==='on_stage')).toBe(true);const response=await handleSubplots({params:{path:`elements/${es[0].scene_id}/mentions`},request:new Request('http://localhost'),url:new URL('http://localhost')});const result=await response!.json();expect(result.missing.some((x:any)=>x.card_id===secret.id)).toBe(true);c.updateCard(j.id,{body:'Cold, suspicious.',baseRev:j.rev});expect(s.getElement(es[0].scene_id).prose.text).toBe(es[0].prose.text);});
it('approves prose, creates an editable summary and extraction proposal, and resolves Rao to an alias',async()=>{const {es}=fixture();const rao=c.createCard('n',{type:'character',title:'Captain Rao',aliases:['Rao'],body:'Captain'});let e=es[0];c.saveProse(e.scene_id,{text:'Rao meets Joss.',baseRev:e.prose.rev});e=s.getElement(e.scene_id);responses.push({text:'Rao meets Joss.'},{entities:[{name:'Rao',type:'character',body:'Meets Joss.',aliases:[]}],mentions:[{name:'Rao',start:0,end:3,kind:'action'}]});await g.approveProse(e.scene_id,e.version);const x=db.prepare('SELECT * FROM extractions WHERE element_id=?').get(e.scene_id) as any;expect(JSON.parse(x.payload).entities[0].card_id).toBe(rao.id);expect(c.getCard(rao.id).body).toBe('Captain');g.acceptExtraction(x.id,{items:[{index:0,action:'accept'}]});expect(c.getCard(rao.id).body).toContain('Meets Joss.');expect(s.getElement(e.scene_id).summary).toBe('Rao meets Joss.');});
it('rejects stale extraction and bad AI offsets',async()=>{const {es}=fixture();responses.push({entities:[],mentions:[{name:'Joss',start:1,end:3}]});await expect(g.extract(es[0].scene_id)).rejects.toThrow('offsets');responses.push({entities:[],mentions:[]});await g.extract(es[0].scene_id);const x=db.prepare('SELECT id FROM extractions').get() as any;c.saveProse(es[0].scene_id,{text:'Changed.',baseRev:es[0].prose.rev});expect(()=>g.acceptExtraction(x.id,{items:[]})).toThrow('Prose changed');});
it('merges aliases and repoints spec associations and mentions',()=>{const {j,es}=fixture();const other=c.createCard('n',{type:'character',title:'Joss Vale',aliases:['Vale'],body:'A crewmate.'});const merged=s.mergeCards(j.id,other.id);expect(merged.aliases).toContain('Joss');expect(s.getElement(es[0].scene_id).cards.some((x:any)=>x.card_id===other.id)).toBe(true);expect(db.prepare('SELECT card_id FROM mentions WHERE card_id=?').all(j.id)).toHaveLength(0);expect(()=>c.getCard(j.id)).toThrow('not found');});
it('accepts hunks without changing untouched paragraphs and rolls back exactly',()=>{const {es}=fixture();const e=es[0],before=e.prose.text.split('\n\n')[0],after='Joss watched Mira with cold suspicion in the Engine bay.';const id=setFor(e,before,after);const v=e.version;r.resolveHunks(id,{action:'accept'});expect(s.getElement(e.scene_id).prose.text).toBe(after+e.prose.text.slice(before.length));expect(s.getElement(e.scene_id).version).toBe(v+1);r.rollback(id);expect(s.getElement(e.scene_id).prose.text).toBe(e.prose.text);expect(r.getSet(id).status).toBe('rolled_back');});
it('preserves manual edits outside a proposed passage and rejects conflicting applications atomically',()=>{const {es}=fixture();const e=es[0],before=e.prose.text.split('\n\n')[0];const id=setFor(e,before,'Joss frowned.');c.saveProse(e.scene_id,{text:e.prose.text+'\n\nManual ending.',baseRev:e.prose.rev});r.resolveHunks(id,{action:'accept'});expect(s.getElement(e.scene_id).prose.text).toContain('Manual ending.');const e2=es[1],id2=setFor(e2,e2.prose.text.split('\n\n')[0],'Joss frowned.');c.saveProse(e2.scene_id,{text:'Manual replacement.',baseRev:e2.prose.rev});expect(()=>r.resolveHunks(id2,{action:'accept'})).toThrow('Passage changed');expect(s.getElement(e2.scene_id).prose.text).toBe('Manual replacement.');expect(r.setDetail(id2).hunks[0].status).toBe('pending');});
it('supports partial acceptance and blocks overlapping change sets while pending',()=>{const {es}=fixture();const e=es[0],parts=e.prose.text.split('\n\n');const id=r.reserveSet('n','Two changes','manual','',[e.scene_id]);r.addReplacements(id,e.scene_id,[{start:0,end:parts[0].length,before:parts[0],after:'Joss frowned.',ai_note:''},{start:e.prose.text.indexOf(parts[1]),end:e.prose.text.indexOf(parts[1])+parts[1].length,before:parts[1],after:'The logs dimmed.',ai_note:''}],e.prose.text,e.prose.rev);db.prepare("UPDATE change_sets SET run_status='done' WHERE id=?").run(id);expect(()=>r.reserveSet('n','Conflict','manual','',[e.scene_id])).toThrow('existing');const hs=r.setDetail(id).hunks;r.resolveHunks(id,{action:'accept',hunkIds:[hs[0].id]});expect(r.getSet(id).status).toBe('partially_accepted');r.resolveHunks(id,{action:'reject',hunkIds:[hs[1].id]});expect(r.getSet(id).status).toBe('partially_accepted');expect(s.getElement(e.scene_id).prose.text).toContain(parts[1]);});
it('stops rollback atomically when an accepted passage has changed',()=>{const {es}=fixture();const e=es[0],id=setFor(e,e.prose.text.split('\n\n')[0],'Joss frowned.');r.resolveHunks(id,{action:'accept'});let current=s.getElement(e.scene_id);c.saveProse(e.scene_id,{text:current.prose.text.replace('Joss frowned.','Joss laughed.'),baseRev:current.prose.rev});expect(()=>r.rollback(id)).toThrow('Passage changed');expect(r.getSet(id).status).toBe('accepted');expect(s.getElement(e.scene_id).prose.text).toContain('Joss laughed.');});
it('marks upstream changes for review, keeps content, and lets Still fine clear the badge',()=>{const {t,es}=fixture();s.editTP(t.id,{text:'Joss catches Mira.',baseRev:s.getTP(t.id).rev});for(const e of es){const current=s.getElement(e.scene_id);expect(current.status).toBe('needs_review');expect(current.prose.text).toBe(e.prose.text);}s.approve('turning_point',t.id,s.getTP(t.id).rev);s.approve('element',es[0].scene_id,s.getElement(es[0].scene_id).version);expect(s.getElement(es[0].scene_id).status).toBe('approved');expect(db.prepare('SELECT * FROM change_sets').all()).toHaveLength(0);});
it('preserves elements on turning-point deletion and flags reorder neighbours',()=>{const {p,t,es}=fixture();s.reorder(p.id,'elements',[es[2].scene_id,es[0].scene_id,es[1].scene_id],s.getSubplot(p.id).rev);expect(s.getElement(es[0].scene_id).status).toBe('needs_review');s.deleteTP(t.id,s.getTP(t.id).rev);for(const e of es){expect(s.getElement(e.scene_id).turning_point_id).toBeNull();expect(s.getElement(e.scene_id).prose.text).toBe(e.prose.text);}});
it('ripple checks only summaries and flags a downstream early reveal without editing prose',async()=>{const {es}=fixture();responses.push({flags:[{element_id:es[1].scene_id,reason:'Secret revealed before its intended turning point.'}]});await g.ripple([es[0].scene_id]);expect(s.getElement(es[1].scene_id).review_reason).toContain('Secret revealed');expect(s.getElement(es[1].scene_id).prose.text).toBe(es[1].prose.text);const log=db.prepare("SELECT context FROM subplot_requests WHERE kind='ripple'").get() as any;expect(log.context).not.toContain('Unchanged ending');});
it('marks interrupted generation explicitly and retains completed hunks on restart',()=>{const {es}=fixture();const id=setFor(es[0],es[0].prose.text.split('\n\n')[0],'Joss frowned.');db.prepare("UPDATE change_sets SET run_status='running' WHERE id=?").run(id);migrateSubplots(db);expect(r.getSet(id).run_status).toBe('interrupted');expect(r.setDetail(id).hunks).toHaveLength(1);});
it('validates ownership and restricts secret actions',()=>{const {es}=fixture();db.prepare('INSERT INTO novels(id,title,created_at,updated_at) VALUES(?,?,?,?)').run('other','Other',1,1);const outsider=c.createCard('other',{type:'character',title:'Outside'});expect(()=>s.saveSpec(es[0].scene_id,{baseVersion:es[0].version,purpose:'Test',cards:[{card_id:outsider.id,role:'on_stage'}]})).toThrow('Invalid spec');expect(()=>s.saveSpec(es[0].scene_id,{baseVersion:es[0].version,purpose:'Test',cards:[{card_id:es[0].cards[0].card_id,role:'on_stage',secret_action:'revealed'}]})).toThrow('Secret actions');});
it('rolls back paragraph deletion exactly',()=>{const {es}=fixture();const e=es[0],before=e.prose.text.split('\n\n')[0];const id=setFor(e,before,'');r.resolveHunks(id,{action:'accept'});r.rollback(id);expect(s.getElement(e.scene_id).prose.text).toBe(e.prose.text);});
it('recomputes summary previews from accepted and remaining prose after partial review',async()=>{const {es}=fixture();const e=es[0],parts=e.prose.text.split('\n\n');const id=setFor(e,parts[0],'Joss frowned.');r.addSummaryHunk(id,e.scene_id,'Joss is suspicious.');const h=r.setDetail(id).hunks.find((h:any)=>h.field==='prose')!;r.resolveHunks(id,{action:'accept',hunkIds:[h.id]});responses.push({text:'Joss watches the logs.'});await g.summarize(e.scene_id);responses.push({text:'Joss watches the logs.'});await g.refreshPreviews(id,[e.scene_id]);const sum=r.setDetail(id).hunks.find((h:any)=>h.field==='summary')!;expect(sum.before).toBe('Joss watches the logs.');expect(sum.after).toBe('Joss watches the logs.');r.resolveHunks(id,{action:'accept',hunkIds:[sum.id]});expect(s.getElement(e.scene_id).summary).toBe('Joss watches the logs.');});
it('generates one card-edit rewrite per element, preserves completed work on provider failure, and retries explicitly',async()=>{const {es,j}=fixture();c.updateCard(j.id,{body:'Cold, suspicious.',baseRev:j.rev});responses.push({replacements:[{start:0,end:es[0].prose.text.split('\n\n')[0].length,before:es[0].prose.text.split('\n\n')[0],after:'Joss watched coldly.',ai_note:'Changes Joss’s expression.'}]},{text:'Joss is suspicious.'});const set=g.startRewrite('n',{cause_type:'card_edit',cause_ref:j.id,title:'Joss: cold, suspicious',element_ids:[es[0].scene_id,es[1].scene_id]});const {vi}=await import('vitest');await vi.waitFor(()=>expect(r.getSet(set.id).run_status).toBe('error'));expect(r.setDetail(set.id).hunks.filter((h:any)=>h.field==='prose')).toHaveLength(1);expect(s.getElement(es[0].scene_id).prose.text).toBe(es[0].prose.text);responses.push({replacements:[]});g.retryRewrite(set.id);await vi.waitFor(()=>expect(r.getSet(set.id).run_status).toBe('done'));expect(r.setDetail(set.id).hunks.filter((h:any)=>h.field==='prose')).toHaveLength(1);const requests=db.prepare("SELECT context FROM subplot_requests WHERE kind='rewrite' ORDER BY created_at,id").all() as any[];expect(JSON.parse(JSON.parse(requests[0].context).prompt).card_change.before.body).toBe('Friendly, talkative.');expect(JSON.parse(JSON.parse(requests[0].context).prompt).card_change.after.body).toBe('Cold, suspicious.');});
it('cancels a running rewrite and retains completed element hunks',async()=>{const {es}=fixture();const {vi}=await import('vitest');let count=0;g.setSubplotProvider(()=>({structured:async(o:any)=>{if(o.prompt.includes('"task":"summarize"'))return o.schema.parse({text:'Joss frowned.'});count++;if(count===1)return o.schema.parse({replacements:[{start:0,end:es[0].prose.text.split('\n\n')[0].length,before:es[0].prose.text.split('\n\n')[0],after:'Joss frowned.',ai_note:''}]});return new Promise((_,reject)=>o.signal.addEventListener('abort',()=>reject(new Error('Aborted'))));},stream:async function*(){},listModels:async()=>[],test:async()=>({ok:true,msg:''})}));const set=g.startRewrite('n',{cause_type:'turning_point_edit',cause_ref:es[0].turning_point_id,element_ids:[es[0].scene_id,es[1].scene_id],title:'Turning point rewrite'});await vi.waitFor(()=>expect(count).toBe(2));g.controllers.get(set.id)!.abort();await vi.waitFor(()=>expect(r.getSet(set.id).run_status).toBe('cancelled'));expect(r.setDetail(set.id).hunks.filter((h:any)=>h.field==='prose')).toHaveLength(1);expect(s.getElement(es[0].scene_id).prose.text).toBe(es[0].prose.text);});
it('adds subplot tables to an actual legacy database without altering its scene or prose',async()=>{const Database=(await import('better-sqlite3')).default;const {readFileSync}=await import('node:fs');const legacy=new Database(':memory:');try{legacy.exec(readFileSync('src/lib/server/db/schema.sql','utf8'));legacy.prepare('INSERT INTO novels(id,title,created_at,updated_at) VALUES(?,?,?,?)').run('legacy','Original',1,1);legacy.prepare("INSERT INTO cards(id,novel_id,type,title,created_at,updated_at) VALUES('chapter','legacy','chapter','Opening',1,1)").run();legacy.prepare("INSERT INTO cards(id,novel_id,type,title,parent_id,created_at,updated_at) VALUES('scene','legacy','scene','Arrival','chapter',1,1)").run();legacy.prepare("INSERT INTO scene_prose(scene_id,text,word_count,rev,updated_at) VALUES('scene','Unchanged text.',2,5,1)").run();migrateSubplots(legacy);migrateSubplots(legacy);expect(legacy.prepare('SELECT parent_id FROM cards WHERE id=?').get('scene')).toEqual({parent_id:'chapter'});expect(legacy.prepare('SELECT text,rev FROM scene_prose WHERE scene_id=?').get('scene')).toEqual({text:'Unchanged text.',rev:5});expect(legacy.prepare("SELECT name FROM sqlite_master WHERE name='subplots'").get()).toBeTruthy();}finally{legacy.close();}});
it('restores scene spec metadata through existing version history',()=>{const {es}=fixture();const e=es[0];s.saveSpec(e.scene_id,{baseVersion:e.version,purpose:'A different purpose',cards:[]});const v=db.prepare("SELECT id FROM versions WHERE card_id=? AND note='Edited element spec' ORDER BY created_at DESC,id DESC LIMIT 1").get(e.scene_id) as any;c.restoreVersion(v.id);expect(s.getElement(e.scene_id).purpose).toBe(e.purpose);expect(s.getElement(e.scene_id).cards).toHaveLength(e.cards.length);expect(s.getElement(e.scene_id).status).toBe('needs_review');});
it('preserves long and single-paragraph prose without truncation and scopes scenes to the plot',()=>{const {es}=fixture();const prose='A single paragraph of established continuity. '.repeat(5000);c.saveProse(es[0].scene_id,{text:prose,baseRev:es[0].prose.rev});let other=s.createSubplot('n',{title:'Other plot',premise:'Elsewhere.'});other=s.approve('subplot',other.id,other.rev);const outsider=s.addElement(other.id,{title:'Unrelated scene'});const pack=g.proseContext(es[1].scene_id);expect(pack.plot_scenes[0].prose).toBe(prose);expect(pack.plot_scenes.some(x=>x.id===outsider.scene_id)).toBe(false);});
it('keeps new elements in turning-point story order and moves them with their turning point',()=>{const {p,t,es}=fixture();const all=s.outline(p.id).turning_points;const later=all.find((tp:any)=>tp.position>t.position);const last=s.addElement(p.id,{title:'Later',turning_point_id:later.id});const middle=s.addElement(p.id,{title:'Another TP3 element',turning_point_id:t.id});const ordered=s.elements(p.id);expect(ordered.findIndex(e=>e.scene_id===middle.scene_id)).toBeLessThan(ordered.findIndex(e=>e.scene_id===last.scene_id));const ids=all.map((tp:any)=>tp.id);const a=ids.indexOf(t.id),b=ids.indexOf(later.id);[ids[a],ids[b]]=[ids[b],ids[a]];s.reorder(p.id,'turning_points',ids,s.getSubplot(p.id).rev);const moved=s.elements(p.id);expect(moved[0].scene_id).toBe(last.scene_id);expect(moved.filter(e=>e.turning_point_id===t.id).map(e=>e.scene_id)).toEqual([...es.map(e=>e.scene_id),middle.scene_id]);});

it('explains empty turning-point rewrite requests without creating a change set',()=>{const {t}=fixture();expect(()=>g.startRewrite('n',{cause_type:'turning_point_edit',cause_ref:t.id,element_ids:[]})).toThrow('Add scenes under this turning point');expect(db.prepare('SELECT id FROM change_sets').all()).toHaveLength(0);});

it('streams and revises a scene draft without storing the request',async()=>{
 const {es,p}=fixture(),e=es[1];const ai=await import('../src/lib/server/ai/api');const calls:any[]=[];
 ai.setProviderFactory(()=>({stream:async function*(input:any){calls.push(input);yield calls.length===1?'The first draft.':'The revised draft.';},structured:async()=>{throw new Error('Draft chat must not auto-structure');},listModels:async()=>[],test:async()=>({ok:true,msg:''})}));
 const request=(path:string,method='GET',body?:any)=>ai.handleAI({url:new URL('http://localhost/api/'+path),request:new Request('http://localhost/api/'+path,{method,...(body?{body:JSON.stringify(body)}:{})})});
 const response=await request(`novels/n/turns`,'POST',{scope:e.scene_id,flow:'scene_draft',text:'Draft the scene.'});expect(response?.status).toBe(201);const {turnId}=await response!.json();const events=await(await request(`turns/${turnId}/stream`))!.text();expect(events).toContain('event: text');expect(events).toContain('The first draft.');expect(events).not.toContain('Exact AI request');expect(events).not.toContain('event: suggestions');
 const turn=await(await request(`turns/${turnId}`))!.json();expect(turn.context_manifest.some((x:any)=>x.request)).toBe(false);
 expect(turn.context_manifest.some((x:any)=>x.card_id===e.scene_id)).toBe(true);
 const prompt=JSON.parse(calls[0].messages[0].content);
 expect(prompt.context.element.id).toBe(e.scene_id);expect(prompt.context.plot_scenes.map((scene:any)=>scene.prose)).toEqual(es.map(scene=>scene.prose.text));expect(prompt.target_prose).toBeUndefined();expect(s.getElement(e.scene_id).prose.text).toBe(e.prose.text);
 const next=await(await request('novels/n/turns','POST',{scope:e.scene_id,flow:'card_chat',text:'Make the ending quieter.'}))!.json();await(await request(`turns/${next.turnId}/stream`))!.text();expect(calls[1].messages[0].content).toContain('The first draft.');expect(calls[1].messages[0].content).toContain('Make the ending quieter.');
 const message=db.prepare("SELECT id FROM messages WHERE turn_id=? AND role='assistant'").get(next.turnId) as any;const draft=g.draftFromMessage(e.scene_id,message.id);expect(s.getElement(e.scene_id).prose.text).toBe(e.prose.text);g.acceptProposal(draft.id,{payload:{text:'The finalized draft.'}});expect(s.getElement(e.scene_id).prose.text).toBe('The finalized draft.');
 await expect(request('novels/n/turns','POST',{scope:p.id,flow:'scene_draft'})).resolves.toMatchObject({status:404});
});
it('rejects draft cards for another scene and refuses to overwrite prose edited after preparation',()=>{
 const {es}=fixture(),e=es[0];const mid='scene-draft-message';db.prepare('INSERT INTO messages(id,novel_id,scope,role,text,created_at) VALUES(?,?,?,?,?,?)').run(mid,'n',e.scene_id,'assistant','A proposed draft.',Date.now());expect(()=>g.draftFromMessage(es[1].scene_id,mid)).toThrow('Choose a scene response');const draft=g.draftFromMessage(e.scene_id,mid);c.saveProse(e.scene_id,{text:'New manual edits.',baseRev:e.prose.rev});expect(()=>g.acceptProposal(draft.id,{payload:{text:'Overwrite',prose_rev:e.prose.rev+1}})).toThrow();expect(s.getElement(e.scene_id).prose.text).toBe('New manual edits.');
});

it('backfills missing summaries and refreshes them after prose saves',async()=>{
 vi.useFakeTimers();
 try{
  const {es}=fixture(),id=es[0].scene_id;
  db.prepare("UPDATE elements SET summary='' WHERE scene_id=?").run(id);
  responses.push({text:'Joss finds the logs.'});
  idx.backfillSceneSummaries();
  await vi.advanceTimersByTimeAsync(2100);
  expect(s.getElement(id).summary).toBe('Joss finds the logs.');
  const e=s.getElement(id);
  c.saveProse(id,{text:'Joss hides the logs.',baseRev:e.prose.rev});
  responses.push({text:'Joss hides the logs.'});
  await vi.advanceTimersByTimeAsync(2100);
  expect(s.getElement(id).summary).toBe('Joss hides the logs.');
 }finally{vi.useRealTimers();}
});

it('restores every plot content field and keeps a restorable pre-restore version',()=>{
 let p=s.createSubplot('n',{title:'Original',premise:'Old premise',theme:'Old theme',start_state:'Old start',end_state:'Old end'});
 const original=s.listPlotVersions('subplots',p.id)[0] as any;
 p=s.editSubplot(p.id,{title:'Changed',premise:'New premise',theme:'New theme',start_state:'New start',end_state:'New end',baseRev:p.rev});
 const changedRev=p.rev;
 p=s.restorePlotVersion('subplots',p.id,original.id,p.rev);
 expect(p).toMatchObject({title:'Original',premise:'Old premise',theme:'Old theme',start_state:'Old start',end_state:'Old end'});
 expect(p.rev).toBeGreaterThan(changedRev);
 const backup=s.listPlotVersions('subplots',p.id)[0] as any;
 expect(backup).toMatchObject({note:'Before restoring version',source:'restore'});
 p=s.restorePlotVersion('subplots',p.id,backup.id,p.rev);
 expect(p).toMatchObject({title:'Changed',premise:'New premise',theme:'New theme',start_state:'New start',end_state:'New end'});
 const source=db.prepare('SELECT card_id FROM plot_sources WHERE plot_id=?').get(p.id) as any;
 expect(c.getCard(source.card_id)).toMatchObject({title:'Changed',body:'New premise'});
});
it('restores turning point text, flags dependent scenes and rejects stale or unrelated restores',()=>{
 const {p,t,es}=fixture();
 const original=s.listPlotVersions('turning-points',t.id)[0] as any;
 let tp=s.editTP(t.id,{text:'A different discovery',baseRev:s.getTP(t.id).rev});
 tp=s.approve('turning_point',t.id,tp.rev);
 expect(()=>s.restorePlotVersion('turning-points',t.id,original.id,tp.rev-1)).toThrow('changed');
 const other=s.addTP(p.id,{text:'Unrelated'});
 expect(()=>s.restorePlotVersion('turning-points',other.id,original.id,other.rev)).toThrow('Version not found');
 tp=s.restorePlotVersion('turning-points',t.id,original.id,tp.rev);
 expect(tp.text).toBe(t.text);expect(tp.status).toBe('draft');
 expect(s.getElement(es[0].scene_id).status).toBe('needs_review');
 expect(s.getElement(es[0].scene_id).prose.text).toBe(es[0].prose.text);
 const backup=s.listPlotVersions('turning-points',t.id)[0] as any;
 expect(s.restorePlotVersion('turning-points',t.id,backup.id,tp.rev).text).toBe('A different discovery');
});
it('baselines existing plots and turning points once without rewriting content',()=>{
 const {p,t}=fixture();db.prepare('DELETE FROM plot_versions').run();
 const before=s.outline(p.id);migrateSubplots(db);migrateSubplots(db);
 expect(s.outline(p.id)).toEqual(before);
 expect(s.listPlotVersions('subplots',p.id)).toHaveLength(1);
 expect(s.listPlotVersions('turning-points',t.id)).toHaveLength(1);
 expect(s.listPlotVersions('turning-points',t.id)[0]).toMatchObject({note:'History enabled'});
});
it('exposes plot and turning point history through scoped APIs',async()=>{
 const {p,t}=fixture();
 const event=(path:string,method='GET',body?:any)=>({params:{path},request:new Request('http://localhost/api/'+path,{method,...body?{body:JSON.stringify(body)}:{}})});
 const response=await handleSubplots(event(`subplots/${p.id}/versions`));
 expect(response!.status).toBe(200);const versions=await response!.json();
 const edited=s.editSubplot(p.id,{theme:'Changed theme',baseRev:s.getSubplot(p.id).rev});
 const restored=await handleSubplots(event(`subplots/${p.id}/versions`,'POST',{versionId:versions[0].id,baseRev:edited.rev}));
 expect((await restored!.json()).theme).toBe(p.theme);
 const tpResponse=await handleSubplots(event(`turning-points/${t.id}/versions`));
 expect((await tpResponse!.json()).length).toBeGreaterThan(0);
});

 it('plot chat includes complete saved prose in plot order and excludes other plots',async()=>{
 const {p,es}=fixture();
 const prose='Twelve syndicates held the charter. '+ 'Full passage. '.repeat(18000)+'Only eleven syndicates attended.';
 c.saveProse(es[0].scene_id,{text:prose,baseRev:es[0].prose.rev});
 let other=s.createSubplot('n',{title:'Other plot',premise:'Elsewhere.'});other=s.approve('subplot',other.id,other.rev);
 const outsider=s.addElement(other.id,{title:'Unrelated scene'});c.saveProse(outsider.scene_id,{text:'Private unrelated passage.',baseRev:1});
 const {assemble}=await import('../src/lib/server/ai/context');
 const config={provider:'openai' as const,modelWrite:'mock',modelStruct:'mock'};
 for(const flow of ['card_chat','ask','check']){
 const context=assemble('n',p.id,flow,'How many syndicates?',config);
 const pack=JSON.parse(context.text);
 expect(pack.scenes.map((scene:any)=>scene.scene_id)).toEqual(es.map(e=>e.scene_id));
 expect(pack.scenes[0].prose).toBe(prose);
 expect(pack.scenes[1].prose).toBe(es[1].prose.text);
 expect(context.text).not.toContain('Private unrelated passage.');
 expect(context.manifest.filter(item=>item.form==='plot scene plan and full prose')).toHaveLength(3);
 }
 const disabled=assemble('n',p.id,'card_chat','Hello',config,1,false);
 expect(disabled.text).not.toContain('Twelve syndicates');
 });
it('shares full deduplicated plot references with precise local sources and preserves independent links',async()=>{
 const {p,t,j,es}=fixture();
 s.setReferenceLink('subplots',p.id,{card_id:j.id});s.setReferenceLink('turning-points',t.id,{card_id:j.id});
 const broad=c.createCard('n',{type:'rule',title:'Gravity',body:'Full plot-wide fact',fields:{constraint:'Always applies'}});
 s.setReferenceLink('subplots',p.id,{card_id:broad.id});
 const pool=s.plotCardPool(p.id);expect(pool.filter(x=>x.id===j.id)).toHaveLength(1);expect(pool.find(x=>x.id===j.id).sources).toHaveLength(5);
 const scene=g.proseContext(es[0].scene_id);expect(scene.cards).toContain('Full plot-wide fact');expect(scene.cards).toContain('Always applies');expect(scene.turning_point_linked_cards).toContainEqual({id:j.id,title:j.title});expect(scene.scene_linked_cards).toContainEqual({id:j.id,title:j.title});
 const {assemble}=await import('../src/lib/server/ai/context');const config:any={modelWrite:'test',budget:60000};
 for(const scope of [p.id,t.id,es[0].scene_id]){const pack=assemble('n',scope,'card_chat','Help',config);expect(pack.text).toContain('Full plot-wide fact');expect(pack.manifest.some(x=>x.card_id===broad.id)).toBe(true);}
 const tp=JSON.parse(assemble('n',t.id,'card_chat','Help',config).text);expect(tp.current_turning_point.id).toBe(t.id);expect(tp.turning_point_linked_cards).toContainEqual({id:j.id,title:j.title});
 s.setReferenceLink('subplots',p.id,{card_id:j.id},true);expect(s.plotCardPool(p.id).find(x=>x.id===j.id).sources).toHaveLength(4);
 s.deleteTP(t.id,s.getTP(t.id).rev);expect(s.plotCardPool(p.id).find(x=>x.id===j.id).sources.every((x:any)=>x.kind==='scene')).toBe(true);
 db.prepare('INSERT INTO novels(id,title,created_at,updated_at) VALUES(?,?,?,?)').run('other','Other',1,1);const foreign=c.createCard('other',{type:'character',title:'Foreign'});expect(()=>s.setReferenceLink('subplots',p.id,{card_id:foreign.id})).toThrow('in this novel');
});
it('preserves plot and turning point links when merging reference cards',()=>{const {p,t,j,m}=fixture();s.setReferenceLink('subplots',p.id,{card_id:j.id});s.setReferenceLink('turning-points',t.id,{card_id:j.id});s.mergeCards(j.id,m.id);const merged=s.plotCardPool(p.id).find(x=>x.id===m.id);expect(merged.sources.some((x:any)=>x.kind==='plot')).toBe(true);expect(merged.sources.some((x:any)=>x.kind==='turning_point')).toBe(true);});

it('keeps plot and scene conversations past ten messages within the Neon budget',async()=>{
 const {p,es}=fixture();
 const {assemble}=await import('../src/lib/server/ai/context');
 const config={provider:'google',modelWrite:'gemini-4-neon',modelStruct:'mock'};
 for(const scope of [p.id,es[0].scene_id]){
  const insert=db.prepare("INSERT INTO messages(id,novel_id,scope,role,text,created_at) VALUES(?,'n',?,?,?,?)");
  const chat='chat-'+scope;
  db.prepare("INSERT INTO chats(id,novel_id,scope,created_at,card_type,card_name) VALUES(?,'n',?,1,'scene','Test')").run(chat,scope);
  for(let i=0;i<25;i++)insert.run(scope+i,scope,i%2?'assistant':'user','Message '+i,i);
  db.prepare("UPDATE messages SET chat_id=? WHERE scope=?").run(chat,scope);
  const pack=assemble('n',scope,'card_chat','Message 24',config);
  expect(pack.historyCount).toBe(24);
  expect(JSON.parse(pack.text).conversation[0].text).toBe('Message 0');
  expect(pack.budget).toBe(900000);
 }
});
