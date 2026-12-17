import db from '../db';
import {canInherit} from '../../facets';
import {characterVoice,hasStyleText} from '../../style';
import {bodySections} from '../../markdown-sections';
import {MEMBERSHIP_LABEL,STANCES,stanceKey,whyKey,type Profile,type ResolvedFacet,type GroupSource,type Stance} from '../../groups';

type ProfileCard={id:string;title:string;type:string;rev:number;body:string;fields:Record<string,string>};
type Membership={id:string;from_id:string;to_id:string};

export function groupGraph(novelId:string) {
 const cards=new Map((db.prepare("SELECT id,title,type,rev,body,fields FROM cards WHERE novel_id=? AND type IN ('character','group')").all(novelId) as (Omit<ProfileCard,'fields'>&{fields:string})[])
  .map(card=>[card.id,{...card,fields:JSON.parse(card.fields) as ProfileCard['fields']}]));
 const outgoing=new Map<string,Membership[]>(), incoming=new Map<string,Membership[]>();
 for(const link of db.prepare('SELECT id,from_id,to_id FROM links WHERE novel_id=? AND label=? ORDER BY created_at,id').all(novelId,MEMBERSHIP_LABEL) as Membership[]){
  if(!cards.has(link.from_id)||cards.get(link.to_id)?.type!=='group')continue;
  for(const [index,id] of [[outgoing,link.from_id],[incoming,link.to_id]] as const){
   if(!index.has(id))index.set(id,[]);
   index.get(id)!.push(link);
  }
 }
 return {cards,outgoing,incoming};
}
export type GroupGraph=ReturnType<typeof groupGraph>;

function orderedGroups(graph:GroupGraph,card:ProfileCard){
 const order=new Map((card.fields.groupOrder||'').split(',').map((id,i)=>[id,i]));
 return [...(graph.outgoing.get(card.id)||[])].sort((a,b)=>(order.get(a.to_id)??Infinity)-(order.get(b.to_id)??Infinity));
}

export function resolveProfileFrom(graph:GroupGraph,cardId:string,includeMembers=true):Profile{
 const card=graph.cards.get(cardId);
 if(!card)return {groups:[],facets:[],members:[]};
 const groups:GroupSource[]=[];
 const seen=new Set([cardId]);
 const visit=(member:ProfileCard,via:string[],depth:number)=>{
  for(const link of orderedGroups(graph,member)){
   const group=graph.cards.get(link.to_id)!;
   if(seen.has(group.id))continue;
   seen.add(group.id);
   groups.push({id:group.id,title:group.title,rev:group.rev,via:[...via,group.id],depth,note:member.fields['membership.'+group.id]||'',linkId:link.id});
  }
 };
 visit(card,[card.id],1);
 for(let i=0;i<groups.length;i++){
  const group=groups[i];
  if(group.depth<6)visit(graph.cards.get(group.id)!,group.via,group.depth+1);
 }
 const facets=new Map<string,ResolvedFacet>();
 for(const section of bodySections(card.body)){
  if(!facets.has(section.key))facets.set(section.key,{key:section.key,heading:section.heading,own:section.text,inherited:[],stances:{},why:{},conflict:false});
 }
 for(const group of groups){
  for(const section of bodySections(graph.cards.get(group.id)!.body)){
   if(!canInherit(section.key)||!section.text||section.key==='voice'&&!hasStyleText(characterVoice('## Voice\n'+section.text).dialogue))continue;
   const facet=facets.get(section.key)||{key:section.key,heading:section.heading,own:'',inherited:[],stances:{},why:{},conflict:false};
   if(facet.inherited.some(layer=>layer.groupId===group.id))continue;
   facet.inherited.push({groupId:group.id,groupTitle:group.title,groupRev:group.rev,via:group.via,text:section.text});
   const stance=card.fields[stanceKey(section.key,group.id)] as Stance;
   const hasOwn=section.key==='voice'?hasStyleText(characterVoice(card.body).dialogue):!!facet.own;
   facet.stances[group.id]=STANCES.includes(stance)?stance:hasOwn?'adds':'follows';
   if(stance==='breaks')facet.why[group.id]=card.fields[whyKey(section.key,group.id)]||'';
   facets.set(section.key,facet);
  }
 }
 for(const facet of facets.values()){
  const active=facet.inherited.filter(layer=>facet.stances[layer.groupId]!=='breaks');
  facet.conflict=active.some((layer,i)=>i>0&&layer.text!==active[0].text&&!STANCES.includes(card.fields[stanceKey(facet.key,layer.groupId)] as Stance));
 }
 const members=includeMembers?(graph.incoming.get(cardId)||[]).map(link=>{
  const member=graph.cards.get(link.from_id)!;
  const resolved=resolveProfileFrom(graph,member.id,false);
  return {id:member.id,title:member.title,type:member.type,breaks:resolved.facets.filter(f=>f.stances[cardId]==='breaks').length};
 }):[];
 return {groups,facets:[...facets.values()],members};
}

export function resolveProfile(cardId:string,novelId:string){
 return resolveProfileFrom(groupGraph(novelId),cardId);
}
