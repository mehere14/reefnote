import {z} from 'zod';
import db from '../db';
import {CoreError,getNovel,versionSnapshot} from '../core';
import {checkpointSchema} from './theatre-draft';
import {recall} from './theatre-recall';

const id=z.string().min(1).max(200);
const base=z.object({branch:z.literal('main')}).strict();
const search=base.extend({action:z.enum(['cards','chats','versions']),query:z.string().trim().min(1).max(200)});
const actionSchema=z.union([search,base.extend({action:z.literal('recall'),query:z.string().trim().min(1).max(3000)}),base.extend({action:z.literal('relationships'),card:id}),
 base.extend({action:z.enum(['theatre_plan','theatre_draft','theatre_revise','theatre_dialogue','chapter_draft','ask','card_chat','brainstorm','check']),
  scope:id,text:z.string().min(1),recall:z.string().trim().min(1).max(3000).optional(),contextCardIds:z.array(id).max(20).default([]),includeCardContext:z.boolean().default(true),
  resume:checkpointSchema.optional(),completedIds:z.array(id).optional()}),
 base.extend({action:z.literal('suggest'),draft:z.string().trim().min(1).max(200000).optional(),commitment:z.string().trim().min(1).max(3000).optional(),scope:id,instruction:z.string().max(10000),linksOnly:z.boolean()})]);

export function searchBook(novel:string,action:z.infer<typeof search>['action'],query:string){
 const term=query.toLowerCase();
 const results=[];
 let inspected=0;
 const sql={
  cards:"SELECT c.id,c.title,c.id card,c.updated_at stamp,c.aliases||' '||c.fields||' '||c.body||' '||coalesce(p.text,'') content FROM cards c LEFT JOIN scene_prose p ON p.scene_id=c.id WHERE c.novel_id=? ORDER BY stamp DESC",
  chats:"SELECT m.id,m.scope card,m.created_at stamp,m.text content,m.role,m.turn_id,h.archived_at,coalesce(h.card_name,m.scope) title FROM messages m LEFT JOIN chats h ON m.chat_id=h.id AND m.novel_id=h.novel_id WHERE m.novel_id=? ORDER BY stamp DESC",
  versions:"SELECT v.id,v.card_id card,v.created_at stamp,v.note title FROM versions v JOIN cards c ON v.card_id=c.id WHERE c.novel_id=? ORDER BY stamp DESC"
 };
 for(const row of db.prepare(sql[action]).iterate(novel) as Iterable<any>){
  if(++inspected>(action==='versions'?250:5000)||results.length===12)return {results,truncated:true};
  const {content,...meta}=row;
  const text=row.title+' '+(action==='versions'?JSON.stringify(versionSnapshot(row.id)):content);
  const index=text.toLowerCase().indexOf(term);
  if(index>=0)results.push({...meta,excerpt:text.slice(Math.max(0,index-90),index+query.length+200)});
 }
 return {results,truncated:false};
}

export function relationships(novel:string,card:string){
 return db.prepare(`SELECT a.title source,b.title target,l.from_id,l.to_id,l.label
 FROM links l JOIN cards a ON a.id=l.from_id AND a.novel_id=l.novel_id
 JOIN cards b ON b.id=l.to_id AND b.novel_id=l.novel_id WHERE l.novel_id=? AND (a.id=? OR b.id=?)`).all(novel,card,card);
}

// Only dispatch provisional operations. Confirmation routes are never reachable here.
export function theatreAction(novel:string,input:unknown,url:URL,dispatch:(e:{url:URL;request:Request})=>Promise<Response|null>){
 getNovel(novel);
 const op=actionSchema.parse(input);
 const local=(key:string)=>db.prepare('SELECT type FROM cards WHERE novel_id=? AND id=?').get(novel,key) as {type:string}|undefined;
 if(op.action==='recall'){
  const {evidence,omitted}=recall(novel,op.query,6000);
  return Response.json({results:evidence,truncated:omitted>0});
 }
 if('query' in op)return Response.json(searchBook(novel,op.action,op.query));
 if('card' in op){
  if(!local(op.card))throw new CoreError(404,'Unknown subject');
  return Response.json({links:relationships(novel,op.card)});
 }
 const subject=local(op.scope);
 if(op.scope!=='world'&&!subject)throw new CoreError(404,'Unknown subject');
 if('contextCardIds' in op){
  if(op.contextCardIds.some(key=>!local(key))||op.resume&&op.resume.scene!==op.scope)throw new CoreError(400,'Invalid sources');
  if(op.action.startsWith('theatre_')&&subject?.type!=='scene'||op.action==='chapter_draft'&&subject?.type!=='chapter')throw new CoreError(400,'Wrong target');
  if(op.completedIds?.some(key=>!db.prepare('SELECT 1 FROM suggestions WHERE novel_id=? AND scope=? AND id=?').get(novel,op.scope,key)))throw new CoreError(400,'Invalid draft sources');
 }
 const target=new URL('/api/novels/'+novel+'/'+(op.action==='suggest'?'suggestions/generate':'turns'),url);
 const payload=op.action==='suggest'?op:{...op,flow:op.action};
 return dispatch({url:target,request:new Request(target,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload)})});
}
