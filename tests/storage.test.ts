import {it,expect} from 'vitest';
import {storage} from '../src/lib/server/storage';
import {readFileSync,openSync} from 'node:fs';
import {realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname} from 'node:path';

it('rejects missing settings and file-backed databases before opening anything',()=>{
 for(const env of [{VITEST:'true'},{NODE_ENV:'test'},{NODE_ENV:'development'},{REEFNOTE_TEST:'1'}]){
  expect(()=>storage(env)).toThrow('in-memory');
  expect(()=>storage({...env,NOVEL_STUDIO_DB:'example.db'})).toThrow('in-memory');
  expect(()=>storage({...env,NOVEL_STUDIO_DB:':memory:'})).toThrow('temporary');
  expect(()=>storage({...env,NOVEL_STUDIO_DB:':memory:',DATA_DIR:process.cwd()})).toThrow('temporary');
 }
});
it('uses an in-memory database and a disposable directory for keys and styles', async()=>{
 const {default:db,dataDirectory}=await import('../src/lib/server/db');
 expect(db.memory).toBe(true);
 expect(dirname(dataDirectory)).toBe(realpathSync(tmpdir()));
});
it.runIf(process.platform==='darwin')('macOS denies reads and writes on the protected dummy file',()=>{
 const file=process.env.REEFNOTE_PROBE!;
 expect(()=>readFileSync(file)).toThrow(/EPERM/);
 expect(()=>openSync(file,'r+')).toThrow(/EPERM/);
});
