import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
test('PAY194 dormant staging script is syntax valid and never registers or starts a service',()=>{
 const file=new URL('../scripts/stage-production-events-vps.sh',import.meta.url),s=readFileSync(file,'utf8');
 assert.equal(spawnSync('bash',['-n',file.pathname]).status,0);
 for(const v of ['useradd --system --user-group','/usr/sbin/nologin','mkdir -m 0700 -- "$state"','git hash-object "$code/$f"','PAY194_CONFIG_AND_STATE_EMPTY','PAY194_UNITS_NOT_REGISTERED_NO_LISTENER','PAY194_EXISTING_SERVICE_PIDS_UNCHANGED'])assert.ok(s.includes(v));
 for(const v of ['systemctl start','systemctl enable','systemctl restart','systemctl reload','systemctl daemon-reload','systemd-run','certbot','npm ci','api.mercadopago.com'])assert.ok(!s.includes(v));
 assert.ok(s.includes('deploy/systemd/apois-pay-events.{service,socket}.example'));
});
