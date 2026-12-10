import {pgTestPort} from '../lab/pg-test-port.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { openPgRideDirectPixLab } from '../lab/ride-direct-pix-pg.mjs';

const enabled = process.env.APOIS_PAY_PG_TEST === '1';
const actors = { system: 'hml-system', passenger: 'hml-pg-passenger', driver: 'hml-pg-driver', reviewer: 'hml-reviewer' };
const ctx = (role, now = 1000, extra = {}) => ({ mode: 'simulation_only', role, actorId: actors[role], now, ...extra });
const key = () => ({
  key: 'motorista-pg@example.invalid', version: 'hml-pg-driver-key-v1', ownerId: actors.driver,
  verified: true, holderName: 'MOTORISTA HML', city: 'BRASILIA'
});
const ride = (rideId = 'hml-pg-ride-1', requestId = 'hml-pg-request-1') => ({
  rideId, requestId, passengerId: actors.passenger, fareCents: 3775, fareVersion: 'hml-pg-tariff-v1'
});
const config = () => ({ mode: 'simulation_only', password: process.env.APOIS_PAY_HML_APP_PASSWORD });

test('PostgreSQL HML: concurrent create/accept/ready, one immutable Pix, driver receipt and PIN gate', { skip: !enabled }, async () => {
  const lab = openPgRideDirectPixLab(config());
  try {
    const created = await Promise.all(Array.from({ length: 5 }, () => lab.createRide(ride(), ctx('system'))));
    assert.ok(created.every(x => x.rideId === created[0].rideId && x.fareCents === 3775));
    await assert.rejects(lab.acceptDriver('hml-pg-ride-1','hml-pg-self-accept',{...key(),ownerId:actors.passenger},ctx('driver',2000,{actorId:actors.passenger})),/própria corrida/);
    const accepted = await Promise.all(Array.from({ length: 5 }, () =>
      lab.acceptDriver('hml-pg-ride-1', 'hml-pg-accept', key(), ctx('driver', 2000))));
    assert.ok(accepted.every(x => x.driverId === actors.driver));
    await assert.rejects(lab.passengerReady('hml-pg-ride-1','hml-pg-stale-ready',ctx('passenger',1999)),/anterior/);
    assert.equal((await lab.read('hml-pg-ride-1',ctx('passenger'))).paymentStatus,'NOT_CREATED');
    const ready = await Promise.all(Array.from({ length: 5 }, () =>
      lab.passengerReady('hml-pg-ride-1', 'hml-pg-ready', ctx('passenger', 3000))));
    assert.ok(ready.every(x => x.txid === ready[0].txid));
    const pix = await lab.payment('hml-pg-ride-1', ctx('passenger'));
    assert.equal(pix.amountCents, 3775);
    assert.equal(pix.payeeId, actors.driver);
    assert.equal(pix.payable, false);
    assert.equal(pix.qrType, 'STATIC');
    assert.ok(pix.brCode.startsWith('00020126'));
    assert.equal(pix.bankVerified, false);
    assert.equal(pix.brCode.slice(-4), (await import('../lab/ride-direct-pix.mjs')).crc16(pix.brCode.slice(0, -4)));
    await assert.rejects(lab.startRide('hml-pg-ride-1', 'hml-pg-start-early', ctx('system', 4000, { pinVerified: true })));
    await lab.reportPayment('hml-pg-ride-1', 'hml-pg-payment-report', ctx('passenger', 5000));
    const received = await lab.driverConfirmPayment('hml-pg-ride-1', 'hml-pg-driver-receipt', 3775, ctx('driver', 6000));
    assert.equal(received.paymentStatus, 'DRIVER_DECLARED_RECEIVED');
    assert.equal(received.bankVerified, false);
    await assert.rejects(lab.startRide('hml-pg-ride-1', 'hml-pg-start-no-pin', ctx('system', 7000)));
    const started = await lab.startRide('hml-pg-ride-1', 'hml-pg-start', ctx('system', 8000, { pinVerified: true }));
    assert.equal(started.rideStatus, 'IN_PROGRESS');
    assert.equal(started.bankVerified, false);
    assert.equal((await lab.completeRide('hml-pg-ride-1', 'hml-pg-complete', ctx('system', 9000))).rideStatus, 'COMPLETED');
    assert.equal((await lab.history('hml-pg-ride-1', ctx('passenger'))).length, 6);
  } finally { await lab.close(); }
});

