const tiers = [
 {label:'Core drive', facets:[
  ['want','Want','Goal'], ['need','Need',''], ['wound','Wound','Backstory wound|Ghost'],
  ['lie','The lie they believe','Lie|False belief',false,'A false belief the wound taught them, phrased as something they would say.'],
  ['fear','Fear','Fears'], ['flaw','Flaw','Fatal flaw'], ['stakes','Stakes',''], ['arc','Arc','']
 ]},
 {label:'Identity', facets:[['identity','Identity','Basics'],['appearance','Appearance','Physical|Looks',true]]},
 {label:'Psychology', facets:[['personality','Personality','Temperament'],['values','Values & code','Morals|Code',true],['secrets','Secrets',''],['contradictions','Contradictions','']]},
 {label:'Worldview', facets:[['beliefs','Beliefs','Religion|Faith|Spirituality',true],['politics','Politics','Political views',true],['customs','Customs & rituals','Traditions|Rituals',true],['taboos','Taboos','Forbidden',true]]},
 {label:'People', facets:[['attitudes','Attitudes to others','Who they like|Who they distrust|Outsiders',true],['relationships','Relationships',''],['role','Role in the group','Rank|Position'],['roles','Roles','']]},
 {label:'Texture', facets:[
  ['food','Food & drink','Diet|Food',true,'Use concrete dishes, rules and habits that reveal culture or personality.'],
  ['likes','Likes','Loves',true],['dislikes','Dislikes','Pet peeves|Hates',true],['habits','Habits & routine','Routine',true],
  ['skills','Skills','Training|Abilities',true],['dress','Dress','Clothing|Style',true]
 ]},
 {label:'Voice', facets:[['voice','Voice','',true,'Use ### Dialogue and ### Interior for speech and point-of-view guidance.']]}
] satisfies {label:string;facets:[string,string,string,boolean?,string?][]}[];

export const facetTiers = tiers.map(({label,facets})=>({label,facets:facets.map(([key,heading,aliases,inherits=false,guidance])=>({
 key,heading,aliases:aliases.split('|').filter(Boolean),inherits,guidance:guidance||'Use specific details that reveal character or create story consequences.'
}))}));
export const facets = facetTiers.flatMap(t=>t.facets);
export function normalizeHeading(heading:string) {
 return heading.normalize('NFKC').toLowerCase().replace(/&/g,' ').replace(/\band\b/g,' ').replace(/[^\p{L}\p{N}\p{M}]+/gu,' ').trim();
}
export function facetKey(heading:string) {
 const normalized=normalizeHeading(heading);
 return facets.find(f=>[f.key,f.heading,...f.aliases].some(value=>normalizeHeading(value)===normalized))?.key
  || normalized || heading.normalize('NFKC').trim();
}
export const facetInfo = (key:string) => facets.find(f=>f.key===key);
export const canInherit = (key:string) => facetInfo(key)?.inherits ?? true;
