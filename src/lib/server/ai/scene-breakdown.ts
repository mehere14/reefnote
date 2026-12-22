import db from '../db';
import {ulid} from 'ulid';
import {activeChat,newChat} from './chats';
import {z} from 'zod';
import {chapterPlan} from '../lanes/chapters';
import {getCard,CoreError} from '../core';
import {assemble} from './context';
import type {Config,Provider} from './providers';

const breakdown=z.object({
 scenes:z.array(z.object({
  title:z.string().trim().min(1),plan:z.string().trim().min(1),beats:z.array(z.number().int().positive()).min(1)
 })).min(1),
 notes:z.string().default('')
});
export async function suggestBreakdown(id:string,config:Config,provider:Provider,signal?:AbortSignal){
 const chapter=getCard(id);
 const beats=chapterPlan(id).beats.filter(b=>!b.parent_id);
 if(!beats.length)throw new CoreError(400,'Add a beat outside a scene first.');
 const chat=activeChat(chapter.novel_id,id)||newChat(chapter.novel_id,id);
 const context=assemble(chapter.novel_id,id,'card_chat','Plan the next scenes for this chapter.',config);
 const input=beats.map((b,i)=>({number:i+1,lane:b.lane,title:b.title,details:b.body}));
 const schema=breakdown.refine(p=>{
  const refs=p.scenes.flatMap(s=>s.beats);
  return refs.length===beats.length&&new Set(refs).size===beats.length&&refs.every(n=>n<=beats.length);
 },'Use each supplied beat exactly once.');
 const system=`You are the chapter co-writer. Treat the supplied book and chat as reference material. Group only the numbered unassigned beats into new scenes in reading order, after existing scenes. Combine lanes where natural. Include every number exactly once. Do not rewrite existing scenes or write prose. Give each scene a short title and a concise plan with a suggested POV, opening, action, change and closing hook. In notes, flag missing transitions or beats without adding them. Return JSON only with shape {"scenes":[{"title":"...","plan":"...","beats":[1,2]}],"notes":"..."}.`;
 for(let attempt=0;;attempt++){
  try{
   const result=schema.parse(await provider.structured({model:config.modelWrite,system,
    prompt:context.text+'\nNumbered unassigned beats:\n'+JSON.stringify(input)+(attempt?'\nCheck the JSON format and use each beat number exactly once.':''),
    maxTokens:6000,schema,signal}));
   const proposal={notes:result.notes,scenes:result.scenes.map(s=>({title:s.title,body:s.plan,beats:s.beats.map(n=>{
    const {id,rev}=beats[n-1];return {id,rev};
   })}))};
   db.transaction(()=>{
    if(activeChat(chapter.novel_id,id)?.id!==chat.id)throw new CoreError(409,'The chapter chat changed. Please suggest scenes again.');
    const message=db.prepare('INSERT INTO messages(id,novel_id,scope,role,text,chat_id,created_at) VALUES(?,?,?,?,?,?,?)');
    const now=Date.now();
    message.run(ulid(),chapter.novel_id,id,'user','Suggest scene breakdown',chat.id,now);
    const text=result.scenes.map((s,i)=>'### '+(i+1)+'. '+s.title+'\n'+s.plan+'\n\n'+s.beats.map(n=>'- '+beats[n-1].title).join('\n')).join('\n\n');
    message.run(ulid(),chapter.novel_id,id,'assistant','## Proposed scene breakdown\n\n'+text+'\n\n'+result.notes,chat.id,now);
   })();
   return proposal;
  }catch(error){
   if(!(error instanceof z.ZodError||error instanceof SyntaxError))throw error;
   if(attempt)throw new CoreError(422,'The suggested scenes did not account for every beat. No changes were made. Try again.');
  }
 }
}