test('PostgreSQL HML: cancellation after static QR, late payment and refund declarations stay in review', { skip: !enabled }, async () => {
  const lab = openPgRideDirectPixLab(config());
  try {
    await lab.createRide(ride('hml-pg-cancel-ride', 'hml-pg-cancel-request'), ctx('system'));
    await lab.acceptDriver('hml-pg-cancel-ride', 'hml-pg-cancel-accept', key(), ctx('driver', 2000));
    await lab.passengerReady('hml-pg-cancel-ride', 'hml-pg-cancel-ready', ctx('passenger', 3000));
    const cancelled = await lab.cancel('hml-pg-cancel-ride', 'hml-pg-cancel-event', 'USER_CANCEL', ctx('passenger', 4000));
    assert.equal(cancelled.paymentStatus, 'REVIEW_REQUIRED');
    assert.equal(cancelled.reviewReason, 'STATIC_QR_MAY_REMAIN_PAYABLE');
    await assert.rejects(lab.payment('hml-pg-cancel-ride', ctx('passenger', 5000)));
    await lab.reportPayment('hml-pg-cancel-ride', 'hml-pg-late-report', ctx('passenger', 6000));
    const late = await lab.driverConfirmPayment('hml-pg-cancel-ride', 'hml-pg-late-receipt', 3775, ctx('driver', 7000));
    assert.equal(late.paymentStatus, 'REVIEW_REQUIRED');
    assert.equal(late.bankVerified, false);
    assert.equal((await lab.reviewQueue(ctx('reviewer', 8000))).length, 1);
  } finally { await lab.close(); }
});

test('PostgreSQL HML: direct SQL cannot rewrite fare, recipient, BR Code or append-only events', { skip: !enabled }, async () => {
  const lab = openPgRideDirectPixLab(config());
  await lab.createRide(ride('hml-pg-guard-ride', 'hml-pg-guard-request'), ctx('system'));
  await lab.acceptDriver('hml-pg-guard-ride', 'hml-pg-guard-accept', key(), ctx('driver', 2000));
  await lab.passengerReady('hml-pg-guard-ride', 'hml-pg-guard-ready', ctx('passenger', 3000));
  await lab.close();
  const { Pool } = await import('pg');
  const pool = new Pool({
    host: '127.0.0.1', port:pgTestPort(), database: 'apois_pay_hml',
    user: 'apois_pay_app', password: process.env.APOIS_PAY_HML_APP_PASSWORD
  });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL ROLE apois_pay_runtime');
    await assert.rejects(client.query("UPDATE apois_pay_hml.ride_direct_pix SET fare_cents=1 WHERE ride_id='hml-pg-guard-ride'"));
    await assert.rejects(client.query("UPDATE apois_pay_hml.ride_direct_pix SET pix_key='outro@example.invalid' WHERE ride_id='hml-pg-guard-ride'"));
    await assert.rejects(client.query("UPDATE apois_pay_hml.ride_direct_pix SET br_code='tampered' WHERE ride_id='hml-pg-guard-ride'"));
    await assert.rejects(client.query("DELETE FROM apois_pay_hml.ride_direct_pix_events WHERE ride_id='hml-pg-guard-ride'"));
    await client.query('ROLLBACK');
  } finally { client.release(); await pool.end(); }
});


