import {z} from 'zod';
import db from '../db';
import {CoreError,getCard,getNovel} from '../core';
import type {Edit,SceneNow} from '../../desk';
import {assemble} from '../ai/context';
import {getConfig} from '../ai/settings';
import {useIfDone} from '../usage';
import {actOnEdits,byName,craft,editActions,namedCards} from './edits';
import {tableAt,type Kit} from './table';

/** Setting a scene up before it is written. The writer reads the cards a scene is linked to, so these links decide what it knows. */
export const setup='setup';
const table=tableAt(setup),{jobs,slipRows,slip,lay,mark,begin,strong,progress}=table;
const id=z.string().min(1).max(200);
const action=z.discriminatedUnion('action',[
 z.object({action:z.literal('plan'),scene:id,text:z.string().trim().max(8000).default('')}),
 z.object({action:z.literal('drop'),id}),
 z.object({action:z.literal('stop')}),
 ...editActions,
]);
const setupPrompt=`
Set up this scene so it can be written. Work from its beats, its place in the book and what the novelist asks. Fill in only what is missing, and change what is there only when they ask. Do not write prose.
Name only cards from the list, by their exact titles. Name someone who has no card only if the plan needs them; the novelist is told, and nothing is made.
Return only JSON: {"plan":"what happens in the scene and why it matters, in plain sentences, or an empty string to leave the plan alone","pov":"whose eyes we see through, or null","present":["others who are there"],"place":"where it happens, or null","features":["objects that matter in it"],"opens":"how the chapter opens, or an empty string","closes":"how the chapter closes, or an empty string","preset":"one of the scene styles, or null"}.
"opens" and "closes" belong to the whole chapter. Give them only when they are empty and this scene is where the chapter opens or closes, or when the novelist asks.`;
const name=z.string().max(200),list=z.array(name).max(30).catch([]).default([]),words=z.string().trim().max(8000).nullish().transform(t=>t||'');
const reply=z.object({plan:words,pov:name.nullish(),present:list,place:name.nullish(),features:list,opens:words,closes:words,preset:name.nullish()});

