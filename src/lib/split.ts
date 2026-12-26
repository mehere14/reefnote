/** A page and its chat side by side, or one of them alone. Any tab can use this with SplitViews and SplitDivider. */
export type SplitView='page'|'both'|'chat';
export const chatWidth={least:320,page:420};
const key=(tab:string)=>'reefnote-split:'+tab;
type Saved={view?:SplitView;small?:SplitView;width?:number};
function saved(tab:string):Saved{try{return JSON.parse(localStorage.getItem(key(tab))||'{}')||{}}catch{return {}}}
/** What the writer last chose here. A phone has no room for both, so it remembers its own choice. */
export function splitView(tab:string,wide:boolean):SplitView{
 const s=saved(tab);
 return wide?(['page','both','chat'] as const).find(v=>v===s.view)||'both':s.small==='chat'?'chat':'page';
}
export const splitWidth=(tab:string)=>{const w=saved(tab).width;return typeof w==='number'&&w>0?w:0};
export function keepSplit(tab:string,change:Saved){try{localStorage.setItem(key(tab),JSON.stringify({...saved(tab),...change}))}catch{/* A full or blocked store only means the choice is not remembered. */}}
