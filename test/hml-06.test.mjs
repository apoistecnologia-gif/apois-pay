import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {openStore} from '../src/store.mjs';
import {makeServer} from '../src/server.mjs';
import {quoteTariff} from '../src/tariffs.mjs';
import {createAsaasSandboxReader} from '../src/asaas-sandbox.mjs';
import {monitorSnapshot} from '../src/monitoring.mjs';
import {assertReadOnlyProvider} from '../src/provider-readiness.mjs';
const op={kind:'ride',totalCents:1500,feeCents:0,feePayerId:'hml-driver',recipients:[{id:'hml-driver',role:'driver',grossCents:1500}]};
const tariff={id:'hml-pix-example',fixedCents:5,basisPoints:125,payerId:'hml-driver'};
test('tarifa PSP fictícia: arredondamento inteiro, conservação e ausência de comissão',()=>{
  const q=quoteTariff({operation:op,tariff});
  assert.equal(q.variableCents,19);assert.equal(q.split.feeCents,24);assert.equal(q.split.netCents,1476);assert.equal(q.commissionCents,0);
  for(const t of [{...tariff,id:'production'},{...tariff,payerId:'platform'},{...tariff,basisPoints:10001},{...tariff,fixedCents:1501},{...tariff,commission:10}])assert.throws(()=>quoteTariff({operation:op,tariff:t}));
  assert.throws(()=>quoteTariff({operation:{...op,feeCents:1},tariff}));
});
test('monitoramento preserva montantes acima de MAX_SAFE_INTEGER sem arredondamento',()=>{
  const result=monitorSnapshot([{kind:'ride',state:'queued',n:2,gross:'18014398509481982',fee:'0'}],{n:2,oldest:null},0,0);
  assert.equal(result.byKind.ride.grossCents,'18014398509481982');assert.equal(result.byKind.subscription.grossCents,'0');assert.equal(result.custody,false);
});
test('API: monitoramento global restrito e cotação por modalidade',async t=>{
  const s=openStore(':memory:');s.register({id:'hml-driver',role:'driver'});s.create({...op,reference:'hml-a'},'hml-key');
  const keys={admin:'test-admin-'+ 'a'.repeat(32),rides:'test-rides-'+ 'b'.repeat(32),auditor:'test-auditor-'+ 'c'.repeat(32),deliveries:'test-deliveries-'+ 'd'.repeat(32)};
  const server=makeServer({store:s,tokens:keys});server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));s.close();});
  const root='http://127.0.0.1:'+server.address().port;
  const req=(path,role,data)=>fetch(root+path,{method:data?'POST':'GET',headers:{Authorization:'Bearer '+keys[role],...(data?{'Content-Type':'application/json'}:{})},...(data?{body:JSON.stringify(data)}:{})});
  assert.equal((await req('/v1/monitoring','rides')).status,403);
  assert.equal((await req('/v1/providers/readiness','rides')).status,403);
  const readiness=await (await req('/v1/providers/readiness','auditor')).json();
  assert.equal(readiness.items.length,5);assert.ok(readiness.items.every(x=>!x.productionEnabled&&!x.externalWrites&&!x.authenticatedTest));
  const mp=readiness.items.find(x=>x.provider==='mercadopago');assert.equal(mp.transport,'blocked');assert.equal(mp.purpose,'own_driver_membership');assert.equal(mp.credentialValidation,'pending');assert.deepEqual(mp.historicalHmlEvidence,{date:'2026-12-10',source:'owner_reported_hml',issuance:'observed',authenticatedRead:'observed',webhookBinding:'observed',settlement:'not_verified',inspectionPersistence:'owner_reported_persisted',inspectionClassification:'inspection_only',explicitTestMode:'not_confirmed',lookupAuthorization:'consumed'});assert.equal(mp.authenticatedTest,false);assert.equal(mp.productionEnabled,false);assert.equal(mp.externalWrites,false);assert.equal(mp.settlement,'unverified');assert.ok(readiness.items.filter(x=>x.provider!=='mercadopago').every(x=>!Object.hasOwn(x,'historicalHmlEvidence')));assert.equal(mp.issuanceEnabled,false);assert.equal(mp.automaticDebitAllowed,false);assert.equal(mp.custody,false);assert.equal(mp.split,'not_applicable');assert.throws(()=>assertReadOnlyProvider('mercadopago'));
  const res=await req('/v1/monitoring','auditor');assert.equal(res.status,200);const m=await res.json();
  assert.equal(m.byKind.ride.grossCents,'1500');assert.equal(m.queue.pending,1);assert.ok(m.queue.oldestCreatedAt);
  assert.equal((await req('/v1/tariffs/preview','deliveries',{operation:op,tariff})).status,403);
  assert.equal((await req('/v1/tariffs/preview','rides',{operation:op,tariff})).status,200);
  s.drain();assert.equal(s.monitoring().queue.pending,0);
  assert.equal(s.monitoring().byKind.ride.states.pending,1);
});
test('Asaas: somente endpoint oficial sandbox de status; nenhuma chamada real',async()=>{
  let calls=0;const apiKey='test-sandbox-'+ 'a'.repeat(32);
  assert.throws(()=>createAsaasSandboxReader({apiKey}));
  const reader=createAsaasSandboxReader({enabled:true,apiKey,fetchImpl:async(url,opts)=>{
    calls++;assert.equal(url,'https://api-sandbox.asaas.com/v3/payments/pay_fake1/status');assert.equal(opts.method,'GET');assert.equal(opts.redirect,'error');assert.equal(opts.headers.access_token,apiKey);assert.equal(opts.body,undefined);
    return new Response(JSON.stringify({status:'PENDING',card:'must-not-return'}));
  }});
  await assert.rejects(reader.status('https://api.asaas.com/v3/payments/pay_x/status'));
  await assert.rejects(reader.status('pay_a/../transfer'));
  assert.equal(calls,0);
  assert.deepEqual(await reader.status('pay_fake1'),{provider:'asaas',mode:'sandbox_read_only',paymentId:'pay_fake1',status:'PENDING',evidenceTrust:'unverified',custody:false});
  assert.equal(calls,1);
  assert.equal(reader.create,undefined);
  const invalid=createAsaasSandboxReader({enabled:true,apiKey,fetchImpl:async()=>new Response('x'.repeat(5000))});
  await assert.rejects(invalid.status('pay_fake1'));
});

