import {mkdtempSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir, homedir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';

const root = realpathSync(fileURLToPath(new URL('../',import.meta.url)));
const directory = mkdtempSync(join(realpathSync(tmpdir()),'reefnote-isolated-'));
const probe = join(directory,'protected-example');
writeFileSync(probe,'fiction');
const dev = process.argv[2] === '--dev';
const smoke = process.argv[2] === '--smoke';
const script = smoke ? resolve(process.argv[3]) : join(root,dev?'node_modules/vite/bin/vite.js':'node_modules/vitest/vitest.mjs');
const args = dev?[script,'dev','--host','127.0.0.1','--port','4318','--strictPort']:[script,...process.argv.slice(smoke?4:2)];
if (smoke && (dirname(script)!==join(root,'scripts') || !/\/smoke-[a-z-]+\.mjs$/.test(script))) {
 throw Error('Expected a Reefnote smoke test');
}
const env = {...process.env, NODE_ENV:dev?'development':'test', REEFNOTE_TEST:'1', NOVEL_STUDIO_DB:':memory:',
 DATA_DIR:directory, REEFNOTE_PROBE:probe, REEFNOTE_ISOLATED:'1'};
for(const name of ['NOVEL_STUDIO_PASSWORD','ORIGIN','PORT','HOST','REEFNOTE_TEST_URL','REEFNOTE_URL','BASE_URL','REEFNOTE_SMOKE_AI_URL']) delete env[name];
let binary = process.execPath;
if (process.platform==='darwin') {
 // Enforce the boundary below JavaScript, including native SQLite and child processes.
 const blocked = [join(root,'data'),join(homedir(),'Library/Application Support/Reefnote'),probe];
 const paths=blocked.map(path=>'(subpath '+JSON.stringify(path)+')').join(' ');
 const profile = '(version 1)(allow default)(deny file-read* file-write* '+paths+')'
  + '(deny network-outbound (remote tcp "*:*"))'
  + (smoke||dev?'(allow network-outbound (remote tcp "localhost:*"))(deny network-outbound (remote tcp "*:4317"))':'');
 args.unshift('-p',profile,binary);
 binary='/usr/bin/sandbox-exec';
}
try{
 const result=spawnSync(binary,args,{cwd:root,env,stdio:'inherit'});
 if(result.error)throw result.error;
 process.exitCode=result.status??1;
}finally{
 rmSync(directory,{recursive:true,force:true});
}
