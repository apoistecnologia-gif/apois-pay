import test from 'node:test';
import assert from 'node:assert/strict';
import {openRideDirectPixLab} from '../lab/ride-direct-pix.mjs';

const ctx=(role,now)=>({mode:'simulation_only',role,actorId:'hml-'+role,now});
function setup({reason='USER_CANCEL',received=2500,report=true,dispute=false}={}){
 const lab=openRideDirectPixLab({mode:'simulation_only'}),rideId='hml-preview-ride';
 lab.createRide({rideId,requestId:'hml-preview-request',passengerId:'hml-passenger',fareCents:2500,fareVersion:'hml-tariff'},ctx('system',0));
 lab.acceptDriver(rideId,'hml-accept',{key:'driver@example.invalid',version:'hml-key',ownerId:'hml-driver',verified:true,holderName:'MOTORISTA HML',city:'BRASILIA'},ctx('driver',1000));
 lab.passengerReady(rideId,'hml-ready',ctx('passenger',2000));
 if(report){lab.reportPayment(rideId,'hml-report',ctx('passenger',3000));lab.driverConfirmPayment(rideId,'hml-receive',received,ctx('driver',4000));}
 if(dispute)lab.dispute(rideId,'hml-dispute','DUPLICATE',ctx('passenger',5000));
 const state=lab.cancel(rideId,'hml-cancel',reason,ctx('passenger',241000));
 const input={expectedVersion:state.version,policyDisclosed:true,phase:'APPROACHING',evidence:{evidenceId:'hml-evidence',rideId,driverId:'hml-driver',verified:true,routeConsistent:true,noDriverFault:true,distanceM:2400,travelMs:240000,observedAt:241000}};
 return {lab,rideId,state,input};
}
test('HML paid cancellation proposal balances declared fare, no new Pix and no mutation',()=>{
 const f=setup();
 try{
 const before=f.lab.history(f.rideId,ctx('reviewer',242000));
 const p=f.lab.previewCancellation(f.rideId,f.input,ctx('reviewer',242000));
 assert.equal(p.proposedCompensationCents,320);assert.equal(p.proposedRefundCents,2180);
 assert.equal(p.proposedRefundCents+p.proposedCompensationCents,2500);
 assert.equal(p.additionalPixCents,0);assert.equal(p.authorization,false);assert.equal(p.bankVerified,false);
 assert.deepEqual(f.lab.history(f.rideId,ctx('reviewer',242000)),before);
 assert.deepEqual(f.lab.read(f.rideId,ctx('reviewer',242000)),f.state);
 assert.throws(()=>f.lab.previewCancellation(f.rideId,f.input,ctx('driver',242000)));
 assert.throws(()=>f.lab.previewCancellation(f.rideId,{...f.input,expectedVersion:0},ctx('reviewer',242000)));
 assert.throws(()=>f.lab.previewCancellation(f.rideId,{...f.input,amountCents:1},ctx('reviewer',242000)));
 }finally{f.lab.close();}
});
test('exemption, missing evidence, cap and lack of policy disclosure',()=>{
 for(const reason of ['SAFETY','DRIVER_CANCEL','PLATFORM_FAULT','USER_CANCEL']){
 const f=setup({reason});try{
 const review=ctx('reviewer',242000);
 if(reason!=='USER_CANCEL'){
 const p=f.lab.previewCancellation(f.rideId,f.input,review);assert.equal(p.proposedCompensationCents,0);assert.equal(p.proposedRefundCents,2500);
 }else{
 for(const input of [{...f.input,evidence:null},{...f.input,policyDisclosed:false},{...f.input,evidence:{...f.input.evidence,driverId:'hml-other'}}]){
 const p=f.lab.previewCancellation(f.rideId,input,review);assert.equal(p.proposedCompensationCents,0);assert.equal(p.proposedRefundCents,2500);}
 const capped=f.lab.previewCancellation(f.rideId,{...f.input,evidence:{...f.input.evidence,distanceM:9000}},review);
 assert.equal(capped.proposedCompensationCents,500);assert.equal(capped.proposedRefundCents,2000);
 }
 }finally{f.lab.close();}
 }
});
test('uncertain, disputed, partial and excess declarations do not yield retention or refund amounts',()=>{
 for(const options of [{report:false},{received:2400},{received:2600},{dispute:true}]){
 const f=setup(options);try{
 const p=f.lab.previewCancellation(f.rideId,f.input,ctx('reviewer',242000));
 assert.equal(p.status,'REVIEW_REQUIRED');assert.equal(p.proposedCompensationCents,null);assert.equal(p.proposedRefundCents,null);assert.equal(p.additionalPixCents,0);
 }finally{f.lab.close();}
 }
});

