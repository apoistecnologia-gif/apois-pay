import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {openStore,Conflict} from '../src/store.mjs';
const input={partnerId:'hml-reserve-sqlite',period:'2026-12',dueDate:'2026-12-15',planId:'driver',provider:'mercadopago'};
test('SQLite: reservation persists, shares period uniqueness and is isolated from C6 journal',()=>{
 const dir=mkdtempSync(join(tmpdir(),'apois-monthly-'));const path=join(dir,'hml.sqlite');let s=openStore(path);
 try{
  const first=s.reserveMonthlyPix(input);assert.equal(first.amountCents,9990);assert.equal(first.replayed,false);assert.equal(first.accessGranted,false);
  assert.equal(s.reserveMonthlyPix(input).replayed,true);
  assert.throws(()=>s.reserveMonthlyPix({...input,provider:'c6bank'}),Conflict);
  assert.throws(()=>s.reserveMonthlyPix({...input,dueDate:'2026-12-16'}),Conflict);
  assert.throws(()=>s.registerC6Subscription({reference:'hml-other',partnerId:input.partnerId,period:input.period,dueDate:input.dueDate,amountCents:9990}),Conflict);
  assert.throws(()=>s.recordC6Consent({eventId:'hml-reserved-event',reference:first.reference,consent:'granted'}),Conflict);
  assert.equal(s.queryC6Subscriptions({partnerId:input.partnerId}).items.length,0);
  const existing={reference:'hml-existing-c6',partnerId:'hml-existing-driver',period:input.period,dueDate:input.dueDate,amountCents:5990};
  s.registerC6Subscription(existing);assert.throws(()=>s.reserveMonthlyPix({...input,partnerId:existing.partnerId}),Conflict);
  s.close();s=null; s=openStore(path);
  assert.equal(s.getMonthlyPixReservation(first.reference).provider,'mercadopago');assert.equal(s.reserveMonthlyPix(input).replayed,true);
  const db=new DatabaseSync(path);try{assert.throws(()=>db.exec("UPDATE monthly_pix_reservations SET provider='c6bank'"));assert.throws(()=>db.exec('DELETE FROM monthly_pix_reservations'));}finally{db.close();}
 }finally{if(s)s.close();rmSync(dir,{recursive:true,force:true});}
});

test('SQLite: immutable fixture binding, conflicts, rollback and reopen without bank authority',()=>{
 const dir=mkdtempSync(join(tmpdir(),'apois-binding-'));const path=join(dir,'hml.sqlite');let s=openStore(path);let db;
 try{
  const a=s.reserveMonthlyPix(input), b=s.reserveMonthlyPix({...input,partnerId:'hml-bind-second'}), c=s.reserveMonthlyPix({...input,partnerId:'hml-bind-c6',provider:'c6bank'});
  const fields=r=>({reference:r.reference,snapshotHash:r.snapshotHash,externalReference:r.externalReference,amountCents:r.amountCents,orderId:'hml-mp-order-fixture1',paymentId:'hml-mp-payment-fixture1'});
  const p=fields(a);assert.throws(()=>s.bindMonthlyPixFixture({...p,amountCents:5000}));assert.throws(()=>s.bindMonthlyPixFixture({...p,orderId:'ORD01'}));assert.throws(()=>s.bindMonthlyPixFixture({...p,snapshotHash:'a'.repeat(64)}),Conflict);assert.throws(()=>s.bindMonthlyPixFixture({...fields(c),externalReference:a.externalReference}),Conflict);
  db=new DatabaseSync(path);db.exec("CREATE TRIGGER fail_binding_audit BEFORE INSERT ON audit WHEN NEW.action='monthly.pix_fixture_bound' BEGIN SELECT RAISE(ABORT,'test rollback'); END;");
  assert.throws(()=>s.bindMonthlyPixFixture(p));assert.throws(()=>s.getMonthlyPixFixtureBinding(a.reference));db.exec('DROP TRIGGER fail_binding_audit');
  const first=s.bindMonthlyPixFixture(p);assert.equal(first.replayed,false);assert.equal(first.orderCreated,false);assert.equal(first.bankAuthenticated,false);assert.equal(first.settled,false);assert.equal(first.accessGranted,false);
  assert.equal(s.bindMonthlyPixFixture(p).replayed,true);assert.throws(()=>s.bindMonthlyPixFixture({...p,paymentId:'hml-mp-payment-other'}),Conflict);assert.throws(()=>s.bindMonthlyPixFixture(fields(b)),Conflict);
  assert.throws(()=>db.exec("UPDATE monthly_pix_fixture_bindings SET order_id='hml-mp-order-other'"));assert.throws(()=>db.exec('DELETE FROM monthly_pix_fixture_bindings'));
  assert.throws(()=>db.exec('INSERT OR REPLACE INTO monthly_pix_fixture_bindings SELECT * FROM monthly_pix_fixture_bindings'));
  assert.throws(()=>db.exec('INSERT OR REPLACE INTO monthly_pix_reservations SELECT * FROM monthly_pix_reservations'));
  db.close();db=null;s.close();s=null;s=openStore(path);assert.equal(s.getMonthlyPixFixtureBinding(a.reference).orderId,p.orderId);assert.equal(s.bindMonthlyPixFixture(p).replayed,true);
 }finally{if(db)db.close();if(s)s.close();rmSync(dir,{recursive:true,force:true});}
});
