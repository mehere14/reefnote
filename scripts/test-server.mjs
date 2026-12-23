// Never attach to an existing server, even if a test URL is inherited.
import {createServer} from 'node:http';
import {spawnSync} from 'node:child_process';
import {readFileSync,realpathSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath,pathToFileURL} from 'node:url';

if(process.env.REEFNOTE_ISOLATED!=='1'){
 const runner=fileURLToPath(new URL('./isolated-test.mjs',import.meta.url));
 const result=spawnSync(process.execPath,[runner,'--smoke',...process.argv.slice(1)],{stdio:'inherit'});
 if(result.error)throw result.error;
 process.exit(result.status??1);
}
if(process.platform==='darwin'){
 let denied=false;
 try{readFileSync(process.env.REEFNOTE_PROBE)}catch(e){denied=e.code==='EPERM'}
 if(!denied)throw Error('Browser test sandbox not active');
}
if(process.env.REEFNOTE_TEST!=='1'||process.env.NOVEL_STUDIO_DB!==':memory:'||
   !process.env.DATA_DIR||dirname(realpathSync(process.env.DATA_DIR))!==realpathSync(tmpdir())){
 throw Error('Browser tests require an isolated data directory and in-memory SQLite');
}
if(process.argv[1].endsWith('smoke-auth.mjs'))process.env.NOVEL_STUDIO_PASSWORD='local-test-password';
const server=createServer();
await new Promise((resolve,reject)=>{
 server.once('error',reject);
 server.listen(0,'127.0.0.1',resolve);
});
server.unref();
export const base='http://127.0.0.1:'+server.address().port;
process.env.ORIGIN=base;
process.env.HOST='127.0.0.1';
process.env.PORT=String(server.address().port);
const {handler}=await import(process.env.REEFNOTE_BUILD_DIR?pathToFileURL(resolve(process.env.REEFNOTE_BUILD_DIR,'handler.js')).href:'../build/handler.js');
server.on('request',handler);

