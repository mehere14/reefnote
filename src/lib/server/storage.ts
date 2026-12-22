import {realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,resolve} from 'node:path';

// Validate before any mkdir, SQLite connection, key generation or library access.
export function storage(env:NodeJS.ProcessEnv=process.env){
 const database=env.NOVEL_STUDIO_DB||resolve('data/novel.db');
 if(env.VITEST||env.REEFNOTE_TEST||env.NODE_ENV==='test'||env.NODE_ENV==='development'){
  if(database!==':memory:')throw Error('Tests require an in-memory database.');
  if(!env.DATA_DIR||dirname(realpathSync(env.DATA_DIR))!==realpathSync(tmpdir()))
   throw Error('Tests require a private temporary data directory.');
  return {database,directory:realpathSync(env.DATA_DIR)};
 }
 return {database,directory:resolve(env.DATA_DIR||'data')};
}

