import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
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
