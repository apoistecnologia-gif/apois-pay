import test from 'node:test';
import assert from 'node:assert/strict';
import {createDisposableNoticeHistory} from '../lab/monthly-notice-history.mjs';
const base={hypotheticalContractId:'hml-notice-contract-a',hypotheticalPartnerId:'hml-notice-driver-a',hypotheticalExpiry:'2027-01-15T15:00:00.000Z',renewalState:'pending_hypothetical',stage:'offline'};
test('PAY140 durable fictional candidate history deduplicates four milestones across reopen',()=>{
 const history=createDisposableNoticeHistory();
 const p=(asOf,extra={})=>history.record({...base,asOf,...extra});
 try{
  const a=p('2027-01-10T03:00:00.000Z');
  assert.equal(a.persisted,true);assert.equal(a.replayed,false);
  assert.equal(p('2027-01-10T15:00:00.000Z').replayed,true);
  assert.equal(p('2027-01-11T03:00:00.000Z').persisted,false);
  assert.equal(p('2027-01-14T03:00:00.000Z',{renewalState:'uncertain'}).persisted,false);
  assert.equal(history.count(),1);
  history.reopen();
  const repeat=p('2027-01-10T23:00:00.000Z',{stage:'active_ride'});
  assert.equal(repeat.noticeKey,a.noticeKey);assert.equal(repeat.firstObservedAt,'2027-01-10T03:00:00.000Z');assert.equal(repeat.replayed,true);
  const b=p('2027-01-14T03:00:00.000Z'),c=p('2027-01-15T03:00:00.000Z'),d=p('2027-01-15T15:00:00.000Z');
  assert.equal(history.count(),4);
  history.reopen();
  assert.equal(p('2027-01-20T03:00:00.000Z').noticeKey,d.noticeKey);
  assert.equal(p('2027-02-01T03:00:00.000Z').replayed,true);
  assert.equal(p('2027-02-01T03:00:00.000Z',{renewalState:'renewed_hypothetical'}).persisted,false);
  assert.equal(history.count(),4);
  const next=p('2027-02-10T03:00:00.000Z',{hypotheticalExpiry:'2027-02-15T15:00:00.000Z'});
  assert.equal(next.replayed,false);
  const other=p('2027-01-10T03:00:00.000Z',{hypotheticalPartnerId:'hml-notice-driver-b'});assert.equal(other.replayed,false);
  assert.equal(history.count(),6);
  for(const v of [a,b,c,d,next,other,repeat])for(const k of ['scheduled','delivered','deliveryEnabled','bankAuthenticated','settled','accessGranted','enforcementEnabled','networkAllowed'])assert.equal(v[k],false);
  assert.throws(()=>p('2027-01-10T03:00:00.000Z',{hypotheticalPartnerId:'real-driver'}));
  assert.equal(history.count(),6);
 }finally{history.close();}
 assert.throws(()=>history.count());
});
