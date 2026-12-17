import {beforeEach,expect,it} from 'vitest';
import {bodySections,getSection,setSection} from '../src/lib/markdown-sections';
process.env.NOVEL_STUDIO_DB=':memory:';
const db=(await import('../src/lib/server/db')).default;
const {GET,POST,PUT,PATCH,DELETE}=await import('../src/routes/api/[...path]/+server');
const {assemble}=await import('../src/lib/server/ai/context');
const {styleForScope,formatStyle}=await import('../src/lib/server/style/resolve');

async function call(method:'GET'|'POST'|'PUT'|'PATCH'|'DELETE',path:string,body?:unknown){
 const url=new URL('http://localhost/api/'+path);
 const request=new Request(url,{method,body:body===undefined?undefined:JSON.stringify(body)});
 const response=await ({GET,POST,PUT,PATCH,DELETE}[method] as any)({request,url,params:{path:url.pathname.slice(5)}});
 return {status:response.status,body:await response.json()};
}
const novel=async()=> (await call('POST','novels',{title:'Profile fixture'})).body.novel.id;
const card=async(id:string,type:string,title:string,body='',parentId?:string)=>(await call('POST','novels/'+id+'/cards',{type,title,body,parentId})).body.card;
const link=(fromId:string,toId:string,label='member of')=>call('POST','links',{fromId,toId,label});
const read=async(id:string)=>(await call('GET','cards/'+id)).body.card;
const profile=async(id:string)=>(await call('GET','cards/'+id+'/profile')).body;

beforeEach(()=>db.prepare('DELETE FROM novels').run());

it('edits one heading occurrence and preserves fenced examples and Voice subsections',()=>{
 const body='Intro\r\n\r\n## Food\r\n\r\nTea\r\n\r\n## Diet\r\n\r\nSoup\r\n\r\n## Voice\r\n\r\n### Dialogue\r\n\r\n````\r\n```\r\n## Fake\r\n````\r\nHello';
 expect(bodySections(body).map(s=>s.key)).toEqual(['food','food','voice']);
 const edited=setSection(body,'food','Bread','append',2);
 expect(getSection(edited,'food')).toBe('Tea');
 expect(getSection(edited,'food',2)).toBe('Soup\n\nBread');
 expect(edited.slice(edited.indexOf('## Voice'))).toBe(body.slice(body.indexOf('## Voice')));
 expect(setSection('', 'beliefs','Faith')).toContain('## Beliefs');
});

it('validates membership and resolves direct groups before ancestors, with live updates and versioned stances',async()=>{
 const id=await novel();
 const kira=await card(id,'character','Kira','Intro');
 const house=await card(id,'group','House Oduya','## Beliefs\n\nHonor the temple.\n\n## Food\n\nRice.\n\n## Fear\n\nThe sea.');
 const clan=await card(id,'group','Ninth Clan','## Taboos\n\nNever whistle.\n\n## Food\n\nFish.');
 const fleet=await card(id,'group','Free Fleet','## Diet\n\nBread.');
 expect((await link(kira.id,house.id)).status).toBe(201);
 expect((await link(house.id,clan.id)).status).toBe(201);
 expect((await link(clan.id,house.id)).status).toBe(409);
 expect((await link(house.id,kira.id)).status).toBe(400);
 expect((await link(kira.id,fleet.id)).status).toBe(201);
 expect(()=>db.prepare("INSERT INTO links VALUES('cycle',?,?,?,'member of',0)").run(id,clan.id,house.id)).toThrow('member of itself');
 let resolved=await profile(kira.id);
 expect(resolved.groups.map((g:any)=>g.title)).toEqual(['House Oduya','Free Fleet','Ninth Clan']);
 expect(resolved.groups[2].via).toEqual([kira.id,house.id,clan.id]);
 expect(resolved.facets.map((f:any)=>f.key)).toEqual(['beliefs','food','taboos']);
 expect(resolved.facets[1].conflict).toBe(true);
 const order=await call('PUT','cards/'+kira.id+'/groups',{order:[fleet.id,house.id],baseRev:(await read(kira.id)).rev});
 expect(order.body.profile.facets.find((f:any)=>f.key==='food').inherited[0].groupId).toBe(fleet.id);
 const stance=await call('PUT','cards/'+kira.id+'/stance',{facet:'beliefs',groupId:house.id,stance:'breaks',why:'The temple failed her.',baseRev:order.body.card.rev});
 expect(stance.body.profile.facets.find((f:any)=>f.key==='beliefs').stances[house.id]).toBe('breaks');
 expect((await profile(house.id)).members[0].breaks).toBe(1);
 await call('POST','versions/'+stance.body.version.id+'/restore',{});
 expect((await profile(kira.id)).facets.find((f:any)=>f.key==='beliefs').stances[house.id]).toBe('follows');
 const before=(await read(kira.id)).rev;
 await call('PATCH','cards/'+house.id,{body:'## Food\n\nBeans.',baseRev:(await read(house.id)).rev});
 resolved=await profile(kira.id);
 expect(resolved.facets.find((f:any)=>f.key==='food').inherited.find((l:any)=>l.groupId===house.id).text).toBe('Beans.');
 expect((await read(kira.id)).rev).toBe(before);
 await call('DELETE','cards/'+house.id);
 expect((await profile(kira.id)).groups.map((g:any)=>g.id)).toEqual([fleet.id]);
});

