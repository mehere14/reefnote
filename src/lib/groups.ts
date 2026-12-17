export const GROUP_LABELS=['member of'] as const;
export const MEMBERSHIP_LABEL=GROUP_LABELS[0];
export const STANCES=['follows','adds','breaks'] as const;
export type Stance=typeof STANCES[number];
export const stanceLabel:Record<Stance,string>={follows:'Follows',adds:'Adds to',breaks:'Breaks from'};
export const stanceKey=(facet:string,groupId:string)=>'stance.'+facet+'.'+groupId;
export const whyKey=(facet:string,groupId:string)=>'stanceWhy.'+facet+'.'+groupId;

export type GroupSource={id:string;title:string;rev:number;via:string[];depth:number;note:string;linkId:string};
export type FacetLayer={groupId:string;groupTitle:string;groupRev:number;via:string[];text:string};
export type ResolvedFacet={
 key:string;heading:string;own:string;inherited:FacetLayer[];
 stances:Record<string,Stance>;why:Record<string,string>;conflict:boolean;
};
export type Profile={groups:GroupSource[];facets:ResolvedFacet[];members:{id:string;title:string;type:string;breaks:number}[]};

export const groupDraftGuidance='Use the group norms this character follows when relevant. Where a deliberate break matters in the scene, show it through a choice, a hesitation, or another character’s reaction.';
