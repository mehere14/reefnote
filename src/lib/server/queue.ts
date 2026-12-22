type Handler=(payload:any)=>Promise<void>|void;
type Job={kind:string;key:string;payload:any;attempt:number};
const handlers=new Map<string,Handler>(),timers=new Map<string,ReturnType<typeof setTimeout>>();
/** A few at once, so a long reading does not hold up summaries and other work. Kept low for provider rate limits. */
const atOnce=3;
const running=new Set<string>(),ready:Job[]=[];
export function registerJob(kind:string,handler:Handler){handlers.set(kind,handler);}
function drain(){
 while(running.size<atOnce){
  // The same item never runs twice at once.
  const index=ready.findIndex(job=>!running.has(job.key));
  if(index<0)return;
  const [job]=ready.splice(index,1);
  running.add(job.key);
  void run(job);
 }
}
async function run(job:Job){
 try{await handlers.get(job.kind)?.(job.payload)}
 catch(error){
  console.error('Background job failed',job.kind,error);
  if(job.attempt===0){
   const timer=setTimeout(()=>{ready.push({...job,attempt:1});drain()},2000);
   timer.unref?.();
  }
 }finally{running.delete(job.key);drain()}
}
let preview=false;
export function withoutJobs(fn:()=>void){const prior=preview;preview=true;try{fn()}finally{preview=prior}}
export function enqueue(kind:string,key:string,payload:any,delayMs=0){
 if(preview)return;
 clearTimeout(timers.get(key));
 const timer=setTimeout(()=>{
  timers.delete(key);
  const index=ready.findIndex(job=>job.key===key);
  if(index>=0)ready.splice(index,1);
  ready.push({kind,key,payload,attempt:0});
  drain();
 },delayMs);
 timer.unref?.();
 timers.set(key,timer);
}
export function startQueue(){drain()}
