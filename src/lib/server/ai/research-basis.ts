import {CoreError} from '../core';
import {flat} from './theatre-reading';

/**
 * What a finding rests on. Canon is not in this list, because only the author’s own cards establish it.
 * The app works these out from citations instead of taking the model’s word for it.
 */
export const bases=['evidence','extrapolation','fiction'] as const;
export type Basis=typeof bases[number];
/** A passage in one of the author’s cards. */
export type Canon={ref:string;card:string;title:string;quote:string};
const labels:Record<Basis|'canon',string>={evidence:'Evidence',extrapolation:'Extrapolation',fiction:'Fictional assumption',canon:'Established canon'};

/** A statement is only as strong as the weakest thing it rests on. Applying evidence to the story is already an extrapolation. */
export function basisOf(claim:{findings:string[];assumptions:string[]},facts:{ref:string;basis:Basis}[]):Basis|'canon'{
 const cited=facts.filter(f=>claim.findings.includes(f.ref)).map(f=>f.basis),canon=claim.findings.length>cited.length;
 if(cited.includes('fiction'))return 'fiction';
 if(claim.assumptions.length||cited.includes('extrapolation')||canon&&cited.length)return 'extrapolation';
 return canon?'canon':'evidence';
}
/** The label and source stay with the text once it is on a card. */
export function findingLine(item:{text:string;basis:Basis|'canon';assumptions?:string[]},sources:string[]){
 const text=item.assumptions?.length?item.text.replace(/[.\s]+$/,'')+'. Assumes: '+item.assumptions.join('; '):item.text;
 return `- ${text} (${[labels[item.basis],...(sources.length?[sources.join(', ')]:[])].join(' · ')})`;
}
/** Replace only the conflicting words. */
export function withFinding(body:string,quote:string,text:string){
 const at=body.indexOf(quote);
 if(at<0||at!==body.lastIndexOf(quote))throw new CoreError(409,'The conflicting words are not in the card’s main text, or appear more than once. Edit the card in Studio.');
 const after=body.slice(at+quote.length);
 return body.slice(0,at)+(/^[.!?]/.test(after)?text.replace(/[.!?]+$/,''):text)+after;
}

export const exceptionSection='Deliberate exception';
const passage=(quote:string)=>quote.slice(0,2500);
export const keepStatement=(m:Canon)=>`Keep “${passage(m.quote)}” in ${m.title.slice(0,300)}.`;
/** The Co-writer may quote a little more or less of the same passage next time. */
export function deliberate(decision:{statement:string;dependencies:string[]},m:Pick<Canon,'card'|'quote'>){
 const kept=flat(decision.statement.match(/^Keep “([\s\S]*)” in /)?.[1]??''),quote=flat(passage(m.quote));
 return decision.dependencies.includes(m.card)&&!!kept&&(kept.includes(quote)||quote.includes(kept));
}