it('reconciles conflict flags and resolves dialogue only for the relevant character',async()=>{
 const id=await novel();
 const a=await card(id,'character','Kira');
 const b=await card(id,'character','Mira');
 const house=await card(id,'group','House','## Food\n\nRice.\n\n## Voice\n\n### Dialogue\n\nSay tide-turn.\n\n### Interior\n\nNever use this in dialogue.');
 const fleet=await card(id,'group','Fleet','## Food\n\nBread.');
 await link(a.id,house.id);await link(a.id,fleet.id);await link(b.id,house.id);
 const check=()=>call('POST','novels/'+id+'/checks/run',{});
 expect((await check()).body.some((s:any)=>s.what.includes('groups differ'))).toBe(true);
 await call('PUT','cards/'+a.id+'/stance',{facet:'food',groupId:fleet.id,stance:'breaks',why:'Dislikes bread',baseRev:(await read(a.id)).rev});
 await call('PUT','cards/'+a.id+'/stance',{facet:'voice',groupId:house.id,stance:'breaks',why:'Left the House',baseRev:(await read(a.id)).rev});
 await check();
 expect(db.prepare("SELECT status FROM suggestions WHERE json_extract(payload,'$.group_check')='conflict:food'").pluck().get()).toBe('superseded');
 const chapter=await card(id,'chapter','Chapter');
 const scene=await card(id,'scene','Scene','Scene plan',chapter.id);
 await link(scene.id,a.id,'POV');await link(scene.id,b.id,'present');
 const formatted=formatStyle(styleForScope(id,scene.id));
 expect(formatted).toContain('[Kira · House]\nKira deliberately does not talk like House: Left the House');
 expect(formatted).toContain('[Mira · House]\nSay tide-turn.');
 expect(formatted).not.toContain('Never use this');
 const context=assemble(id,scene.id,'draft','Draft',{provider:'ollama',modelWrite:'test',modelStruct:'test'});
 expect(context.manifest.filter(m=>m.card_id===house.id&&m.form==='groups_of')).toHaveLength(1);
 expect(context.text).toContain('Breaks from: Voice (House)');
});

it('caps ancestry, dedupes direct memberships, and matches custom headings by normalized text',async()=>{
 const id=await novel();
 const member=await card(id,'character','Kira','## SIGNALS & signs\n\nOwn signal.');
 const groups:{id:string}[]=[];
 for(let i=0;i<8;i++)groups.push(await card(id,'group','Group '+i,i===0?'## Signals and signs\n\nShared signal.':'## Taboos\n\nRule '+i));
 for(let i=0;i<groups.length-1;i++)await link(groups[i].id,groups[i+1].id);
 await link(member.id,groups[0].id);
 const first=await profile(member.id);
 expect(first.groups.map((g:any)=>g.depth)).toEqual([1,2,3,4,5,6]);
 expect(first.facets.find((f:any)=>f.key==='signals signs')).toMatchObject({own:'Own signal.',stances:{[groups[0].id]:'adds'}});
 await link(member.id,groups[2].id);
 const second=await profile(member.id);
 expect(second.groups.filter((g:any)=>g.id===groups[2].id)).toHaveLength(1);
 expect(second.groups[1].via).toEqual([member.id,groups[2].id]);
});
