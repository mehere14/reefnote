import {facetInfo,facetKey,facets} from './facets';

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
/** Combine two card bodies. Unique lines stay under the heading they came from. */
export function mergeBodies(target:string,source:string){
 const unique=(text:string,existing:string)=>{
  const known=new Set(existing.split(/\r?\n/).map(line=>line.trim()));
  return text.split(/\r?\n/).filter(line=>!line.trim()||!known.has(line.trim())).join('\n').replace(/\n{3,}/g,'\n\n').trim();
 };
 const sections=bodySections(source);
 let loose=source;
 for(const section of [...sections].reverse())loose=loose.slice(0,section.start)+loose.slice(section.end);
 const first=bodySections(target)[0]?.start??target.length;
 const lead=target.slice(0,first),extra=unique(loose,lead);
 let result=extra?appendText(lead.trimEnd(),extra)+(first<target.length?'\n\n':'')+target.slice(first):target;
 for(const section of sections){
  const text=unique(section.text,getSection(result,section.key));
  if(text)result=setSection(result,section.key,text,'append',1,section.heading);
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
