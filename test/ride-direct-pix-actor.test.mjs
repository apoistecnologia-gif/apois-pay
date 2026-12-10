import test from 'node:test';
import assert from 'node:assert/strict';
import { openRideDirectPixLab } from '../lab/ride-direct-pix.mjs';
import { createRidePixActorBoundary } from '../lab/ride-direct-pix-actor.mjs';

function fixture() {
  const lab = openRideDirectPixLab({ mode: 'simulation_only' });
  let now = 1000;
  const ctx = (role, actorId) => ({ mode: 'simulation_only', role, actorId, now });
  const rideId = 'hml-ride-actor';
  lab.createRide({ rideId, requestId:'hml-request-actor', passengerId:'hml-passenger',
    fareCents:2500, fareVersion:'hml-tariff' }, ctx('system','hml-system'));
  now++;
  lab.acceptDriver(rideId,'hml-accept',{ key:'driver@example.invalid',version:'hml-key',
    ownerId:'hml-driver',verified:true,holderName:'MOTORISTA HML',city:'BRASILIA' },ctx('driver','hml-driver'));
  now++;
  lab.passengerReady(rideId,'hml-ready',ctx('passenger','hml-passenger'));
  const host = createRidePixActorBoundary({lab,environment:'simulation_only',clock:()=>now,ttlMs:100});
  const issue = (role,actorId) => host.issueSession({role,actorId});
  return {lab,host,rideId,ctx,issue,tick:(n=1)=>{now+=n;}};
}
test('actor-bound Pix presentation and declaration; no bank verification',async()=>{
  const f=fixture();
  try{
    const {client}=f.host;
    const p=f.issue('passenger','hml-passenger'), d=f.issue('driver','hml-driver');
    const pix=await client.presentation(p,{rideId:f.rideId});
    assert.equal(pix.brCode,pix.pixCopyPaste);
    assert.equal(pix.amountCents,2500); assert.equal(pix.payable,false);
    assert.equal(pix.cacheControl,'no-store');
    f.tick();
    const input={rideId:f.rideId,eventId:'hml-report'};
    const [a,b]=await Promise.all([client.reportPayment(p,input),client.reportPayment(p,input)]);
    assert.deepEqual(a,b); assert.equal(a.bankVerified,false);
    await assert.rejects(client.presentation(p,{rideId:f.rideId}));
    f.tick();
    const received=await client.declareReceipt(d,{rideId:f.rideId,eventId:'hml-received',amountCents:2500});
    assert.equal(received.paymentStatus,'DRIVER_DECLARED_RECEIVED'); assert.equal(received.bankVerified,false);
  }finally{f.lab.close();}
});
test('cross-actor access, injected context, forged session and role mismatch fail closed',async()=>{
  const f=fixture();
  try{
    const {client}=f.host;
    const p=f.issue('passenger','hml-passenger'), d=f.issue('driver','hml-driver');
    const other=f.issue('passenger','hml-other-passenger'), otherD=f.issue('driver','hml-other-driver');
    const input={rideId:f.rideId};
    for(const token of [other,d,'0'.repeat(64),'invalid',null]) await assert.rejects(client.presentation(token,input));
    for(const injected of [{actorId:'hml-passenger'},{amountCents:1},{role:'passenger'},{now:0},{key:'fake'}])
      await assert.rejects(client.presentation(p,{...input,...injected}));
    await assert.rejects(client.reportPayment(other,{...input,eventId:'hml-report-other'}));
    await assert.rejects(client.declareReceipt(otherD,{...input,eventId:'hml-other',amountCents:2500}));
    await assert.rejects(client.declareReceipt(p,{...input,eventId:'hml-bad',amountCents:2500}));
    assert.equal(f.lab.read(f.rideId,f.ctx('passenger','hml-passenger')).paymentStatus,'PIX_PRESENTED');
    assert.equal(client.issueSession,undefined);
    assert.throws(()=>f.issue('system','hml-system'));
  }finally{f.lab.close();}
});
test('expiry, revocation, cancellation and HML gate',async()=>{
  const f=fixture();
  try{
    const {client}=f.host, input={rideId:f.rideId};
    const p=f.issue('passenger','hml-passenger');
    assert.equal(f.host.revokeSession(p),true);
    await assert.rejects(client.presentation(p,input));
    const exp=f.issue('passenger','hml-passenger'); f.tick(100);
    await assert.rejects(client.presentation(exp,input));
    const fresh=f.issue('passenger','hml-passenger');
    f.lab.cancel(f.rideId,'hml-cancel','SAFETY',f.ctx('passenger','hml-passenger'));
    await assert.rejects(client.presentation(fresh,input));
    assert.throws(()=>createRidePixActorBoundary({lab:f.lab,environment:'production'}));
  }finally{f.lab.close();}
});

test('driver status projection is private, nonpayable, and distinguishes declaration from PIN',async()=>{
  const f=fixture();
  try{
    const {client}=f.host, input={rideId:f.rideId};
    const p=f.issue('passenger','hml-passenger'), d=f.issue('driver','hml-driver');
    const other=f.issue('driver','hml-other');
    const waiting=await client.driverStatus(d,input);
    assert.equal(waiting.phase,'WAITING_PASSENGER_PAYMENT');
    assert.equal(waiting.canDeclareReceipt,false);
    for(const key of ['brCode','pixCopyPaste','keySnapshot','passengerId','driverId','refund','txid','canStart'])
      assert.equal(Object.hasOwn(waiting,key),false);
    await assert.rejects(client.driverStatus(p,input));
    await assert.rejects(client.driverStatus(other,input));
    await assert.rejects(client.driverStatus(d,{...input,actorId:'hml-driver'}));
    f.tick();
    await client.reportPayment(p,{...input,eventId:'hml-report'});
    const check=await client.driverStatus(d,input);
    assert.equal(check.phase,'CHECK_OWN_BANK');assert.equal(check.canDeclareReceipt,true);
    f.tick();
    await client.declareReceipt(d,{...input,eventId:'hml-receipt',amountCents:2500});
    const received=await client.driverStatus(d,input);
    assert.equal(received.phase,'WAITING_BOARDING_PIN');assert.equal(received.boardingPinRequired,true);
    assert.equal(received.bankVerified,false);assert.equal(received.authorization,false);
    assert.equal(received.canIssueAdditionalPix,false);assert.equal(received.canDeclareReceipt,false);
    f.tick();f.lab.cancel(f.rideId,'hml-cancel','SAFETY',f.ctx('passenger','hml-passenger'));
    const cancelled=await client.driverStatus(d,input);
    assert.equal(cancelled.phase,'CANCELLED_REVIEW');assert.equal(cancelled.boardingPinRequired,false);
    f.host.revokeSession(d);await assert.rejects(client.driverStatus(d,input));
  }finally{f.lab.close();}
});
