import test from 'node:test';
import assert from 'node:assert/strict';
import {createDisposableMonthlyJourney} from '../lab/monthly-journey-journal.mjs';
const partnerId='hml-pay173-driver-a';
const scenario={partnerId,period:'2027-01',dueDate:'2027-01-31',hypotheticalConfirmationAt:'2027-01-31T15:00:00.000Z',hypotheticalCreditAt:null,providerClockState:'unavailable_hypothetical'};
const observe=(asOf,extra={})=>({partnerId,asOf,profile:'ready',stage:'waiting',pushCompatibility:'compatible_hypothetical',pushPermission:'allowed_hypothetical',...extra});
const safe=v=>{for(const k of ['settled','bankAuthenticated','renewalApplied','accessGranted','enforcementEnabled','delivered','networkAllowed'])assert.equal(v[k],false);};
test('PAY173 fictional renewal plus inbox example survives reopen, rejects replay conflicts, derives current expiry',()=>{
 const j=createDisposableMonthlyJourney();
 try{
  const missing=j.observe(observe('2027-01-30T15:00:00.000Z'));safe(missing);assert.equal(missing.validity.hypotheticalEligible,false);
  const a=j.recordHypothesis(scenario);safe(a);assert.equal(a.proposedPaidThrough,'2027-02-28T15:00:00.000Z');assert.equal(a.proposedAnchorDay,31);
  assert.deepEqual(j.counts(),{examples:1,notices:1});
  const early=j.observe(observe('2027-02-23T11:59:59.000Z'));assert.equal(early.candidates.length,0);
  const notice=j.observe(observe('2027-02-23T12:00:00.000Z'));safe(notice);assert.deepEqual(notice.candidates.map(x=>x.channel),['in_app','push']);
  for(const n of notice.candidates)safe(n);
  j.reopen();assert.deepEqual(j.recordHypothesis(scenario),{...a,replayed:true});
  assert.ok(j.observe(observe('2027-02-23T13:00:00.000Z')).candidates.every(x=>x.replayed));
  assert.deepEqual(j.counts(),{examples:1,notices:3});
  assert.throws(()=>j.recordHypothesis({...scenario,hypotheticalConfirmationAt:'2027-01-31T16:00:00.000Z'}));
  assert.throws(()=>j.recordHypothesis({...scenario,period:'2027-03',dueDate:'2027-03-31'}));
  assert.throws(()=>j.recordHypothesis({...scenario,partnerId:'real-driver'}));
  assert.throws(()=>j.recordHypothesis({...scenario,orderId:'ORDREAL'}));
  assert.deepEqual(j.counts(),{examples:1,notices:3});
  const b=j.recordHypothesis({...scenario,period:'2027-02',dueDate:'2027-02-28',hypotheticalConfirmationAt:'2027-02-24T15:00:00.000Z'});
  safe(b);assert.equal(b.proposedPaidThrough,'2027-03-31T15:00:00.000Z');assert.equal(b.proposedAnchorDay,31);
  const oldExpiry=j.observe(observe('2027-02-28T15:00:00.000Z'));assert.equal(oldExpiry.candidates.length,0);assert.equal(oldExpiry.validity.hypotheticalEligible,true);
  const expired=j.observe(observe('2027-03-31T15:00:00.000Z',{stage:'active_ride',pushPermission:'denied'}));
  assert.equal(expired.validity.hypotheticalEligible,false);assert.equal(expired.validity.continueExistingRide,true);assert.deepEqual(expired.candidates.map(x=>[x.kind,x.channel]),[['after_expiry','in_app']]);
  assert.deepEqual(j.inbox(partnerId).map(n=>n.kind),['renewal_confirmed_example','five_days_before','renewal_confirmed_example','after_expiry']);
  assert.deepEqual(j.inbox('hml-pay173-driver-b'),[]);
  j.reopen();assert.deepEqual(j.counts(),{examples:2,notices:5});
  assert.equal(j.observe(observe('2027-03-31T15:01:00.000Z',{stage:'active_ride',pushPermission:'denied'})).candidates[0].replayed,true);
  assert.throws(()=>j.observe(observe('2027-01-31T15:00:00.000Z')));
  console.log('PAY173_FICTIONAL_JOURNEY_REOPEN_AND_DEDUP_OK');
 }finally{j.close();}
});

test('PAY174 pilot entrypoint refuses arbitrary initialization values and has no caller-selectable path',async()=>{
 const {openPilotMonthlyJourney}=await import('../lab/monthly-journey-journal.mjs');
 assert.throws(()=>openPilotMonthlyJourney({initialize:'true'}));
 // On CI this fixed pilot directory is absent; never create it for a test.
 if(process.getuid()===0)assert.throws(()=>openPilotMonthlyJourney());
 else {
  const {existsSync}=await import('node:fs');
  if(!existsSync('/var/lib/apois-pay-pilot'))assert.throws(()=>openPilotMonthlyJourney());
 }
});
