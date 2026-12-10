import test from 'node:test';
import assert from 'node:assert/strict';
import {openStore} from '../src/store.mjs';
import {prepareReservedMonthlyPix} from '../src/mercadopago-reserved-monthly.mjs';
const input={partnerId:'hml-reserved-mp-driver',period:'2026-12',dueDate:'2026-12-15',planId:'driver',provider:'mercadopago'};
test('prepare exact Orders preview from persisted SQLite reservation; retry is deterministic',async()=>{
 const store=openStore(':memory:');
 try{
  const r=store.reserveMonthlyPix(input);
  const a=await prepareReservedMonthlyPix(store,r.reference);
  const b=await prepareReservedMonthlyPix(store,r.reference);
  assert.deepEqual(a,b);
  assert.equal(a.amountCents,9990);
  assert.equal(a.body.total_amount,'99.90');
  assert.equal(a.body.transactions.payments[0].amount,'99.90');
  assert.deepEqual(a.body.transactions.payments[0].payment_method,{id:'pix',type:'bank_transfer'});
  assert.equal(a.body.external_reference,r.externalReference);
  assert.equal(a.snapshotHash,r.snapshotHash);
  assert.equal(a.obligationKey,r.obligationKey);
  assert.equal(a.period,r.period);
  assert.equal(a.dueDate,r.dueDate);
  for(const k of ['networkAllowed','issuanceEnabled','orderCreated','automaticDebitAllowed','bankAuthenticated','settled','accessGranted'])assert.equal(a[k],false);
  assert.deepEqual(store.getMonthlyPixReservation(r.reference),Object.fromEntries(Object.entries(r).filter(([k])=>k!=='replayed')));
  assert.throws(()=>store.getMonthlyPixFixtureBinding(r.reference));
  const c=store.reserveMonthlyPix({...input,partnerId:'hml-reserved-mp-second'});
  assert.notEqual((await prepareReservedMonthlyPix(store,c.reference)).idempotencyKey,a.idempotencyKey);
  const d=store.reserveMonthlyPix({...input,partnerId:'hml-reserved-c6',provider:'c6bank'});
  await assert.rejects(prepareReservedMonthlyPix(store,d.reference));
  await assert.rejects(prepareReservedMonthlyPix(store,'hml-monthly-'+'a'.repeat(32)));
  await assert.rejects(prepareReservedMonthlyPix(store,{reference:r.reference,amountCents:1}));
 }finally{store.close();}
});
test('async store adapter and all snapshot/financial flags fail closed',async()=>{
 const s=openStore(':memory:');
 try{
  const r=s.reserveMonthlyPix(input), row=s.getMonthlyPixReservation(r.reference);
  assert.equal((await prepareReservedMonthlyPix({getMonthlyPixReservation:async()=>row},r.reference)).reservationVerified,true);
  for(const patch of [
   {amountCents:5000},{period:'2027-01'},{dueDate:'2026-12-16'},
   {partnerId:'hml-other'},{obligationKey:'b'.repeat(64)},
   {snapshotHash:'c'.repeat(64)},{externalReference:'hml-mp-'+'d'.repeat(32)},
   {reference:'hml-monthly-'+'e'.repeat(32)},{networkAllowed:true},
   {issuanceEnabled:true},{bankAuthenticated:true},{settled:true},{accessGranted:true},
   {mode:'other'}, {provider:'c6bank'}
  ])await assert.rejects(prepareReservedMonthlyPix({getMonthlyPixReservation:async()=>({...row,...patch})},r.reference));
 }finally{s.close();}
});
