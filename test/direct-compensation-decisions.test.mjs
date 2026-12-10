import {pgTestPort} from '../lab/pg-test-port.mjs';
import test from 'node:test';import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';
import {openCompensationLab} from '../lab/direct-pix-compensation.mjs';
import {openPgCompensationLab} from '../lab/direct-pix-compensation-pg.mjs';
const ctx=(role,now=240000)=>({mode:'simulation_only',role,actorId:'hml-'+role,now});
const snap=rideId=>({rideId,passengerId:'hml-passenger',driverId:'hml-driver',fareCents:2000,reason:'PASSENGER_CANCEL',phase:'APPROACHING',paymentStatus:'UNPAID_CONFIRMED',acceptedAt:0,cancelledAt:240000,policyVersion:'hml-v1',policyDisclosed:true,key:'driver@example.invalid',keyVersion:'hml-key',keyOwnerId:'hml-driver',keyVerified:true,evidence:{evidenceId:'hml-evidence',rideId,driverId:'hml-driver',verified:true,routeConsistent:true,noDriverFault:true,distanceM:2400,travelMs:240000,observedAt:240000}});
const decision=(decisionId,extra={})=>({decisionId,caseVersion:1,type:'REVIEW_WAIVE',reasonCode:'BILATERAL_REVIEW',evidenceIds:['hml-evidence'],paymentUncertain:true,...extra});
async function scenario(open,inspect,tag){
 const prefix='hml-'+tag+'-atomic-',a=prefix+'a',b=prefix+'b',rollback=decision(prefix+'rollback'),valid=decision(prefix+'valid');
 let s=open();try{
  for(const ride of [a,b]){await s.issue(snap(ride),ctx('system'));await s.event(ride,{eventId:ride+'-dispute',type:'DISPUTE'},ctx('passenger',240001));}
  const reviewer=ctx('reviewer',240002),event=(d,suffix)=>({eventId:prefix+suffix,type:d.type,decisionId:d.decisionId});
  await assert.rejects(async()=>s.recordDecision(a,valid,ctx('passenger',240002)));
  await assert.rejects(async()=>s.recordDecision(a,decision(prefix+'bad',{evidenceIds:[]}),reviewer));
  await s.recordDecision(a,rollback,reviewer);const saved=await s.recordDecision(a,valid,reviewer);
  await assert.rejects(async()=>s.recordDecision(b,valid,reviewer));
  await s.close();s=open();
  assert.deepEqual(await s.recordDecision(a,valid,reviewer),saved);
  await assert.rejects(async()=>s.event(b,event(valid,'wrong-ride'),reviewer));
  await assert.rejects(async()=>s.event(a,event(valid,'wrong-actor'),{...reviewer,actorId:'hml-other'}));
  await assert.rejects(async()=>s.event(a,event(rollback,'fail'),reviewer),/HML_TEST_ROLLBACK/);
  const state=await s.read(a,reviewer);assert.equal(state.status,'DISPUTED');assert.equal(state.caseVersion,1);
  await inspect(rollback.decisionId,prefix+'fail');
  const done=await s.event(a,event(valid,'commit'),reviewer);assert.equal(done.status,'WAIVED');assert.equal(done.caseVersion,2);
  assert.deepEqual(await s.event(a,event(valid,'commit'),reviewer),done);
  await assert.rejects(async()=>s.event(a,event(valid,'repeat'),reviewer));
  assert.equal((await s.read(b,reviewer)).status,'DISPUTED');
 }finally{await s.close();}
}
test('SQLite journal survives restart; final-write failure rolls back status, event and consumption',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'apois-decision-')),path=join(dir,'db.sqlite');
 const open=()=>openCompensationLab({mode:'simulation_only',path});const initial=open();initial.close();
 const db=new DatabaseSync(path);db.exec("CREATE TRIGGER test_rollback BEFORE INSERT ON admin_decision_consumptions WHEN NEW.decision_id='hml-sqlite-atomic-rollback' BEGIN SELECT RAISE(ABORT,'HML_TEST_ROLLBACK'); END;");
 try{await scenario(open,async(d,e)=>{
  assert.equal(db.prepare('SELECT count(*) n FROM admin_decisions WHERE decision_id=?').get(d).n,1);
  assert.equal(db.prepare('SELECT count(*) n FROM admin_decision_consumptions WHERE decision_id=?').get(d).n,0);
  assert.equal(db.prepare('SELECT count(*) n FROM events WHERE event_id=?').get(e).n,0);
  assert.equal(db.prepare('SELECT count(*) n FROM event_audit WHERE event_id=?').get(e).n,0);
  assert.throws(()=>db.prepare("UPDATE obligations SET data=json_set(data,'$.evidenceRef','hml-forged')").run(),/immutable evidence/);
  assert.throws(()=>db.prepare("UPDATE obligations SET data=json_set(data,'$.caseVersion',99)").run(),/version or audit mismatch/);
  assert.throws(()=>db.prepare("INSERT INTO obligations SELECT 'hml-amount-invalid',passenger_id,driver_id,'APOIS00000000000000000000',snapshot_hash,json_set(data,'$.rideId','hml-amount-invalid','$.paymentClaims',json('[{\"paymentRef\":\"hml-bad\",\"category\":\"ORDINARY\",\"amountCents\":-1}]')) FROM obligations LIMIT 1").run(),/invalid declaration amounts/);
  assert.throws(()=>db.prepare('DELETE FROM admin_decisions WHERE decision_id=?').run(d),/append only/);
 },'sqlite');}finally{db.close();rmSync(dir,{recursive:true,force:true});}
});
test('PG journal survives restart; final-write failure rolls back status, event and consumption; runtime ACL',{skip:process.env.APOIS_PAY_PG_TEST!=='1'},async()=>{
 const password=process.env.APOIS_PAY_HML_APP_PASSWORD,open=()=>openPgCompensationLab({mode:'simulation_only',password});
 const {Pool}=await import('pg');const pool=new Pool({host:'127.0.0.1',port:pgTestPort(),database:'apois_pay_hml',user:'apois_pay_app',password});
 try{await scenario(open,async(d,e)=>{
  const c=await pool.connect();try{
   await c.query('SET ROLE apois_pay_runtime');
   for(const [table,col,value,n] of [['direct_compensation_decisions','decision_id',d,1],['direct_compensation_consumptions','decision_id',d,0],['direct_compensation_events','event_id',e,0],['direct_compensation_event_audit','event_id',e,0]]){
    assert.equal(Number((await c.query('SELECT count(*) n FROM apois_pay_hml.'+table+' WHERE '+col+'=$1',[value])).rows[0].n),n);
   }
   await assert.rejects(c.query("UPDATE apois_pay_hml.direct_compensations SET data=jsonb_set(data,'{evidenceRef}',to_jsonb('hml-forged'::text))"),err=>err.code==='P0001');
   await assert.rejects(c.query('DELETE FROM apois_pay_hml.direct_compensation_event_audit'),err=>err.code==='42501');
   await assert.rejects(c.query("UPDATE apois_pay_hml.direct_compensations SET data=jsonb_set(data,'{caseVersion}','99')"),err=>err.code==='P0001');
   await assert.rejects(c.query(`INSERT INTO apois_pay_hml.direct_compensations(ride_id,passenger_id,driver_id,txid,fingerprint,amount_cents,data) SELECT 'hml-amount-invalid',passenger_id,driver_id,'APOIS00000000000000000000',fingerprint,amount_cents,data||'{"rideId":"hml-amount-invalid","txid":"APOIS00000000000000000000","paymentClaims":[{"paymentRef":"hml-bad","category":"ORDINARY","amountCents":-1}]}'::jsonb FROM apois_pay_hml.direct_compensations LIMIT 1`),err=>err.code==='P0001'&&/Invalid declaration amounts/.test(err.message));
   await assert.rejects(c.query('DELETE FROM apois_pay_hml.direct_compensation_decisions WHERE decision_id=$1',[d]),err=>err.code==='42501');
   await assert.rejects(c.query("UPDATE apois_pay_hml.direct_compensation_decisions SET data='{}' WHERE decision_id=$1",[d]),err=>err.code==='42501');
  }finally{c.release();}
 },'pg');}finally{await pool.end();}
});