test('PG authenticated actor boundary: concurrent replay, wrong actors, cancellation, revocation', {skip: !enabled}, async () => {
  const lab=openPgRideDirectPixLab(config());
  const {createRidePixActorBoundary}=await import('../lab/ride-direct-pix-actor.mjs');
  const rideId='hml-pg-actor-ride';
  let now=1000;
  const actor=(role)=>ctx(role,now);
  try {
    await lab.createRide(ride(rideId,'hml-pg-actor-request'),actor('system'));
    now++;
    await lab.acceptDriver(rideId,'hml-pg-actor-accept',key(),actor('driver'));
    const host=createRidePixActorBoundary({lab,environment:'simulation_only',clock:()=>now,ttlMs:100});
    const p=host.issueSession({role:'passenger',actorId:actors.passenger});
    const d=host.issueSession({role:'driver',actorId:actors.driver});
    const other=host.issueSession({role:'passenger',actorId:'hml-pg-other-passenger'});
    const otherD=host.issueSession({role:'driver',actorId:'hml-pg-other-driver'});
    const input={rideId};
    await assert.rejects(host.client.presentation(p,input));
    now++;
    await lab.passengerReady(rideId,'hml-pg-actor-ready',actor('passenger'));
    const pix=await host.client.presentation(p,input);
    assert.equal(pix.brCode,pix.pixCopyPaste);
    assert.equal(pix.amountCents,3775);
    assert.equal(pix.bankVerified,false);
    await assert.rejects(host.client.presentation(other,input));
    await assert.rejects(host.client.presentation(d,input));
    await assert.rejects(host.client.presentation(p,{...input,actorId:actors.passenger}));
    now++;
    const reports=await Promise.all(Array.from({length:5},()=>host.client.reportPayment(p,{...input,eventId:'hml-pg-actor-report'})));
    assert.ok(reports.every(x=>x.version===reports[0].version));
    await assert.rejects(host.client.declareReceipt(otherD,{...input,eventId:'hml-pg-actor-wrong',amountCents:3775}));
    now++;
    const receipts=await Promise.all(Array.from({length:5},()=>host.client.declareReceipt(d,{...input,eventId:'hml-pg-actor-receipt',amountCents:3775})));
    assert.ok(receipts.every(x=>x.version===receipts[0].version&&x.bankVerified===false));
    now++;
    await lab.cancel(rideId,'hml-pg-actor-cancel','SAFETY',actor('passenger'));
    await assert.rejects(host.client.presentation(p,input));
    host.revokeSession(d);
    await assert.rejects(host.client.declareReceipt(d,{...input,eventId:'hml-pg-actor-receipt',amountCents:3775}));
    now+=100;
    await assert.rejects(host.client.reportPayment(p,{...input,eventId:'hml-pg-actor-report'}));
    const history=await lab.history(rideId,actor('passenger'));
    assert.equal(history.length,5);
  } finally { await lab.close(); }
});

test('PG cross-ledger exclusion: positive compensation cannot coexist with a direct fare', {skip: !enabled},async()=>{
  const lab=openPgRideDirectPixLab(config());
  const {openPgCompensationLab}=await import('../lab/direct-pix-compensation-pg.mjs');
  const comp=openPgCompensationLab(config());
  const snapshot=id=>({rideId:id,passengerId:actors.passenger,driverId:actors.driver,
    fareCents:3775,reason:'PASSENGER_CANCEL',phase:'APPROACHING',paymentStatus:'UNPAID_CONFIRMED',
    acceptedAt:0,cancelledAt:240000,policyVersion:'hml-v1',policyDisclosed:true,key:key().key,
    keyVersion:key().version,keyOwnerId:actors.driver,keyVerified:true,
    evidence:{evidenceId:'hml-pg-cross-evidence',rideId:id,driverId:actors.driver,verified:true,
      routeConsistent:true,noDriverFault:true,distanceM:2400,travelMs:240000,observedAt:240000}});
  try{
    const a='hml-pg-cross-fare-first';
    await lab.createRide(ride(a,'hml-pg-cross-request-a'),ctx('system'));
    await assert.rejects(comp.issue(snapshot(a),ctx('system',240000)),/positive compensation requires joint review/);
    const b='hml-pg-cross-comp-first';
    assert.equal((await comp.issue(snapshot(b),ctx('system',240000))).amountCents,320);
    await assert.rejects(lab.createRide(ride(b,'hml-pg-cross-request-b'),ctx('system')),/positive compensation exists/);
    for(let i=0;i<4;i++){
      const id='hml-pg-cross-race-'+i;
      const results=await Promise.allSettled([
        lab.createRide(ride(id,'hml-pg-cross-request-'+i),ctx('system')),
        comp.issue(snapshot(id),ctx('system',240000))
      ]);
      assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
      assert.match(results.find(x=>x.status==='rejected').reason.message,/positive compensation/);
    }
  }finally{await Promise.all([lab.close(),comp.close()]);}
});

