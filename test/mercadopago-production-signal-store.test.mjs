import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openProductionSignalStore} from '../src/mercadopago-production-signal-store.mjs';
const dir=()=>mkdtempSync(join(tmpdir(),'apois-pay190-store-'));
const sig=(orderId,resourceKey,deliveryKey)=>({signalAccepted:true,orderId,resourceKey,deliveryKey});
test('PAY190 persists a minimal signal, deduplicates retries and survives reopening',()=>{
 const d=dir(),path=join(d,'signals.sqlite');let s=openProductionSignalStore({databasePath:path});
 try{
  const a=sig('ORDFIXTUREPAY190','a'.repeat(64),'b'.repeat(64));
  assert.equal(s.recordSignal(a,1000).assessment,'signed_signal_stored_only');
  assert.deepEqual(s.counts(),{resources:1,deliveries:1});
  s.close();s=openProductionSignalStore({databasePath:path});
  assert.equal(s.recordSignal(a,2000).assessment,'duplicate_signal');
  const retry=sig('ORDFIXTUREPAY190','a'.repeat(64),'c'.repeat(64));
  assert.equal(s.recordSignal(retry,3000).notificationStored,true);
  assert.deepEqual(s.counts(),{resources:1,deliveries:2});
  assert.equal(statSync(path).mode&0o777,0o600);
 }finally{s.close();rmSync(d,{recursive:true,force:true});}
});
test('PAY190 quarantine is bounded and fails closed without deleting prior records',()=>{
 const d=dir(),path=join(d,'signals.sqlite');const s=openProductionSignalStore({databasePath:path,maxResources:1,maxDeliveries:2});
 try{
  assert.equal(s.recordSignal(sig('ORDFIXTUREPAY190','a'.repeat(64),'b'.repeat(64)),1).notificationStored,true);
  assert.equal(s.recordSignal(sig('ORDFIXTUREPAY190','a'.repeat(64),'c'.repeat(64)),2).notificationStored,true);
  assert.equal(s.recordSignal(sig('ORDFIXTUREPAY190','a'.repeat(64),'d'.repeat(64)),3).assessment,'quarantine_capacity_reached');
  assert.equal(s.recordSignal(sig('ORDFIXTUREPAY191','e'.repeat(64),'f'.repeat(64)),4).assessment,'quarantine_capacity_reached');
  assert.deepEqual(s.counts(),{resources:1,deliveries:2});
 }finally{s.close();rmSync(d,{recursive:true,force:true});}
});
test('PAY190 rejects malformed scope, unsafe paths and resource collisions',()=>{
 const d=dir(),path=join(d,'signals.sqlite');const s=openProductionSignalStore({databasePath:path});
 try{
  assert.equal(s.recordSignal({signalAccepted:true,orderId:'ORD',resourceKey:'x',deliveryKey:'y'},1).assessment,'signal_invalid');
  s.recordSignal(sig('ORDFIXTUREPAY190','a'.repeat(64),'b'.repeat(64)),1);
  assert.throws(()=>s.recordSignal(sig('ORDFIXTUREPAY191','a'.repeat(64),'c'.repeat(64)),2),/Colisão/);
  assert.throws(()=>openProductionSignalStore({databasePath:':memory:'}));
 }finally{s.close();rmSync(d,{recursive:true,force:true});}
});
