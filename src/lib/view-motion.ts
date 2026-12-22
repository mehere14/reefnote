import {tick} from 'svelte';
import type {OnNavigate} from '@sveltejs/kit';

// Studio and Lanes fetch content after the router has switched components.
let pending:Promise<void>|undefined;
export function trackView(load:Promise<void>){
 pending=load;
}

export function transitionView(navigation:OnNavigate){
 const from=navigation.from?.url,to=navigation.to?.url;
 if(!from||!to||!to.pathname.startsWith('/n/')||!from.pathname.startsWith('/n/'))return;
 if(from.pathname===to.pathname&&from.searchParams.get('subplot')===to.searchParams.get('subplot'))return;
 if(!document.startViewTransition||matchMedia('(prefers-reduced-motion: reduce)').matches)return;
 pending=undefined;
 return new Promise<void>(resume=>{
  const transition=document.startViewTransition(async()=>{
   resume();
   await navigation.complete;
   await tick();
   // Never hold the old snapshot indefinitely on a slow connection.
   if(pending)await Promise.race([pending,new Promise(resolve=>setTimeout(resolve,120))]);
   await tick();
  });
  // A second navigation may skip a transition before it starts.
  transition.ready.catch(()=>resume());
 });
}
