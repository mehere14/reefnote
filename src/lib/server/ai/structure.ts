import {parseSectionTarget,findSection,markdownHeadings} from '../../markdown-sections';
import {resolveProfile} from '../groups/resolve';
import {z} from 'zod';
import {createHash} from 'node:crypto';
import {ulid} from 'ulid';
import db from '../db';
import {withoutVoice} from '../../style';
export const cardTypes=['premise','outline','character','group','relationship','arc','setting','rule','object','event','plot','secret','theme','question','chapter','scene','beat','style'] as const;
/** Ties between cards are links now. A relationship card from before still works, but nothing offers a new one. */
export const offeredTypes=cardTypes.filter(type=>type!=='relationship');
const meta={what:z.string().min(1),why:z.string().default('')}; const field=z.string().regex(/^(body|prose|fields\.[a-zA-Z_]+|section:[^\r\n]+)$/);
export const structSchema=z.object({suggestions:z.array(z.discriminatedUnion('action',[
z.object({action:z.literal('create_card'),type:z.enum(cardTypes),subtype:z.string().optional(),title:z.string().min(1),text_ref:z.string(),fields_refs:z.record(z.string(),z.string()).optional(),parent_id:z.string().optional(),links:z.array(z.object({to_id:z.string(),label:z.string(),direction:z.enum(['in','out']).optional()})).optional(),...meta}),
z.object({action:z.literal('update_card'),card_id:z.string(),field,mode:z.enum(['append','replace']),text_ref:z.string(),...meta}),
z.object({action:z.literal('add_link'),from_id:z.string(),to_id:z.string(),label:z.string(),...meta}),
z.object({action:z.literal('set_link'),from_id:z.string(),to_id:z.string().nullable(),label:z.enum(['uses_style','POV']),mode:z.enum(['inherit','none']).optional(),...meta}),
z.object({action:z.literal('flag_issue'),card_id:z.string(),text_ref:z.string().optional(),fix:z.object({field,mode:z.enum(['append','replace']),text:z.string()}).optional(),group_break:z.object({field:z.string(),group_id:z.string(),why:z.string().optional()}).optional(),...meta})]))});
export const permissions:Record<string,string[]>={scene_draft:[],capture:['create_card','add_link','set_link','update_card'],brainstorm:['create_card','add_link'],expand:['update_card','create_card'],flesh:['update_card'],wantneed:['update_card'],hooks:['update_card'],links:['add_link'],who:['add_link','set_link'],threads:['add_link'],scenes:['create_card'],beats:['create_card'],payoff:['create_card','add_link'],escapes:['update_card'],earned:[],draft:['update_card'],dialogue:['update_card'],check:['flag_issue'],ask:[],card_chat:['create_card','update_card','add_link','set_link','flag_issue']};
Object.assign(permissions,{desk_draft:[],desk_talk:[],theatre_draft:[],theatre_plan:[],theatre_revise:[],theatre_dialogue:[],chapter_draft:['update_card'],style_draft:['update_card'],style_presets:['create_card','add_link','set_link'],sample_rules:['update_card'],voice_draft:['update_card'],style_merge:['update_card'],recommend_style:[]});
export const normalize=(s:string)=>s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
export function simhash(text:string){const weights=new Array(64).fill(0);for(const word of normalize(text).split(/\s+/)){const hash=createHash('sha256').update(word).digest().readBigUInt64BE();for(let i=0;i<64;i++)weights[i]+=hash&(1n<<BigInt(i))?1:-1;}let bits=0n;weights.forEach((w,i)=>{if(w>=0)bits|=1n<<BigInt(i)});return bits.toString(16).padStart(16,'0');}
export function fingerprint(action:string,p:any,what:string,target?:string){if(action==='create_card')return `create:${p.type}:${normalize(p.title)}`;if(action==='set_link')return `setlink:${p.from_id}:${p.to_id||p.mode||'clear'}:${p.label}`;if(action==='add_link')return `link:${p.from_id}:${p.to_id}:${normalize(p.label)}`;if(action==='update_card')return `update:${target||p.card_id}:${p.field}:${simhash(p.text)}`;return `flag:${target||p.card_id}:${normalize(what)}`;}
export function sections(text:string,level=2){
 const result:Record<string,{title:string;text:string;subtype?:string;reason?:string}>={S0:{title:'',text:''}};
 const re=level===1?/^# (.+)\r?\n/gm:/^## (.+)\r?\n/gm,matches=[...text.matchAll(re)];
 result.S0.text=text.slice(0,matches[0]?.index??text.length);
 matches.forEach((m,i)=>{
  let body=text.slice(m.index!+m[0].length,matches[i+1]?.index??text.length),subtype:string|undefined,reason:string|undefined;
  // Only explicit leading metadata is removed; the story text stays verbatim.
  while(true){
   const metadata=body.match(/^(Type|Reason): ([^\r\n]+)\r?\n/i);
   if(!metadata)break;
   if(metadata[1].toLowerCase()==='type')subtype=metadata[2];else reason=metadata[2].trim();
   body=body.slice(metadata[0].length);
  }
  // Older model responses sometimes wrap a change explanation in italic parentheses.
  const editorial=body.match(/^\s*\*\(((?:Updated to|New [Cc]ard(?: ?[—–:-]))[^\r\n]*)\)\*[^\S\r\n]*(?:\r?\n|$)/);
  if(editorial){reason=reason||editorial[1].trim();body=body.slice(editorial[0].length);}
  result[`S${i+1}`]={title:m[1],text:body,subtype,...(reason?{reason}:{})};
 });
 return result;
}
export function proposalSections(text:string,flow:string){
 // Chat proposals use H1 for cards and H2 for profile fields. Keep legacy H2-only responses readable.
 if(flow==='capture'&&/^# /m.test(text))return sections(text,1);
 if(['style_draft','style_presets','sample_rules','voice_draft','style_merge'].includes(flow))return /^# /m.test(text)?sections(text,1):{S0:{title:'',text:''},S1:{title:'Proposed style',text}};return sections(text);}
export function resolveText(ref:string,parts:ReturnType<typeof sections>){const [key,anchor]=ref.split('#'),part=parts[key];if(!part)return undefined;if(!anchor)return part.text;const mapping:Record<string,string>={corner:'the corner',fails:'exits that fail',way:'the unexpected way out'};const leads=[...part.text.matchAll(/\*\*([^*]+)\*\*\s*/g)];const found=leads.findIndex(m=>normalize(m[1])===(mapping[anchor]||normalize(anchor)));if(found<0)return undefined;return part.text.slice(leads[found].index!+leads[found][0].length,leads[found+1]?.index??part.text.length);}
/** Older structuring responses confused a style card's prose with chapter/scene notes. */
export function normalizeStyleSuggestionPayload(cardType:string|undefined,action:string,payload:any){
 if(cardType!=='style')return payload;
 if(action==='update_card'&&payload.field==='fields.styleNotes')return {...payload,field:'body'};
 if(action==='flag_issue'&&payload.fix?.field==='fields.styleNotes')return {...payload,fix:{...payload.fix,field:'body'}};
 return payload;
}
export function storeSuggestion(novel:string,scope:string,action:string,payload:any,what:string,why='',target:string|null=null,turn:string|null=null,origin='ai',preview=''){const targetType=target?(db.prepare('SELECT type FROM cards WHERE id=? AND novel_id=?').get(target,novel) as any)?.type:undefined;payload=normalizeStyleSuggestionPayload(targetType,action,payload);const fp=fingerprint(action,payload,what,target||undefined);const rejected=db.prepare('SELECT fingerprint FROM rejections WHERE novel_id=?').all(novel) as any[];if(rejected.some(r=>r.fingerprint===fp||nearFingerprint(r.fingerprint,fp)))return null;if(db.prepare("SELECT id FROM suggestions WHERE novel_id=? AND fingerprint=? AND status='pending'").get(novel,fp))return null;const card=target?db.prepare('SELECT rev FROM cards WHERE id=? AND novel_id=?').get(target,novel) as any:null;const id=ulid();db.prepare('INSERT INTO suggestions(id,novel_id,turn_id,origin,scope,target_card_id,base_rev,action,payload,what,why,preview,fingerprint,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id,novel,turn,origin,scope,target,card?.rev||null,action,JSON.stringify(payload),what,why,preview.slice(0,600),fp,Date.now());return {...db.prepare('SELECT * FROM suggestions WHERE id=?').get(id) as any,payload};}
export function nearFingerprint(a:string,b:string){const aa=a.split(':'),bb=b.split(':');if(!a.startsWith('update:')||aa.slice(0,-1).join(':')!==bb.slice(0,-1).join(':'))return false;try{let diff=BigInt('0x'+aa.at(-1))^BigInt('0x'+bb.at(-1)),distance=0;while(diff){distance++;diff&=diff-1n;}return distance<=3;}catch{return false;}}
export function materialize(novel:string,scope:string,flow:string,text:string,out:z.infer<typeof structSchema>,turn:string){const cards=db.prepare('SELECT * FROM cards WHERE novel_id=?').all(novel) as any[];const byId=new Map(cards.map(c=>[c.id,c]));const id=(x:string|undefined)=>x==='@scope'?scope:x;const parts=proposalSections(text,flow),made:any[]=[];for(const s of out.suggestions){if(!permissions[flow]?.includes(s.action))continue;if(flow==='style_presets'&&s.action==='create_card'&&s.type!=='style')continue;let payload:any={},target:string|null=null,preview='';if(s.action==='create_card'){if(s.type==='relationship')continue;const parent=id(s.parent_id);if(parent&&!byId.has(parent))continue;if(parent&&!((s.type==='scene'&&byId.get(parent)?.type==='chapter')||(s.type==='beat'&&byId.get(parent)?.type==='scene')||(s.type==='setting'&&byId.get(parent)?.type==='setting')))continue;// Beats may float (parentless) for the lane grid; a beat with a parent still needs a scene.
if(s.type==='scene'&&byId.get(parent)?.type!=='chapter'||s.type==='beat'&&parent&&byId.get(parent)?.type!=='scene')continue;if(flow==='scenes'&&(s.type!=='scene'||parent!==scope)||flow==='beats'&&(s.type!=='beat'||parent!==scope))continue;if(cards.some(c=>c.type===s.type&&c.title===s.title))continue;const body=resolveText(s.text_ref,parts);if(body===undefined)continue;const fields:Record<string,string>={};let invalid=false;for(const [key,ref] of Object.entries(s.fields_refs||{})){const value=resolveText(ref,parts);if(value===undefined){invalid=true;break;}fields[key]=value;}if(invalid)continue;const links=s.links?.map(l=>({...l,to_id:id(l.to_id),...(['uses_style','POV'].includes(l.label)?{base_rev:byId.get(id(l.to_id))?.rev}:{})}))||[];if(links.some(l=>!byId.has(l.to_id)))continue;if(s.type==='style'&&s.subtype==='book')continue;payload={type:s.type,title:s.title,subtype:s.type==='style'?'preset':s.subtype||parts[s.text_ref]?.subtype||'',body,fields,parent_id:parent||null,links};preview=body;}else if(s.action==='set_link'){const from=id(s.from_id)!,to=s.to_id?id(s.to_id):null;const source=byId.get(from),dest=to?byId.get(to):null;if(!source||to&&!dest)continue;if(s.label==='POV'&&(source.type!=='scene'||dest&&dest.type!=='character')||s.label==='uses_style'&&(!['scene','chapter'].includes(source.type)||dest&&(dest.type!=='style'||dest.subtype!=='preset')))continue;target=from;payload={from_id:from,to_id:to,label:s.label,mode:s.mode};}else if(s.action==='add_link'){const from=id(s.from_id)!,to=id(s.to_id)!;if(!byId.has(from)||!byId.has(to))continue;if(flow==='who'&&!['POV','present','set in','features'].includes(s.label)||flow==='threads'&&!['opens','advances','resolves','explores'].includes(s.label))continue;if(db.prepare('SELECT id FROM links WHERE from_id=? AND to_id=? AND label=?').get(from,to,s.label))continue;payload={from_id:from,to_id:to,label:s.label};target=from;}else{target=id(s.card_id)!;if(!byId.has(target))continue;if(flow==='draft'&&made.length)continue;if(s.action==='update_card'){const field=normalizeStyleSuggestionPayload(byId.get(target).type,s.action,s).field;const value=flow==='draft'?Object.entries(parts).filter(([key])=>key!=='S0').map(([,part])=>part.text).join(''):resolveText(s.text_ref,parts);if(value===undefined)continue;if(field.startsWith('section:'))continue;if(['flesh','expand'].includes(flow)&&s.mode!=='append'||flow==='hooks'&&(!['fields.opens','fields.closes'].includes(field)||s.mode!=='replace')||flow==='draft'&&(field!=='prose'||s.mode!=='append'))continue;if(field==='prose'&&byId.get(target).type!=='scene')continue;if(['style_draft','sample_rules','voice_draft','style_merge'].includes(flow)&&(target!==scope||field!=='body'||s.mode!=='replace'))continue;if(byId.get(target).type==='character'&&['voice_draft','style_draft','style_merge'].includes(flow)&&withoutVoice(value).trim()!==withoutVoice(byId.get(target).body).trim())continue;payload={card_id:target,field:field,mode:s.mode,text:value};preview=value;}else{if(s.fix?.field==='prose'&&byId.get(target).type!=='scene')continue;const card=byId.get(target);
let fix=s.fix,groupBreak=s.group_break;
if(fix?.field.startsWith('section:')){
 const section=parseSectionTarget(fix.field);
 if(card.type!=='character'||!section||!findSection(card.body,section.key,section.occurrence)||markdownHeadings(fix.text).some(h=>h.level<=2))fix=undefined;
}
if(groupBreak){
 const section=parseSectionTarget(groupBreak.field);
 const facet=section&&card.type==='character'?resolveProfile(card.id,novel).facets.find(f=>f.key===section.key):undefined;
 if(!facet?.inherited.some(l=>l.groupId===groupBreak!.group_id)||facet.stances[groupBreak.group_id]==='breaks')groupBreak=undefined;
}
payload={card_id:target,...(fix?{fix}:{}),...(groupBreak?{group_break:groupBreak}:{})};preview=s.text_ref?resolveText(s.text_ref,parts)||'':'';}}const result=storeSuggestion(novel,scope,s.action,payload,s.what,s.why||('text_ref' in s?parts[s.text_ref?.split('#')[0]||'']?.reason:'')||'',target,turn,'ai',preview);if(result)made.push(result);}return made;}
