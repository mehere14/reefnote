import db from '../db';
import {storeSuggestion} from '../ai/structure';
import {canInherit} from '../../facets';
import {characterVoice,hasStyleText} from '../../style';
import {bodySections} from '../../markdown-sections';
import {groupGraph,resolveProfileFrom} from './resolve';

export function runGroupChecks(novelId:string){
 return db.transaction(()=>{
  const graph=groupGraph(novelId), active=new Set<string>(), flags:any[]=[];
  const flag=(card:{id:string},key:string,what:string,why:string)=>{
   const existing=db.prepare("SELECT id,status FROM suggestions WHERE novel_id=? AND origin='rule' AND target_card_id=? AND json_extract(payload,'$.group_check')=? ORDER BY created_at DESC LIMIT 1")
    .get(novelId,card.id,key) as {id:string;status:string}|undefined;
   if(existing?.status==='pending'||existing?.status==='rejected'){active.add(existing.id);return;}
   const suggestion=storeSuggestion(novelId,card.id,'flag_issue',{card_id:card.id,group_check:key},what,why,card.id,null,'rule');
   if(suggestion){active.add(suggestion.id);flags.push(suggestion);}
  };
  for(const card of graph.cards.values()){
   const profile=resolveProfileFrom(graph,card.id,false);
   for(const facet of profile.facets){
    if(facet.conflict)flag(card,'conflict:'+facet.key,card.title+'’s groups differ on '+facet.heading,'Choose how this card relates to each group.');
    for(const layer of facet.inherited){
     if(facet.stances[layer.groupId]==='breaks'&&!facet.why[layer.groupId]?.trim())flag(card,'reason:'+facet.key+':'+layer.groupId,
      'Why does '+card.title+' break from '+layer.groupTitle+' on '+facet.heading+'?','Add a reason if it matters to the story.');
    }
   }
   if(card.type==='group'&&graph.incoming.has(card.id)&&!bodySections(card.body).some(s=>s.text&&canInherit(s.key)&&(s.key!=='voice'||hasStyleText(characterVoice(card.body).dialogue))))flag(card,'empty',card.title+' has members but no shared traits yet','Add a section describing a shared norm.');
  }
  const pending=db.prepare("SELECT id FROM suggestions WHERE novel_id=? AND origin='rule' AND status='pending' AND json_extract(payload,'$.group_check') IS NOT NULL").all(novelId) as {id:string}[];
  const close=db.prepare("UPDATE suggestions SET status='superseded',resolved_at=? WHERE id=?");
  for(const row of pending)if(!active.has(row.id))close.run(Date.now(),row.id);
  return flags;
 })();
}
