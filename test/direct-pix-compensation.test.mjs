import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';
import {quoteCompensation,openCompensationLab,defaultPolicy,crc16,syntheticBrCode} from '../lab/direct-pix-compensation.mjs';
const ctx=(role,now=240000,extra={})=>({mode:'simulation_only',role,actorId:'hml-'+role,now,...extra});
const snap=(extra={})=>({rideId:'hml-ride',passengerId:'hml-passenger',driverId:'hml-driver',fareCents:2000,reason:'PASSENGER_CANCEL',phase:'APPROACHING',paymentStatus:'UNPAID_CONFIRMED',acceptedAt:0,cancelledAt:240000,policyVersion:defaultPolicy.version,policyDisclosed:true,key:'driver@example.invalid',keyVersion:'hml-key1',keyOwnerId:'hml-driver',keyVerified:true,evidence:{evidenceId:'hml-evidence',rideId:'hml-ride',driverId:'hml-driver',verified:true,routeConsistent:true,noDriverFault:true,distanceM:2400,travelMs:240000,observedAt:240000},...extra});
test('R$ 3.20, cap and grace, exemptions, no existing paid ride',()=>{
 assert.equal(quoteCompensation(snap()).amountCents,320);
 assert.equal(quoteCompensation(snap({fareCents:100})).amountCents,100);
 assert.equal(quoteCompensation(snap({evidence:{...snap().evidence,distanceM:10000}})).amountCents,500);
 assert.equal(quoteCompensation(snap({cancelledAt:120000})).amountCents,0);
 for(const reason of ['DRIVER_FAULT','PLATFORM_FAULT','SAFETY','FORCE_MAJEURE','DRIVER_CANCEL'])assert.equal(quoteCompensation(snap({reason})).amountCents,0);
 for(const extra of [{paymentStatus:'PAID'},{policyDisclosed:false},{phase:'IN_PROGRESS'},{evidence:null},{evidence:{...snap().evidence,routeConsistent:false}},{evidence:{...snap().evidence,driverId:'hml-other'}},{evidence:{...snap().evidence,observedAt:0}}])assert.equal(quoteCompensation(snap(extra)).amountCents,0);
});
test('no show requires verified arrival, notification, continuous wait',()=>{
 const e={...snap().evidence,observedAt:540000,arrivalAt:240000,arrivalVerified:true,notificationVerified:true,continuousWaitVerified:true};
 const s=snap({reason:'NO_SHOW',phase:'AT_PICKUP',cancelledAt:540000,evidence:e});
 assert.equal(quoteCompensation(s).amountCents,320);
 assert.equal(quoteCompensation({...s,cancelledAt:539999,evidence:{...e,observedAt:539999}}).amountCents,0);
 assert.equal(quoteCompensation({...s,evidence:{...e,notificationVerified:false}}).amountCents,0);
});
test('persistent unique ride, beneficiary immutable, no real key, repeat safe',()=>{
 const dir=mkdtempSync(join(tmpdir(),'apois-comp-'));let a,b;try{
 a=openCompensationLab({mode:'simulation_only',path:join(dir,'state.sqlite')});const first=a.issue(snap(),ctx('system'));assert.equal(first.amountCents,320);assert.equal(first.key,undefined);a.close();a=null;
 b=openCompensationLab({mode:'simulation_only',path:join(dir,'state.sqlite')});assert.deepEqual(b.issue(snap(),ctx('system')),first);
 assert.throws(()=>b.issue(snap({fareCents:100}),ctx('system')));
 assert.throws(()=>b.issue(snap({rideId:'hml-other',key:'real@gmail.com'}),ctx('system')));
 assert.throws(()=>b.issue(snap({key:'real@gmail.com',reason:'SAFETY'}),ctx('system')));
 assert.throws(()=>b.payment('hml-ride',ctx('driver')));
 assert.throws(()=>b.read('hml-ride',ctx('passenger',240000,{actorId:'hml-other'})));
 const pix=b.payment('hml-ride',ctx('passenger'));assert.equal(pix.payable,false);assert.equal(pix.brCode.slice(-4),crc16(pix.brCode.slice(0,-4)));assert.ok(pix.brCode.includes('54043.20'));assert.equal(pix.txid.length,25);
 assert.equal(b.admission('hml-passenger',ctx('passenger')).allowed,false);
 }finally{a?.close();b?.close();rmSync(dir,{recursive:true,force:true});}
});
test('payment claim unblocks during review, driver declaration, replay and no second Pix',()=>{
 const a=openCompensationLab({mode:'simulation_only'});try{a.issue(snap(),ctx('system'));const e={eventId:'hml-e1',type:'REPORT_PAYMENT',amountCents:320};
 assert.throws(()=>a.event('hml-ride',e,ctx('driver',240001)));
 assert.throws(()=>a.event('hml-ride',{...e,amountCents:319},ctx('passenger',240001)));
 const reported=a.event('hml-ride',e,ctx('passenger',240001));assert.equal(reported.status,'PAYMENT_REPORTED');assert.equal(a.admission('hml-passenger',ctx('passenger',240001)).allowed,true);assert.throws(()=>a.payment('hml-ride',ctx('passenger',240001)));
 const ack=a.event('hml-ride',{eventId:'hml-e2',type:'ACK_PAYMENT',amountCents:320},ctx('driver',240002));assert.equal(ack.status,'DRIVER_DECLARED_RECEIVED');assert.equal(ack.bankVerified,false);assert.deepEqual(a.event('hml-ride',e,ctx('passenger',240003)),reported);assert.throws(()=>a.event('hml-ride',{...e,amountCents:1},ctx('passenger',240003)));
 }finally{a.close();}
});
test('dispute, timeout, independent review, no automatic debt or bank proof',()=>{
 const a=openCompensationLab({mode:'simulation_only'});try{a.issue(snap(),ctx('system'));
 const d=a.event('hml-ride',{eventId:'hml-d',type:'DISPUTE'},ctx('passenger',240001));assert.equal(d.status,'DISPUTED');assert.equal(a.admission('hml-passenger',ctx('passenger',240001)).allowed,true);
 const escalate={eventId:'hml-s',type:'ESCALATE'};assert.throws(()=>a.event('hml-ride',escalate,ctx('system',240002)));
 a.event('hml-ride',escalate,ctx('system',240001+defaultPolicy.reviewMs));
 const review={eventId:'hml-r',type:'REVIEW_WAIVE',decisionId:'hml-decision'};assert.throws(()=>a.event('hml-ride',review,ctx('reviewer',240001+defaultPolicy.reviewMs)));
 const reviewer=ctx('reviewer',240001+defaultPolicy.reviewMs);
 assert.throws(()=>a.event('hml-ride',review,{...reviewer,evidenceReviewed:true}));
 const decision={decisionId:review.decisionId,caseVersion:2,type:review.type,reasonCode:'EVIDENCE_INSUFFICIENT',evidenceIds:['hml-evidence'],paymentUncertain:true};
 const saved=a.recordDecision('hml-ride',decision,reviewer);
 assert.deepEqual(a.recordDecision('hml-ride',decision,reviewer),saved);
 assert.throws(()=>a.recordDecision('hml-ride',{...decision,reasonCode:'EXEMPTION'},reviewer));
 assert.equal(a.event('hml-ride',review,reviewer).status,'WAIVED');
 assert.equal(a.event('hml-ride',review,reviewer).status,'WAIVED');
 assert.throws(()=>a.event('hml-ride',{...review,eventId:'hml-replay'},reviewer));
 }finally{a.close();}
 assert.throws(()=>openCompensationLab({mode:'production'}));assert.throws(()=>syntheticBrCode({key:'real@gmail.com',txid:'TEST',amountCents:100}));
});

