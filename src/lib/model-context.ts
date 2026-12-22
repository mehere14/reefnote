export const contextWindows:Record<string,number>={'gpt-4o':128000,'gpt-4.1':1047576,'gpt-4.1-mini':1047576,'gpt-5':400000,'claude-sonnet-4-5':200000,'claude-opus-4-1':200000,'gemini-4-neon':1048576,'gemini-2.5-pro':1048576,'gemini-2.5-flash':1048576};
const modelId=(model:string)=>model.replace(/^models\//,'');
export const modelWindow=(model:string)=>contextWindows[modelId(model)]||32000;

// Neon shares its 1,048,576 tokens between input and output.
// https://ai.google.dev/gemini-api/docs/models/gemini-4-neon
export const neonBudget=900_000;
// Neon counts thinking and visible prose against the same synchronous output ceiling.
export const neonDraftOutput=65_536;
/** Gemini 2.5 and later spend the same output allowance on thinking. Room for that goes on top of the reply.
 * A whole-book reading has used 23,592 for thinking. The largest reply, 16,000, still fits the 65,536 ceiling. */
export const thinkingRoom=(model:string)=>/^(gemini-(1|2\.0)|gemma)/.test(modelId(model))||!modelId(model).startsWith('gemini-')?0:49_152;
export const isNeon=(model:string)=>modelId(model)==='gemini-4-neon';
export function contextBudget(c:{modelWrite:string;contextWindow?:number;budget?:number},scale=1){
 const window=c.contextWindow||modelWindow(c.modelWrite);
 const neon=isNeon(c.modelWrite);
 const limit=neon?Math.min(window*.9,window-neonDraftOutput):window*.6;
 return Math.max(0,Math.floor(Math.min(limit,c.budget||(neon?neonBudget:60000))*scale));
}
