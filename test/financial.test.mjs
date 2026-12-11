import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openStore,Conflict} from '../src/store.mjs';
import {simulate,transition} from '../src/financial.mjs';
import {signature,verifySignature,authenticate} from '../src/security.mjs';
import {makeServer} from '../src/server.mjs';
const keys={admin:'test-admin-'+ 'a'.repeat(32),rides:'test-rides-'+ 'b'.repeat(32),deliveries:'test-deliveries-'+ 'c'.repeat(32),auditor:'test-auditor-'+ 'd'.repeat(32)};
const hook='test-simulator-'+ 'e'.repeat(32);
const input={reference:'fake-ride',kind:'ride',totalCents:1500,feeCents:15,feePayerId:'fake-driver',recipients:[{id:'fake-driver',role:'driver',grossCents:1500}]};
function create(s){s.register({id:'fake-driver',role:'driver'});return s.create(input,'fake-key').operation;}
function event(op,id='evt-1',patch={}){return {eventId:id,evidence:{...simulate(op),status:'settled',allocations:op.allocations.map(a=>({recipientId:a.recipientId,netCents:a.netCents})),...patch}};}
test('fila atomica e retomada após reinício',t=>{
  const dir=mkdtempSync(join(tmpdir(),'pay-hml-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const path=join(dir,'test.sqlite');let s=openStore(path);const op=create(s);
  assert.equal(s.getFinancial(op.id).state,'queued');s.close();s=openStore(path);
  try{assert.equal(s.drain().state,'pending');assert.equal(s.drain(),null);assert.equal(s.create(input,'fake-key').replayed,true);assert.equal(s.get(op.id).status,'calculated_only');}finally{s.close();}
});
test('evidência vinculada, deduplicação, conflito e regressão',t=>{
  const s=openStore(':memory:');t.after(()=>s.close());const op=create(s);
  assert.throws(()=>s.ingest(event(op)),Conflict);s.drain();
  assert.throws(()=>s.ingest(event(op,'wrong',{providerReference:'wrong'})),Conflict);
  assert.equal(s.ingest(event(op)).state,'settled');assert.equal(s.ingest(event(op)).replayed,true);
  assert.throws(()=>s.ingest(event(op,'evt-1',{feeCents:0})),Conflict);
  assert.equal(s.ingest(event(op,'late',{status:'pending',allocations:[]})).state,'settled');
  assert.equal(s.ingest(event(op,'reverse',{status:'reversed'})).state,'manual_review');
});
test('divergência não liquida',t=>{
  const s=openStore(':memory:');t.after(()=>s.close());const op=create(s);s.drain();
  assert.equal(s.ingest(event(op,'bad',{feeCents:14})).state,'manual_review');
});
test('transições inválidas bloqueadas',()=>{assert.throws(()=>transition('queued','settled'));assert.throws(()=>transition('settled','pending'));});
test('HMAC raw, timestamp e segredos distintos',()=>{
  const raw=Buffer.from('{}'),timestamp='1760000000',now=1760000000000,sig=signature(hook,timestamp,raw);
  assert.equal(verifySignature({key:hook,timestamp,raw,sig,now}),true);
  assert.equal(verifySignature({key:hook,timestamp,raw:Buffer.from(' { }'),sig,now}),false);
  assert.equal(verifySignature({key:hook,timestamp,raw,sig,now:now+301000}),false);
  assert.throws(()=>authenticate({admin:hook,rides:hook}));
});
test('API RBAC, webhook assinado, campos proibidos e painel',async t=>{
  const s=openStore(':memory:');const server=makeServer({store:s,tokens:keys,webhookKey:hook});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));s.close();});
  const root='http://127.0.0.1:'+server.address().port;
  const req=(path,role,method='GET',data)=>fetch(root+path,{method,headers:{Authorization:'Bearer '+keys[role],...(data?{'Content-Type':'application/json','Idempotency-Key':'fake-api-key'}:{})},...(data?{body:JSON.stringify(data)}:{})});
  const op=create(s);s.drain();
  assert.equal((await req('/v1/operations/'+op.id,'deliveries')).status,403);
  assert.equal((await req('/v1/operations/'+op.id,'rides')).status,200);
  assert.equal((await req('/v1/overview','rides')).status,403);
  assert.equal((await req('/v1/overview','auditor')).status,200);
  assert.equal((await req('/v1/operations','auditor','POST',input)).status,403);
  assert.equal((await req('/v1/operations','rides','POST',{...input,cardNumber:'fake'})).status,400);
  assert.equal((await req('/v1/simulation/drain','rides','POST')).status,403);
  assert.equal((await req('/v1/recipients/fake-driver','rides','PATCH',{active:false})).status,403);
  const raw=JSON.stringify(event(op)),timestamp=String(Math.floor(Date.now()/1000));
  const url=root+'/v1/webhooks/simulator';
  assert.equal((await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:raw})).status,401);
  const headers={'Content-Type':'application/json','X-Apois-Timestamp':timestamp,'X-Apois-Signature':signature(hook,timestamp,raw)};
  const response=await fetch(url,{method:'POST',headers,body:raw});assert.equal(response.status,200);assert.equal((await response.json()).state,'settled');
  assert.equal((await (await fetch(url,{method:'POST',headers,body:raw})).json()).replayed,true);
  assert.equal((await req('/v1/financial/'+op.id,'rides')).status,200);
  assert.equal((await fetch(root+'/admin')).status,200);
});
