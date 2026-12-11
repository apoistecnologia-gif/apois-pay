import test from 'node:test';import assert from 'node:assert/strict';
import {monthlyPlanCatalog,previewMonthlyDue,monthlyNoticeWindow,monthlyNoticeItem,monthlyNoticeCursor,readMonthlyNoticeCursor,previewDriverValidity,previewIndividualDriverRenewal,previewAnchoredDriverRenewal} from '../src/monthly-plan-catalog.mjs';
import {subscriptionView} from '../src/c6/journal.mjs';
test('historical plan reference preserves prices and leaves policy controls disabled',()=>{const c=monthlyPlanCatalog();assert.deepEqual(c.plans.map(p=>p.monthlyCents),[9990,6990,4990]);assert.deepEqual(c.plans[0].legacyCents,[4990,5990]);assert.equal(c.commissionBasisPoints,0);assert.ok(Object.values(c.parameters).every(x=>x===null));assert.ok(Object.values(c.controls).every(x=>x===false));assert.throws(()=>{c.plans[0].monthlyCents=1;});});
test('due preview uses calendar days across month/year/leap dates without enforcing access',()=>{const check=(today,dueDate,reconciliation='no_receipt')=>previewMonthlyDue({today,dueDate,reconciliation});assert.equal(check('2026-12-31','2027-01-01').daysUntilDue,1);assert.equal(check('2028-02-28','2028-03-01').daysUntilDue,2);assert.equal(check('2026-12-15','2026-12-15').calendarStatus,'due_today');const late=check('2027-01-01','2026-12-31');assert.equal(late.assessment,'past_due_unverified');assert.equal(late.enforcementEnabled,false);assert.equal(late.noticeScheduled,false);assert.equal(check('2027-01-01','2026-12-31','review_required').assessment,'manual_review');assert.equal(check('2027-01-01','2026-12-31','matched_simulated').assessment,'receipt_observed_simulated');assert.throws(()=>check('2026-02-30','2026-03-01'));});
test('journal preview is not payment or access authorization',()=>{const r={reference:'hml-plan-month',partner_id:'hml-plan-partner',period:'2026-12',amount_cents:1000,due_date:'2026-12-15'};const v=subscriptionView(r,[],'2026-12-16');assert.equal(v.duePreview.daysUntilDue,-1);assert.equal(v.accessPreview.blockNewWork,false);assert.equal(v.settled,false);assert.equal(v.amountCents,1000);});

test('explicit notice preview window, date bounds and review classification never schedule delivery',()=>{const w=monthlyNoticeWindow('3','2026-12-30');assert.equal(w.dueTo,'2027-01-02');assert.equal(w.deliveryEnabled,false);assert.equal(w.policyApproved,false);for(const v of ['',0,'0','31','01'])assert.throws(()=>monthlyNoticeWindow(v,'2026-12-30'));const base={reference:'hml-ref',partnerId:'hml-partner',period:'2027-01',dueDate:'2027-01-01'};for(const [reconciliation,expected] of [['no_receipt','candidate_preview'],['matched_simulated','receipt_observed_no_notice'],['review_required','review_only']]){const i=monthlyNoticeItem({...base,duePreview:previewMonthlyDue({today:'2026-12-30',dueDate:base.dueDate,reconciliation})});assert.equal(i.classification,expected);assert.equal(i.scheduled,false);assert.equal(i.delivered,false);}});

test('notice cursor binds calendar day, filter and window; a stale cursor must restart',()=>{const w=monthlyNoticeWindow('7','2026-12-31'),token=monthlyNoticeCursor('hml-ref',w,'hml-partner');assert.equal(readMonthlyNoticeCursor(token,w,'hml-partner'),'hml-ref');for(const [other,partner] of [[monthlyNoticeWindow('7','2027-01-01'),'hml-partner'],[monthlyNoticeWindow('3','2026-12-31'),'hml-partner'],[w,'hml-other']])assert.throws(()=>readMonthlyNoticeCursor(token,other,partner));assert.throws(()=>readMonthlyNoticeCursor('hml-ref',w,'hml-partner'));assert.throws(()=>readMonthlyNoticeCursor(token+'=',w,'hml-partner'));});

test('hypothetical validity comparison preserves active ride and never authorizes access',()=>{const base={asOf:'2026-12-15T12:00:00.000Z',paidThrough:'2026-12-15T12:00:01.000Z',profile:'ready',receipt:'hypothetical_valid',stage:'waiting'};const ok=previewDriverValidity(base);assert.equal(ok.hypotheticalEligible,true);assert.equal(ok.accessGranted,false);const boundary=previewDriverValidity({...base,paidThrough:base.asOf,stage:'active_ride'});assert.equal(boundary.hypotheticalEligible,false);assert.equal(boundary.continueExistingRide,true);assert.equal(boundary.interruptActiveWork,false);assert.equal(boundary.blockNewWork,false);assert.deepEqual(boundary.reasons,['paid_period_expired']);assert.equal(previewDriverValidity({...base,profile:'not_ready'}).hypotheticalEligible,false);assert.equal(previewDriverValidity({...base,receipt:'divergent'}).hypotheticalEligible,false);assert.equal(previewDriverValidity({...base,receipt:'missing',paidThrough:''}).hypotheticalEligible,false);assert.throws(()=>previewDriverValidity({...base,receipt:'missing'}));assert.throws(()=>previewDriverValidity({...base,accessGranted:true}));assert.throws(()=>previewDriverValidity({...base,asOf:'2026-02-30T00:00:00.000Z'}));});

