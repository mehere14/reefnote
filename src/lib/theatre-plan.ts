import {z} from 'zod';
export const scenePlan=z.object({
 title:z.string().trim().min(1),purpose:z.string().trim().min(1),viewpoint:z.string().trim().min(1),
 beats:z.array(z.string().trim().min(1)).min(1).max(20)
});
export const placement=z.object({after:z.string(),before:z.string().nullable(),plan:scenePlan});