test('PG paid cancellation preview is balanced, reviewer-only, version-bound and read-only',{skip:!enabled},async()=>{
 const lab=openPgRideDirectPixLab(config());
 const rideId='hml-pg-preview-ride';
 try{
 await lab.createRide(ride(rideId,'hml-pg-preview-request'),ctx('system',0));
 await lab.acceptDriver(rideId,'hml-pg-preview-accept',key(),ctx('driver',1000));
 await lab.passengerReady(rideId,'hml-pg-preview-ready',ctx('passenger',2000));
 await lab.reportPayment(rideId,'hml-pg-preview-report',ctx('passenger',3000));
 await lab.driverConfirmPayment(rideId,'hml-pg-preview-receipt',3775,ctx('driver',4000));
 const cancelled=await lab.cancel(rideId,'hml-pg-preview-cancel','USER_CANCEL',ctx('passenger',241000));
 const input={expectedVersion:cancelled.version,policyDisclosed:true,phase:'APPROACHING',
 evidence:{evidenceId:'hml-pg-preview-evidence',rideId,driverId:actors.driver,verified:true,routeConsistent:true,noDriverFault:true,distanceM:2400,travelMs:240000,observedAt:241000}};
 const before=await lab.history(rideId,ctx('reviewer',242000));
 const results=await Promise.all(Array.from({length:3},()=>lab.previewCancellation(rideId,input,ctx('reviewer',242000))));
 assert.ok(results.every(x=>x.proposedCompensationCents===320&&x.proposedRefundCents===3455&&x.authorization===false&&x.additionalPixCents===0));
 assert.deepEqual(await lab.history(rideId,ctx('reviewer',242000)),before);
 await assert.rejects(lab.previewCancellation(rideId,{...input,expectedVersion:0},ctx('reviewer',242000)));
 await assert.rejects(lab.previewCancellation(rideId,input,ctx('driver',242000)));
 }finally{await lab.close();}
});

test('PG persisted proposal: concurrent replay and bilateral acknowledgment never authorize funds',{skip:!enabled},async()=>{
 const lab=openPgRideDirectPixLab(config()),rideId='hml-pg-proposal-ride';
 try{
 await lab.createRide(ride(rideId,'hml-pg-proposal-request'),ctx('system',0));
 await lab.acceptDriver(rideId,'hml-pg-proposal-accept',key(),ctx('driver',1000));
 await lab.passengerReady(rideId,'hml-pg-proposal-ready',ctx('passenger',2000));
 await lab.reportPayment(rideId,'hml-pg-proposal-report',ctx('passenger',3000));
 await lab.driverConfirmPayment(rideId,'hml-pg-proposal-receipt',3775,ctx('driver',4000));
 const cancelled=await lab.cancel(rideId,'hml-pg-proposal-cancel','USER_CANCEL',ctx('passenger',241000));
 const input={expectedVersion:cancelled.version,policyDisclosed:true,phase:'APPROACHING',
 evidence:{evidenceId:'hml-pg-proposal-evidence',rideId,driverId:actors.driver,verified:true,routeConsistent:true,noDriverFault:true,distanceM:2400,travelMs:240000,observedAt:241000}};
 const results=await Promise.all(Array.from({length:3},()=>lab.recordCancellationProposal(rideId,'hml-pg-proposal',input,ctx('reviewer',242000))));
 assert.ok(results.every(x=>x.version===results[0].version&&x.cancellationProposal.proposedRefundCents===3455));
 const driver=await lab.acknowledgeCancellationProposal(rideId,'hml-pg-proposal-driver','hml-pg-proposal',results[0].version,ctx('driver',243000));
 await assert.rejects(lab.acknowledgeCancellationProposal(rideId,'hml-pg-proposal-stale','hml-pg-proposal',results[0].version,ctx('passenger',244000)));
 const both=await lab.acknowledgeCancellationProposal(rideId,'hml-pg-proposal-passenger','hml-pg-proposal',driver.version,ctx('passenger',244000));
 assert.equal(both.cancellationProposal.authorization,false);assert.equal(both.paymentStatus,'REVIEW_REQUIRED');assert.equal(both.refund,null);
 assert.equal((await lab.history(rideId,ctx('reviewer',245000))).at(-1).details.bothAcknowledged,true);
 await assert.rejects(lab.reportRefund(rideId,'hml-pg-proposal-partial',3455,ctx('driver',245000)));
 }finally{await lab.close();}
});