function sceneOf(novel:string,wanted:string){
 const row=db.prepare("SELECT 1 FROM cards WHERE id=? AND novel_id=? AND type='scene'").get(wanted,novel);
 if(!row)throw new CoreError(404,'That scene is not in this book.');
 return getCard(wanted);
}
const linked=(scene:string)=>db.prepare('SELECT l.label,c.id,c.title,c.type FROM links l JOIN cards c ON c.id=l.to_id WHERE l.from_id=? ORDER BY l.created_at,l.id').all(scene) as {label:string;id:string;title:string;type:string}[];
export function sceneNow(novel:string,wanted:string):SceneNow{
 const scene=sceneOf(novel,wanted),links=linked(scene.id),all=(label:string)=>links.filter(l=>l.label===label).map(l=>l.title),chapter=scene.parent_id?getCard(scene.parent_id):null;
 return {plan:!!scene.body.trim(),pov:all('POV')[0]||'',present:all('present'),place:all('set in').join(', '),features:all('features'),chapter:chapter?.title||'',opens:chapter?.fields.opens||'',closes:chapter?.fields.closes||'',style:all('uses_style')[0]||''};
}
async function plan(kit:Kit,wanted:string,said:string){
 kit.status('Setting up the scene');
 const scene=sceneOf(kit.novel,wanted),chapter=scene.parent_id?getCard(scene.parent_id):null,cards=namedCards(kit.novel),links=linked(scene.id);
 const presets=db.prepare("SELECT id,title,body FROM cards WHERE novel_id=? AND type='style' AND subtype='preset'").all(kit.novel) as {id:string;title:string;body:string}[];
 const context=assemble(kit.novel,scene.id,'flesh',said||'Set up this scene.',kit.c,1,true,false,[],undefined,setup);
 const r=await strong(kit,reply,craft('who','hooks','flesh')+setupPrompt,context.text+'\n\n'+JSON.stringify({
  scene:{title:scene.title,plan:scene.body,links:links.map(l=>l.label+': '+l.title)},
  beats:db.prepare("SELECT title,body what FROM cards WHERE parent_id=? AND type='beat' ORDER BY position,id").all(scene.id),
  chapter:chapter&&{title:chapter.title,opens:chapter.fields.opens||'',closes:chapter.fields.closes||'',scenes:(db.prepare("SELECT title FROM cards WHERE parent_id=? AND type='scene' ORDER BY position,id").all(chapter.id) as {title:string}[]).map(s=>s.title)},
  cards:cards.filter(c=>['character','group','setting','object'].includes(c.type)).map(c=>({title:c.title,type:c.type,also:c.aliases})),
  scene_styles:presets.map(p=>({title:p.title,about:p.body.slice(0,300)})),novelist_asks:said}));
 const edits:Edit[]=[],unknown:string[]=[],at={card:scene.id,title:scene.title,type:'scene',was:'',how:'replace' as const,yours:false};
 if(r.plan&&r.plan!==scene.body.trim())edits.push({...at,part:'body',heading:'Scene plan',text:r.plan,was:scene.body});
 const tie=(heading:string,label:string,wanted:string|null|undefined,types:string[],pool=cards)=>{
  if(!wanted?.trim())return undefined;
  const card=byName(pool.filter(c=>types.includes(c.type)),wanted);
  if(!card){unknown.push(wanted.trim());return undefined}
  if(!links.some(l=>l.label===label&&l.id===card.id)&&!edits.some(e=>e.label===label&&e.to===card.id))edits.push({...at,part:'link',heading,label,to:card.id,text:card.title});
  return card.id;
 };
 const eyes=tie('Point of view','POV',r.pov,['character'])||links.find(l=>l.label==='POV')?.id;
 for(const p of r.present){const who=byName(cards.filter(c=>['character','group'].includes(c.type)),p);if(!who||who.id!==eyes)tie('There','present',p,['character','group'])}
 tie('Place','set in',r.place,['setting']);
 for(const f of r.features)tie('In the scene','features',f,['object']);
 if(chapter)for(const part of ['opens','closes'] as const)if(r[part]&&r[part]!==chapter.fields[part])edits.push({...at,card:chapter.id,title:chapter.title,type:'chapter',part,heading:'Chapter '+part+' on',text:r[part],was:chapter.fields[part]||''});
 const style=r.preset&&presets.find(p=>p.title.toLowerCase()===r.preset!.trim().toLowerCase());
 if(style&&!links.some(l=>l.label==='uses_style'&&l.id===style.id))edits.push({...at,part:'link',heading:'Style',label:'uses_style',to:style.id,text:style.title});
 if(!edits.length)throw new CoreError(409,'This scene has what it needs. Say what you want changed.'+(unknown.length?' No card yet for '+unknown.join(', ')+'.':''));
 for(const old of slipRows(kit.novel,"status='slip'"))if(old.target===scene.id)mark(old.id,'aside');
 lay(kit,[{kind:'edits',title:'Setting up '+scene.title,target:scene.id,body:unknown.length?'No card yet for '+[...new Set(unknown)].join(', ')+'. You can make one in Brainstorm.':'',edits}]);
}

export function setupAction(novel:string,input:unknown){
 getNovel(novel);
 const op=action.parse(input);
 return useIfDone('setup.'+op.action,()=>{
  switch(op.action){
   case 'plan':sceneOf(novel,op.scene);return begin(novel,op.scene,kit=>plan(kit,op.scene,op.text));
   case 'drop':slip(novel,op.id);mark(op.id,'aside');return {ok:true};
   case 'stop':jobs.get(novel)?.abort.abort();return {ok:true};
   default:return actOnEdits(table,novel,op);
  }
 });
}
export function setupState(novel:string,scene:string){
 const {working,error}=progress(novel);
 return {ready:!!getConfig(),now:sceneNow(novel,scene),working,error,slip:slipRows(novel,"status IN ('slip','kept')").filter(s=>s.target===scene).at(-1)||null};
}
