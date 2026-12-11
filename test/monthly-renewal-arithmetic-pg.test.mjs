// CI-only concurrency experiment: fictional arithmetic, never financial evidence.
import test from 'node:test';
import assert from 'node:assert/strict';
import {pgTestPort} from '../lab/pg-test-port.mjs';
import {monthlyReservationInput,monthlyFixtureBindingInput} from '../src/monthly-pix-reservation.mjs';
import {previewAnchoredDriverRenewal} from '../src/monthly-plan-catalog.mjs';
const enabled=process.env.APOIS_PAY_PG_TEST==='1'&&process.env.GITHUB_ACTIONS==='true'&&process.env.RUNNER_ENVIRONMENT==='github-hosted';
const table='pay129_arithmetic_lab.examples';
const flags={mode:'simulation_only',settled:false,bankAuthenticated:false,accessGranted:false,renewalApplied:false,enforcementEnabled:false,networkAllowed:false};
const check=v=>{if(!v)throw Error('Fictional arithmetic conflict');};
function nextPeriod(s){const [y,m]=s.split('-').map(Number);return m===12?(y+1)+'-01':y+'-'+String(m+1).padStart(2,'0');}
function fixture(partner,period,suffix){
 const c={partnerId:'hml-arithmetic-pg-'+partner,period,dueDate:period+'-15',planId:'driver',provider:'mercadopago'};
 const r=monthlyReservationInput(c);
 return [c,{reference:r.reference,snapshotHash:r.snapshotHash,externalReference:r.externalReference,amountCents:r.amountCents,orderId:'hml-mp-order-pg-'+suffix,paymentId:'hml-mp-payment-pg-'+suffix}];
}
async function record(pool,c,f,confirmed){
 const r=monthlyReservationInput(c),b=monthlyFixtureBindingInput(f);
 check(r.provider==='mercadopago'&&r.partnerId.startsWith('hml-arithmetic-pg-'));
 for(const k of ['reference','snapshotHash','externalReference','amountCents'])check(r[k]===b[k]);
 const client=await pool.connect();
 try{
  await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
  await client.query('SET LOCAL ROLE apois_pay_runtime');
  await client.query("SET LOCAL lock_timeout='8s'");
  // Serialize same-partner examples before reading previous rows. Separate
  // transaction statements under READ COMMITTED see the preceding commit.
  await client.query("SELECT pg_advisory_xact_lock(hashtext('pay129-arithmetic-lab'),hashtext($1))",[r.partnerId]);
  const old=(await client.query('SELECT * FROM '+table+' WHERE reference=$1',[r.reference])).rows[0];
  const view=(row,replayed)=>({...flags,replayed,ordinal:row.ordinal,proposedPaidThrough:row.proposed_end,proposedAnchorDay:row.proposed_anchor});
  if(old){
   check(old.partner===r.partnerId&&old.period===r.period&&old.snapshot===r.snapshotHash&&old.order_id===b.orderId&&old.payment_id===b.paymentId&&old.confirmed===confirmed);
   await client.query('COMMIT');return view(old,true);
  }
  const prior=(await client.query('SELECT * FROM '+table+' WHERE partner=$1 ORDER BY ordinal DESC LIMIT 1',[r.partnerId])).rows[0];
  if(prior)check(r.period===nextPeriod(prior.period)&&confirmed>=prior.confirmed);
  const v=previewAnchoredDriverRenewal({hypotheticalConfirmedAt:confirmed,previousPaidThrough:prior?.proposed_end??null,previousAnchorDay:prior?.proposed_anchor??null});
  const row=(await client.query('INSERT INTO '+table+' VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *',[r.reference,r.partnerId,r.period,r.snapshotHash,b.orderId,b.paymentId,confirmed,(prior?.ordinal??0)+1,prior?.proposed_end??null,prior?.proposed_anchor??null,v.proposedPaidThrough,v.proposedAnchorDay])).rows[0];
  await client.query('COMMIT');return view(row,false);
 }catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
}
test('PAY131 PostgreSQL disposable arithmetic: simultaneous replay, cross-partner uniqueness and rollback',{skip:!enabled},async()=>{
 const {Pool}=await import('pg');
 const config={host:'127.0.0.1',port:pgTestPort(),database:'apois_pay_hml',user:'apois_pay_app',password:process.env.APOIS_PAY_HML_APP_PASSWORD,max:8,connectionTimeoutMillis:5000};
 let pool=new Pool(config);
 try{
  const a=fixture('same','2027-01','same-a'),b=fixture('same','2027-02','same-b');
  const t='2027-01-31T15:00:00.000Z',u='2027-02-10T15:00:00.000Z';
  const first=await Promise.all(Array.from({length:8},()=>record(pool,...a,t)));
  assert.equal(first.filter(v=>!v.replayed).length,1);assert.ok(first.every(v=>v.proposedPaidThrough==='2027-02-28T15:00:00.000Z'));
  const second=await Promise.all(Array.from({length:8},()=>record(pool,...b,u)));
  assert.equal(second.filter(v=>!v.replayed).length,1);assert.ok(second.every(v=>v.proposedPaidThrough==='2027-03-31T15:00:00.000Z'&&v.proposedAnchorDay===31));
  await assert.rejects(record(pool,...a,u));
  const x=fixture('cross-x','2027-01','cross-x'),y=fixture('cross-y','2027-01','cross-y');
  y[1].paymentId=x[1].paymentId;
  const race=await Promise.allSettled([record(pool,...x,t),record(pool,...y,t)]);
  assert.equal(race.filter(v=>v.status==='fulfilled').length,1);
  assert.equal(race.find(v=>v.status==='rejected').reason.code,'23505');
  const q=fixture('rollback','2027-01','rollback-a'),z=fixture('rollback','2027-02','rollback-b');
  await record(pool,...q,t);
  await assert.rejects(record(pool,...z,'2027-02-11T15:00:00.000Z'),/fictional arithmetic rollback/);
  const recovered=await record(pool,...z,u);
  assert.equal(recovered.ordinal,2);assert.equal(recovered.proposedPaidThrough,'2027-03-31T15:00:00.000Z');
  await pool.end();pool=new Pool(config);
  assert.equal((await record(pool,...a,t)).replayed,true);
  assert.equal((await record(pool,...z,u)).replayed,true);
  const client=await pool.connect();
  try{
   await client.query('SET ROLE apois_pay_runtime');
   assert.equal((await client.query('SELECT count(*)::int AS n FROM '+table)).rows[0].n,5);
   for(const privilege of ['UPDATE','DELETE','TRUNCATE'])assert.equal((await client.query('SELECT has_table_privilege(current_user,$1,$2) AS allowed',[table,privilege])).rows[0].allowed,false);
  }finally{await client.query('RESET ROLE');client.release();}
  for(const v of [...first,...second,recovered])for(const k of Object.keys(flags).filter(k=>k!=='mode'))assert.equal(v[k],false);
 }finally{await pool.end();}
});
