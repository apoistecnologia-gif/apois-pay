import test from 'node:test';
import assert from 'node:assert/strict';
import {createProtectionLab,applyProtectionEvent,protectionView} from '../lab/direct-pix-protection.mjs';
const fixture=()=>createProtectionLab({mode:'simulation_only',rideId:'hml-ride',driverId:'hml-driver1',passengerId:'hml-passenger1',fareCents:2000,reserveCents:500,now:0});
let seq=0;
const actor={passenger:'hml-passenger1',driver:'hml-driver1',system:'hml-system',reviewer:'hml-reviewer'};
const act=(s,role,type,now,fields={},extra={})=>applyProtectionEvent(s,{eventId:'hml-event'+(++seq),type,...fields},{mode:'simulation_only',role,actorId:actor[role],now,...extra});
const reserve=()=>act(act(fixture(),'passenger','REPORT_PAYMENT',1,{leg:'reserve'}),'driver','ACK_PAYMENT',2,{leg:'reserve'});
const telemetry=(now,extra={})=>({verified:true,driverId:'hml-driver1',rideId:'hml-ride',observedAt:now,distanceM:10,accuracyM:5,...extra});
const arrival=()=>act(reserve(),'system','ARRIVAL',10000,{}, {telemetry:telemetry(10000)});
test('reservation is credited to fare, only bilateral declaration unlocks approach',()=>{
 const s=fixture();assert.equal(s.legs.balance.amountCents,1500);assert.equal(s.commissionCents,0);assert.equal(s.custody,false);
 const reported=act(s,'passenger','REPORT_PAYMENT',1,{leg:'reserve'});assert.equal(protectionView(reported).canApproach,false);
 assert.equal(protectionView(reserve()).canApproach,true);assert.equal(protectionView(reserve()).bankVerified,false);
 assert.throws(()=>act(s,'driver','ACK_PAYMENT',1,{leg:'reserve'}));
});
test('actors and mode isolated',()=>{
 assert.throws(()=>act(fixture(),'driver','REPORT_PAYMENT',1,{leg:'reserve'}));
 assert.throws(()=>act(fixture(),'passenger','REPORT_PAYMENT',1,{leg:'reserve'},{actorId:'hml-other'}));
 assert.throws(()=>act(fixture(),'passenger','REPORT_PAYMENT',1,{leg:'reserve'},{mode:'production'}));
});
test('expiration and late payment cannot dispatch',()=>{
 const s=act(fixture(),'system','EXPIRE',120000);
 const late=act(s,'passenger','REPORT_PAYMENT',120001,{leg:'reserve'});
 assert.equal(late.phase,'CANCELLED');assert.equal(late.dispute.status,'REVIEW_REQUIRED');
 assert.equal(protectionView(late).canApproach,false);
 assert.throws(()=>act(act(fixture(),'passenger','REPORT_PAYMENT',1,{leg:'reserve'}),'driver','ACK_PAYMENT',120000,{leg:'reserve'}));
});
test('arrival requires fresh matching trusted telemetry and balance plus PIN',()=>{
 assert.throws(()=>act(reserve(),'driver','ARRIVAL',10000,{}, {telemetry:telemetry(10000)}));
 assert.throws(()=>act(reserve(),'system','ARRIVAL',10000,{}, {telemetry:telemetry(10000,{distanceM:200})}));
 assert.throws(()=>act(reserve(),'system','ARRIVAL',30000,{}, {telemetry:telemetry(10000)}));
 const a=arrival();assert.throws(()=>act(a,'system','START',10001,{}, {pinVerified:true}));
 const b=act(act(a,'passenger','REPORT_PAYMENT',10001,{leg:'balance'}),'driver','ACK_PAYMENT',10002,{leg:'balance'});
 assert.throws(()=>act(b,'system','START',10003));
 const c=act(b,'system','START',10003,{}, {pinVerified:true});assert.equal(act(c,'system','COMPLETE',11000).phase,'COMPLETED');
});
test('no-show requires wait, notification and continuous telemetry; no automatic retention',()=>{
 const a=arrival();
 const v=n=>({telemetry:telemetry(n,{notified:true,continuousWaitVerified:true})});
 assert.throws(()=>act(a,'driver','CANCEL',309999,{reason:'NO_SHOW'},v(309999)));
 assert.throws(()=>act(a,'driver','CANCEL',310000,{reason:'NO_SHOW'},{telemetry:telemetry(310000,{notified:true})}));
 const c=act(a,'driver','CANCEL',310000,{reason:'NO_SHOW'},v(310000));assert.equal(c.dispute.status,'REVIEW_REQUIRED');assert.equal(c.refund.amountCents,500);
 assert.throws(()=>act(c,'reviewer','RESOLVE_REVIEW',310001,{refundCents:0},{policyApproved:true,evidenceReviewed:true}));
});
test('driver cancellation requires full acknowledged refund and passenger confirmation',()=>{
 const c=act(reserve(),'driver','CANCEL',3,{reason:'DRIVER_CANCEL'});
 assert.equal(c.refund.amountCents,500);assert.equal(c.refund.bankVerified,false);
 assert.throws(()=>act(c,'passenger','ACK_REFUND',4,{amountCents:500}));
 assert.throws(()=>act(c,'driver','REPORT_REFUND',4,{amountCents:499}));
 const d=act(c,'driver','REPORT_REFUND',4,{amountCents:500});
 const p=act(d,'passenger','ACK_REFUND',5,{amountCents:500});
 assert.equal(p.refund.status,'PASSENGER_DECLARED_RECEIVED');assert.equal(p.refund.bankVerified,false);
});
test('safety cancellation always possible, reported but unacknowledged payment goes to review',()=>{
 const s=act(fixture(),'passenger','REPORT_PAYMENT',1,{leg:'reserve'});
 const c=act(s,'passenger','CANCEL',2,{reason:'SAFETY'});assert.equal(c.phase,'CANCELLED');assert.equal(c.dispute.status,'REVIEW_REQUIRED');assert.equal(c.refund,null);
});
test('idempotent event replay and conflict',()=>{
 const e={eventId:'hml-replay',type:'REPORT_PAYMENT',leg:'reserve'},ctx={mode:'simulation_only',role:'passenger',actorId:actor.passenger,now:1};
 const s=applyProtectionEvent(fixture(),e,ctx);assert.deepEqual(applyProtectionEvent(s,e,ctx),s);
 assert.throws(()=>applyProtectionEvent(s,{...e,leg:'balance'},ctx));
});