test('PG proposal SQL guard refuses forged financial update even with an appended event',{skip:!enabled},async()=>{
 const lab=openPgRideDirectPixLab(config()),rideId='hml-pg-sql-proposal-ride';
 try{
 await lab.createRide(ride(rideId,'hml-pg-sql-proposal-request'),ctx('system',0));
 await lab.acceptDriver(rideId,'hml-pg-sql-proposal-accept',key(),ctx('driver',1000));
 await lab.passengerReady(rideId,'hml-pg-sql-proposal-ready',ctx('passenger',2000));
 await lab.reportPayment(rideId,'hml-pg-sql-proposal-report',ctx('passenger',3000));
 await lab.driverConfirmPayment(rideId,'hml-pg-sql-proposal-receipt',3775,ctx('driver',4000));
 const cancelled=await lab.cancel(rideId,'hml-pg-sql-proposal-cancel','USER_CANCEL',ctx('passenger',241000));
 const input={expectedVersion:cancelled.version,policyDisclosed:true,phase:'APPROACHING',
 evidence:{evidenceId:'hml-pg-sql-proposal-evidence',rideId,driverId:actors.driver,verified:true,routeConsistent:true,noDriverFault:true,distanceM:2400,travelMs:240000,observedAt:241000}};
 const recorded=await lab.recordCancellationProposal(rideId,'hml-pg-sql-proposal',input,ctx('reviewer',242000));
 const {Pool}=await import('pg');
 const pool=new Pool({host:'127.0.0.1',port:pgTestPort(),database:'apois_pay_hml',user:'apois_pay_app',password:config().password});
 const c=await pool.connect();
 try{
 for(const [index,mutate,message] of [
 [0,p=>({...p,authorization:true}),/HML proposal financial invariant/],
 [1,p=>({...p,proposedCompensationCents:321,proposedRefundCents:3454}),/HML proposal immutable/],
 [2,p=>({...p,driverAcceptedAt:243000,passengerAcceptedAt:243000}),/HML proposal acknowledgment invariant/]
 ]){
 await c.query('BEGIN');await c.query('SET LOCAL ROLE apois_pay_runtime');
 const row=(await c.query('SELECT data FROM apois_pay_hml.ride_direct_pix WHERE ride_id=$1',[rideId])).rows[0].data;
 const p=mutate(row.cancellationProposal),eventId='hml-pg-sql-forged-'+index;
 const next={...row,version:row.version+1,updatedAt:243000,lastEventId:eventId,cancellationProposal:p};
 const ev={eventId,rideId,type:'CANCELLATION_PROPOSAL_ACKNOWLEDGED',actorRole:'driver',actorId:actors.driver,at:243000,version:next.version,
 rideStatus:row.rideStatus,paymentStatus:row.paymentStatus,details:{proposalId:p.proposalId,authorization:false},result:{version:next.version,cancellationProposal:p}};
 await c.query('INSERT INTO apois_pay_hml.ride_direct_pix_events(event_id,ride_id,fingerprint,data,created_at) VALUES($1,$2,$3,$4::jsonb,$5)',[eventId,rideId,'a'.repeat(64),JSON.stringify(ev),243000]);
 await assert.rejects(c.query('UPDATE apois_pay_hml.ride_direct_pix SET data=$2::jsonb,version=$3,updated_at=$4 WHERE ride_id=$1',[rideId,JSON.stringify(next),next.version,243000]),message);
 await c.query('ROLLBACK');
 }
 }finally{await c.query('ROLLBACK');c.release();await pool.end();}
 assert.deepEqual(await lab.read(rideId,ctx('reviewer',244000)),recorded);
 }finally{await lab.close();}
});

