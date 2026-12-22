import {z} from 'zod';
import {cleanDraft} from '../../theatre';

export const checkpointSchema=z.object({
 scene:z.string(),rev:z.number().int(),plan:z.string(),completed:z.number().int().positive(),text:z.string().min(1)
});
type Checkpoint=z.infer<typeof checkpointSchema>;
type Segment={id:string;rev:number;title:string;body:string;position:number};

export async function draftInTheatre(scene:Segment,beats:Segment[],resume:Checkpoint|undefined,
 generate:(instruction:string)=>Promise<string>,emit:(event:string,data:unknown)=>void,signal:AbortSignal){
 const ordered=[...beats].sort((a,b)=>a.position-b.position||a.id.localeCompare(b.id));
 const plan=JSON.stringify(ordered.map(b=>[b.id,b.rev]));
 if(resume&&(resume.scene!==scene.id||resume.rev!==scene.rev||resume.plan!==plan||resume.completed>=ordered.length))
  throw Error('The scene or beat order changed. Start a fresh draft.');
 let prose=resume?.text||'';
 if(prose)emit('text',prose);
 const count=Math.max(ordered.length,1);
 for(let i=resume?.completed||0;i<count;i++){
  signal.throwIfAborted();
  emit('progress',{message:'Writing '+(i+1)+' of '+count+(ordered[i]?' · '+ordered[i].title:'')});
  const instruction=count===1?'Write one complete scene through the final beat.':
   'Write only segment '+(i+1)+' of '+count+' covering '+ordered[i].title+': '+ordered[i].body+
   (i+1===count?' Land the scene ending.':' Do not resolve later beats.')+
   '\nContinue from this working copy. Do not repeat any of it.\n'+prose;
  const part=cleanDraft(await generate(instruction));
  signal.throwIfAborted();
  if(prose&&prose.endsWith(part.split(/\n\s*\n/)[0].trim()))throw Error('The next segment repeated the previous ending. Retry from the last completed beat.');
  prose+=(prose?'\n\n':'')+part;
  if(i+1<count)emit('checkpoint',{scene:scene.id,rev:scene.rev,plan,completed:i+1,text:prose});
 }
 return prose;
}
