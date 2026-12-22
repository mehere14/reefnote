import {checkDraftBudget} from './context/continuity';
import {saveTurnContext} from './turn-context';
import db from '../db';
import {assemble} from './context';
import {getPrompt} from './prompts';
import {storeSuggestion} from './structure';
import {draftOutput,type Config,type Provider} from './providers';

// Scene boundaries and destinations are owned by the app, never inferred by a second model.
export async function draftChapter(novel:string,chapter:string,turn:string,user:string,c:Config,provider:Provider,signal:AbortSignal,excluded:string[],emit:(name:string,data:any)=>void,completedIds:string[]=[]){
 const scenes=db.prepare("SELECT * FROM cards WHERE novel_id=? AND parent_id=? AND type='scene' ORDER BY position,id").all(novel,chapter) as any[];
 if(!scenes.length)throw new Error('Add scenes to this chapter before drafting it.');
 const manifest:any[]=[],styles:any[]=[],suggestions:any[]=[];
 let text='';
 const run={turn,prose:new Map<string,string>()};
 const sequence=scenes.map((s,i)=>`${i+1}. ${s.title}`).join('\n');
 if(completedIds.length>=scenes.length)throw Error('No remaining scenes in this chapter.');
 for(const id of completedIds){
  const previous=db.prepare("SELECT * FROM suggestions WHERE novel_id=? AND scope=? AND action='update_card' AND id=?").get(novel,chapter,id) as any;
  const scene=scenes[run.prose.size];
  if(!previous||previous.target_card_id!==scene.id||!['accepted','pending'].includes(previous.status))
   throw Error('The earlier scene order or review status changed. Reopen the chapter.');
  const payload=JSON.parse(previous.payload);
  if(payload.field!=='prose'||payload.mode!=='replace'||previous.status==='pending'&&previous.base_rev!==scene.rev)
   throw Error('An earlier scene changed. Check its draft before continuing.');
  const prose=previous.status==='accepted'?(db.prepare('SELECT text FROM scene_prose WHERE scene_id=?').get(scene.id) as any).text:payload.text;
  run.prose.set(scene.id,prose);
  suggestions.push({...previous,payload});
  text+=(text?'\n\n':'')+'## '+scene.title+'\n'+prose;
 }
 if(text){emit('text',text);emit('suggestions',suggestions)}
 for(let i=completedIds.length;i<scenes.length;i++){
  if(signal.aborted)throw new Error('Stopped.');
  const scene=scenes[i];
  const context=assemble(novel,scene.id,'draft',user,c,1,true,false,excluded,run,chapter);
  for(const item of context.manifest)if(!manifest.some(m=>m.card_id===item.card_id&&m.form===item.form))manifest.push(item);
  for(const layer of context.styleLayers||[])if(!styles.some(l=>l.id===layer.id))styles.push(layer);
  saveTurnContext(turn,manifest,styles);
  emit('context',manifest);emit('style',context.styleLayers||[]);
  emit('progress',{completed:i,total:scenes.length,message:`Drafting scene ${i+1} of ${scenes.length}: ${scene.title}…`});
  const heading=`${i?'\n\n':''}## ${scene.title.replace(/[\r\n]/g,' ')}\n`;
  text+=heading;emit('text',heading);
  let prose='';
  const content=context.text+'\n\nChapter scene order:\n'+sequence+`\nWrite scene ${i+1} of ${scenes.length}: ${scene.title}. `+(i===scenes.length-1?'This is the final scene; land the chapter closing hook.':'Do not write later scenes or resolve their events early.');
  const system=[getPrompt('preamble'),context.styleText,getPrompt('flow.chapter_draft')].filter(Boolean).join('\n');
  checkDraftBudget(system+content,context.budget,scene.title);
  for await(const delta of provider.stream({model:c.modelWrite,system,messages:[{role:'user',content}],...draftOutput(c),temperature:c.temps?.write??.9,signal})){
   prose+=delta;text+=delta;emit('text',delta);
  }
  if(signal.aborted)throw new Error('Stopped.');
  if(!prose.trim())throw new Error(`No prose was returned for “${scene.title}”. Try drafting again.`);
  const suggestion=storeSuggestion(novel,chapter,'update_card',{card_id:scene.id,field:'prose',mode:'replace',text:prose},`Draft ${scene.title}`,'Draft this scene from its plan, optional beats, cast and chapter context.',scene.id,turn,'ai',prose);
  if(suggestion){
   // Edits made during generation must also trigger the usual stale-change review.
   db.prepare('UPDATE suggestions SET base_rev=? WHERE id=?').run(scene.rev,suggestion.id);
   suggestions.push({...suggestion,base_rev:scene.rev});
  }
  run.prose.set(scene.id,prose);
  // Keep completed scenes available if a later provider request fails or is stopped.
  db.prepare("DELETE FROM messages WHERE turn_id=? AND role='assistant'").run(turn);
  db.prepare('INSERT INTO messages(id,novel_id,scope,role,text,turn_id,created_at) VALUES(?,?,?,?,?,?,?)').run(turn+'-chapter',novel,chapter,'assistant',text,turn,Date.now());
  emit('suggestions',suggestions);
 }
 return {text,suggestions};
}
