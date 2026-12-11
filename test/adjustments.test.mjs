import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openStore,Conflict} from '../src/store.mjs';
import {simulate} from '../src/financial.mjs';
import {makeServer} from '../src/server.mjs';
import {signature} from '../src/security.mjs';
import {normalizeEvent} from '../src/evidence.mjs';
const input={reference:'fake-order-adjustment',kind:'ride',totalCents:1500,feeCents:15,feePayerId:'fake-driver',recipients:[{id:'fake-driver',role:'driver',grossCents:1500}]};
const keys={admin:'test-admin-'+ 'a'.repeat(32),rides:'test-rides-'+ 'b'.repeat(32),auditor:'test-auditor-'+ 'c'.repeat(32)};
const hook='test-webhook-'+ 'd'.repeat(32),adj='test-adjustment-'+ 'e'.repeat(32);
function create(s){s.register({id:'fake-driver',role:'driver'});return s.create(input,'fake-key').operation;}
function settle(s,op){s.drain();s.ingest({eventId:'fake-settlement',evidence:{...simulate(op),status:'settled',allocations:[{recipientId:'fake-driver',netCents:1485}]}});}
const adjustment=(op,adjustmentId='fake-adjustment',type='refund',amountCents=500)=>({adjustmentId,type,amountCents,currency:'BRL',operationReference:op.reference,providerReference:'sim-'+op.id});
test('ajustes parciais acumulados sem alterar o split; sem execução financeira',t=>{
  const s=openStore(':memory:');t.after(()=>s.close());const op=create(s);
  assert.throws(()=>s.recordAdjustment(adjustment(op)),Conflict);
  settle(s,op);
  assert.throws(()=>s.recordAdjustment({...adjustment(op),providerReference:'wrong'}),Conflict);
  const first=s.recordAdjustment(adjustment(op));assert.equal(first.state,'manual_review');assert.equal(first.custody,false);
  assert.equal(s.recordAdjustment(adjustment(op)).replayed,true);
  assert.throws(()=>s.recordAdjustment(adjustment(op,'fake-adjustment','refund',501)),Conflict);
  assert.throws(()=>s.recordAdjustment(adjustment(op,'too-much','chargeback',1001)),Conflict);
  s.recordAdjustment(adjustment(op,'second','chargeback',1000));
  assert.equal(s.listAdjustments(op.id).summary.totalCents,1500);
  assert.equal(s.listAdjustments(op.id,'fake-adjustment').items.length,1);
  assert.throws(()=>s.recordAdjustment(adjustment(op,'excess','refund',1)),Conflict);
  const projected=s.getReceivables(op.id);
  assert.equal(projected.adjustments.refundCents,500);assert.equal(projected.adjustments.chargebackCents,1000);
  assert.equal(projected.reconciliation,'manual_review');assert.equal(projected.items[0].netCents,1485);
  assert.equal(s.get(op.id).status,'calculated_only');
});
test('ajuste não transforma revisão sem liquidação em estorno',t=>{
  const s=openStore(':memory:');t.after(()=>s.close());const op=create(s);s.drain();
  s.ingest({eventId:'bad',evidence:{...simulate(op),status:'settled',feeCents:0,allocations:[{recipientId:'fake-driver',netCents:1500}]}});
  assert.equal(s.getFinancial(op.id).state,'manual_review');
  assert.throws(()=>s.recordAdjustment(adjustment(op)),Conflict);
});
test('ajustes persistem após reinício e não duplicam',t=>{
  const dir=mkdtempSync(join(tmpdir(),'apois-adjust-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const path=join(dir,'test.sqlite');let s=openStore(path);const op=create(s);settle(s,op);s.recordAdjustment(adjustment(op));s.close();s=openStore(path);
  try{assert.equal(s.recordAdjustment(adjustment(op)).replayed,true);assert.equal(s.listAdjustments(op.id).summary.count,1);}finally{s.close();}
});
test('validação rígida de eventos e ajustes',t=>{
  const s=openStore(':memory:');t.after(()=>s.close());const op=create(s);settle(s,op);
  for(const bad of [{amountCents:0},{amountCents:0.1},{amountCents:-1},{currency:'USD'},{type:'payout'},{card:'fake'}])assert.throws(()=>s.recordAdjustment({...adjustment(op),...bad}));
  const evidence=simulate(op);
  for(const bad of [{grossCents:0.5},{providerReference:[]},{allocations:[{recipientId:{},netCents:1}]},{allocations:Array(101).fill({recipientId:'fake-driver',netCents:1})}])assert.throws(()=>normalizeEvent({eventId:'bad',evidence:{...evidence,...bad}}));
});
test('API: assinatura própria, replay, controle de leitura e rota desabilitada',async t=>{
  const s=openStore(':memory:');const op=create(s);settle(s,op);
  const server=makeServer({store:s,tokens:keys,webhookKey:hook,adjustmentKey:adj});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));s.close();});
  const root='http://127.0.0.1:'+server.address().port,raw=JSON.stringify(adjustment(op)),ts=String(Math.floor(Date.now()/1000));
  const post=(key,time=ts)=>fetch(root+'/v1/adjustments/simulator',{method:'POST',headers:{'Content-Type':'application/json','X-Apois-Timestamp':time,'X-Apois-Signature':signature(key,time,raw)},body:raw});
  assert.equal((await post(hook)).status,401);
  assert.equal((await post(adj,String(Number(ts)-301))).status,401);
  let res=await post(adj);assert.equal(res.status,200);assert.equal((await res.json()).replayed,false);
  res=await post(adj);assert.equal(res.status,200);assert.equal((await res.json()).replayed,true);
  const get=role=>fetch(root+'/v1/adjustments/'+op.id,{headers:{Authorization:'Bearer '+keys[role]}});
  assert.equal((await get('rides')).status,403);
  res=await get('auditor');assert.equal(res.status,200);assert.equal((await res.json()).summary.count,1);
  assert.throws(()=>makeServer({store:s,tokens:keys,webhookKey:hook,adjustmentKey:hook}));
});
