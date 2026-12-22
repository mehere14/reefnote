// The pinned labels cover part of the scrollport. Treat their inner edges as
// the start of the usable area, and allow hovering over the labels themselves.
export function edgeSpeed(point:number, start:number, end:number){
 const band=Math.min(64,(end-start)/3);
 if(band<=0)return 0;
 const near=Math.min(1,Math.max(0,1-(point-start)/band));
 const far=Math.min(1,Math.max(0,1-(end-point)/band));
 return 840*(far*far-near*near);
}

export function dragScroll(grid:HTMLElement,active:()=>boolean){
 let frame=0,last=0,x=0,y=0,carryX=0,carryY=0;
 const corner=grid.querySelector<HTMLElement>('.corner');
 function stop(){
  cancelAnimationFrame(frame);
  frame=last=carryX=carryY=0;
 }
 function step(now:number){
  frame=0;
  if(!active())return stop();
  const rect=grid.getBoundingClientRect(),label=corner?.getBoundingClientRect();
  const startX=Math.max(rect.left,label?.right??0,0);
  const startY=Math.max(rect.top,label?.bottom??0,0);
  const endX=Math.min(rect.left+grid.clientWidth,window.innerWidth);
  const endY=Math.min(rect.top+grid.clientHeight,window.innerHeight);
  const vx=edgeSpeed(x,startX,endX),vy=edgeSpeed(y,startY,endY);
  const canX=vx<0?grid.scrollLeft>0:vx>0&&grid.scrollLeft+grid.clientWidth<grid.scrollWidth;
  const canY=vy<0?grid.scrollTop>0:vy>0&&grid.scrollTop+grid.clientHeight<grid.scrollHeight;
  if(!canX&&!canY)return stop();
  const dt=last?Math.min(now-last,40)/1000:1/60;
  last=now;
  // Carry fractional pixels so gentle edge movement works at any refresh rate.
  carryX=canX?carryX+vx*dt:0;
  carryY=canY?carryY+vy*dt:0;
  const dx=Math.trunc(carryX),dy=Math.trunc(carryY);
  if(dx||dy)grid.scrollBy(dx,dy);
  carryX-=dx;carryY-=dy;
  frame=requestAnimationFrame(step);
 }
 function track(event:DragEvent){
  if(!active())return;
  x=event.clientX;y=event.clientY;
  if(!frame)frame=requestAnimationFrame(step);
 }
 function leave(event:DragEvent){
  if(!grid.contains(event.relatedTarget as Node|null))stop();
 }
 grid.addEventListener('dragenter',track);
 grid.addEventListener('dragover',track);
 grid.addEventListener('dragleave',leave);
 const ends=['drop','dragend','blur'] as const;
 for(const type of ends)window.addEventListener(type,stop,true);
 return {destroy(){
  stop();
  grid.removeEventListener('dragenter',track);
  grid.removeEventListener('dragover',track);
  grid.removeEventListener('dragleave',leave);
  for(const type of ends)window.removeEventListener(type,stop,true);
 }};
}
