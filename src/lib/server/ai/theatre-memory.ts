import {z} from 'zod';
import {ulid} from 'ulid';
import db from '../db';
import {CoreError,getNovel} from '../core';
import {expandTurnContext} from './turn-context';

// What the author imagined, chose or set aside. Nothing here changes a card or the manuscript.
db.exec(`CREATE TABLE IF NOT EXISTS theatre_memory(
 id TEXT PRIMARY KEY, novel_id TEXT NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
 branch TEXT NOT NULL CHECK(branch='main'), rev INTEGER NOT NULL, status TEXT NOT NULL,
 suggestion_id TEXT, replaces TEXT, state TEXT NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL);
 CREATE INDEX IF NOT EXISTS theatre_memory_novel ON theatre_memory(novel_id,updated DESC);
 CREATE UNIQUE INDEX IF NOT EXISTS theatre_memory_suggestion ON theatre_memory(suggestion_id)`);

const text=z.string().trim().min(1).max(3000),optional=z.string().trim().max(3000).default('');
const status=z.enum(['open','imagined','chosen','rejected']);
const main=z.object({branch:z.literal('main')}).strict();
const change=main.extend({id:text,rev:z.number().int()});
const command=z.discriminatedUnion('action',[
 main.extend({action:z.literal('record'),status,statement:text,rationale:optional,section:optional,appliesTo:optional,
  dependencies:z.array(text).max(20).default([]),message:text.optional(),replaces:text.optional()}),
 change.extend({action:z.literal('status'),status,reason:optional}),
 change.extend({action:z.literal('written'),scene:text,quote:text.min(8)})
]);
type State={statement:string;rationale:string;section:string;appliesTo:string;dependencies:string[];
 source?:{message?:string;turn?:string;chat?:string;role?:string;title:string;stamp:number};
 references:{id:string;form:string}[];evidence:{scene:string;quote:string}[];
 history:{status:string;at:number;reason:string}[]};
type Row={id:string;novel_id:string;rev:number;status:string;replaces:string|null;state:string;created:number;updated:number};

function find(novel:string,id:string){
 const row=db.prepare("SELECT * FROM theatre_memory WHERE novel_id=? AND branch='main' AND id=?").get(novel,id) as Row|undefined;
 if(!row)throw new CoreError(404,'Decision not found in this novel.');
 return row;
}
function sourceOf(novel:string,key:'id'|'turn_id',id:string){
 const row=db.prepare(`SELECT m.id,m.turn_id,m.role,m.created_at,m.chat_id,coalesce(h.card_name,m.scope) title
  FROM messages m LEFT JOIN chats h ON h.id=m.chat_id WHERE m.novel_id=? AND m.${key}=? ORDER BY m.role='user' DESC LIMIT 1`).get(novel,id) as any;
 if(!row)return;
 return {message:row.id,turn:row.turn_id??undefined,chat:row.chat_id??undefined,role:row.role,title:row.title,stamp:row.created_at};
}
function referencesOf(turn?:string){
 const row=turn&&db.prepare('SELECT novel_id,context_manifest,card_set FROM turns WHERE id=?').get(turn) as any;
 if(!row)return [];
 row.context_manifest=JSON.parse(row.context_manifest||'[]');
 expandTurnContext(row);
 return row.context_manifest.filter((m:any)=>m.card_id&&m.form!=='omitted').slice(0,40).map((m:any)=>({id:m.card_id,form:m.form}));
}
const isWritten=(evidence:State['evidence'])=>evidence.some(({scene,quote})=>
 (db.prepare('SELECT text FROM scene_prose WHERE scene_id=?').pluck().get(scene) as string|undefined)?.includes(quote));
function view(row:Row){
 const state:State=JSON.parse(row.state);
 const chat=state.source?.chat&&db.prepare('SELECT archived_at FROM chats WHERE id=?').get(state.source.chat) as {archived_at:number|null}|undefined;
 // Prose can change after a decision was written. Check the quote every time.
 return {id:row.id,rev:row.rev,status:row.status,replaces:row.replaces,created:row.created,updated:row.updated,...state,
  archived:!!(chat&&chat.archived_at!=null),written:isWritten(state.evidence)};
}
const insert=db.prepare("INSERT INTO theatre_memory VALUES(?,?,'main',1,?,?,?,?,?,?)");
function setStatus(row:Row,next:string,reason:string){
 const state:State=JSON.parse(row.state),now=Date.now();
 state.history.push({status:next,at:now,reason});
 if(!db.prepare('UPDATE theatre_memory SET status=?,state=?,updated=?,rev=rev+1 WHERE id=? AND rev=?').run(next,JSON.stringify(state),now,row.id,row.rev).changes)
  throw new CoreError(409,'This decision changed. Reload it.');
}