test('canonical retry and frozen review policy across reopening',()=>{const dir=mkdtempSync(join(tmpdir(),'apois-policy-')),path=join(dir,'state.sqlite');let a;try{
 a=openCompensationLab({mode:'simulation_only',path,policy:{...defaultPolicy,reviewMs:5000}});const s=snap();const first=a.issue(s,ctx('system'));a.close();
 a=openCompensationLab({mode:'simulation_only',path,policy:{...defaultPolicy,version:'hml-v2',reviewMs:10000,capCents:50}});
 const reordered=Object.fromEntries(Object.entries(s).reverse());reordered.evidence=Object.fromEntries(Object.entries(s.evidence).reverse());
 assert.deepEqual(a.issue(reordered,ctx('system')),first);assert.equal(first.policySnapshot.reviewMs,5000);
 const e={eventId:'hml-policy-dispute',type:'DISPUTE'},v=a.event(s.rideId,e,ctx('passenger',240001));assert.equal(v.reviewDueAt,245001);
 assert.deepEqual(a.event(s.rideId,{type:e.type,eventId:e.eventId},ctx('passenger',240002)),v);
 assert.throws(()=>a.issue({...s,fareCents:100},ctx('system')));
 }finally{a?.close();rmSync(dir,{recursive:true,force:true});}});
