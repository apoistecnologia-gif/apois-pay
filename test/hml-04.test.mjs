import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {openStore,Conflict} from '../src/store.mjs';
import {simulate} from '../src/financial.mjs';
import {makeServer} from '../src/server.mjs';
import {signature} from '../src/security.mjs';
import {adminSessions,totpAt,fixedWindowLimiter} from '../src/admin-security.mjs';
import {createHmlClient} from '../src/client-hml.mjs';
const keys={admin:'test-admin-'+ 'a'.repeat(32),rides:'test-rides-'+ 'b'.repeat(32),deliveries:'test-deliveries-'+ 'c'.repeat(32),auditor:'test-auditor-'+ 'd'.repeat(32),billing:'test-billing-'+ 'f'.repeat(32)};
const hook='test-webhook-'+ 'e'.repeat(32),reportKey='test-report-'+ 'g'.repeat(32);
const hex='3132333435363738393031323334353637383930';
const input={reference:'hml04-ride',kind:'ride',totalCents:1500,feeCents:15,feePayerId:'fake-driver',recipients:[{id:'fake-driver',role:'driver',grossCents:1500}]};
function setup(t){const s=openStore(':memory:');t.after(()=>s.close());return s;}
function create(s){s.register({id:'fake-driver',role:'driver'});return s.create(input,'fake-key').operation;}
const report=(op,reportId,patch={})=>({reportId,evidence:{...simulate(op),status:'settled',allocations:[{recipientId:'fake-driver',netCents:1485}],...patch}});
test('recebíveis previstos: relatório separado, sem liquidação automática',t=>{
  const s=setup(t),op=create(s);
  assert.equal(s.getReceivables(op.id).reconciliation,'not_reported');
  assert.throws(()=>s.importReport(report(op,'r1')));
  s.drain();
  assert.equal(s.importReport(report(op,'r1')).comparison.result,'matched');
  assert.equal(s.getFinancial(op.id).state,'pending');
  assert.equal(s.getReceivables(op.id).reconciliation,'pending');
  assert.equal(s.importReport(report(op,'r1')).replayed,true);
  assert.throws(()=>s.importReport(report(op,'r1',{feeCents:0})),Conflict);
  s.ingest({eventId:'e1',evidence:report(op,'r1').evidence});
  const result=s.getReceivables(op.id);
  assert.equal(result.reconciliation,'matched_simulated');assert.equal(result.custody,false);
  assert.equal(result.items[0].classification,'expected_only');
  assert.equal(s.importReport(report(op,'r2',{feeCents:0})).comparison.result,'divergent');
  s.importReport(report(op,'r3'));
  assert.equal(s.getReceivables(op.id).reconciliation,'manual_review');
  assert.equal(s.getFinancial(op.id).state,'settled');
  assert.equal(s.listReports(op.id,'r1').length,2);
  assert.equal(s.listReports(op.id)[0].evidence.grossCents,1500);
});
test('TOTP RFC 6238 truncado, sessão, replay, revogação e expiração',()=>{
  let now=59000;assert.equal(totpAt(hex,1),'287082');
  const s=adminSessions(hex,{clock:()=>now,ttl:1000});
  assert.equal(s.issue('bad'),null);
  const first=s.issue('287082');assert.ok(first);assert.ok(s.valid('Bearer '+first.token));
  assert.equal(s.issue('287082'),null);
  s.revoke('Bearer '+first.token);assert.equal(s.valid('Bearer '+first.token),false);
  now=90000;const second=s.issue(totpAt(hex,3));assert.ok(second);
  now+=1001;assert.equal(s.valid('Bearer '+second.token),false);
});
test('limite de requisições reinicia na janela',()=>{
  let now=0;const allow=fixedWindowLimiter({limit:2,windowMs:60000,clock:()=>now});
  assert.equal(allow(),0);assert.equal(allow(),0);assert.equal(allow(),60);now=60000;assert.equal(allow(),0);
});
async function start(t,s,options={}){
  const server=makeServer({store:s,tokens:keys,webhookKey:hook,reportKey,...options});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const root='http://127.0.0.1:'+server.address().port;
  const req=(path,token,method='GET',data,headers={})=>fetch(root+path,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(data?{'Content-Type':'application/json'}:{}),...headers},...(data?{body:JSON.stringify(data)}:{})});
  return {req,root,port:server.address().port};
}
test('API: MFA obrigatório quando habilitado, auditor independente, relatório HMAC separado',async t=>{
  const s=setup(t),op=create(s);s.drain();
  const {req}=await start(t,s,{adminTotpSecret:hex});
  assert.equal((await req('/v1/overview',keys.admin)).status,401);
  assert.equal((await req('/v1/overview',keys.auditor)).status,200);
  const code=totpAt(hex,Math.floor(Date.now()/30000));
  const login=await req('/v1/admin/session',keys.admin,'POST',{code});assert.equal(login.status,200);
  const {token}=await login.json();assert.equal((await req('/v1/overview',token)).status,200);
  assert.equal((await req('/v1/admin/session',keys.admin,'POST',{code})).status,401);
  const body=report(op,'r-api'),raw=JSON.stringify(body),ts=String(Math.floor(Date.now()/1000));
  const sig=k=>({'X-Apois-Timestamp':ts,'X-Apois-Signature':signature(k,ts,raw)});
  assert.equal((await req('/v1/reports/simulator',null,'POST',body,sig(hook))).status,401);
  assert.equal((await req('/v1/reports/simulator',null,'POST',body,sig(reportKey))).status,200);
  assert.equal((await req('/v1/receivables/'+op.id,keys.deliveries)).status,403);
  assert.equal((await req('/v1/receivables/'+op.id,keys.rides)).status,200);
  assert.equal((await req('/v1/reconciliation/'+op.id,keys.rides)).status,403);
  assert.equal((await req('/v1/reconciliation/'+op.id,token)).status,200);
  assert.equal((await req('/v1/admin/session',token,'DELETE')).status,200);
  assert.equal((await req('/v1/overview',token)).status,401);
});
test('API bloqueia tentativas de login e aplica limite geral',async t=>{
  const s=setup(t);const {req}=await start(t,s,{adminTotpSecret:hex,rateLimit:4,loginLimit:2});
  for(let i=0;i<2;i++)assert.equal((await req('/v1/admin/session',keys.admin,'POST',{code:'bad'})).status,401);
  let res=await req('/v1/admin/session',keys.admin,'POST',{code:'bad'});assert.equal(res.status,429);assert.ok(res.headers.get('retry-after'));
  assert.equal((await req('/v1/overview',keys.auditor)).status,200);
  assert.equal((await req('/v1/overview',keys.auditor)).status,429);
});
test('contrato backend HML: Corridas, Entregas, Mensalidades e idempotência isolada',async t=>{
  const s=setup(t);for(const [id,role] of [['fake-driver','driver'],['fake-merchant','merchant'],['fake-courier','courier'],['fake-platform','platform']])s.register({id,role});
  const {port}=await start(t,s);
  const orderId='same-order-identifier';
  const scenarios=[
    ['ride','rides',{orderId,totalCents:1500,feeCents:15,feePayerId:'fake-driver',recipients:input.recipients}],
    ['delivery','deliveries',{orderId,totalCents:3000,feeCents:30,feePayerId:'fake-merchant',recipients:[{id:'fake-merchant',role:'merchant',grossCents:2500},{id:'fake-courier',role:'courier',grossCents:500}]}],
    ['subscription','billing',{orderId,totalCents:9900,feeCents:0,feePayerId:'fake-platform',recipients:[{id:'fake-platform',role:'platform',grossCents:9900}]}]
  ];
  const ids=[];
  for(const [kind,role,order] of scenarios){
    const client=createHmlClient({kind,token:keys[role],port});
    const first=await client.submit(order),again=await client.submit(order);
    assert.equal(first.replayed,false);assert.equal(again.replayed,true);assert.equal(first.operation.id,again.operation.id);
    const detail=await client.inspect(first.operation.id);assert.equal(detail.custody,false);assert.equal(detail.kind,kind);
    assert.ok(detail.items.every(a=>kind==='subscription'||a.role!=='platform'));ids.push(first.operation.id);
    await assert.rejects(client.submit({...order,cardNumber:'fake'}));
    await assert.rejects(client.submit({...order,feeCents:1}),e=>e.status===409);
  }
  assert.equal(new Set(ids).size,3);
  await assert.rejects(createHmlClient({kind:'ride',token:keys.deliveries,port}).inspect(ids[0]),e=>e.status===403);
});
