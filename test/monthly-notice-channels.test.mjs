import test from 'node:test';
import assert from 'node:assert/strict';
import {approvedDriverNoticeChannelPolicy,previewDriverNoticeChannels} from '../src/monthly-notice-channels.mjs';
const base={hypotheticalContractId:'hml-notice-contract-a',hypotheticalPartnerId:'hml-notice-driver-a',hypotheticalExpiry:'2027-01-15T15:00:00.000Z',renewalState:'pending_hypothetical',stage:'active_ride',pushCompatibility:'compatible_hypothetical',pushPermission:'allowed_hypothetical'};
const p=(asOf,extra={})=>previewDriverNoticeChannels({...base,asOf,...extra});
test('PAY143 approved 09:00 Brasilia eligibility and immediate expiry preview',()=>{
 const policy=approvedDriverNoticeChannelPolicy();assert.equal(policy.reminderLocalTime,'09:00');assert.equal(policy.primaryChannel,'in_app');assert.equal(policy.complementaryChannel,'push');assert.equal(policy.deliveryEnabled,false);
 for(const day of ['10','14','15']){
  const early=p('2027-01-'+day+'T11:59:59.999Z');assert.equal(early.assessment,'before_notice_time');assert.equal(early.channels.length,0);
  const at=p('2027-01-'+day+'T12:00:00.000Z');assert.equal(at.eligibleHypothetically,true);assert.deepEqual(at.channels.map(c=>c.channel),['in_app','push']);
 }
 const before=p('2027-01-15T14:59:59.999Z');assert.equal(before.candidate,'due_today');
 const at=p('2027-01-15T15:00:00.000Z');assert.equal(at.candidate,'after_expiry');assert.equal(at.eligibleHypothetically,true);
 const earlierExpiry='2027-01-15T08:00:00.000Z';
 assert.equal(p('2027-01-15T07:59:59.999Z',{hypotheticalExpiry:earlierExpiry}).channels.length,0);
 assert.equal(p(earlierExpiry,{hypotheticalExpiry:earlierExpiry}).candidate,'after_expiry');
 assert.equal(p(earlierExpiry,{hypotheticalExpiry:earlierExpiry}).channels.length,2);
 assert.equal(p('2027-01-11T12:00:00.000Z').channels.length,0); // no catch-up for past milestone
 assert.equal(p('2027-01-16T03:00:00.000Z').noticeCenterAvailable,true);
 for(const v of [before,at]){assert.equal(v.continueExistingRide,true);for(const k of ['deliveryEnabled','scheduled','delivered','networkAllowed','accessGranted','enforcementEnabled','interruptActiveWork','settled','bankAuthenticated'])assert.equal(v[k],false);}
});
test('PAY143 in-app remains primary and push is only a conditional separate candidate',()=>{
 const t='2027-01-10T12:00:00.000Z',a=p(t),b=p('2027-01-10T20:00:00.000Z');
 assert.deepEqual(a.channels,b.channels);assert.notEqual(a.channels[0].key,a.channels[1].key);
 assert.equal(a.channels[1].requiresInternalRecord,true);
 for(const x of [{pushCompatibility:'unknown'},{pushCompatibility:'incompatible'},{pushPermission:'denied'},{pushPermission:'unknown'}]){
  const v=p(t,x);assert.deepEqual(v.channels,[a.channels[0]]);
 }
 for(const renewalState of ['uncertain','renewed_hypothetical'])assert.equal(p(t,{renewalState}).channels.length,0);
 const e=p('2027-01-15T15:00:00.000Z'),late=p('2027-02-01T12:00:00.000Z');assert.deepEqual(e.channels,late.channels);
 assert.notEqual(a.channels[0].key,p(t,{hypotheticalPartnerId:'hml-notice-driver-b'}).channels[0].key);
 for(const x of [{pushCompatibility:'verified'},{pushPermission:true},{token:'secret'},{delivered:true}])assert.throws(()=>p(t,x));
 assert.throws(()=>p(t,{hypotheticalContractId:'real-contract'}));
});