test('PG partial refund claims are version bound, bilateral, and never bank verified',{skip:!enabled},async()=>{
 const lab=openPgRideDirectPixLab(config()),rideId='hml-pg-partial-refund-ride';
 try{
 await lab.createRide(ride(rideId,'hml-pg-partial-refund-request'),ctx('system',0));
 await lab.acceptDriver(rideId,'hml-pg-partial-refund-accept',key(),ctx('driver',1000));
 await lab.passengerReady(rideId,'hml-pg-partial-refund-ready',ctx('passenger',2000));
 await lab.reportPayment(rideId,'hml-pg-partial-refund-report',ctx('passenger',3000));
 await lab.driverConfirmPayment(rideId,'hml-pg-partial-refund-receipt',3775,ctx('driver',4000));
 const c=await lab.cancel(rideId,'hml-pg-partial-refund-cancel','USER_CANCEL',ctx('passenger',241000));
 const input={expectedVersion:c.version,policyDisclosed:true,phase:'APPROACHING',
 evidence:{evidenceId:'hml-pg-partial-evidence',rideId,driverId:actors.driver,verified:true,routeConsistent:true,noDriverFault:true,distanceM:2400,travelMs:240000,observedAt:241000}};
 const q=await lab.recordCancellationProposal(rideId,'hml-pg-partial-proposal',input,ctx('reviewer',242000));
 const driver=await lab.acknowledgeCancellationProposal(rideId,'hml-pg-partial-driver','hml-pg-partial-proposal',q.version,ctx('driver',243000));
 const both=await lab.acknowledgeCancellationProposal(rideId,'hml-pg-partial-passenger','hml-pg-partial-proposal',driver.version,ctx('passenger',244000));
 const args=['hml-pg-partial-declaration','hml-pg-partial-proposal',both.version,3455,'hml-pg-partial-ref'];
 const results=await Promise.all(Array.from({length:3},()=>lab.declarePartialRefund(rideId,...args,ctx('driver',245000))));
 assert.ok(results.every(x=>x.version===results[0].version&&x.partialRefundClaim.amountCents===3455));
 await assert.rejects(lab.reportRefund(rideId,'hml-pg-full-conflict',3775,ctx('driver',246000)));
 const ack=await lab.acknowledgePartialRefund(rideId,'hml-pg-partial-ack','hml-pg-partial-ref',results[0].version,3455,ctx('passenger',246000));
 assert.equal(ack.partialRefundClaim.acknowledgedAt,246000);assert.equal(ack.partialRefundClaim.bankVerified,false);
 assert.equal(ack.partialRefundClaim.authorization,false);assert.equal(ack.paymentStatus,'REVIEW_REQUIRED');
 }finally{await lab.close();}
});

test('PG late claim after acknowledged full refund preserves first amounts and reopens review',{skip:!enabled},async()=>{
 const lab=openPgRideDirectPixLab(config()),rideId='hml-pg-refund-exception';
 try{
 await lab.createRide(ride(rideId,'hml-pg-refund-exception-request'),ctx('system',0));
 await lab.acceptDriver(rideId,'hml-pg-refund-exception-accept',key(),ctx('driver',1000));
 await lab.passengerReady(rideId,'hml-pg-refund-exception-ready',ctx('passenger',2000));
 await lab.reportPayment(rideId,'hml-pg-refund-exception-report',ctx('passenger',3000));
 await lab.driverConfirmPayment(rideId,'hml-pg-refund-exception-receipt',3775,ctx('driver',4000));
 await lab.cancel(rideId,'hml-pg-refund-exception-cancel','USER_CANCEL',ctx('passenger',241000));
 await lab.reportRefund(rideId,'hml-pg-refund-exception-full',3775,ctx('driver',242000));
 const closed=await lab.acknowledgeRefund(rideId,'hml-pg-refund-exception-ack',3775,ctx('passenger',243000));
 const reports=await Promise.all(Array.from({length:3},()=>lab.reportPayment(rideId,'hml-pg-refund-exception-late',ctx('passenger',244000))));
 assert.ok(reports.every(x=>x.version===reports[0].version&&x.paymentStatus==='REVIEW_REQUIRED'));
 const late=await lab.driverConfirmPayment(rideId,'hml-pg-refund-exception-late-receipt',1000,ctx('driver',245000));
 assert.equal(late.driverDeclaredAmountCents,3775);assert.equal(late.driverDeclaredAt,4000);assert.equal(late.paymentReportedAt,3000);
 assert.deepEqual(late.refund,closed.refund);
 assert.equal(late.reviewReason,'ADDITIONAL_RECEIPT_REQUIRES_RECONCILIATION');
 const events=await lab.history(rideId,ctx('reviewer',246000));
 assert.equal(events.at(-1).details.claimedAmountCents,1000);
 await assert.rejects(lab.reportRefund(rideId,'hml-pg-refund-exception-duplicate',3775,ctx('driver',246000)));
 await assert.rejects(lab.payment(rideId,ctx('passenger',246000)));
 assert.ok((await lab.reviewQueue(ctx('reviewer',246000))).some(x=>x.rideId===rideId));
 const bundle=await lab.exceptionReview(rideId,late.version,ctx('reviewer',246000));
 assert.deepEqual(bundle.flags,['LATE_PAYMENT','FULL_REFUND_DECLARED']);
 assert.equal(bundle.firstDeclaredReceiptCents,3775);
 assert.equal(bundle.fullRefund.amountCents,3775);
 assert.equal(bundle.additionalReceiptClaims[0].claimedAmountCents,1000);
 assert.equal(bundle.verifiedNetCents,null);assert.equal(bundle.authorization,false);
 assert.equal(bundle.additionalPixCents,0);
 assert.deepEqual(await lab.history(rideId,ctx('reviewer',246000)),events);
 await assert.rejects(lab.exceptionReview(rideId,late.version-1,ctx('reviewer',246000)));
 await assert.rejects(lab.exceptionReview(rideId,late.version,ctx('passenger',246000)));
 }finally{await lab.close();}
});

