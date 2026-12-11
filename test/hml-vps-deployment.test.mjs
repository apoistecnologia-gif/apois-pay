import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const unit=readFileSync(new URL('../deploy/systemd/apois-pay-hml.service',import.meta.url),'utf8');
const installer=readFileSync(new URL('../scripts/install-hml-vps.sh',import.meta.url),'utf8');
const docs=readFileSync(new URL('../docs/HML-VPS-DEPLOYMENT.md',import.meta.url),'utf8');
test('HML systemd service is isolated, unprivileged and persistent',()=>{
 assert.match(unit,/^User=apois-pay$/m);
 assert.match(unit,/^Group=apois-pay$/m);
 assert.match(unit,/^EnvironmentFile=\/etc\/apois-pay\/apois-pay\.env$/m);
 assert.match(unit,/^ExecStart=\/usr\/local\/bin\/node \/opt\/apois-pay\/src\/server\.mjs$/m);
 assert.match(unit,/^StateDirectory=apois-pay$/m);
 assert.match(unit,/^ProtectSystem=strict$/m);
 assert.match(unit,/^NoNewPrivileges=true$/m);
 assert.match(unit,/^PrivateTmp=true$/m);
 assert.match(unit,/^Restart=on-failure$/m);
 assert.doesNotMatch(unit,/(?:0\.0\.0\.0|:::\d|nginx|iptables|ufw)/i);
});
test('installer pins source, verifies official Node 24 checksum and keeps payment ingress disabled',()=>{
 assert.match(installer,/APP_COMMIT="[0-9a-f]{40}"/);
 assert.match(installer,/startswith\("v24\."\)/);
 assert.match(installer,/sha256sum --check --status/);
 assert.match(installer,/git -C "\$APP_DIR" fetch --quiet --depth=1 origin "\$APP_COMMIT"/);
 assert.match(installer,/APOIS_PAY_MERCADOPAGO_TEST_WEBHOOK_ENABLED=false/);
 assert.match(installer,/APOIS_PAY_MERCADOPAGO_TEST_WEBHOOK_CONFIRM=false/);
 assert.match(installer,/127\.0\.0\.1:3215/);
 assert.match(installer,/ADMIN_TOTP_SECRET_BASE32/);
 assert.doesNotMatch(installer,/systemctl\s+(?:restart|reload)\s+nginx|ufw\s|iptables\s|APOIS_PAY_MERCADOPAGO_TEST_WEBHOOK_ENABLED=true/);
});
test('installer waits for the exact loopback listener before proceeding',()=>{
 const start=installer.indexOf('systemctl start apois-pay-hml.service');
 const end=installer.indexOf('HEALTH=""',start);
 assert.ok(start>=0&&end>start);
 const readiness=installer.slice(start,end);
 assert.match(readiness,/for attempt in \$\(seq 1 20\); do/);
 assert.match(readiness,/ss -lntH/);
 assert.match(readiness,/systemctl is-active --quiet apois-pay-hml\.service/);
 assert.match(readiness,/127\.0\.0\.1:3215/);
 assert.ok(readiness.indexOf('for attempt')<readiness.indexOf('Listener loopback não ficou pronto'));
});
test('deployment documentation forbids public route and production activation in this phase',()=>{
 assert.match(docs,/127\.0\.0\.1:3215/);
 assert.match(docs,/Não ativar Webhooks Mercado Pago|webhook.*disabled/i);
 assert.match(docs,/Nginx/i);
 assert.match(docs,/Produção permanece bloqueada|no production/i);
});
