import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';

const scriptPath=fileURLToPath(new URL('../scripts/setup/unite-setup.sh',import.meta.url));
const script=readFileSync(scriptPath,'utf8');
const nvmrc=readFileSync(new URL('../.nvmrc',import.meta.url),'utf8').trim();

test('setup script --help exits successfully',()=>{
 const result=spawnSync('bash',[scriptPath,'--help'],{encoding:'utf8'});
 assert.equal(result.status,0,result.stderr);
 assert.match(result.stdout,/Unite developer setup/);
});

test('setup script default Node major matches .nvmrc',()=>{
 const match=script.match(/^NODE_MAJOR_DEFAULT=(\d+)$/m);
 assert.ok(match);
 assert.equal(match[1],nvmrc.replace(/^v/,'').split('.')[0]);
});

test('setup script passes bash syntax validation',()=>{
 const result=spawnSync('bash',['-n',scriptPath],{encoding:'utf8'});
 assert.equal(result.status,0,result.stderr);
});