test('individual monthly renewal preserves remaining time and starts late renewal at hypothetical confirmation',()=>{
 const preview=(confirmed,previous=null)=>previewIndividualDriverRenewal({hypotheticalConfirmedAt:confirmed,previousPaidThrough:previous});
 const dec='2026-12-10T15:30:00.000Z',jan='2027-01-10T15:30:00.000Z',feb='2027-02-10T15:30:00.000Z';
 const first=preview(dec);assert.equal(first.proposedPeriodStart,dec);assert.equal(first.proposedPaidThrough,jan);
 const early=preview('2026-12-30T12:00:00.000Z',jan);assert.equal(early.proposedPeriodStart,jan);assert.equal(early.proposedPaidThrough,feb);assert.equal(early.preservesRemainingTime,true);
 const equal=preview(jan,jan);assert.equal(equal.proposedPaidThrough,feb);assert.equal(equal.preservesRemainingTime,false);
 const late=preview('2027-01-14T09:30:00.000Z',jan);assert.equal(late.proposedPeriodStart,'2027-01-14T09:30:00.000Z');assert.equal(late.proposedPaidThrough,'2027-02-14T09:30:00.000Z');
 for(const result of [first,early,equal,late])for(const k of ['bankAuthenticated','settled','accessGranted','enforcementEnabled','renewalApplied','networkAllowed'])assert.equal(result[k],false);
 assert.deepEqual(preview(dec),first);
});
test('individual monthly renewal preview clamps calendar boundaries in UTC and rejects invalid input',()=>{
 const preview=(confirmed,previous=null)=>previewIndividualDriverRenewal({hypotheticalConfirmedAt:confirmed,previousPaidThrough:previous});
 for(const [start,end] of [
 ['2027-01-31T23:59:59.999Z','2027-02-28T23:59:59.999Z'],
 ['2028-01-31T00:00:00.000Z','2028-02-29T00:00:00.000Z'],
 ['2028-02-29T00:00:00.000Z','2028-03-29T00:00:00.000Z'],
 ['2027-03-31T12:00:00.000Z','2027-04-30T12:00:00.000Z'],
 ['2026-12-31T12:00:00.000Z','2027-01-31T12:00:00.000Z']
 ])assert.equal(preview(start).proposedPaidThrough,end);
 for(const invalid of ['2027-02-30T00:00:00.000Z','2027-01-01','2027-01-01T00:00:00.000-03:00','2099-12-31T00:00:00.000Z',null])assert.throws(()=>preview(invalid));
 assert.throws(()=>preview('2027-01-01T00:00:00.000Z',''));
 assert.throws(()=>previewIndividualDriverRenewal({hypotheticalConfirmedAt:'2027-01-01T00:00:00.000Z',previousPaidThrough:null,accessGranted:true}));
});