test('PG SQL guard preserves first receipt, late flag and historical refund even with forged event',{skip:!enabled},async()=>{
 const lab=openPgRideDirectPixLab(config()),rideId='hml-pg-exception-guard';
 try{
 await lab.createRide(ride(rideId,'hml-pg-exception-guard-request'),ctx('system',0));
 await lab.acceptDriver(rideId,'hml-pg-exception-guard-accept',key(),ctx('driver',1000));
 await lab.passengerReady(rideId,'hml-pg-exception-guard-ready',ctx('passenger',2000));
 await lab.reportPayment(rideId,'hml-pg-exception-guard-report',ctx('passenger',3000));
 await lab.driverConfirmPayment(rideId,'hml-pg-exception-guard-receipt',3775,ctx('driver',4000));
 await lab.cancel(rideId,'hml-pg-exception-guard-cancel','USER_CANCEL',ctx('passenger',241000));
 await lab.reportRefund(rideId,'hml-pg-exception-guard-full',3775,ctx('driver',242000));
 await lab.acknowledgeRefund(rideId,'hml-pg-exception-guard-ack',3775,ctx('passenger',243000));
 const snapshot=await lab.reportPayment(rideId,'hml-pg-exception-guard-late',ctx('passenger',244000));
 const {Pool}=await import('pg');
 const pool=new Pool({host:'127.0.0.1',port:pgTestPort(),database:'apois_pay_hml',user:'apois_pay_app',password:config().password});
 const c=await pool.connect();
 try{
 for(const [i,mutate,message] of [
 [0,x=>({...x,driverDeclaredAmountCents:1000}),/HML first declaration history immutable/],
 [1,x=>({...x,paymentReportedAt:245000}),/HML first declaration history immutable/],
 [2,x=>({...x,paymentClaimLate:false}),/HML first declaration history immutable/],
 [3,x=>({...x,refund:null}),/HML full refund cannot be removed/],
 [4,x=>({...x,refund:{...x.refund,acknowledgedAt:245000}}),/HML full refund acknowledgment invariant/]
 ]){
 await c.query('BEGIN');await c.query('SET LOCAL ROLE apois_pay_runtime');
 const row=(await c.query('SELECT data FROM apois_pay_hml.ride_direct_pix WHERE ride_id=$1',[rideId])).rows[0].data;
 const eventId='hml-pg-exception-forged-'+i;
 const next={...mutate(row),version:row.version+1,updatedAt:245000,lastEventId:eventId};
 const ev={eventId,rideId,type:'REFUND_ACKNOWLEDGED',actorRole:'passenger',actorId:actors.passenger,at:245000,version:next.version,
 rideStatus:next.rideStatus,paymentStatus:next.paymentStatus,details:{bankVerified:false,transferExecuted:false},result:{version:next.version,refund:next.refund}};
 await c.query('INSERT INTO apois_pay_hml.ride_direct_pix_events(event_id,ride_id,fingerprint,data,created_at) VALUES($1,$2,$3,$4::jsonb,$5)',[eventId,rideId,'a'.repeat(64),JSON.stringify(ev),245000]);
 await assert.rejects(c.query('UPDATE apois_pay_hml.ride_direct_pix SET data=$2::jsonb,version=$3,updated_at=$4 WHERE ride_id=$1',[rideId,JSON.stringify(next),next.version,245000]),message);
 await c.query('ROLLBACK');
 }
 }finally{await c.query('ROLLBACK');c.release();await pool.end();}
 assert.deepEqual(await lab.read(rideId,ctx('reviewer',246000)),snapshot);
 }finally{await lab.close();}
});
