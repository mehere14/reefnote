import {deskAction,deskState} from '$lib/server/desk/api';
import {boardAction,boardState} from '$lib/server/desk/board';
import {scenePlots} from '$lib/server/desk/plots';
import {stackAction,stackState} from '$lib/server/desk/stack';
import {nightAction,nightState} from '$lib/server/desk/night';
import {setupAction,setupState} from '$lib/server/desk/setup';
import {planAction,planState} from '$lib/server/desk/planner';
import {memory} from '$lib/server/ai/theatre-memory';
import {outline,createPlannedScene} from '$lib/server/ai/theatre-outline';
import {trace} from '$lib/server/ai/theatre-trace';
import {alternates} from '$lib/server/ai/theatre-alternate';
import {compare} from '$lib/server/ai/theatre-compare';
import {cardOverlap} from '$lib/server/ai/theatre-overlap';
import {pass} from '$lib/server/ai/theatre-pass';
import {research} from '$lib/server/ai/theatre-research';
import {theatreBatch} from '$lib/server/ai/theatre-batch';
import {confirmChanges,retarget} from '$lib/server/ai/theatre-approval';
import {objective} from '$lib/server/ai/theatre-objectives';
import {theatreAction} from '$lib/server/ai/theatre-actions';
import {placement} from '$lib/theatre-plan';
import {handleGroups} from '$lib/server/groups/api';
import {migratePlots} from '$lib/server/db/plot-migration';
import { handleSubplots } from '$lib/server/subplots/api';
import { handleLanes } from '$lib/server/lanes/api';
import type { RequestHandler } from './$types';
import db from '$lib/server/db';
import {useIfDone} from '$lib/server/usage';
import {handleStyle} from '$lib/server/style/api';
import { handleAI } from '$lib/server/ai/api';
import { CoreError, SECTIONS, getNovel, getCard, createCard, updateCard, saveProse, createLink, restoreVersion, moveCard, listCards, cardDetail, readChapter, splitScene, deleteCard, removeLink } from '$lib/server/core';
import { exportManuscript } from '$lib/server/manuscript';
import { ulid } from 'ulid';
import { ZodError } from 'zod';
const json=(body:any,status=200)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json'}});
const handler:RequestHandler=async(event)=>{try{const {request,url}=event;const parts=(event.params.path||'').split('/');const [kind,id,action]=parts;const method=request.method;const body=async()=>{try{const value=await request.json();if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Expected object');return value;}catch{throw new CoreError(400,'Invalid JSON request');}};
/** Theatre has many small tools. Each is counted by its place and what was asked of it. */
const theatre=async(work:(d:any)=>Response|Promise<Response>)=>{if(method!=='POST')return work(undefined);const d=await body();return useIfDone('theatre.'+action+(typeof d.action==='string'&&/^[a-z_-]{1,30}$/.test(d.action)?'_'+d.action:''),()=>work(d));};
const subplotResponse=await handleSubplots(event);if(subplotResponse)return subplotResponse;
const laneResponse=await handleLanes(event);if(laneResponse)return laneResponse;
const styleResponse=await handleStyle(event);if(styleResponse)return styleResponse;
const groupResponse=await handleGroups(request,url.pathname.slice(5).split('/'));if(groupResponse)return groupResponse;
if(kind==='novels'){
 if(id&&action==='board'&&method==='GET')return json(boardState(id));
 if(id&&action==='board'&&method==='POST')return json(boardAction(id,await body()));
 if(id&&action==='scene-plots'&&method==='GET')return json(scenePlots(id));
 if(id&&action==='stack'&&method==='GET')return json(stackState(id,{scene:url.searchParams.get('scene'),version:url.searchParams.get('version')}));
 if(id&&action==='stack'&&method==='POST')return json(stackAction(id,await body()));
 if(id&&action==='setup'&&method==='GET')return json(setupState(id,url.searchParams.get('scene')||''));
 if(id&&action==='setup'&&method==='POST')return json(setupAction(id,await body()));
 if(id&&action==='plan'&&method==='GET')return json(planState(id,url.searchParams.get('at'),url.searchParams.get('scene')));
 if(id&&action==='plan'&&method==='POST')return json(await planAction(id,await body(),{url,dispatch:handleAI,signal:request.signal}));
 if(id&&action==='night'&&method==='GET')return json(nightState(id));
 if(id&&action==='night'&&method==='POST')return json(nightAction(id,await body()));
 if(id&&action==='desk'&&method==='GET')return json(deskState(id,url.searchParams.get('scene')));
 if(id&&action==='desk'&&method==='POST')return await deskAction(id,await body(),url,handleAI,request.signal);
 if(id&&action==='memory'&&['GET','POST'].includes(method))return await theatre(d=>memory(id,d));
 if(id&&action==='plot-outline'&&['GET','POST'].includes(method))return await theatre(d=>outline(id,d));
 if(id&&action==='trace'&&['GET','POST'].includes(method))return await theatre(d=>trace(id,d));
 if(id&&action==='compare'&&['GET','POST'].includes(method))return await theatre(d=>compare(id,url.searchParams.get('scene'),d));
 if(id&&action==='card-overlap'&&method==='POST')return await theatre(d=>cardOverlap(id,d,request.signal));
 if(id&&action==='alternates'&&['GET','POST'].includes(method))return await theatre(d=>alternates(id,url.searchParams,d,request.signal));
 if(id&&action==='pass'&&['GET','POST'].includes(method))return await theatre(d=>pass(id,d));
 if(id&&action==='research'&&['GET','POST'].includes(method))return await theatre(d=>research(id,d));
 if(id&&action==='theatre-batch'&&method==='POST')return theatreBatch(id,await body());
 if(id&&action==='retarget'&&method==='POST')return retarget(id,await body());
 if(id&&action==='confirm-changes'&&method==='POST')return confirmChanges(id,await body());
 if(id&&action==='objective'&&['GET','POST'].includes(method))return await theatre(d=>objective(id,url.searchParams.get('scope')||'world',d));
 if(id&&action==='theatre-actions'&&method==='POST')return await theatreAction(id,await body(),url,handleAI)??json({error:'Unknown action'},400);
 if(!id&&method==='GET')return json(db.prepare('SELECT * FROM novels ORDER BY COALESCE(last_opened_at,updated_at) DESC').all());
 if(!id&&method==='POST'){const d=await body();if(d.title!==undefined&&typeof d.title!=='string')throw new CoreError(400,'title must be text');return json(db.transaction(()=>{const novel={id:ulid(),title:d.title||'Untitled novel',tagline:'a novel in progress',created_at:Date.now(),updated_at:Date.now(),last_opened_at:Date.now()};db.prepare('INSERT INTO novels(id,title,tagline,created_at,updated_at,last_opened_at) VALUES(@id,@title,@tagline,@created_at,@updated_at,@last_opened_at)').run(novel);const premiseCard=d.premise?createCard(novel.id,{type:'premise',title:'Premise',body:d.premise}):undefined;return{novel,premiseCard};})(),201);}
 if(id&&!action&&method==='GET')return json(getNovel(id));
 if(id&&!action&&method==='PATCH'){getNovel(id);const d=await body();for(const k of ['title','tagline'])if(d[k]!==undefined&&typeof d[k]!=='string')throw new CoreError(400,`${k} must be text`);for(const k of ['title','tagline'])if(d[k]!==undefined){db.prepare(`UPDATE novels SET ${k}=?,updated_at=? WHERE id=?`).run(d[k],Date.now(),id);}return json({novel:getNovel(id)});}
 if(id&&!action&&method==='DELETE'){getNovel(id);db.transaction(()=>{db.prepare('DELETE FROM fts WHERE novel_id=?').run(id);db.prepare('DELETE FROM novels WHERE id=?').run(id);})();return json({deleted:true});}
 if(action==='export'&&method==='GET')return await exportManuscript(id,url.searchParams.get('format'),url.searchParams.get('pageSize')??undefined);
 if(action==='open'&&method==='POST'){getNovel(id);db.prepare('UPDATE novels SET last_opened_at=? WHERE id=?').run(Date.now(),id);return json({novel:getNovel(id)});}
 if(action==='search'&&method==='GET'){
  getNovel(id);const query=(url.searchParams.get('q')||'').trim().toLowerCase();if(!query)return json([]);
  const prose=new Map((db.prepare('SELECT p.scene_id,p.text FROM scene_prose p JOIN cards c ON c.id=p.scene_id WHERE c.novel_id=?').all(id) as any[]).map(p=>[p.scene_id,p.text]));
  const textValues=(value:any):string[]=>typeof value==='string'?[value]:value&&typeof value==='object'?Object.values(value).flatMap(textValues):[];
  return json(listCards(id).flatMap(c=>{const text=[c.title,c.type,c.subtype,...textValues(c.aliases),c.body,...textValues(c.fields),prose.get(c.id)||''].join('\n');const at=text.toLowerCase().indexOf(query);return at<0?[]:[{id:c.id,title:c.title,type:c.type,subtype:c.subtype,snippet:(at>70?'…':'')+text.slice(Math.max(0,at-70),at+query.length+150)+(at+query.length+150<text.length?'…':'')}];}));
 }
 if(action==='rule-worlds'&&method==='GET')return json(db.prepare("SELECT id,title,type FROM cards WHERE novel_id=? AND type IN ('setting','group') ORDER BY title COLLATE NOCASE,id").all(id));
 if(action==='place-scene'&&method==='POST'){
  const {after,before,plan}=placement.parse(await body());
  return json(db.transaction(()=>{
   const left=getCard(after);
   if(left.novel_id!==id||left.type!=='scene'||!left.parent_id)throw new CoreError(400,'Choose a chapter scene.');
   const siblings=db.prepare("SELECT id FROM cards WHERE parent_id=? AND type='scene' ORDER BY position,id").all(left.parent_id) as {id:string}[];
   const next=siblings[siblings.findIndex(c=>c.id===after)+1]?.id??null;
   if(next!==before)throw new CoreError(409,'Scene order changed. Reload before placing a new scene.');
   return {card:createPlannedScene(id,left.parent_id,plan,after)};
  })(),201);
 }
 if(action==='cards'&&method==='GET')return json(listCards(id,url.searchParams.get('section')||undefined));
 if(action==='cards'&&method==='POST')return json({card:createCard(id,await body())},201);
 if(action==='overview'&&method==='GET'){getNovel(id);migratePlots(db,id);const cards=listCards(id);const pending:any[]=db.prepare("SELECT scope,target_card_id,action FROM suggestions WHERE novel_id=? AND status='pending'").all(id);const sectionOf=(cardId:string):string|undefined=>{let c=cards.find(c=>c.id===cardId);while(c?.parent_id)c=cards.find(a=>a.id===c.parent_id);return Object.keys(SECTIONS).find(k=>SECTIONS[k].includes(c?.type));};return json({sections:Object.entries(SECTIONS).map(([key,types])=>({key,count:cards.filter(c=>!c.parent_id&&types.includes(c.type)&&c.type!=='plot').length+(key==='plots'?(db.prepare('SELECT count(*) n FROM subplots WHERE novel_id=? AND NOT EXISTS(SELECT 1 FROM plot_aliases WHERE alias_id=subplots.id)').get(id) as any).n:0),pending:pending.filter(s=>s.scope===key||sectionOf(s.target_card_id||s.scope)===key).length})),flagsPending:pending.filter(s=>s.action==='flag_issue').length});}
}
if(kind==='cards'&&id){
 if(!action&&method==='GET')return json(cardDetail(id));
 if(!action&&method==='PATCH'){const d=await body();if(!Number.isInteger(d.baseRev))throw new CoreError(400,'baseRev is required');return json(updateCard(id,d));}
 if(!action&&method==='DELETE'){return json(deleteCard(id));}
 if(action==='split'&&method==='POST')return json(splitScene(id,await body()),201);
 if(action==='move'&&method==='POST')return json(moveCard(id,await body()));
 if(action==='prose'&&method==='GET'){const c=getCard(id);if(c.type!=='scene')throw new CoreError(400,'Only scenes have prose');const p:any=db.prepare('SELECT * FROM scene_prose WHERE scene_id=?').get(id);const offset=Number(url.searchParams.get('offset')||0),limit=Number(url.searchParams.get('limit')||200000);if(!Number.isInteger(offset)||offset<0||!Number.isInteger(limit)||limit<1)throw new CoreError(400,'Invalid prose page');return json({text:p.text.slice(offset,offset+limit),rev:p.rev,word_count:p.word_count,total:p.text.length,next:offset+limit<p.text.length?offset+limit:null});}
 if(action==='prose'&&['PUT','PATCH'].includes(method))return json(saveProse(id,await body()));
 if(action==='read'&&method==='GET'){const cursor=url.searchParams.get('cursor')||'0';return json(readChapter(id,cursor));}
 if(action==='links'&&method==='GET'){getCard(id);const rows:any[]=db.prepare('SELECT l.*, c.id other_id,c.title other_title,c.type other_type FROM links l JOIN cards c ON c.id=CASE WHEN l.from_id=? THEN l.to_id ELSE l.from_id END WHERE l.from_id=? OR l.to_id=? ORDER BY l.created_at,l.id').all(id,id,id);return json(rows.map(r=>({...r,other:{id:r.other_id,title:r.other_title,type:r.other_type},direction:r.from_id===id?'out':'in'})));}
 if(action==='versions'&&method==='GET'){getCard(id);return json(db.prepare('SELECT id,note,source,created_at FROM versions WHERE card_id=? ORDER BY created_at DESC,id DESC').all(id));}
}
if(kind==='links'&&!id&&method==='POST')return json({link:createLink(await body())},201);
if(kind==='links'&&id&&method==='DELETE')return json(removeLink(id));
if(kind==='versions'&&action==='restore'&&method==='POST')return json(restoreVersion(id));
const ai=await handleAI(event);return ai||json({error:'Endpoint not found'},404);
}catch(error){if(error instanceof Error&&error.message==='That would make the group a member of itself.')return json({error:error.message},409);if(error instanceof CoreError)return json({error:error.message,...error.details},error.status);if(error instanceof ZodError)return json({error:'Invalid request',issues:error.issues},400);console.error(error);return json({error:'The request could not be completed'},500);}};
export const GET=handler,POST=handler,PATCH=handler,PUT=handler,DELETE=handler;
