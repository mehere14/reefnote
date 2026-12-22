import {expect,it} from 'vitest';
const {withTitles}=await import('../src/lib/server/ai/theatre-reading');
const names=new Map([['C2','Petra Vale'],['C9','The Signature'],['C10','First Crossing'],['F3','Petra Vale'],['F8','The Signature'],['F9','The Signature']]);
const read=(text:string,source='')=>withTitles(text,names,source);
it('names the source instead of showing the internal label',()=>{
 expect(read('Scene 3 ([C9]) breaks.')).toBe('Scene 3 (The Signature) breaks.');
 expect(read('The shim in [C9] (*The Signature*) flips.')).toBe('The shim in The Signature flips.');
 expect(read('Before the end of [C10]. In [C2] and [C9], the collar moves.')).toBe('Before the end of First Crossing. In Petra Vale and The Signature, the collar moves.');
 expect(read('Since age 16 (F3, F8, F9), she')).toBe('Since age 16 (Petra Vale, The Signature), she');
 expect(read('The age of 54 in F3 can no longer hold')).toBe('The age of 54 in Petra Vale can no longer hold');
});
it('is not confused by the same characters inside an identifier',()=>{
 expect(read('Then C9 breaks.','01MAFC9XYZ')).toBe('Then The Signature breaks.');
});
it('leaves the author’s own words and unknown labels alone',()=>{
 expect(read('He set the C2 charge.','Petra carried the C2 charge.')).toBe('He set the C2 charge.');
 expect(read('Platform B4 and [C99]')).toBe('Platform B4 and [C99]');
});
