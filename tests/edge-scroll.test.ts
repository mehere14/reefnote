import {expect,it} from 'vitest';
import {edgeSpeed} from '../src/lib/edge-scroll';

it('accelerates toward either edge and stops in the middle',()=>{
 const speed=(p:number)=>edgeSpeed(p,200,900);
 expect(speed(500)).toBe(0);
 expect(speed(240)).toBeLessThan(0);
 expect(speed(240)).toBe(-speed(860));
 expect(speed(890)).toBeGreaterThan(speed(860));
 expect(speed(100)).toBe(speed(200)); // over the sticky lane labels
 expect(speed(910)).toBe(speed(900));
});

it('keeps a neutral area even on a short grid',()=>{
 expect(edgeSpeed(350,300,400)).toBe(0);
 expect(edgeSpeed(310,300,400)).toBeLessThan(0);
 expect(edgeSpeed(390,300,400)).toBeGreaterThan(0);
 expect(edgeSpeed(310,340,320)).toBe(0);
});
