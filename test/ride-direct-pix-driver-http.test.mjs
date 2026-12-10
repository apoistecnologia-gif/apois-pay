import test from 'node:test';
import assert from 'node:assert/strict';
import {openRideDirectPixLab} from '../lab/ride-direct-pix.mjs';
import {createRidePixActorBoundary} from '../lab/ride-direct-pix-actor.mjs';
import {startDriverStatusFixture} from './fixtures/ride-direct-pix-driver-http.mjs';

test('driver HML HTTP contract: isolated loopback, private actor status and no legacy split',async()=>{
 const lab=openRideDirectPixLab({mode:'simulation_only'});
 let now=1000,server;
 const ctx=(role,actorId)=>({mode:'simulation_only',role,actorId,now});
 const driver='hml-driver-http',passenger='hml-passenger-http',rideId='hml-ride-http';
 const init=(id,owner,driverId)=>{
  lab.createRide({rideId:id,requestId:id+'-request',passengerId:owner,fareCents:2500,fareVersion:'hml-fare'},ctx('system','hml-system'));
  now++;lab.acceptDriver(id,id+'-accept',{key:'driver@example.invalid',version:'hml-key',ownerId:driverId,
   verified:true,holderName:'MOTORISTA HML',city:'BRASILIA'},ctx('driver',driverId));
 };
 try{
  init(rideId,passenger,driver);
  init('hml-other-ride-http','hml-other-passenger','hml-other-driver');
  const host=createRidePixActorBoundary({lab,environment:'simulation_only',clock:()=>now,ttlMs:100});
  await assert.rejects(startDriverStatusFixture({mode:'production',client:host.client}));
  const d=host.issueSession({role:'driver',actorId:driver}),p=host.issueSession({role:'passenger',actorId:passenger}),
   other=host.issueSession({role:'driver',actorId:'hml-other-driver'});
  server=await startDriverStatusFixture({mode:'simulation_only',client:host.client});
  assert.equal(server.address,'127.0.0.1');
  const route=id=>'/hml/driver/rides/'+id+'/payment-status';
  const req=(path,token,extra={})=>fetch('http://127.0.0.1:'+server.port+path,{...extra,
   headers:{...(token?{Authorization:'Bearer '+token}:{}),...extra.headers},redirect:'error'});
  const status=async()=>{
   const r=await req(route(rideId),d);
   assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store');
   const data=await r.json();
   assert.equal(data.bankVerified,false);assert.equal(data.payable,false);assert.equal(data.authorization,false);
   for(const key of ['brCode','pixCopyPaste','passengerId','driverId','keySnapshot','txid','canStart'])
    assert.equal(Object.hasOwn(data,key),false);
   return data;
  };
  const first=await status();assert.equal(first.phase,'WAITING_PASSENGER_READY');
  assert.equal((await req(route(rideId))).status,401);
  for(const token of [p,other,'0'.repeat(64)])assert.equal((await req(route(rideId),token)).status,404);
  assert.equal((await req(route('hml-other-ride-http'),d)).status,404);
  assert.equal((await req(route(rideId),d,{headers:{Origin:'https://example.invalid'}})).status,400);
  assert.equal((await req(route(rideId)+'?actorId=hml-other-driver',d)).status,404);
  assert.equal((await req('/v1/operations',d,{method:'POST'})).status,404);
  assert.equal((await req(route(rideId),d,{method:'POST'})).status,404);
  now++;lab.passengerReady(rideId,'hml-http-ready',ctx('passenger',passenger));
  const waiting=await status();assert.equal(waiting.phase,'WAITING_PASSENGER_PAYMENT');
  assert.ok(waiting.version>first.version);
  now++;await host.client.reportPayment(p,{rideId,eventId:'hml-http-report'});
  const reported=await status();assert.equal(reported.phase,'CHECK_OWN_BANK');assert.equal(reported.canDeclareReceipt,true);
  now++;await host.client.declareReceipt(d,{rideId,eventId:'hml-http-receipt',amountCents:2500});
  const receipt=await status();assert.equal(receipt.phase,'WAITING_BOARDING_PIN');
  assert.equal(receipt.boardingPinRequired,true);assert.equal(receipt.canDeclareReceipt,false);
  now++;lab.cancel(rideId,'hml-http-cancel','SAFETY',ctx('passenger',passenger));
  const cancelled=await status();assert.equal(cancelled.phase,'CANCELLED_REVIEW');
  assert.equal(cancelled.boardingPinRequired,false);assert.ok(cancelled.version>receipt.version);
  host.revokeSession(d);assert.equal((await req(route(rideId),d)).status,404);
 }finally{if(server)await server.close();lab.close();}
});
