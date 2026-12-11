import test from 'node:test';
import assert from 'node:assert/strict';
import {createDisposableNoticeChannelHistory} from '../lab/monthly-notice-channel-history.mjs';
const base={hypotheticalContractId:'hml-notice-contract-a',hypotheticalPartnerId:'hml-notice-driver-a',hypotheticalExpiry:'2027-01-15T15:00:00.000Z',renewalState:'pending_hypothetical',stage:'active_ride',pushCompatibility:'unknown',pushPermission:'unknown'};
test('PAY145 fictional primary and complementary candidate history survives reopen independently',()=>{
 const h=createDisposableNoticeChannelHistory();
 const p=(asOf,extra={})=>h.record({...base,asOf,...extra});
 try{
  assert.equal(p('2027-01-10T11:59:59.999Z').records.length,0);
  const a=p('2027-01-10T12:00:00.000Z');assert.equal(a.records.length,1);assert.equal(a.records[0].channel,'in_app');assert.equal(a.records[0].replayed,false);
  assert.equal(h.count(),1);h.reopen();
  const compatible={pushCompatibility:'compatible_hypothetical',pushPermission:'allowed_hypothetical'};
  const b=p('2027-01-10T14:00:00.000Z',compatible);
  assert.deepEqual(b.records.map(x=>[x.channel,x.replayed]),[['in_app',true],['push',false]]);
  assert.equal(b.records[0].firstObservedAt,a.records[0].firstObservedAt);assert.notEqual(b.records[0].key,b.records[1].key);
  assert.equal(h.count(),2);h.reopen();
  const c=p('2027-01-10T20:00:00.000Z',compatible);assert.ok(c.records.every(x=>x.replayed));assert.equal(h.count(),2);
  assert.equal(p('2027-01-10T21:00:00.000Z',{...compatible,pushPermission:'denied'}).records.length,1);
  assert.equal(p('2027-01-10T22:00:00.000Z',{...compatible,renewalState:'uncertain'}).records.length,0);
  assert.equal(p('2027-01-10T22:00:00.000Z',{...compatible,renewalState:'renewed_hypothetical'}).records.length,0);
  assert.equal(h.count(),2);
  const e=p('2027-01-15T15:00:00.000Z',compatible);assert.equal(e.records.length,2);assert.equal(h.count(),4);
  const late=p('2027-02-01T12:00:00.000Z',compatible);assert.ok(late.records.every(x=>x.replayed));assert.equal(h.count(),4);
  const other=p('2027-01-10T12:00:00.000Z',{...compatible,hypotheticalPartnerId:'hml-notice-driver-b'});assert.equal(other.records.length,2);assert.equal(h.count(),6);
  for(const v of [a,b,c,e,late,other]){
   for(const k of ['deliveryEnabled','delivered','networkAllowed','scheduled','bankAuthenticated','settled','accessGranted','enforcementEnabled'])assert.equal(v[k],false);
   assert.ok(v.records.every(x=>x.deliveryRecorded===false));
  }
  assert.throws(()=>p('2027-01-10T12:00:00.000Z',{token:'not-allowed'}));assert.equal(h.count(),6);
 }finally{h.close();}
 assert.throws(()=>h.count());
});
