import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
test('PAY175 runner syntax and fixed sandbox configuration, no VPS execution',()=>{
 const script=new URL('../scripts/run-monthly-journey-vps.sh',import.meta.url);
 const runner=new URL('../scripts/monthly-journey-vps-example.mjs',import.meta.url);
 const s=readFileSync(script,'utf8');
 for(const [command,args] of [['bash',['-n',script.pathname]],[process.execPath,['--check',runner.pathname]]]){
  const r=spawnSync(command,args,{encoding:'utf8'});assert.equal(r.status,0,r.stderr);
 }
 for(const x of ['PrivateNetwork=yes','IPAddressDeny=any','RestrictAddressFamilies=AF_UNIX','ProtectSystem=strict','ReadWritePaths=$dir','/var/lib/apois-pay-pilot/pilot.sqlite','run_phase initialize','run_phase verify'])assert.ok(s.includes(x));
});
