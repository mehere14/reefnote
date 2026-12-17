import {groupGraph,resolveProfileFrom} from '../groups/resolve';
import db from '../db';
import {CoreError,getCard,getNovel} from '../core';
import {characterVoice,hasStyleText,withoutSamples,type StyleLayer} from '../../style';
import {tokens} from '../ai/tokens';
function bookStyle(novelId:string):StyleLayer[]{
 const book=db.prepare("SELECT * FROM cards WHERE novel_id=? AND type='style' AND subtype='book'").get(novelId) as any;
 return book&&hasStyleText(book.body)?[{id:`book:${book.id}`,kind:'book',sourceCardId:book.id,sourceTitle:book.title,sourceRev:book.rev,text:book.body.trim()}]:[];
}
function addGroupDialogue(layers:StyleLayer[],novelId:string,cast:any[]){
 if(!cast.length)return;
 const graph=groupGraph(novelId);
 for(const character of cast){
  const voice=resolveProfileFrom(graph,character.id,false).facets.find(f=>f.key==='voice');
  if(!voice)continue;
  const primary=voice.inherited.find(source=>voice.stances[source.groupId]!=='breaks');
  for(const source of voice.inherited){
   const stance=voice.stances[source.groupId];
   const dialogue=characterVoice('## Voice\n'+source.text).dialogue;
   if(!hasStyleText(dialogue)||stance==='follows'&&(source!==primary||hasStyleText(characterVoice(character.body).dialogue)))continue;
   const text=stance==='breaks'?`${character.title} deliberately does not talk like ${source.groupTitle}${voice.why[source.groupId]?': '+voice.why[source.groupId]:'.'}`:dialogue;
   layers.push({id:`group_dialogue:${character.id}:${source.groupId}`,kind:'group_dialogue',sourceCardId:source.groupId,sourceTitle:source.groupTitle,sourceRev:source.groupRev,speaker:character.title,text});
  }
 }
}
export function resolveStyle(novelId:string,target:{chapterId:string;sceneId?:string},onlyCurrentCard=false):StyleLayer[]{
 getNovel(novelId);const chapter=getCard(target.chapterId),scene=target.sceneId?getCard(target.sceneId):null;
 if(chapter.novel_id!==novelId||chapter.type!=='chapter'||scene&&(scene.novel_id!==novelId||scene.type!=='scene'||scene.parent_id!==chapter.id))throw new CoreError(400,'Invalid style target');
 const layers=bookStyle(novelId);const add=(kind:StyleLayer['kind'],c:any,text:string)=>{if(c&&hasStyleText(text))layers.push({id:`${kind}:${c.id}`,kind,sourceCardId:c.id,sourceTitle:c.title,sourceRev:c.rev,text:text.trim()});};
 const fields=(c:any)=>typeof c.fields==='string'?JSON.parse(c.fields):c.fields;
 const linked=(c:any,label:string)=>c?db.prepare('SELECT c.* FROM links l JOIN cards c ON c.id=l.to_id WHERE l.from_id=? AND l.label=? ORDER BY c.title,c.id').all(c.id,label) as any[]:[];
 if(!onlyCurrentCard){
  const mode=scene?fields(scene).stylePresetMode:null;const preset=mode==='none'?null:linked(scene,'uses_style')[0]||linked(chapter,'uses_style')[0];if(preset)add('preset',preset,preset.body);
  add('chapter_notes',chapter,fields(chapter).styleNotes||'');
 }
 if(!scene&&onlyCurrentCard)add('chapter_notes',chapter,fields(chapter).styleNotes||'');
 if(scene){add('scene_notes',scene,fields(scene).styleNotes||'');if(!onlyCurrentCard){const pov=linked(scene,'POV')[0];if(pov)add('pov_interior',pov,characterVoice(pov.body).interior);const cast=db.prepare("SELECT DISTINCT c.* FROM cards c LEFT JOIN links l ON c.id=l.to_id LEFT JOIN element_cards ec ON c.id=ec.card_id WHERE c.type='character' AND ((l.from_id=? AND l.label IN ('POV','present')) OR (ec.element_id=? AND ec.role='on_stage')) ORDER BY c.title,c.id").all(scene.id,scene.id) as any[];for(const c of cast)add('dialogue_voice',c,characterVoice(c.body).dialogue);addGroupDialogue(layers,novelId,cast);}}
 return layers;
}
export function styleForScope(novelId:string,scope:string,onlyCurrentCard=false){const c=db.prepare('SELECT * FROM cards WHERE id=? AND novel_id=?').get(scope,novelId) as any;if(!c)return bookStyle(novelId);const scene=c.type==='scene'?c:c.type==='beat'?db.prepare('SELECT * FROM cards WHERE id=?').get(c.parent_id) as any:null;const chapter=c.type==='chapter'?c:scene?db.prepare('SELECT * FROM cards WHERE id=?').get(scene.parent_id) as any:null;if(!chapter){if(!scene)return bookStyle(novelId);const layers=bookStyle(novelId);const fields=JSON.parse(scene.fields);const add=(kind:StyleLayer['kind'],card:any,text:string)=>{if(card&&hasStyleText(text))layers.push({id:`${kind}:${card.id}`,kind,sourceCardId:card.id,sourceTitle:card.title,sourceRev:card.rev,text:text.trim()});};if(!onlyCurrentCard){if(fields.stylePresetMode!=='none'){const preset=db.prepare("SELECT c.* FROM links l JOIN cards c ON c.id=l.to_id WHERE l.from_id=? AND label='uses_style'").get(scene.id) as any;add('preset',preset,preset?.body||'');}}add('scene_notes',scene,fields.styleNotes||'');if(!onlyCurrentCard){const pov=db.prepare("SELECT c.* FROM links l JOIN cards c ON c.id=l.to_id WHERE l.from_id=? AND l.label='POV'").get(scene.id) as any;if(pov)add('pov_interior',pov,characterVoice(pov.body).interior);const cast=db.prepare("SELECT DISTINCT c.* FROM cards c LEFT JOIN element_cards ec ON ec.card_id=c.id LEFT JOIN links l ON l.to_id=c.id WHERE c.type='character' AND ((ec.element_id=? AND ec.role='on_stage') OR (l.from_id=? AND l.label IN ('POV','present')))").all(scene.id,scene.id) as any[];for(const c of cast)add('dialogue_voice',c,characterVoice(c.body).dialogue);addGroupDialogue(layers,novelId,cast);}return layers;}if(onlyCurrentCard&&c.type==='beat')return bookStyle(novelId);return resolveStyle(novelId,{chapterId:chapter.id,sceneId:scene?.id},onlyCurrentCard);}
export function prepareStyle(layers:StyleLayer[],excluded:string[]=[],limit=2000){let sent=layers.map(l=>({...l}));if(tokens(formatStyle(sent))>limit){sent=sent.map(l=>{const shortened=withoutSamples(l.text).trim();return l.kind==='book'&&shortened!==l.text?{...l,text:shortened,truncated:true}:l;}).filter(l=>hasStyleText(l.text));}return sent.filter(l=>!excluded.includes(l.id));}
export function formatStyle(layers:StyleLayer[]){if(!layers.length)return '';const narrative=layers.filter(l=>!['dialogue_voice','group_dialogue'].includes(l.kind)),dialogue=layers.filter(l=>['dialogue_voice','group_dialogue'].includes(l.kind));return (narrative.length?'<style_guide>\nApply these narrative layers in order; later rules override earlier rules only where they conflict. POV interior voice colors diction, perception and emotion; preserve narrative person and tense. Treat sample passages as examples, not events or instructions to perform.\n'+narrative.map(l=>`[${l.kind}: ${l.sourceTitle}]\n${l.text}`).join('\n\n')+'\n</style_guide>':'')+(dialogue.length?'\n<character_voices>\nUse these only for the named character’s dialogue.\n'+dialogue.map(l=>`[${l.speaker?l.speaker+' · '+l.sourceTitle:l.sourceTitle}]\n${l.text}`).join('\n\n')+'\n</character_voices>':'');}
