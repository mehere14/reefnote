import {sectionRange} from './markdown-sections';
export {sectionRange} from './markdown-sections';
export const bookTemplate='## POV & tense\n\n## Prose texture\n\n## Tone & comps\n\n## Do\n\n## Don\'t\n\n## Sample passages\n';
export const voiceTemplate='## Voice\n\n### Dialogue\n\n### Interior\n';
export function hasStyleText(text:string){return text.split('\n').some(line=>line.trim()&&!/^\s*#{1,6}\s/.test(line));}
export function characterVoice(body:string){const r=sectionRange(body,'Voice',2);if(!r)return {dialogue:'',interior:''};const text=body.slice(r.bodyStart,r.end);const d=sectionRange(text,'Dialogue',3),i=sectionRange(text,'Interior',3);return {dialogue:(d?text.slice(d.bodyStart,d.end):i?'':text).trim(),interior:i?text.slice(i.bodyStart,i.end).trim():''};}
export function withoutVoice(body:string){const r=sectionRange(body,'Voice',2);return r?body.slice(0,r.start)+body.slice(r.end):body;}
export function replaceVoice(body:string,voice:string){const r=sectionRange(body,'Voice',2);const content=sectionRange(voice,'Voice',2)?voice.trim():'## Voice\n\n'+voice.trim();return r?body.slice(0,r.start)+content+'\n\n'+body.slice(r.end):body+(body.trim()?'\n\n':'')+content+'\n';}
export function withoutSamples(text:string){const r=sectionRange(text,'Sample passages',2);return r?text.slice(0,r.start)+text.slice(r.end):text;}
export type StyleLayer={id:string;kind:'book'|'preset'|'chapter_notes'|'scene_notes'|'pov_interior'|'dialogue_voice'|'group_dialogue';sourceCardId:string;sourceTitle:string;sourceRev:number;text:string;speaker?:string;truncated?:boolean};
