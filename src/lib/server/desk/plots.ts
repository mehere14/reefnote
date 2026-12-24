import db from '../db';
import type {PlotScenes} from '../../desk';

/**
 * Each plot with its scenes. A scene's own plot comes first. A scene without one takes the plot of its beats,
 * from the turning point a beat plays out or the plot lane it sits in. A second copy of a plot counts as the first.
 */
export function scenePlots(novel:string):PlotScenes[]{
 const rows=db.prepare(`WITH found(scene,plot,rank,at) AS(
   SELECT e.scene_id,e.subplot_id,0,e.position FROM elements e JOIN cards s ON s.id=e.scene_id AND s.type='scene' WHERE s.novel_id=@novel AND e.subplot_id IS NOT NULL
   UNION ALL SELECT s.id,t.subplot_id,1,s.position FROM turning_point_beats x JOIN turning_points t ON t.id=x.turning_point_id JOIN cards b ON b.id=x.beat_id JOIN cards s ON s.id=b.parent_id AND s.type='scene' WHERE s.novel_id=@novel
   UNION ALL SELECT s.id,q.plot_id,2,s.position FROM beat_placements p JOIN lanes l ON l.id=p.lane_id JOIN plot_sources q ON q.card_id=l.card_id JOIN cards b ON b.id=p.beat_id JOIN cards s ON s.id=b.parent_id AND s.type='scene' WHERE s.novel_id=@novel)
  SELECT f.scene,n.id plot,n.title FROM found f JOIN subplots n ON n.id=coalesce((SELECT plot_id FROM plot_aliases WHERE alias_id=f.plot),f.plot)
  LEFT JOIN plot_sources o ON o.plot_id=n.id LEFT JOIN cards c ON c.id=o.card_id
  ORDER BY f.rank,c.position IS NULL,c.position,n.title,n.id,f.at,f.scene`).all({novel}) as {scene:string;plot:string;title:string}[];
 const plots=new Map<string,PlotScenes>(),home=new Map<string,{plot:string;also:string[]}>();
 for(const r of rows){
  const at=home.get(r.scene);
  if(at){if(at.plot!==r.plot&&!at.also.includes(r.title))at.also.push(r.title);continue}
  const mine={plot:r.plot,also:[] as string[]};home.set(r.scene,mine);
  if(!plots.has(r.plot))plots.set(r.plot,{title:r.title,scenes:[]});
  plots.get(r.plot)!.scenes.push({id:r.scene,also:mine.also});
 }
 return [...plots.values()];
}
