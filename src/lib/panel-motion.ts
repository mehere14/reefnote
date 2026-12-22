import {fly} from 'svelte/transition';
import {cubicOut} from 'svelte/easing';

// Conditional panels use the same timing as the persistent workspace panes.
export function panelMotion(node:Element,kind:'drawer'|'popover'|'pins'='popover'){
 const reduced=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
 const drawer=kind==='drawer';
 return fly(node,{
  duration:reduced?0:drawer?220:160,easing:cubicOut,
  x:drawer?'110%':kind==='pins'?18:0,y:kind==='popover'?8:0,
  opacity:drawer?0.65:0
 });
}
