import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
test('PAY192 wrapper is syntax-valid and uses transient Unix socket, not production paths',()=>{
 const file=new URL('../scripts/prove-production-events-vps.sh',import.meta.url);
 const s=readFileSync(file,'utf8');
 const result=spawnSync('bash',['-n',file.pathname],{encoding:'utf8'});
 assert.equal(result.status,0,result.stderr);
 for(const marker of ['--socket-property=FileDescriptorName=ingress','--socket-property=SocketGroup=www-data','-p DynamicUser=yes','-p PrivateNetwork=yes','-p RestrictAddressFamilies=AF_UNIX','runuser -u nobody','runuser -u www-data','PAY192_EXISTING_SERVICE_PIDS_UNCHANGED'])assert.ok(s.includes(marker));
 for(const forbidden of ['systemctl enable','systemctl restart','systemctl reload','certbot','api.mercadopago.com','npm ci'])assert.ok(!s.includes(forbidden));
});
