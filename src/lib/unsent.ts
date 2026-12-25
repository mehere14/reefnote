/** Words typed but not sent, kept on this device for the book and tab they were typed in. */
const key=(novel:string,tab:string)=>'reefnote-unsent:'+novel+':'+tab;
export function unsent(novel:string,tab:string){try{return localStorage.getItem(key(novel,tab))||''}catch{return ''}}
export function keepUnsent(novel:string,tab:string,text:string){try{if(text.trim())localStorage.setItem(key(novel,tab),text);else localStorage.removeItem(key(novel,tab))}catch{/* A full or blocked store only means the words are not remembered. */}}