test('late receipt after cancellation is never proposed as an undisputed prepaid fare',()=>{
 const f=setup({report:false});
 try {
  f.lab.reportPayment(f.rideId,'hml-late-claim',ctx('passenger',242000));
  const late=f.lab.driverConfirmPayment(f.rideId,'hml-late-receipt',2500,ctx('driver',243000));
  const p=f.lab.previewCancellation(f.rideId,{...f.input,expectedVersion:late.version},ctx('reviewer',244000));
  assert.equal(p.status,'REVIEW_REQUIRED');
  assert.equal(p.proposedRefundCents,null);
  assert.equal(p.proposedCompensationCents,null);
  assert.equal(p.mayIssueAdditionalPix,false);
 }finally{f.lab.close();}
});
test('existing refund declaration invalidates the cancellation preview',()=>{
 const f=setup();
 try {
  const refund=f.lab.reportRefund(f.rideId,'hml-full-refund',2500,ctx('driver',242000));
  const p=f.lab.previewCancellation(f.rideId,{...f.input,expectedVersion:refund.version},ctx('reviewer',243000));
  assert.equal(p.status,'REVIEW_REQUIRED');
  assert.equal(p.proposedRefundCents,null);
  assert.equal(p.additionalPixCents,0);
 }finally{f.lab.close();}
});

test('proposal is persisted as audited non-authorizing bilateral acknowledgment, replay safe',()=>{
 const f=setup();
 try{
  const rev=ctx('reviewer',242000);
  const recorded=f.lab.recordCancellationProposal(f.rideId,'hml-proposal',f.input,rev);
  const proposal=recorded.cancellationProposal;
  assert.equal(proposal.proposedRefundCents,2180);
  assert.equal(proposal.authorization,false);
  assert.deepEqual(f.lab.recordCancellationProposal(f.rideId,'hml-proposal',f.input,rev),recorded);
  assert.throws(()=>f.lab.recordCancellationProposal(f.rideId,'hml-proposal-other',{...f.input,expectedVersion:recorded.version},rev));
  assert.throws(()=>f.lab.acknowledgeCancellationProposal(f.rideId,'hml-wrong','hml-proposal',recorded.version,{...ctx('driver',243000),actorId:'hml-other'}));
  assert.throws(()=>f.lab.acknowledgeCancellationProposal(f.rideId,'hml-review','hml-proposal',recorded.version,rev));
  const driver=f.lab.acknowledgeCancellationProposal(f.rideId,'hml-driver-ack','hml-proposal',recorded.version,ctx('driver',243000));
  assert.throws(()=>f.lab.acknowledgeCancellationProposal(f.rideId,'hml-driver-again','hml-proposal',driver.version,ctx('driver',244000)));
  assert.throws(()=>f.lab.acknowledgeCancellationProposal(f.rideId,'hml-stale','hml-proposal',recorded.version,ctx('passenger',244000)));
  const both=f.lab.acknowledgeCancellationProposal(f.rideId,'hml-passenger-ack','hml-proposal',driver.version,ctx('passenger',244000));
  assert.equal(both.cancellationProposal.passengerAcceptedAt,244000);
  assert.equal(both.cancellationProposal.driverAcceptedAt,243000);
  assert.equal(both.paymentStatus,'REVIEW_REQUIRED');assert.equal(both.refund,null);
  assert.equal(both.cancellationProposal.authorization,false);
  assert.equal(f.lab.history(f.rideId,rev).at(-1).details.bothAcknowledged,true);
  assert.throws(()=>f.lab.reportRefund(f.rideId,'hml-partial','2180',ctx('driver',245000)));
  assert.throws(()=>f.lab.reportRefund(f.rideId,'hml-partial-number',2180,ctx('driver',245000)));
 }finally{f.lab.close();}
});
test('intervening refund declaration or late claim invalidates pending proposal',()=>{
 for(const action of ['refund','late']){
 const f=setup();try{
 const recorded=f.lab.recordCancellationProposal(f.rideId,'hml-proposal',f.input,ctx('reviewer',242000));
 const next=action==='refund'?f.lab.reportRefund(f.rideId,'hml-full-refund',2500,ctx('driver',243000)):
   f.lab.reportPayment(f.rideId,'hml-late',ctx('passenger',243000));
 assert.throws(()=>f.lab.acknowledgeCancellationProposal(f.rideId,'hml-ack','hml-proposal',next.version,ctx('driver',244000)));
 assert.equal(f.lab.read(f.rideId,ctx('reviewer',245000)).cancellationProposal.driverAcceptedAt,null);
 }finally{f.lab.close();}
 }
});

