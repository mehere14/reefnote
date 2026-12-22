import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {afterAll} from 'vitest';

if(process.platform==='darwin'){
 let blocked=false;
 try{readFileSync(process.env.REEFNOTE_PROBE!)}catch(e){blocked=(e as NodeJS.ErrnoException).code==='EPERM'}
 if(!blocked)throw Error('Test sandbox unavailable. Run npm test or npm run test:watch.');
}
const dir=mkdtempSync(join(tmpdir(),'reefnote-test-'));
process.env.DATA_DIR=dir;
process.env.NOVEL_STUDIO_DB=':memory:';
process.env.REEFNOTE_TEST='1';
afterAll(()=>rmSync(dir,{recursive:true,force:true}));