test('approved anchored renewal restores day 31 after short months without losing prepaid time',()=>{
 const p=(confirmed,previous=null,anchor=null)=>previewAnchoredDriverRenewal({hypotheticalConfirmedAt:confirmed,previousPaidThrough:previous,previousAnchorDay:anchor});
 const first=p('2027-01-31T15:00:00.000Z');
 assert.equal(first.proposedAnchorDay,31);assert.equal(first.proposedLocalDueDate,'2027-02-28');
 const feb=p('2027-02-10T15:00:00.000Z',first.proposedPaidThrough,first.proposedAnchorDay);
 assert.equal(feb.proposedLocalDueDate,'2027-03-31');assert.equal(feb.proposedPeriodStart,first.proposedPaidThrough);assert.equal(feb.preservesRemainingTime,true);
 const march=p(feb.proposedPaidThrough,feb.proposedPaidThrough,feb.proposedAnchorDay);
 assert.equal(march.proposedLocalDueDate,'2027-04-30');assert.equal(march.preservesAnniversary,true);
 const april=p(march.proposedPaidThrough,march.proposedPaidThrough,march.proposedAnchorDay);
 assert.equal(april.proposedLocalDueDate,'2027-05-31');assert.equal(april.proposedAnchorDay,31);
 for(const v of [first,feb,march,april])for(const k of ['bankAuthenticated','settled','accessGranted','enforcementEnabled','renewalApplied','networkAllowed'])assert.equal(v[k],false);
});
test('anchored renewal respects Brasilia calendar midnight, leap year, late reset and exact instant',()=>{
 const p=(confirmed,previous=null,anchor=null)=>previewAnchoredDriverRenewal({hypotheticalConfirmedAt:confirmed,previousPaidThrough:previous,previousAnchorDay:anchor});
 const a=p('2028-02-01T02:30:00.000Z'); // Jan 31, 23:30 local
 assert.equal(a.proposedAnchorDay,31);assert.equal(a.proposedLocalDueDate,'2028-02-29');assert.equal(a.proposedPaidThrough,'2028-03-01T02:30:00.000Z');
 const onDate=p('2028-03-01T02:45:00.000Z',a.proposedPaidThrough,31);
 assert.equal(onDate.proposedLocalDueDate,'2028-03-31');assert.equal(onDate.proposedPeriodStart,'2028-03-01T02:45:00.000Z');assert.equal(onDate.preservesRemainingTime,false);
 const late=p('2028-03-01T03:00:00.000Z',a.proposedPaidThrough,31);
 assert.equal(late.proposedAnchorDay,1);assert.equal(late.proposedLocalDueDate,'2028-04-01');assert.equal(late.preservesAnniversary,false);
 assert.equal(p('2027-12-31T23:00:00.000Z').proposedLocalDueDate,'2028-01-31');
 for(const day of [29,30,31]){
  const first=p('2027-01-'+day+'T15:00:00.000Z');
  assert.equal(first.proposedLocalDueDate,'2027-02-28');
  assert.equal(p(first.proposedPaidThrough,first.proposedPaidThrough,day).proposedLocalDueDate,'2027-03-'+day);
 }
 for(const anchor of [null,0,32,'31',27])assert.throws(()=>p(a.proposedPaidThrough,a.proposedPaidThrough,anchor));
 assert.throws(()=>p('2028-01-01T00:00:00.000Z',null,31));
 assert.throws(()=>p('2027-02-30T00:00:00.000Z'));
 assert.throws(()=>p('2099-12-31T23:00:00.000Z'));
 assert.throws(()=>previewAnchoredDriverRenewal({hypotheticalConfirmedAt:'2028-01-01T03:00:00.000Z',previousPaidThrough:null,previousAnchorDay:null,settled:true}));
});


test('approved driver notice milestones use Brasilia dates and exact expiry, without delivery',async()=>{
 const {approvedDriverNoticePolicy,previewApprovedDriverNotice}=await import('../src/monthly-plan-catalog.mjs');
 const policy=approvedDriverNoticePolicy();
 assert.deepEqual(policy.leadDays,[5,1,0]);assert.equal(policy.afterExpiry,true);assert.equal(policy.policyApproved,true);assert.equal(policy.deliveryEnabled,false);assert.equal(policy.scope,'new_driver_contracts');
 assert.throws(()=>policy.leadDays.push(7));
 const base={hypotheticalExpiry:'2028-03-01T02:30:00.000Z',renewalState:'pending_hypothetical',stage:'active_ride'};
 const preview=(asOf,extra={})=>previewApprovedDriverNotice({...base,asOf,...extra});
 for(const [instant,candidate,days] of [
 ['2028-02-24T02:59:59.999Z',null,6],
 ['2028-02-24T03:00:00.000Z','five_days_before',5],
 ['2028-02-25T03:00:00.000Z',null,4],
 ['2028-02-28T03:00:00.000Z','one_day_before',1],
 ['2028-02-29T03:00:00.000Z','due_today',0],
 ['2028-03-01T02:29:59.999Z','due_today',0],
 ['2028-03-01T02:30:00.000Z','after_expiry',0],
 ['2028-03-01T03:00:00.000Z','after_expiry',-1]
 ]){
  const v=preview(instant);assert.equal(v.candidate,candidate);assert.equal(v.daysUntilDue,days);assert.equal(v.localDueDate,'2028-02-29');assert.equal(v.continueExistingRide,true);
  for(const k of ['scheduled','delivered','deliveryEnabled','bankAuthenticated','settled','accessGranted','enforcementEnabled','blockNewWork','interruptActiveWork','networkAllowed'])assert.equal(v[k],false);
 }
 for(const renewalState of ['renewed_hypothetical','uncertain'])for(const t of ['2028-02-24T03:00:00.000Z','2028-03-01T03:00:00.000Z'])assert.equal(preview(t,{renewalState}).candidate,null);
 assert.equal(preview('2028-03-01T03:00:00.000Z',{stage:'offline'}).continueExistingRide,false);
 assert.equal(preview('2027-12-27T03:00:00.000Z',{hypotheticalExpiry:'2028-01-01T15:00:00.000Z'}).candidate,'five_days_before');
 for(const x of [{renewalState:'paid'},{stage:'invalid'},{hypotheticalExpiry:null},{accessGranted:true},{asOf:'2028-02-30T03:00:00.000Z'}])assert.throws(()=>preview('2028-02-24T03:00:00.000Z',x));
 assert.deepEqual(preview('2028-02-24T03:00:00.000Z'),preview('2028-02-24T03:00:00.000Z'));
});
