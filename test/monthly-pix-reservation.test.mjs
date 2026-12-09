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
