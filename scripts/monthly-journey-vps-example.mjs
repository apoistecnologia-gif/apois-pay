// Fixed fictional scenarios, two independently started processes; no HTTP or bank transport.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {assertLoopbackOnly} from '../lab/monthly-journey-network-check.mjs';
import {openPilotMonthlyJourney} from '../lab/monthly-journey-journal.mjs';
const partnerId='hml-pay173-vps-driver';
const scenario={partnerId,period:'2027-01',dueDate:'2027-01-31',hypotheticalConfirmationAt:'2027-01-31T15:00:00.000Z',hypotheticalCreditAt:null,providerClockState:'unavailable_hypothetical'};
const observe=(asOf,extra={})=>({partnerId,asOf,profile:'ready',stage:'waiting',pushCompatibility:'compatible_hypothetical',pushPermission:'allowed_hypothetical',...extra});
const safe=v=>{for(const k of ['bankAuthenticated','settled','renewalApplied','accessGranted','enforcementEnabled','delivered','networkAllowed'])assert.equal(v[k],false);};
const phase=process.argv[2];
assert.equal(process.argv.length,3);
assert.ok(['initialize','verify'].includes(phase));
assert.ok(process.getuid()>0);
// Read namespace-local procfs without opening AF_NETLINK or IP sockets.
assertLoopbackOnly(readFileSync('/proc/self/net/dev','utf8'));
const j=openPilotMonthlyJourney({initialize:phase==='initialize'});
try{
 if(phase==='initialize'){
  assert.deepEqual(j.counts(),{examples:0,notices:0});
  const a=j.recordHypothesis(scenario);safe(a);assert.equal(a.proposedPaidThrough,'2027-02-28T15:00:00.000Z');
  const n=j.observe(observe('2027-02-23T12:00:00.000Z'));safe(n);
  assert.deepEqual(n.candidates.map(x=>x.channel),['in_app','push']);
  assert.deepEqual(j.counts(),{examples:1,notices:3});
  console.log('PAY175_INITIAL_PROCESS_COMMITTED');
 }else{
  assert.deepEqual(j.counts(),{examples:1,notices:3});
  const a=j.recordHypothesis(scenario);safe(a);assert.equal(a.replayed,true);
  assert.ok(j.observe(observe('2027-02-23T13:00:00.000Z')).candidates.every(x=>x.replayed));
  assert.deepEqual(j.counts(),{examples:1,notices:3});
  assert.throws(()=>j.recordHypothesis({...scenario,hypotheticalConfirmationAt:'2027-01-31T16:00:00.000Z'}));
  const b=j.recordHypothesis({...scenario,period:'2027-02',dueDate:'2027-02-28',hypotheticalConfirmationAt:'2027-02-24T15:00:00.000Z'});
  safe(b);assert.equal(b.proposedPaidThrough,'2027-03-31T15:00:00.000Z');
  assert.equal(b.proposedAnchorDay,31);
  const valid=j.observe(observe('2027-02-28T15:00:00.000Z'));
  assert.equal(valid.validity.hypotheticalEligible,true);assert.equal(valid.candidates.length,0);
  const expired=j.observe(observe('2027-03-31T15:00:00.000Z',{stage:'active_ride',pushPermission:'denied'}));
  safe(expired);assert.equal(expired.validity.continueExistingRide,true);
  assert.equal(expired.validity.hypotheticalEligible,false);
  assert.deepEqual(expired.candidates.map(n=>[n.kind,n.channel]),[['after_expiry','in_app']]);
  assert.deepEqual(j.inbox(partnerId).map(n=>n.kind),['renewal_confirmed_example','five_days_before','renewal_confirmed_example','after_expiry']);
  assert.deepEqual(j.inbox('hml-pay173-vps-other'),[]);
  assert.deepEqual(j.counts(),{examples:2,notices:5});
  console.log('PAY175_SECOND_PROCESS_PERSISTENCE_AND_DEDUP_OK');
 }
}finally{j.close();}
