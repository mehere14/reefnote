import {sectionTarget} from '../../markdown-sections';
import db from '../db';
import {resolveProfileFrom,type GroupGraph} from './resolve';

export {groupDraftGuidance} from '../../groups';

export function profileSummary(graph:GroupGraph,cardId:string){
 const profile=resolveProfileFrom(graph,cardId,false);
 if(!profile.groups.length)return '';
 const title=(id:string)=>graph.cards.get(id)?.title||id;
 const groups=profile.groups.map(g=>g.via.slice(1).map(title).join(' → ')+(g.note?' ('+g.note+')':'')).join('; ');
 const lines=['Groups: '+groups];
 for(const facet of profile.facets){
  const primary=facet.inherited.find(layer=>facet.stances[layer.groupId]!=='breaks');
  for(const layer of facet.inherited){
   const stance=facet.stances[layer.groupId];
   const why=facet.why[layer.groupId];
   const label=stance==='breaks'?'Breaks from':stance==='adds'?'Adds to':'Follows';
   const explicit=!!graph.cards.get(cardId)?.fields['stance.'+facet.key+'.'+layer.groupId];
   if(layer===primary||stance==='breaks'||explicit)lines.push(label+': '+facet.heading+' ('+layer.groupTitle+')'+(why?' — '+why:''));
  }
  if(facet.inherited.length)lines.push('Group sources for '+sectionTarget({key:facet.key,occurrence:1})+': '+facet.inherited.map(l=>l.groupTitle+' [id:'+l.groupId+']').join('; '));
  if(facet.conflict)lines.push('Unresolved: '+facet.heading+' — '+facet.inherited.map(l=>l.groupTitle).join(', '));
 }
 return lines.join('\n');
}

export function sceneCharacters(sceneId:string){
 return (db.prepare(`SELECT character_id,MAX(priority) AS priority FROM (
  SELECT c.id AS character_id,CASE l.label WHEN 'POV' THEN 2 ELSE 1 END AS priority
  FROM links l JOIN cards c ON c.id=l.to_id WHERE l.from_id=? AND l.label IN ('POV','present') AND c.type='character'
  UNION ALL
  SELECT c.id,1 FROM element_cards ec JOIN cards c ON c.id=ec.card_id WHERE ec.element_id=? AND ec.role='on_stage' AND c.type='character'
 ) GROUP BY character_id ORDER BY priority DESC,character_id`).all(sceneId,sceneId) as {character_id:string;priority:number}[]);
}

export function contextGroups(graph:GroupGraph,characters:{id:string;full:boolean}[]){
 const groups=new Map<string,{id:string;full:boolean;depth:number}>();
 for(const character of characters){
  for(const group of resolveProfileFrom(graph,character.id,false).groups){
   const existing=groups.get(group.id);
   groups.set(group.id,{id:group.id,full:character.full||!!existing?.full,depth:Math.min(group.depth,existing?.depth??Infinity)});
  }
 }
 return [...groups.values()].sort((a,b)=>a.depth-b.depth||Number(b.full)-Number(a.full));
}

export function isGroupField(key:string){return key==='groupOrder'||/^(membership|stance|stanceWhy)\./.test(key);}
