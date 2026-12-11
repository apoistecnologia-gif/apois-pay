import test from 'node:test';
import assert from 'node:assert/strict';
import {monthlyReservationInput} from '../src/monthly-pix-reservation.mjs';
import {evidenceSpecimenScope,specimenObservation} from '../lab/monthly-evidence-specimen.mjs';
import {createDisposableEvidenceSpecimen} from '../lab/monthly-evidence-specimen-journal.mjs';
const input={partnerId:'hml-pay181-driver-a',period:'2027-01',dueDate:'2027-01-31',planId:'driver',provider:'mercadopago'};
const r=monthlyReservationInput(input);
const binding={reference:r.reference,snapshotHash:r.snapshotHash,externalReference:r.externalReference,amountCents:r.amountCents,orderId:'hml-mp-order-pay181-a',paymentId:'hml-mp-payment-pay181-a'};
const reservedAt='2027-01-31T15:00:00.000Z',observedAt='2027-01-31T15:00:01.000Z';
const sample=()=>({id:binding.orderId,external_reference:r.externalReference,type:'online',processing_mode:'automatic',country_code:'BRA',currency:'BRL',total_amount:'99.90',total_paid_amount:'99.90',user_id:'18102',integration_data:{application_id:'18101'},status:'processed',status_detail:'accredited',transactions:{payments:[{id:binding.paymentId,amount:'99.90',paid_amount:'99.90',status:'processed',status_detail:'accredited',payment_method:{id:'pix',type:'bank_transfer',qr_code:'NEVER_PERSIST_RAW_QR'}}]}});
const safety=v=>{for(const k of ['bankAuthenticated','environmentVerified','productionEnabled','settled','accessGranted','renewalApplied','retryAllowed','networkAllowed'])assert.equal(v[k],false);};
test('PAY181 complete specimen stays non-authoritative; missing or divergent fields remain inconclusive',()=>{
 const scope=evidenceSpecimenScope(input,binding);const a={scopeDigest:scope.scopeDigest,reservedAt};
 const evaluate=order=>specimenObservation(input,binding,a,{httpStatus:200,observedAt,order});
 const ok=evaluate(sample());safety(ok);assert.equal(ok.assessment,'complete_fixture_shape_only');
 for(const edit of [o=>delete o.currency,o=>delete o.total_paid_amount,o=>delete o.transactions.payments[0].paid_amount,o=>o.currency='USD',o=>o.live_mode=true,o=>o.user_id='18103',o=>o.transactions.payments[0].id='OTHER',o=>o.transactions.refunds=[{}],o=>o.status='processing']){
  const o=sample();edit(o);const v=evaluate(o);safety(v);assert.equal(v.assessment,'incomplete_or_divergent');
 }
 assert.throws(()=>evidenceSpecimenScope(input,{...binding,orderId:'ORDREAL'}));
 assert.throws(()=>specimenObservation(input,binding,a,{httpStatus:200,observedAt:reservedAt.replace('15:00:00','14:00:00'),order:sample()}));
 assert.ok(!JSON.stringify(ok).includes('NEVER_PERSIST_RAW_QR'));
});
test('PAY181 exclusive attempt and result survive reopen, including interrupted attempt without retry',()=>{
 const j=createDisposableEvidenceSpecimen();
 try{
  assert.equal(j.state(input,binding).assessment,'unreserved');
  assert.throws(()=>j.complete(input,binding,{httpStatus:200,observedAt,order:sample()}));
  j.reserve(input,binding,reservedAt);j.reopen();
  assert.equal(j.state(input,binding).assessment,'reserved_no_retry');
  assert.throws(()=>j.reserve(input,binding,reservedAt));
  const v=j.complete(input,binding,{httpStatus:200,observedAt,order:sample()});safety(v);
  j.reopen();assert.deepEqual(j.state(input,binding).observation,v);
  assert.throws(()=>j.complete(input,binding,{httpStatus:200,observedAt,order:sample()}));
  const i={...input,partnerId:'hml-pay181-driver-b'},b=monthlyReservationInput(i),f={...binding,reference:b.reference,snapshotHash:b.snapshotHash,externalReference:b.externalReference};
  assert.throws(()=>j.reserve(i,f,reservedAt)); // reused fictitious ORD/PAY
  const f2={...f,orderId:'hml-mp-order-pay181-b',paymentId:'hml-mp-payment-pay181-b'};
  j.reserve(i,f2,reservedAt);j.reopen();
  assert.equal(j.state(i,f2).assessment,'reserved_no_retry');
  const fail=j.complete(i,f2,{httpStatus:null,observedAt,order:null});safety(fail);assert.equal(fail.assessment,'transport_or_http_inconclusive');
  assert.throws(()=>j.reserve(i,f2,reservedAt));
  console.log('PAY181_SPECIMEN_ONE_SHOT_AND_NO_AUTHORITY_OK');
 }finally{j.close();}
});
