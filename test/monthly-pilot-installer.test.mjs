import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
const script=new URL('../scripts/install-monthly-pilot-vps.sh',import.meta.url);
const unit=readFileSync(new URL('../deploy/systemd/apois-pay-pilot.service.example',import.meta.url),'utf8');
test('PAY160 installer syntax and private unit/launcher consistency (never execute installer)',()=>{
 const content=readFileSync(script,'utf8');
 const sh=spawnSync('bash',['-n',script.pathname],{encoding:'utf8'});
 assert.equal(sh.status,0,sh.stderr);
 for(const name of ['PILOT_PY','OPERATOR_PY','CHECK_PY']){
  const marker="<<'"+name+"'\n";
  const i=content.indexOf(marker);
  assert.ok(i>=0);
  const source=content.slice(i+marker.length).split('\n'+name+'\n')[0];
  const p=spawnSync('python3',['-I','-c','import sys; compile(sys.stdin.read(), "<pilot>", "exec")'],{input:source,encoding:'utf8'});
  assert.equal(p.status,0,p.stderr);
 }
 assert.equal(content.split("<<'PILOT_UNIT'\n")[1].split('\nPILOT_UNIT\n')[0]+'\n',unit);
 for(const line of ['PrivateNetwork=yes','IPAddressDeny=any','Restart=no','MemoryMax=384M','CPUQuota=25%','TasksMax=32','InaccessiblePaths=/opt/apois-pay /etc/apois-pay /var/lib/apois-pay'])assert.ok(unit.includes(line));
 assert.ok(!unit.includes('[Install]'));
});

test('PAY162 actual npm config loading with distinct empty files and isolated HOME, offline',()=>{
 const dir=mkdtempSync(join(tmpdir(),'pay162-npm-'));
 try{
  const user=join(dir,'user.npmrc'),global=join(dir,'global.npmrc');
  writeFileSync(user,'',{mode:0o600});writeFileSync(global,'',{mode:0o600});
  const scriptSource=readFileSync(script,'utf8');
  assert.ok(scriptSource.includes('npm_config_userconfig="$stage/user.npmrc" npm_config_globalconfig="$stage/global.npmrc"'));
  const env={PATH:process.env.PATH,HOME:dir,LC_ALL:'C',npm_config_userconfig:user,npm_config_globalconfig:global,npm_config_cache:join(dir,'cache'),npm_config_registry:'https://registry.npmjs.org/'};
  const result=spawnSync('npm',['--version'],{cwd:dir,env,encoding:'utf8',timeout:10000});
  assert.equal(result.status,0,'npm configuration must load');
  assert.match(result.stdout.trim(),/^\d+\.\d+\.\d+$/);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