/** Record a confirmed card change as a chosen decision. Repeating it after a restore reuses the same entry. */
export function rememberApproval(novel:string,suggestion:{id:string;what:string;why:string;turn_id:string|null},detail:string,target:string){
 const prior=db.prepare('SELECT * FROM theatre_memory WHERE novel_id=? AND suggestion_id=?').get(novel,suggestion.id) as Row|undefined;
 if(prior)return setStatus(prior,'chosen','Approved again');
 const now=Date.now(),source=suggestion.turn_id?sourceOf(novel,'turn_id',suggestion.turn_id):undefined;
 const state:State={statement:(suggestion.what+(detail?' · '+detail:'')).slice(0,3000),rationale:suggestion.why||'',section:'',appliesTo:'',dependencies:[target],
  source,references:referencesOf(source?.turn),evidence:[],history:[{status:'chosen',at:now,reason:'Approved'}]};
 insert.run(ulid(),novel,'chosen',suggestion.id,null,JSON.stringify(state),now,now);
}
export function reopenApproval(novel:string,suggestion:string){
 const row=db.prepare("SELECT * FROM theatre_memory WHERE novel_id=? AND suggestion_id=? AND status='chosen'").get(novel,suggestion) as Row|undefined;
 if(row)setStatus(row,'open','The card change was undone');
}
export function listMemory(novel:string){
 getNovel(novel);
 return (db.prepare("SELECT * FROM theatre_memory WHERE novel_id=? AND branch='main' ORDER BY updated DESC,id DESC").all(novel) as Row[]).map(view);
}
export function memory(novel:string,input?:unknown){
 getNovel(novel);
 if(input===undefined)return Response.json({decisions:listMemory(novel)});
 const op=command.parse(input);
 const id=db.transaction(()=>{
  if(op.action==='record'){
   const source=op.message?sourceOf(novel,'id',op.message):undefined;
   if(op.message&&!source)throw new CoreError(404,'Source message not found in this novel.');
   for(const key of op.dependencies)if(!db.prepare('SELECT 1 FROM cards WHERE novel_id=? AND id=? UNION ALL SELECT 1 FROM theatre_memory WHERE novel_id=? AND id=?').get(novel,key,novel,key))
    throw new CoreError(404,'A dependency is not part of this novel.');
   if(op.replaces){
    const old=find(novel,op.replaces);
    if(old.status==='superseded')throw new CoreError(409,'A newer decision already replaced this one.');
    setStatus(old,'superseded','Replaced by · '+op.statement.slice(0,300));
   }
   const now=Date.now(),id=ulid();
   const state:State={statement:op.statement,rationale:op.rationale,section:op.section,appliesTo:op.appliesTo,dependencies:op.dependencies,
    source,references:referencesOf(source?.turn),evidence:[],history:[{status:op.status,at:now,reason:op.rationale}]};
   insert.run(id,novel,op.status,null,op.replaces??null,JSON.stringify(state),now,now);
   return id;
  }
  const row=find(novel,op.id);
  if(row.rev!==op.rev)throw new CoreError(409,'This decision changed. Reload it.');
  if(op.action==='status'){
   if(row.status==='superseded')throw new CoreError(409,'A newer decision replaced this one. Change the newer decision.');
   setStatus(row,op.status,op.reason);
  }else{
   if(!db.prepare("SELECT 1 FROM cards WHERE novel_id=? AND id=? AND type='scene'").get(novel,op.scene)||!isWritten([op]))
    throw new CoreError(400,'That passage is not in the saved scene.');
   const state:State=JSON.parse(row.state);
   state.evidence.push({scene:op.scene,quote:op.quote});
   db.prepare('UPDATE theatre_memory SET state=?,updated=?,rev=rev+1 WHERE id=?').run(JSON.stringify(state),Date.now(),row.id);
  }
  return row.id;
 })();
 return Response.json({decision:view(find(novel,id)),decisions:listMemory(novel)});
}
