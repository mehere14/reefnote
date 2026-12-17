import {z} from 'zod';
import {CoreError,getCard,updateCard} from '../core';
import {STANCES,stanceKey,whyKey} from '../../groups';
import {facetKey} from '../../facets';
import {bodySections,findSection,markdownHeadings,parseSectionTarget,setSection} from '../../markdown-sections';
import {resolveProfile} from './resolve';

const json=(data:unknown)=>Response.json(data);
const headingSchema=z.string().trim().min(1).max(200).regex(/^[^\r\n]+$/);
const sectionEdit=z.discriminatedUnion('operation',[
 z.object({operation:z.literal('intro'),text:z.string(),previous:z.string()}),
 z.object({operation:z.literal('add'),heading:headingSchema}),
 z.object({operation:z.literal('write'),target:z.string(),text:z.string(),previous:z.string(),heading:headingSchema.optional()}),
 z.object({operation:z.literal('rename'),target:z.string(),heading:headingSchema}),
 z.object({operation:z.literal('delete'),target:z.string()}),
 z.object({operation:z.literal('move'),target:z.string(),direction:z.union([z.literal(-1),z.literal(1)])})
]);
const editRequest=z.object({baseRev:z.number().int()}).and(sectionEdit);

function editBody(body:string,edit:z.infer<typeof sectionEdit>){
 const sections=bodySections(body);
 if(edit.operation==='intro'){
  const at=sections[0]?.start??body.length;
  if(body.slice(0,at)!==edit.previous)throw new CoreError(409,'The intro changed');
  const newline=body.includes('\r\n')?'\r\n':'\n';
  return edit.text+(at<body.length&&edit.text&&!edit.text.endsWith('\n')?newline+newline:'')+body.slice(at);
 }
 if(edit.operation==='add'){
  const key=facetKey(edit.heading);
  if(sections.some(s=>s.key===key))throw new CoreError(409,'This section already exists');
  return setSection(body,key,'','replace',1,edit.heading);
 }
 const target=parseSectionTarget(edit.target);
 if(!target)throw new CoreError(400,'Invalid section');
 const current=findSection(body,target.key,target.occurrence);
 if(edit.operation==='write'){
  if((current?.text||'')!==edit.previous||(!current&&target.occurrence!==1))throw new CoreError(409,'This section changed');
  if(!current&&edit.heading&&facetKey(edit.heading)!==target.key)throw new CoreError(400,'Invalid heading');
  if(markdownHeadings(edit.text).some(h=>h.level<=2))throw new CoreError(400,'Use Edit as one note to add another heading');
  return setSection(body,target.key,edit.text,'replace',target.occurrence,edit.heading);
 }
 if(!current)throw new CoreError(409,'This section changed');
 if(edit.operation==='delete')return body.slice(0,current.start)+body.slice(current.end);
 if(edit.operation==='rename'){
  const line=body.slice(current.start,current.bodyStart);
  return body.slice(0,current.start)+'## '+edit.heading+(line.match(/\r?\n$/)?.[0]||'')+body.slice(current.bodyStart);
 }
 const other=sections[sections.findIndex(s=>s.start===current.start)+edit.direction];
 if(!other)return body;
 const [first,second]=[current,other].sort((a,b)=>a.start-b.start);
 const newline=body.includes('\r\n')?'\r\n':'\n';
 const block=(s:typeof current)=>body.slice(s.start,s.end);
 const join=(text:string)=>text.endsWith('\n')?text:text+newline;
 return body.slice(0,first.start)+join(block(second))+body.slice(first.end,second.start)+join(block(first))+body.slice(second.end);
}

export async function handleGroups(request:Request,parts:string[]){
 const [kind,id,action,facetOrGroup,verb,source]=parts;
 if(kind!=='cards'||!id||!['profile','groups','membership','stance','sections'].includes(action))return null;
 const card=getCard(id);
 if(!['character','group'].includes(card.type))throw new CoreError(400,'Choose a character or group');
 if(action==='profile'&&request.method==='GET')return json(resolveProfile(id,card.novel_id));
 const update=request.method==='PUT'&&['groups','membership','stance','sections'].includes(action);
 const copy=request.method==='POST'&&action==='sections'&&verb==='copy-from';
 if(!update&&!copy)return null;
 const input=await request.json();
 const {baseRev}=z.object({baseRev:z.number().int()}).parse(input);
 // Read after the request body so edits are applied to the current note.
 const latest=getCard(id);
 const profile=resolveProfile(id,latest.novel_id);
 if(baseRev!==latest.rev&&!(action==='sections'&&update&&['intro','write'].includes(input.operation)))throw new CoreError(409,'This card changed in another tab');
 const fields={...latest.fields};
 let body=latest.body as string;
 if(action==='groups'){
  const {order}=z.object({order:z.array(z.string())}).parse(input);
  const direct=profile.groups.filter(g=>g.depth===1).map(g=>g.id);
  if(new Set(order).size!==order.length||order.some(group=>!direct.includes(group)))throw new CoreError(400,'Choose direct groups to reorder');
  fields.groupOrder=order.join(',');
 }else if(action==='membership'){
  const {note}=z.object({note:z.string()}).parse(input);
  if(!profile.groups.some(g=>g.depth===1&&g.id===facetOrGroup))throw new CoreError(400,'Choose a direct group');
  fields['membership.'+facetOrGroup]=note;
 }else if(action==='stance'){
  const {facet,groupId,stance,why}=z.object({facet:z.string(),groupId:z.string(),stance:z.enum(STANCES),why:z.string().optional()}).parse(input);
  if(!profile.facets.find(f=>f.key===facet)?.inherited.some(layer=>layer.groupId===groupId))throw new CoreError(400,'Choose a group norm for this section');
  fields[stanceKey(facet,groupId)]=stance;
  if(stance==='breaks')fields[whyKey(facet,groupId)]=why??fields[whyKey(facet,groupId)]??'';
  else delete fields[whyKey(facet,groupId)];
 }else if(copy){
  const facet=profile.facets.find(f=>f.key===decodeURIComponent(facetOrGroup));
  const layer=facet?.inherited.find(l=>l.groupId===source);
  if(!layer)throw new CoreError(404,'Group section not found');
  body=setSection(body,facet!.key,layer.text,'append',1,facet!.heading);
  fields[stanceKey(facet!.key,source)]='adds';
  delete fields[whyKey(facet!.key,source)];
 }else{
  body=editBody(body,editRequest.parse(input));
 }
 const result=updateCard(id,{body,fields,baseRev:latest.rev},{note:copy?'Copied group section':action==='stance'?'Changed group stance':action==='sections'?'Edited profile section':'Edited groups'});
 return json({...result,profile:resolveProfile(id,latest.novel_id)});
}