test('Asaas: consulta de split individual GET, identidade e status não verificado',async()=>{
 const apiKey='test-sandbox-'+ 'a'.repeat(32);let calls=0;
 const reader=createAsaasSandboxReader({enabled:true,apiKey,fetchImpl:async(url,opts)=>{
   calls++;assert.match(url,/^https:\/\/api-sandbox\.asaas\.com\/v3\/payments\/splits\/(paid|received)\/split_fake1$/);
   assert.equal(opts.method,'GET');assert.equal(opts.redirect,'error');assert.equal(opts.body,undefined);
   return new Response(JSON.stringify({id:'split_fake1',status:'DONE',walletId:'must-not-return'}));
 }});
 await assert.rejects(reader.splitStatus('paid','../transfer'));
 await assert.rejects(reader.splitStatus('other','split_fake1'));
 assert.equal(calls,0);
 for(const direction of ['paid','received']){
   const result=await reader.splitStatus(direction,'split_fake1');
   assert.equal(result.status,'DONE');assert.equal(result.evidenceTrust,'unverified');assert.equal(result.walletId,undefined);assert.equal(result.custody,false);
 }
 assert.equal(calls,2);
 const wrong=createAsaasSandboxReader({enabled:true,apiKey,fetchImpl:async()=>new Response(JSON.stringify({id:'other',status:'DONE'}))});
 await assert.rejects(wrong.splitStatus('paid','split_fake1'));
});
