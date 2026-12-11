// Disposable SQLite arithmetic/replay experiment. NOT a payment journal,
// provider evidence, entitlement store, runtime migration or app adapter.
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {monthlyReservationInput,monthlyFixtureBindingInput} from '../src/monthly-pix-reservation.mjs';
import {previewAnchoredDriverRenewal} from '../src/monthly-plan-catalog.mjs';

const schema=`
CREATE TABLE arithmetic_examples(
 reference TEXT PRIMARY KEY,
 partner TEXT NOT NULL,
 period TEXT NOT NULL,
 snapshot TEXT NOT NULL,
 order_id TEXT NOT NULL UNIQUE,
 payment_id TEXT NOT NULL UNIQUE,
 confirmed TEXT NOT NULL,
 ordinal INTEGER NOT NULL CHECK(ordinal>0),
 previous_end TEXT,
 previous_anchor INTEGER,
 proposed_end TEXT NOT NULL,
 proposed_anchor INTEGER NOT NULL CHECK(proposed_anchor BETWEEN 1 AND 31),
 UNIQUE(partner,ordinal), UNIQUE(partner,period)
);
CREATE TRIGGER no_change BEFORE UPDATE ON arithmetic_examples
 BEGIN SELECT RAISE(ABORT,'example immutable'); END;
CREATE TRIGGER no_delete BEFORE DELETE ON arithmetic_examples
 BEGIN SELECT RAISE(ABORT,'example immutable'); END;
CREATE TRIGGER no_replace BEFORE INSERT ON arithmetic_examples
 WHEN EXISTS(SELECT 1 FROM arithmetic_examples WHERE reference=NEW.reference
 OR order_id=NEW.order_id OR payment_id=NEW.payment_id
 OR (partner=NEW.partner AND (ordinal=NEW.ordinal OR period=NEW.period)))
 BEGIN SELECT RAISE(ABORT,'example duplicate'); END;
`;
const reject=(ok)=>{if(!ok)throw Error('Inconsistent fictional renewal example');};
const flags=Object.freeze({mode:'simulation_only',settled:false,bankAuthenticated:false,accessGranted:false,renewalApplied:false,enforcementEnabled:false,networkAllowed:false});
function nextPeriod(period){
 const [y,m]=period.split('-').map(Number);
 return m===12?(y+1)+'-01':y+'-'+String(m+1).padStart(2,'0');
}
// The test only derives a hypothetical projection from fictional fixture IDs.
// Neither historical TEST receipts nor genuine provider IDs are inputs.
function recordExample(db,contract,fixture,confirmed){
 const reservation=monthlyReservationInput(contract),binding=monthlyFixtureBindingInput(fixture);
 reject(reservation.provider==='mercadopago');
 for(const k of ['reference','snapshotHash','externalReference','amountCents'])reject(reservation[k]===binding[k]);
 reject(typeof confirmed==='string');
 const show=(row,replayed)=>({...flags,replayed,ordinal:row.ordinal,proposedPaidThrough:row.proposed_end,proposedAnchorDay:row.proposed_anchor});
 db.exec('BEGIN IMMEDIATE');
 try{
  const old=db.prepare('SELECT * FROM arithmetic_examples WHERE reference=?').get(reservation.reference);
  if(old){
   reject(old.partner===reservation.partnerId&&old.period===reservation.period&&old.snapshot===reservation.snapshotHash&&old.order_id===binding.orderId&&old.payment_id===binding.paymentId&&old.confirmed===confirmed);
   db.exec('COMMIT');return show(old,true);
  }
  const prior=db.prepare('SELECT * FROM arithmetic_examples WHERE partner=? ORDER BY ordinal DESC LIMIT 1').get(reservation.partnerId);
  // Competences are explicit fictional sequence labels, never derived from
  // the proposed validity or used as bank confirmation timestamps.
  if(prior)reject(reservation.period===nextPeriod(prior.period)&&confirmed>=prior.confirmed);
  const plan=previewAnchoredDriverRenewal({hypotheticalConfirmedAt:confirmed,previousPaidThrough:prior?.proposed_end??null,previousAnchorDay:prior?.proposed_anchor??null});
  const row={ordinal:(prior?.ordinal??0)+1,proposed_end:plan.proposedPaidThrough,proposed_anchor:plan.proposedAnchorDay};
  db.prepare('INSERT INTO arithmetic_examples VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(reservation.reference,reservation.partnerId,reservation.period,reservation.snapshotHash,binding.orderId,binding.paymentId,confirmed,row.ordinal,prior?.proposed_end??null,prior?.proposed_anchor??null,row.proposed_end,row.proposed_anchor);
  db.exec('COMMIT');return show(row,false);
 }catch(e){db.exec('ROLLBACK');throw e;}
}
function example(period,suffix,partnerId='hml-arithmetic-driver'){
 const contract={partnerId,period,dueDate:period+'-15',planId:'driver',provider:'mercadopago'};
 const r=monthlyReservationInput(contract);
 return [contract,{reference:r.reference,snapshotHash:r.snapshotHash,externalReference:r.externalReference,amountCents:r.amountCents,orderId:'hml-mp-order-'+suffix,paymentId:'hml-mp-payment-'+suffix}];
}
test('PAY129 disposable SQLite: one hypothetical month per fictional identity, immutable replay and rollback',()=>{
 const dir=mkdtempSync(join(tmpdir(),'apois-pay-arithmetic-'));const path=join(dir,'examples.sqlite');let db=new DatabaseSync(path);
 try{
  db.exec(schema);
  const a=example('2027-01','example-a'),b=example('2027-02','example-b'),c=example('2027-03','example-c');
  const t='2027-01-31T15:00:00.000Z',u='2027-02-10T15:00:00.000Z';
  const first=recordExample(db,...a,t);
  assert.equal(first.proposedPaidThrough,'2027-02-28T15:00:00.000Z');
  assert.deepEqual(recordExample(db,...a,t),{...first,replayed:true});
  assert.throws(()=>recordExample(db,...a,'2027-02-01T15:00:00.000Z'));
  assert.throws(()=>recordExample(db,...c,u)); // skipped competence
  assert.throws(()=>recordExample(db,b[0],{...b[1],paymentId:a[1].paymentId},u));
  assert.throws(()=>recordExample(db,b[0],{...b[1],orderId:a[1].orderId},u));
  assert.throws(()=>recordExample(db,b[0],{...b[1],orderId:'ORDREAL'},u));
  assert.throws(()=>recordExample(db,b[0],{...b[1],snapshotHash:'a'.repeat(64)},u));
  const other=example('2027-02','example-other','hml-arithmetic-other');
  assert.throws(()=>recordExample(db,other[0],{...other[1],paymentId:a[1].paymentId},u));
  db.exec("CREATE TRIGGER failure_probe AFTER INSERT ON arithmetic_examples WHEN NEW.ordinal=2 BEGIN SELECT RAISE(ABORT,'simulated transaction failure'); END;");
  assert.throws(()=>recordExample(db,...b,u));
  assert.equal(db.prepare('SELECT count(*) AS n FROM arithmetic_examples').get().n,1);
  db.exec('DROP TRIGGER failure_probe');
  const second=recordExample(db,...b,u);
  assert.equal(second.proposedPaidThrough,'2027-03-31T15:00:00.000Z');assert.equal(second.proposedAnchorDay,31);
  db.close();db=null;db=new DatabaseSync(path);
  assert.deepEqual(recordExample(db,...a,t),{...first,replayed:true});
  assert.deepEqual(recordExample(db,...b,u),{...second,replayed:true});
  assert.equal(db.prepare('SELECT count(*) AS n FROM arithmetic_examples').get().n,2);
  assert.throws(()=>recordExample(db,...c,'2027-02-01T15:00:00.000Z')); // out-of-order timestamp
  const third=recordExample(db,...c,'2027-04-02T15:00:00.000Z');
  assert.equal(third.proposedPaidThrough,'2027-05-02T15:00:00.000Z');assert.equal(third.proposedAnchorDay,2);
  assert.equal(recordExample(db,...other,u).ordinal,1);
  for(const v of [first,second,third])for(const k of Object.keys(flags).filter(k=>k!=='mode'))assert.equal(v[k],false);
  assert.throws(()=>db.exec('UPDATE arithmetic_examples SET ordinal=99'));
  assert.throws(()=>db.exec('DELETE FROM arithmetic_examples'));
  assert.throws(()=>db.exec('INSERT OR REPLACE INTO arithmetic_examples SELECT * FROM arithmetic_examples'));
  assert.equal(db.prepare('SELECT count(*) AS n FROM arithmetic_examples').get().n,4);
 }finally{if(db)db.close();rmSync(dir,{recursive:true,force:true});}
});
