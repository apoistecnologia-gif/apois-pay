import {pgTestPort} from '../lab/pg-test-port.mjs';
import test from 'node:test';import assert from 'node:assert/strict';
import {openPgCompensationLab} from '../lab/direct-pix-compensation-pg.mjs';
const enabled=process.env.APOIS_PAY_PG_TEST==='1';
const ctx=(role,now=240000,extra={})=>({mode:'simulation_only',role,actorId:'hml-'+role,now,...extra});
const snap={rideId:'hml-pg-comp',passengerId:'hml-passenger',driverId:'hml-driver',fareCents:2000,reason:'PASSENGER_CANCEL',phase:'APPROACHING',paymentStatus:'UNPAID_CONFIRMED',acceptedAt:0,cancelledAt:240000,policyVersion:'hml-v1',policyDisclosed:true,key:'driver@example.invalid',keyVersion:'hml-key1',keyOwnerId:'hml-driver',keyVerified:true,evidence:{evidenceId:'hml-evidence',rideId:'hml-pg-comp',driverId:'hml-driver',verified:true,routeConsistent:true,noDriverFault:true,distanceM:2400,travelMs:240000,observedAt:240000}};
test('PG compensation concurrent issue, replay, payment dispute, immutable beneficiary',{skip:!enabled},async()=>{
 const config={mode:'simulation_only',password:process.env.APOIS_PAY_HML_APP_PASSWORD};let a=openPgCompensationLab(config);
 try{
 const rows=await Promise.all(Array.from({length:8},()=>a.issue(snap,ctx('system'))));assert.ok(rows.every(x=>x.amountCents===320&&x.txid===rows[0].txid&&x.key===undefined));
 await assert.rejects(a.issue({...snap,fareCents:200},ctx('system')));
 await a.close();a=openPgCompensationLab(config);
 assert.equal((await a.admission(snap.passengerId,ctx('passenger'))).allowed,false);
 assert.equal((await a.payment(snap.rideId,ctx('passenger'))).payable,false);
 const e={eventId:'hml-pg-pay',type:'REPORT_PAYMENT',amountCents:320};
 const reports=await Promise.all([a.event(snap.rideId,e,ctx('passenger',240001)),a.event(snap.rideId,e,ctx('passenger',240001))]);assert.deepEqual(reports[0],reports[1]);
 assert.equal((await a.admission(snap.passengerId,ctx('passenger',240001))).allowed,true);
 await assert.rejects(a.payment(snap.rideId,ctx('passenger')));
 await assert.rejects(a.event(snap.rideId,{eventId:'hml-pg-ack',type:'ACK_PAYMENT',amountCents:320},ctx('driver',240002,{actorId:'hml-other'})));
 const ack=await a.event(snap.rideId,{eventId:'hml-pg-ack',type:'ACK_PAYMENT',amountCents:320},ctx('driver',240002));assert.equal(ack.status,'DRIVER_DECLARED_RECEIVED');assert.equal(ack.bankVerified,false);
 const {Pool}=await import('pg');const pool=new Pool({host:'127.0.0.1',port:pgTestPort(),database:'apois_pay_hml',user:'apois_pay_app',password:config.password});const c=await pool.connect();try{
 await c.query('SET ROLE apois_pay_runtime');
 await assert.rejects(c.query("UPDATE apois_pay_hml.direct_compensations SET data=jsonb_set(data,'{key}',to_jsonb('other@example.invalid'::text))"),e=>e.code==='P0001');
 await assert.rejects(c.query('DELETE FROM apois_pay_hml.direct_compensation_events'),e=>e.code==='42501');
 }finally{c.release();await pool.end();}
 }finally{await a.close();}
});

test('PG frozen policy and canonical retry across reopen',{skip:!enabled},async()=>{const config={mode:'simulation_only',password:process.env.APOIS_PAY_HML_APP_PASSWORD};const {defaultPolicy}=await import('../lab/direct-pix-compensation.mjs');const s={...snap,rideId:'hml-pg-policy',evidence:{...snap.evidence,rideId:'hml-pg-policy'}};let a=openPgCompensationLab({...config,policy:{...defaultPolicy,reviewMs:5000}});try{
 const first=await a.issue(s,ctx('system'));await a.close();a=openPgCompensationLab({...config,policy:{...defaultPolicy,version:'hml-v2',reviewMs:10000,capCents:50}});
 const reversed=Object.fromEntries(Object.entries(s).reverse());reversed.evidence=Object.fromEntries(Object.entries(s.evidence).reverse());assert.deepEqual(await a.issue(reversed,ctx('system')),first);
 const e={eventId:'hml-pg-policy-dispute',type:'DISPUTE'},v=await a.event(s.rideId,e,ctx('passenger',240001));assert.equal(v.reviewDueAt,245001);assert.deepEqual(await a.event(s.rideId,{type:e.type,eventId:e.eventId},ctx('passenger',240002)),v);
 }finally{await a.close();}});