function recognized(f){
 const a=f.lab.recordCancellationProposal(f.rideId,'hml-proposal',f.input,ctx('reviewer',242000));
 const b=f.lab.acknowledgeCancellationProposal(f.rideId,'hml-driver-ack','hml-proposal',a.version,ctx('driver',243000));
 return f.lab.acknowledgeCancellationProposal(f.rideId,'hml-passenger-ack','hml-proposal',b.version,ctx('passenger',244000));
}
test('partial refund declarations require both acknowledgments and remain under review',()=>{
 const f=setup();try{
 const both=recognized(f);
 const args=['hml-partial-declare','hml-proposal',both.version,2180,'hml-bank-ref'];
 assert.throws(()=>f.lab.declarePartialRefund(f.rideId,...args,ctx('passenger',245000)));
 assert.throws(()=>f.lab.declarePartialRefund(f.rideId,'hml-wrong-amount','hml-proposal',both.version,2179,'hml-bank-ref',ctx('driver',245000)));
 const a=f.lab.declarePartialRefund(f.rideId,...args,ctx('driver',245000));
 assert.deepEqual(f.lab.declarePartialRefund(f.rideId,...args,ctx('driver',246000)),a);
 assert.equal(a.partialRefundClaim.amountCents,2180);assert.equal(a.partialRefundClaim.bankVerified,false);
 assert.throws(()=>f.lab.reportRefund(f.rideId,'hml-full-conflict',2500,ctx('driver',246000)));
 assert.throws(()=>f.lab.acknowledgePartialRefund(f.rideId,'hml-wrong-ref','hml-other',a.version,2180,ctx('passenger',246000)));
 const b=f.lab.acknowledgePartialRefund(f.rideId,'hml-partial-ack','hml-bank-ref',a.version,2180,ctx('passenger',246000));
 assert.equal(b.partialRefundClaim.acknowledgedAt,246000);
 assert.equal(b.partialRefundClaim.authorization,false);assert.equal(b.paymentStatus,'REVIEW_REQUIRED');assert.equal(b.refund,null);
 assert.equal(f.lab.reviewQueue(ctx('reviewer',247000)).length,1);
 }finally{f.lab.close();}
});
test('late payment and intervening events invalidate partial refund acknowledgment',()=>{
 const f=setup();try{
 const both=recognized(f);
 const a=f.lab.declarePartialRefund(f.rideId,'hml-partial-declare','hml-proposal',both.version,2180,'hml-bank-ref',ctx('driver',245000));
 const late=f.lab.reportPayment(f.rideId,'hml-late-new',ctx('passenger',246000));
 assert.throws(()=>f.lab.acknowledgePartialRefund(f.rideId,'hml-partial-ack','hml-bank-ref',late.version,2180,ctx('passenger',247000)));
 assert.equal(f.lab.read(f.rideId,ctx('reviewer',247000)).partialRefundClaim.acknowledgedAt,null);
 assert.throws(()=>f.lab.reportRefund(f.rideId,'hml-full-conflict',2500,ctx('driver',247000)));
 }finally{f.lab.close();}
});

