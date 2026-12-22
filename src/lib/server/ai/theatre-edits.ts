import {z} from 'zod';

/** Checked replacements in saved prose. Nothing here calls a model or writes to the book. */
const text=z.string().trim().min(1).max(20000);
export const editsSchema=z.object({edits:z.array(z.object({find:text,replace:text,kind:z.enum(['style','fact']),why:z.string().trim().max(3000).default('')})).max(60)});
export type Draft=z.infer<typeof editsSchema>['edits'][number];

/** Find a quotation in prose, allowing only for quote marks and spacing. Offsets refer to the original text. */
export function locate(prose:string,quote:string){
 const source=quote.trim().replace(/[.*+?^${}()|[\]\\]/g,'\\$&').replace(/[“”"]/g,'[“”"]').replace(/[‘’']/g,'[‘’\']').replace(/\s+/g,'\\s+');
 const found=source?[...prose.matchAll(new RegExp(source,'g'))]:[];
 return found.length===1?{start:found[0].index,end:found[0].index+found[0][0].length}:{found:found.length};
}
