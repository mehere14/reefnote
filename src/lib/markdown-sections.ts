import {facetInfo,facetKey,facets,normalizeHeading} from './facets';

export function markdownHeadings(text:string) {
 const headings:{start:number;bodyStart:number;level:number;heading:string}[]=[];
 let offset=0, fence='';
 for(const line of text.match(/[^\n]*\n|[^\n]+$/g)||[]){
  const marker=line.match(/^ {0,3}(`{3,}|~{3,})([^\r\n]*)/);
  if(fence){
   if(marker&&marker[1][0]===fence[0]&&marker[1].length>=fence.length&&!marker[2].trim())fence='';
  }else if(marker){
   if(marker[1][0]==='~'||!marker[2].includes('`'))fence=marker[1];
  }else{
   const match=line.match(/^ {0,3}(#{1,6})[ \t]+([^\r\n]*)/);
   const heading=match?.[2].replace(/[ \t]+#+[ \t]*$/,'').trim();
   if(match&&heading)headings.push({start:offset,bodyStart:offset+line.length,level:match[1].length,heading});
  }
  offset+=line.length;
 }
 return headings;
}

export function sectionRange(text:string,title:string,level:number){
 const headings=markdownHeadings(text);
 const index=headings.findIndex(h=>h.level===level&&h.heading.toLowerCase()===title.toLowerCase());
 if(index<0)return null;
 const {start,bodyStart}=headings[index];
 return {start,bodyStart,end:headings.slice(index+1).find(h=>h.level<=level)?.start??text.length};
}

export type BodySection=ReturnType<typeof bodySections>[number];
export function bodySections(body:string){
 const headings=markdownHeadings(body).filter(h=>h.level<=2);
 const counts=new Map<string,number>();
 return headings.flatMap((h,index)=>{
  if(h.level!==2)return [];
  const key=facetKey(h.heading);
  const occurrence=(counts.get(key)||0)+1;
  counts.set(key,occurrence);
  const end=headings[index+1]?.start??body.length;
  return [{...h,key,occurrence,end,text:body.slice(h.bodyStart,end).trim()}];
 });
}
export const sectionTarget=(section:Pick<BodySection,'key'|'occurrence'>)=>'section:'+encodeURIComponent(section.key).replaceAll('~','%7E')+(section.occurrence>1?'~'+section.occurrence:'');
export function parseSectionTarget(target:string){
 const [key,occurrence='1',...rest]=target.slice(8).split('~');
 if(!target.startsWith('section:')||!key||rest.length||!/^\d+$/.test(occurrence)||Number(occurrence)<1)return null;
 try{return {key:decodeURIComponent(key),occurrence:Number(occurrence)};}catch{return null;}
}
export function findSection(body:string,key:string,occurrence=1){
 return bodySections(body).find(s=>s.key===key&&s.occurrence===occurrence);
}
export function getSection(body:string,key:string,occurrence=1){
 return findSection(body,key,occurrence)?.text??'';
}
export function appendText(before:string,text:string){return before&&text?before+'\n\n'+text:before+text;}
/** Each written line with the heading directly above it, so equal lines under different headings stay distinct. */
function writtenLines(text:string){
 const headings=new Map(markdownHeadings(text).map(h=>[h.start,h]));
 let offset=0,under='';
 return (text.match(/[^\n]*\n|[^\n]+$/g)||[]).map(raw=>{
  const heading=headings.get(offset);
  offset+=raw.length;
  if(heading)under=heading.heading;
  return {raw:raw.replace(/\r?\n$/,''),text:raw.trim(),heading,under};
 });
}
const lineKey=(line:{under:string;text:string})=>normalizeHeading(line.under)+'\n'+line.text;
/** Text outside every ## section. */
function looseText(body:string){
 let loose=body;
 for(const section of bodySections(body).reverse())loose=loose.slice(0,section.start)+loose.slice(section.end);
 return loose;
}
/** Every written line of a card body, labelled with its section. */
export function bodyFacts(body:string){
 return [{key:'',heading:'',text:looseText(body)},...bodySections(body)].flatMap(section=>writtenLines(section.text)
  .filter(line=>line.text&&!line.heading).map(line=>({key:section.key+'\n'+lineKey(line),section:[section.heading,line.under].filter(Boolean).join(' / '),text:line.text})));
}
/** Add the lines of one text that another lacks, keeping each under the subheading it came from. */
function mergeText(target:string,source:string){
 const known=new Set(writtenLines(target).filter(line=>!line.heading).map(lineKey));
 const extra:{lead:string[];rest:string[]}={lead:[],rest:[]};
 let pending:ReturnType<typeof writtenLines>=[];
 for(const line of writtenLines(source)){
  if(line.heading){pending=[...pending.filter(p=>p.heading!.level<line.heading!.level),line];continue}
  if(line.text&&known.has(lineKey(line)))continue;
  if(line.text&&pending.length){extra.rest.push(...pending.flatMap(p=>['',p.raw,'']));pending=[]}
  (line.under?extra.rest:extra.lead).push(line.raw);
 }
 const tidy=(lines:string[])=>lines.join('\n').replace(/\n{3,}/g,'\n\n').trim();
 const lead=tidy(extra.lead),rest=tidy(extra.rest);
 let result=target;
 if(lead){
  // A line without a subheading must not land beneath the last one.
  const at=markdownHeadings(target)[0]?.start??target.length;
  result=appendText(target.slice(0,at).trimEnd(),lead)+(at<target.length?'\n\n':'')+target.slice(at);
 }
 return rest?appendText(result.trimEnd(),rest):result;
}
/** Combine two card bodies. Unique lines stay under the heading they came from. */
export function mergeBodies(target:string,source:string){
 const first=bodySections(target)[0]?.start??target.length;
 const lead=target.slice(0,first),merged=mergeText(lead,looseText(source));
 let result=merged===lead?target:merged.trimEnd()+(first<target.length?'\n\n':'')+target.slice(first);
 for(const section of bodySections(source)){
  const existing=getSection(result,section.key),text=mergeText(existing,section.text);
  if(text!==existing)result=setSection(result,section.key,text,'replace',1,section.heading);
 }
 return result;
}
export function setSection(body:string,key:string,text:string,mode:'replace'|'append'='replace',occurrence=1,heading?:string){
 const section=findSection(body,key,occurrence);
 const newline=body.includes('\r\n')?'\r\n':'\n';
 const gap=newline+newline;
 const content=(mode==='append'?appendText(section?.text||'',text):text).trim();
 if(section){
  if(content===section.text)return body;
  const headingLine=body.slice(section.start,section.bodyStart);
  return body.slice(0,section.start)+headingLine.trimEnd()+gap+(content?content+gap:'')+body.slice(section.end);
 }
 const tier=facets.findIndex(f=>f.key===key);
 const next=tier<0?undefined:bodySections(body).find(s=>facets.findIndex(f=>f.key===s.key)>tier);
 const at=next?.start??body.length;
 const before=body.slice(0,at);
 return before+(before&&!before.endsWith(gap)?(before.endsWith(newline)?newline:gap):'')+
  '## '+(heading||facetInfo(key)?.heading||key)+gap+(content?content+gap:'')+body.slice(at);
}