test('late payment after full refund acknowledgment reopens review without rewriting original payment',()=>{
 const f=setup();try{
 const refunded=f.lab.reportRefund(f.rideId,'hml-full-refund',2500,ctx('driver',242000));
 const closed=f.lab.acknowledgeRefund(f.rideId,'hml-full-ack',2500,ctx('passenger',243000));
 const late=f.lab.reportPayment(f.rideId,'hml-late-second',ctx('passenger',244000));
 assert.equal(late.paymentStatus,'REVIEW_REQUIRED');assert.equal(late.paymentClaimLate,true);
 assert.equal(late.paymentReportedAt,3000);assert.deepEqual(late.refund,closed.refund);
 const receipt=f.lab.driverConfirmPayment(f.rideId,'hml-late-second-receipt',1200,ctx('driver',245000));
 assert.equal(receipt.driverDeclaredAmountCents,2500);assert.equal(receipt.driverDeclaredAt,4000);
 assert.deepEqual(receipt.refund,closed.refund);
 assert.equal(receipt.reviewReason,'ADDITIONAL_RECEIPT_REQUIRES_RECONCILIATION');
 assert.equal(f.lab.history(f.rideId,ctx('reviewer',246000)).at(-1).details.claimedAmountCents,1200);
 assert.equal(f.lab.reviewQueue(ctx('reviewer',246000)).length,1);
 assert.throws(()=>f.lab.reportRefund(f.rideId,'hml-repeat-refund',2500,ctx('driver',246000)));
 assert.throws(()=>f.lab.payment(f.rideId,ctx('passenger',246000)));
 assert.equal(receipt.bankVerified,false);
 }finally{f.lab.close();}
});
test('contest after full refund declaration preserves refund and prevents automatic acknowledgment',()=>{
 const f=setup();try{
 const refunded=f.lab.reportRefund(f.rideId,'hml-full-refund',2500,ctx('driver',242000));
 const dispute=f.lab.dispute(f.rideId,'hml-refund-dispute','OTHER',ctx('passenger',243000));
 assert.equal(dispute.paymentStatus,'REVIEW_REQUIRED');assert.deepEqual(dispute.refund,refunded.refund);
 assert.throws(()=>f.lab.acknowledgeRefund(f.rideId,'hml-full-ack',2500,ctx('passenger',244000)));
 assert.throws(()=>f.lab.reportRefund(f.rideId,'hml-full-repeat',2500,ctx('driver',244000)));
 }finally{f.lab.close();}
});
test('uncertain receipt or disputed fare cannot use routine full refund declaration',()=>{
 for(const options of [{received:2400},{received:2600},{dispute:true}]){
  const f=setup(options);try{
   assert.throws(()=>f.lab.reportRefund(f.rideId,'hml-uncertain-refund',options.received??2500,ctx('driver',242000)));
   assert.equal(f.lab.read(f.rideId,ctx('reviewer',243000)).refund,null);
  }finally{f.lab.close();}
 }
 const f=setup({report:false});try{
  f.lab.reportPayment(f.rideId,'hml-late-first',ctx('passenger',242000));
  f.lab.driverConfirmPayment(f.rideId,'hml-late-first-receipt',2500,ctx('driver',243000));
  assert.throws(()=>f.lab.reportRefund(f.rideId,'hml-late-refund',2500,ctx('driver',244000)));
 }finally{f.lab.close();}
});

test('reviewer exception bundle is version-bound and never sums ambiguous claims',()=>{
 const f=setup();try{
  f.lab.reportRefund(f.rideId,'hml-full-refund',2500,ctx('driver',242000));
  f.lab.acknowledgeRefund(f.rideId,'hml-full-ack',2500,ctx('passenger',243000));
  f.lab.reportPayment(f.rideId,'hml-late-payment',ctx('passenger',244000));
  f.lab.driverConfirmPayment(f.rideId,'hml-late-receipt-a',1200,ctx('driver',245000));
  const state=f.lab.driverConfirmPayment(f.rideId,'hml-late-receipt-b',1200,ctx('driver',246000));
  const rev=ctx('reviewer',247000),before=f.lab.history(f.rideId,rev);
  const result=f.lab.exceptionReview(f.rideId,state.version,rev);
  assert.deepEqual(result.flags,['LATE_PAYMENT','FULL_REFUND_DECLARED']);
  assert.equal(result.firstDeclaredReceiptCents,2500);
  assert.equal(result.fullRefund.amountCents,2500);
  assert.equal(result.additionalReceiptClaims.length,2);
  assert.ok(result.additionalReceiptClaims.every(x=>x.claimedAmountCents===1200&&x.bankVerified===false));
  assert.equal(result.verifiedNetCents,null);assert.equal(result.authorization,false);assert.equal(result.additionalPixCents,0);
  assert.deepEqual(f.lab.history(f.rideId,rev),before);
  assert.deepEqual(f.lab.read(f.rideId,rev),state);
  assert.throws(()=>f.lab.exceptionReview(f.rideId,state.version-1,rev));
  assert.throws(()=>f.lab.exceptionReview(f.rideId,state.version,ctx('driver',247000)));
 }finally{f.lab.close();}
});
