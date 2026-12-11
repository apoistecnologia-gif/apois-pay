import test from 'node:test';
import assert from 'node:assert/strict';
import {previewDriverNoticeIdentity} from '../src/monthly-notice-identity.mjs';
const base={hypotheticalContractId:'hml-notice-contract-a',hypotheticalPartnerId:'hml-notice-driver-a',hypotheticalExpiry:'2027-01-15T15:00:00.000Z',renewalState:'pending_hypothetical',stage:'offline'};
const p=(asOf,extra={})=>previewDriverNoticeIdentity({...base,asOf,...extra});
test('PAY139 notice identity is stable across repeated observations and separates milestones and recipients',()=>{
 const a=p('2027-01-10T03:00:00.000Z'),b=p('2027-01-10T23:59:59.999Z',{stage:'active_ride'});
 assert.match(a.noticeKey,/^[a-f0-9]{64}$/);assert.equal(a.noticeKey,b.noticeKey);
 const c=p('2027-01-14T03:00:00.000Z'),d=p('2027-01-15T03:00:00.000Z'),e=p('2027-01-15T15:00:00.000Z'),f=p('2027-02-10T03:00:00.000Z');
 assert.equal(new Set([a,c,d,e].map(x=>x.noticeKey)).size,4);
 assert.equal(e.noticeKey,f.noticeKey);
 assert.notEqual(a.noticeKey,p('2027-01-10T03:00:00.000Z',{hypotheticalPartnerId:'hml-notice-driver-b'}).noticeKey);
 assert.notEqual(a.noticeKey,p('2027-01-10T03:00:00.000Z',{hypotheticalContractId:'hml-notice-contract-b'}).noticeKey);
 assert.notEqual(a.noticeKey,p('2027-01-10T03:00:00.000Z',{hypotheticalExpiry:'2027-01-15T15:00:00.001Z'}).noticeKey);
 const next=p('2027-02-10T03:00:00.000Z',{hypotheticalExpiry:'2027-02-15T15:00:00.000Z'});assert.notEqual(a.noticeKey,next.noticeKey);
 for(const v of [a,b,c,d,e,f,next])for(const k of ['persisted','deduplicationEnforced','scheduled','delivered','deliveryEnabled','networkAllowed','bankAuthenticated','settled','accessGranted','enforcementEnabled'])assert.equal(v[k],false);
});
test('PAY139 no identity for suppressed or out-of-window notices and no real identifiers',()=>{
 for(const renewalState of ['renewed_hypothetical','uncertain'])assert.equal(p('2027-01-10T03:00:00.000Z',{renewalState}).noticeKey,null);
 assert.equal(p('2027-01-11T03:00:00.000Z').noticeKey,null);
 for(const extra of [{hypotheticalContractId:'real-contract'},{hypotheticalPartnerId:'123'},{hypotheticalPartnerId:null},{hypotheticalExpiry:'2027-02-30T00:00:00.000Z'},{delivered:true},{noticeKey:'a'.repeat(64)}])assert.throws(()=>p('2027-01-10T03:00:00.000Z',extra));
});
