import {bodyFacts,mergeBodies} from '../../markdown-sections';

export type MergeCard={title:string;subtype:string;body:string;fields:Record<string,string>;aliases:string[]};
/** For a field both cards fill in differently. */
export type Choice='kept'|'removed'|'both';
export type Detail={section:string;text:string};
const blank=(value:unknown)=>typeof value==='string'&&!value.trim();

/** Work out one merge. The listing, the preview and the approved change all use this result. */
export function cardMerge(kept:MergeCard,removed:MergeCard,resolve:Record<string,Choice>={}){
 const shared:Detail[]=[],onlyRemoved:Detail[]=[],onlyKept:Detail[]=[],conflicts:{field:string;removed:string;kept:string}[]=[],dropped:(Detail&{card:string})[]=[];
 const mine=bodyFacts(kept.body),theirs=bodyFacts(removed.body);
 const known=new Set(mine.map(f=>f.key)),other=new Set(theirs.map(f=>f.key));
 const plain=({section,text}:Detail)=>({section,text});
 for(const fact of theirs)(known.has(fact.key)?shared:onlyRemoved).push(plain(fact));
 onlyKept.push(...mine.filter(f=>!other.has(f.key)).map(plain));

 const fields={...kept.fields};
 for(const [field,value] of Object.entries(removed.fields)){
  const current=fields[field];
  if(blank(value))continue;
  if(current===undefined||blank(current)){fields[field]=value;onlyRemoved.push({section:field,text:value});continue}
  if(current===value){shared.push({section:field,text:value});continue}
  const choice=resolve[field];
  if(!choice){conflicts.push({field,removed:value,kept:current});continue}
  if(choice==='both')fields[field]=current+'\n'+value;
  else{
   if(choice==='removed')fields[field]=value;
   dropped.push(choice==='kept'?{section:field,text:value,card:removed.title}:{section:field,text:current,card:kept.title});
  }
 }
 onlyKept.push(...Object.entries(kept.fields).filter(([k,v])=>!blank(v)&&(removed.fields[k]===undefined||blank(removed.fields[k]))).map(([section,text])=>({section,text})));

 for(const name of [removed.title,...removed.aliases])if(name.trim()&&![kept.title,...kept.aliases].includes(name))onlyRemoved.push({section:'Also called',text:name});
 let body=mergeBodies(kept.body,removed.body);
 if(removed.subtype.trim()&&removed.subtype!==kept.subtype){
  // A card has room for one kind. Write the other down instead of losing it.
  onlyRemoved.push({section:'Kind',text:removed.subtype});
  body=mergeBodies(body,'Kind: '+removed.subtype);
 }
 return {fields,aliases:[...new Set([...kept.aliases,...removed.aliases,removed.title])],body,shared,onlyRemoved,onlyKept,conflicts,dropped,
  /** Lines the merged text would lose. Always empty unless merging has a defect. */
  missing:theirs.filter(f=>!bodyFacts(body).some(x=>x.text===f.text)).map(plain)};
}
