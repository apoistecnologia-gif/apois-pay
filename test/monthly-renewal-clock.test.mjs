import test from 'node:test';
import assert from 'node:assert/strict';
import {approvedRenewalClockPolicy,previewRenewalWithApprovedClock} from '../src/monthly-renewal-clock.mjs';
const base={hypotheticalFirstIndependentConfirmationAt:'2027-02-12T15:30:00.000Z',hypotheticalProviderCreditAt:null,previousAnchorDay:10,previousPaidThrough:'2027-02-10T15:30:00.000Z',providerClockState:'unavailable_hypothetical'};
const p=extra=>previewRenewalWithApprovedClock({...base,...extra});
test('PAY148 approved fallback uses first hypothetical independent confirmation and preserves prepaid time',()=>{
 const policy=approvedRenewalClockPolicy();assert.equal(policy.policyApproved,true);assert.equal(policy.operationalEnabled,false);
 const late=p({});assert.equal(late.clockBasis,'first_independent_financial_confirmation');assert.equal(late.proposedPeriodStart,base.hypotheticalFirstIndependentConfirmationAt);assert.equal(late.proposedPaidThrough,'2027-03-12T15:30:00.000Z');assert.equal(late.proposedAnchorDay,12);
 const early=p({hypotheticalFirstIndependentConfirmationAt:'2027-02-01T15:30:00.000Z'});assert.equal(early.proposedPeriodStart,base.previousPaidThrough);assert.equal(early.proposedPaidThrough,'2027-03-10T15:30:00.000Z');assert.equal(early.preservesRemainingTime,true);
 const first=p({previousAnchorDay:null,previousPaidThrough:null});assert.equal(first.proposedPeriodStart,base.hypotheticalFirstIndependentConfirmationAt);
 for(const v of [late,early,first])for(const k of ['authorityVerified','persisted','operationalEnabled','bankAuthenticated','settled','accessGranted','renewalApplied','networkAllowed','enforcementEnabled'])assert.equal(v[k],false);
});
test('PAY148 preferred hypothetical provider clock is distinct from operational not-before',()=>{
 const a=p({providerClockState:'available_hypothetical',hypotheticalProviderCreditAt:'2027-02-09T15:30:00.000Z'});
 assert.equal(a.clockBasis,'provider_credit_instant');assert.equal(a.proposedPeriodStart,base.previousPaidThrough);assert.equal(a.proposedPaidThrough,'2027-03-10T15:30:00.000Z');assert.equal(a.operationalNotBeforeHypothetical,base.hypotheticalFirstIndependentConfirmationAt);assert.equal(a.accessGranted,false);
 const b=p({providerClockState:'available_hypothetical',hypotheticalProviderCreditAt:'2027-02-11T15:30:00.000Z'});
 assert.equal(b.proposedPeriodStart,'2027-02-11T15:30:00.000Z');assert.equal(b.proposedPaidThrough,'2027-03-11T15:30:00.000Z');assert.equal(b.operationalNotBeforeHypothetical,base.hypotheticalFirstIndependentConfirmationAt);
 for(const x of [{providerClockState:'uncertain'},{providerClockState:'available_hypothetical'},{hypotheticalProviderCreditAt:'2027-02-10T15:30:00.000Z'},{providerClockState:'available_hypothetical',hypotheticalProviderCreditAt:'2027-02-13T15:30:00.000Z'},{hypotheticalFirstIndependentConfirmationAt:null},{hypotheticalFirstIndependentConfirmationAt:'2027-02-30T15:30:00.000Z'},{bankAuthenticated:true},{observationAt:'2027-02-12T15:30:00.000Z'}])assert.throws(()=>p(x));
});
