/** The widest window that gets the phone layout. The styles use the same number. */
export const phone='(max-width:999px)';

/**
 * On a phone the bars slide away while the writer scrolls down to read, and come back on the way up,
 * at either end, and whenever something in them has focus. The page itself scrolls, so the browser's own bars shrink too.
 */
export function deskBars(node:HTMLElement){
 const small=matchMedia(phone),view=window.visualViewport,root=document.documentElement;
 let last=scrollY,turned=scrollY,down=false;
 const bar=()=>node.querySelector<HTMLElement>(':scope > form');
 const typing=()=>!!document.activeElement?.matches('textarea,input')&&!!bar()?.contains(document.activeElement);
 const show=()=>{node.classList.remove('bars-away');turned=last;down=false};
 const scrolled=()=>{
  const end=root.scrollHeight-innerHeight,y=Math.min(Math.max(scrollY,0),Math.max(end,0));
  if(y!==last&&y>last!==down){down=y>last;turned=last}
  last=y;
  if(!small.matches||y<60||end-y<40||typing())show();
  else if(Math.abs(y-turned)>16)node.classList.toggle('bars-away',down);
 };
 /** iPhones lay the keyboard over the page, so the message box is lifted to sit on top of it. */
 const lift=()=>{
  const box=bar();
  if(!box||!view)return;
  const hidden=root.clientHeight-view.offsetTop-view.height;
  box.style.translate=small.matches&&typing()&&view.scale<1.05&&hidden>80?`0 ${-Math.round(hidden)}px`:'';
 };
 /** A bar reached with the keyboard has to be seen. */
 const focus=(e:FocusEvent)=>{if((e.target as Element).closest('header')||bar()?.contains(e.target as Node))show();lift()};
 addEventListener('scroll',scrolled,{passive:true});
 node.addEventListener('focusin',focus);node.addEventListener('focusout',lift);small.addEventListener('change',scrolled);
 view?.addEventListener('resize',lift);view?.addEventListener('scroll',lift);
 return {destroy(){
  removeEventListener('scroll',scrolled);small.removeEventListener('change',scrolled);
  view?.removeEventListener('resize',lift);view?.removeEventListener('scroll',lift);
 }};
}
