import {createHash} from 'node:crypto';
import {deflateRawSync,inflateRawSync} from 'node:zlib';
import db from '../db';

// Keep card references separate from style revisions so each can be reused independently.
function store(novel:string,entries:unknown[]){
 if(!entries.length)return null;
 const json=JSON.stringify(entries);
 const digest=createHash('sha256').update(json).digest('hex');
 const prior=db.prepare('SELECT id FROM context_sets WHERE novel_id=? AND digest=?').get(novel,digest) as {id:number}|undefined;
 if(prior)return prior.id;
 return db.prepare('INSERT INTO context_sets(novel_id,digest,data) VALUES(?,?,?)').run(novel,digest,deflateRawSync(json)).lastInsertRowid;
}

export const saveTurnContext=db.transaction((id:string,manifest:any[],styles:unknown[])=>{
 const {novel_id}=db.prepare('SELECT novel_id FROM turns WHERE id=?').get(id) as {novel_id:string};
 // Allowlist the fields we persist. Never store the prompt, prose or card bodies here.
 const cards=manifest.filter(m=>m.card_id&&!m.request&&!m.historyWarning)
  // Recalled sources are not cards, so their label must be stored with them.
  .map(({card_id,form,tokens,reason,type,title})=>({card_id,form,tokens,reason,...(card_id.includes(':')?{type,title}:{})}));
 const warning=manifest.find(m=>m.historyWarning)?.historyWarning;
 db.prepare('UPDATE turns SET card_set=?,style_set=?,context_manifest=? WHERE id=?')
  .run(store(novel_id,cards),store(novel_id,styles),JSON.stringify(warning?[{historyWarning:warning}]:[]),id);
});

export function expandTurnContext(turn:any){
 const read=(id:number)=>{
  const row=db.prepare('SELECT data FROM context_sets WHERE novel_id=? AND id=?').get(turn.novel_id,id) as {data:Buffer};
  return JSON.parse(inflateRawSync(row.data).toString());
 };
 // Old turns already contain inline arrays, including any historical request snapshot.
 if(turn.card_set)turn.context_manifest.push(...read(turn.card_set));
 if(turn.style_set)turn.style_context=read(turn.style_set);
 delete turn.card_set;
 delete turn.style_set;
}
