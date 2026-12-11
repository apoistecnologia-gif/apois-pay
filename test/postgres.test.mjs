import {pgTestPort} from '../lab/pg-test-port.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {openPostgresStore} from '../src/postgres-store.mjs';
import {simulate} from '../src/financial.mjs';
import {Conflict} from '../src/store.mjs';
import {makeServer} from '../src/server.mjs';
import {once} from 'node:events';
const enabled=process.env.APOIS_PAY_PG_TEST==='1';
test('PostgreSQL real: API, concorrência, idempotência, outbox e evidência', {skip:!enabled},async t=>{
  const config={port:pgTestPort(),password:process.env.APOIS_PAY_HML_APP_PASSWORD};
  let s=await openPostgresStore(config);
  const input={reference:'pg-fake-ride',kind:'ride',totalCents:1500,feeCents:15,feePayerId:'pg-fake-driver',recipients:[{id:'pg-fake-driver',role:'driver',grossCents:1500}]};
  try{
    await s.register({id:'pg-fake-driver',role:'driver'});
    const results=await Promise.all(Array.from({length:8},()=>s.create(input,'pg-fake-key')));
    assert.equal(results.filter(x=>!x.replayed).length,1);
    const op=results[0].operation;assert.ok(results.every(x=>x.operation.id===op.id));
    await assert.rejects(s.create({...input,feeCents:16},'pg-fake-key'),Conflict);
    await assert.rejects(s.create(input,'pg-fake-key-other'),Conflict);
    assert.equal((await s.getFinancial(op.id)).state,'queued');
    await s.close();s=null;s=await openPostgresStore(config);
    const drains=await Promise.all([s.drain(),s.drain()]);
    assert.equal(drains.filter(Boolean).length,1);
    const event={eventId:'pg-fake-event',evidence:{...simulate(op),status:'settled',allocations:[{recipientId:'pg-fake-driver',netCents:1485}]}};
    const events=await Promise.all([s.ingest(event),s.ingest(event)]);
    assert.equal(events.filter(x=>!x.replayed).length,1);
    assert.equal((await s.getFinancial(op.id)).state,'settled');
    assert.equal((await s.get(op.id)).status,'calculated_only');
    assert.equal((await s.overview()).find(x=>x.id===op.id).state,'settled');
    const token='test-only-'+ 'z'.repeat(32),server=makeServer({store:s,token});
    server.listen(0,'127.0.0.1');await once(server,'listening');
    try{
      const res=await fetch('http://127.0.0.1:'+server.address().port+'/v1/operations/'+op.id,{headers:{Authorization:'Bearer '+token}});
      assert.equal(res.status,200);assert.equal((await res.json()).id,op.id);
    }finally{await new Promise(resolve=>server.close(resolve));}
    assert.ok((await s.listAudit()).some(x=>x.action==='simulation.settled'));
  }finally{if(s)await s.close();}
});

test('PostgreSQL real: perfil runtime não é dono nem pode alterar auditoria', {skip:!enabled},async()=>{
  const {Pool}=await import('pg');
  const pool=new Pool({host:'127.0.0.1',port:pgTestPort(),database:'apois_pay_hml',user:'apois_pay_app',password:process.env.APOIS_PAY_HML_APP_PASSWORD});
  const c=await pool.connect();
  try{
    const info=(await c.query('SELECT rolsuper,rolcreaterole,rolcreatedb FROM pg_roles WHERE rolname=current_user')).rows[0];
    assert.deepEqual(info,{rolsuper:false,rolcreaterole:false,rolcreatedb:false});
    await c.query('SET ROLE apois_pay_runtime');
    assert.equal((await c.query("SELECT has_table_privilege(current_user,'apois_pay_hml.audit','DELETE') AS allowed")).rows[0].allowed,false);
    assert.equal((await c.query("SELECT has_schema_privilege(current_user,'apois_pay_hml','CREATE') AS allowed")).rows[0].allowed,false);
    await assert.rejects(c.query('DELETE FROM apois_pay_hml.audit'),e=>e.code==='42501');
  }finally{c.release();await pool.end();}
});

test('PostgreSQL real: recebíveis e extrato separado, divergência persistente', {skip:!enabled},async()=>{
  const s=await openPostgresStore({port:pgTestPort(),password:process.env.APOIS_PAY_HML_APP_PASSWORD});
  try{
    const op=(await s.create({reference:'pg-report-ride',kind:'ride',totalCents:2000,feeCents:20,feePayerId:'pg-fake-driver',recipients:[{id:'pg-fake-driver',role:'driver',grossCents:2000}]},'pg-report-key')).operation;
    await s.drain();
    const evidence={...simulate(op),status:'settled',allocations:[{recipientId:'pg-fake-driver',netCents:1980}]};
    const input={reportId:'pg-report-1',evidence};
    const reports=await Promise.all([s.importReport(input),s.importReport(input)]);
    assert.equal(reports.filter(x=>!x.replayed).length,1);
    assert.equal((await s.getReceivables(op.id)).reconciliation,'pending');
    await s.ingest({eventId:'pg-report-webhook',evidence});
    assert.equal((await s.getReceivables(op.id)).reconciliation,'matched_simulated');
    await s.importReport({reportId:'pg-report-2',evidence:{...evidence,feeCents:21}});
    assert.equal((await s.getReceivables(op.id)).reconciliation,'manual_review');
    assert.equal((await s.listReports(op.id)).length,2);
    assert.equal((await s.listReports(op.id))[0].evidence.grossCents,2000);
  }finally{await s.close();}
});

test('PostgreSQL real: ajustes concorrentes, teto bruto, replay e trilha imutável', {skip:!enabled},async()=>{
  const s=await openPostgresStore({port:pgTestPort(),password:process.env.APOIS_PAY_HML_APP_PASSWORD});
  try{
    const op=(await s.create({reference:'pg-adjust-ride',kind:'ride',totalCents:1500,feeCents:15,feePayerId:'pg-fake-driver',recipients:[{id:'pg-fake-driver',role:'driver',grossCents:1500}]},'pg-adjust-key')).operation;
    await s.drain();
    await s.ingest({eventId:'pg-adjust-settlement',evidence:{...simulate(op),status:'settled',allocations:[{recipientId:'pg-fake-driver',netCents:1485}]}});
    const a={adjustmentId:'pg-adjust-1',operationReference:op.reference,providerReference:'sim-'+op.id,type:'refund',amountCents:1000,currency:'BRL'};
    const b={...a,adjustmentId:'pg-adjust-2',type:'chargeback'};
    const results=await Promise.allSettled([s.recordAdjustment(a),s.recordAdjustment(b)]);
    assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
    assert.ok(results.find(x=>x.status==='rejected').reason instanceof Conflict);
    const accepted=results[0].status==='fulfilled'?a:b;
    assert.equal((await s.recordAdjustment(accepted)).replayed,true);
    await s.recordAdjustment({...a,adjustmentId:'pg-adjust-3',amountCents:500});
    const data=await s.listAdjustments(op.id);
    assert.equal(data.summary.totalCents,1500);assert.equal(data.summary.count,2);
    assert.equal((await s.getReceivables(op.id)).reconciliation,'manual_review');
    assert.equal((await s.get(op.id)).netCents,1485);
    const {Pool}=await import('pg');
    const pool=new Pool({host:'127.0.0.1',port:pgTestPort(),database:'apois_pay_hml',user:'apois_pay_app',password:process.env.APOIS_PAY_HML_APP_PASSWORD});
    const c=await pool.connect();
    try{
      await c.query('SET ROLE apois_pay_runtime');
      await assert.rejects(c.query('DELETE FROM apois_pay_hml.simulated_adjustments'),e=>e.code==='42501');
      await assert.rejects(c.query('UPDATE apois_pay_hml.evidence SET result=result'),e=>e.code==='42501');
      await assert.rejects(c.query("INSERT INTO apois_pay_hml.simulated_adjustments(adjustment_id,operation_id,type,amount_cents,fingerprint,result) VALUES('overflow',$1,'refund',1,repeat('a',64),'{}')",[op.id]),e=>e.code==='P0001');
    }finally{c.release();await pool.end();}
  }finally{await s.close();}
});

test('PostgreSQL real: monitoramento agregado por modalidade e fila', {skip:!enabled},async()=>{
 const s=await openPostgresStore({port:pgTestPort(),password:process.env.APOIS_PAY_HML_APP_PASSWORD});
 try{
  const before=await s.monitoring();
  await s.register({id:'pg-monitor-platform',role:'platform'});
  await s.create({reference:'pg-monitor-subscription',kind:'subscription',totalCents:9900,feeCents:99,feePayerId:'pg-monitor-platform',recipients:[{id:'pg-monitor-platform',role:'platform',grossCents:9900}]},'pg-monitor-key');
  const after=await s.monitoring();
  assert.equal(after.byKind.subscription.count,before.byKind.subscription.count+1);
  assert.equal(BigInt(after.byKind.subscription.grossCents)-BigInt(before.byKind.subscription.grossCents),9900n);
  assert.equal(BigInt(after.byKind.subscription.feeCents)-BigInt(before.byKind.subscription.feeCents),99n);
  assert.equal(after.queue.pending,before.queue.pending+1);assert.equal(after.custody,false);
 }finally{await s.close();}
});

test('PostgreSQL real: catálogo imutável e ajustes por recebedor concorrentes', {skip:!enabled},async()=>{
 const s=await openPostgresStore({port:pgTestPort(),password:process.env.APOIS_PAY_HML_APP_PASSWORD});
 try{
  const p={id:'hml-pg-profile',version:1,kind:'delivery',fixedCents:3,basisPoints:100,payerRole:'merchant'};
  const results=await Promise.all([s.registerTariff(p),s.registerTariff(p)]);assert.equal(results.filter(x=>!x.replayed).length,1);
  await assert.rejects(s.registerTariff({...p,fixedCents:9}),Conflict);
  await s.registerTariff({...p,version:2});assert.equal((await s.listTariffs(p.id)).length,2);
  await s.register({id:'pg-ledger-merchant',role:'merchant'});await s.register({id:'pg-ledger-courier',role:'courier'});
  const op=(await s.create({reference:'pg-ledger-order',kind:'delivery',totalCents:1000,feeCents:0,feePayerId:'pg-ledger-merchant',recipients:[{id:'pg-ledger-merchant',role:'merchant',grossCents:700},{id:'pg-ledger-courier',role:'courier',grossCents:300}]},'pg-ledger-key')).operation;
  for(let i=0;i<10&&(await s.getFinancial(op.id)).state==='queued';i++)await s.drain();
  await s.ingest({eventId:'pg-ledger-settled',evidence:{...simulate(op),status:'settled',allocations:op.allocations.map(a=>({recipientId:a.recipientId,netCents:a.netCents}))}});
  const a={adjustmentId:'pg-ledger-adjust-1',operationReference:op.reference,providerReference:'sim-'+op.id,type:'refund',amountCents:200,currency:'BRL',allocations:[{recipientId:'pg-ledger-courier',amountCents:200}]};
  const outcomes=await Promise.allSettled([s.recordAdjustment(a),s.recordAdjustment({...a,adjustmentId:'pg-ledger-adjust-2'})]);
  assert.equal(outcomes.filter(x=>x.status==='fulfilled').length,1);
  assert.ok(outcomes.find(x=>x.status==='rejected').reason instanceof Conflict);
  const l=await s.ledger(op.id);assert.equal(l.items[1].unadjustedGrossCents,100);assert.equal(l.refundCents,200);
  const {Pool}=await import('pg');
  const pool=new Pool({host:'127.0.0.1',port:pgTestPort(),database:'apois_pay_hml',user:'apois_pay_app',password:process.env.APOIS_PAY_HML_APP_PASSWORD});
  const c=await pool.connect();
  try{
    await c.query('SET ROLE apois_pay_runtime');
    await assert.rejects(c.query("INSERT INTO apois_pay_hml.simulated_adjustments(adjustment_id,operation_id,type,amount_cents,fingerprint,result) VALUES('pg-direct-overflow',$1,'refund',101,repeat('a',64),$2::jsonb)",[op.id,JSON.stringify({allocations:[{recipientId:'pg-ledger-courier',amountCents:101}]})]),e=>e.code==='P0001');
    await assert.rejects(c.query("UPDATE apois_pay_hml.tariff_profiles SET profile=profile"),e=>e.code==='42501');
  }finally{c.release();await pool.end();}
  assert.equal((await s.ledger(op.id)).refundCents,200);
 }finally{await s.close();}
});

test('PostgreSQL real: habilitação estrita concorrente, revisão e consolidação', {skip:!enabled},async()=>{
 const s=await openPostgresStore({port:pgTestPort(),password:process.env.APOIS_PAY_HML_APP_PASSWORD,requireFinancialProfile:true});
 try{
  const recipientId='hml-pg-fin-driver';
  await s.register({id:recipientId,role:'driver'});
  const op={reference:'hml-pg-fin-ride',kind:'ride',totalCents:2000,feeCents:20,feePayerId:recipientId,recipients:[{id:recipientId,role:'driver',grossCents:2000}]};
  await assert.rejects(s.create(op,'hml-pg-fin-key'),Conflict);
  const pending={recipientId,version:1,status:'pending',reason:'initial_review'};
  const pp=await Promise.all([s.registerRecipientFinance(pending),s.registerRecipientFinance(pending)]);assert.equal(pp.filter(x=>!x.replayed).length,1);
  await s.registerRecipientFinance({recipientId,version:2,status:'approved',reason:'fixture_verified'});
  const o=(await s.create(op,'hml-pg-fin-key')).operation;
  await s.registerRecipientFinance({recipientId,version:3,status:'suspended',reason:'risk_review'});
  await assert.rejects(s.create({...op,reference:'hml-pg-fin-other'},'hml-pg-fin-other'),Conflict);
  assert.equal((await s.create(op,'hml-pg-fin-key')).replayed,true);
  for(let i=0;i<20&&(await s.getFinancial(o.id)).state==='queued';i++)await s.drain();
  const e={...simulate(o),status:'settled',allocations:[{recipientId,netCents:1980}]};
  await s.ingest({eventId:'hml-pg-fin-settle',evidence:e});
  const before=await s.monitoring();
  await s.recordAdjustment({adjustmentId:'hml-pg-fin-adjustment',operationReference:o.reference,providerReference:'sim-'+o.id,type:'refund',amountCents:100,currency:'BRL',allocations:[{recipientId,amountCents:100}]});
  const action={reviewId:'hml-pg-review',action:'acknowledged',reason:'adjustment_seen'};
  const actions=await Promise.all([s.recordReview(o.id,action),s.recordReview(o.id,action)]);assert.equal(actions.filter(x=>!x.replayed).length,1);
  const item=(await s.listReviewCases()).find(x=>x.id===o.id);
  assert.equal(item.state,'manual_review');assert.equal(item.lastReview.action,'acknowledged');
  assert.equal((await s.listReviewActions(o.id)).length,1);assert.equal((await s.getRecipientFinance(recipientId)).eligible,false);
  assert.equal(BigInt((await s.monitoring()).byKind.ride.refundCents)-BigInt(before.byKind.ride.refundCents),100n);
  const {Pool}=await import('pg');const pool=new Pool({host:'127.0.0.1',port:pgTestPort(),database:'apois_pay_hml',user:'apois_pay_app',password:process.env.APOIS_PAY_HML_APP_PASSWORD});
  const c=await pool.connect();
  try{await c.query('SET ROLE apois_pay_runtime');
    await assert.rejects(c.query("UPDATE apois_pay_hml.recipient_finance_profiles SET status='approved'"),e=>e.code==='42501');
    await assert.rejects(c.query("INSERT INTO apois_pay_hml.recipient_finance_profiles(recipient_id,version,status,reason) VALUES($1,4,'approved','fixture_verified')",[recipientId]),e=>e.code==='P0001');
    await assert.rejects(c.query("DELETE FROM apois_pay_hml.review_actions"),e=>e.code==='42501');
  }finally{c.release();await pool.end();}
 }finally{await s.close();}
});

test('PostgreSQL real: passo TOTP persistente concorrente e ator de auditoria', {skip:!enabled},async()=>{
 const {withActor}=await import('../src/audit-context.mjs');
 const s=await openPostgresStore({port:pgTestPort(),password:process.env.APOIS_PAY_HML_APP_PASSWORD});const id='hml-op-pg';
 try{
  const results=await Promise.all([withActor(id,()=>s.consumeOperatorStep(id,100)),withActor(id,()=>s.consumeOperatorStep(id,100))]);assert.deepEqual(results.sort(),[false,true]);
  assert.equal(await s.consumeOperatorStep(id,99),false);
  await withActor(id,()=>s.register({id:'hml-pg-operator-driver',role:'driver'}));
  assert.equal((await s.listAudit()).find(x=>x.target==='hml-pg-operator-driver').actor,id);
 }finally{await s.close();}
 const reopened=await openPostgresStore({port:pgTestPort(),password:process.env.APOIS_PAY_HML_APP_PASSWORD});try{assert.equal(await reopened.consumeOperatorStep(id,100),false);}finally{await reopened.close();}
});

test('PostgreSQL real: fila e evidência sobrevivem a reabertura do pool', {skip:!enabled},async()=>{
 const options={port:pgTestPort(),password:process.env.APOIS_PAY_HML_APP_PASSWORD,requireFinancialProfile:true};let s=await openPostgresStore(options);
 const recipientId='hml-pg-rc-driver';let operation;
 try{
  await s.register({id:recipientId,role:'driver'});
  await s.registerRecipientFinance({recipientId,version:1,status:'pending',reason:'initial_review'});
  await s.registerRecipientFinance({recipientId,version:2,status:'approved',reason:'fixture_verified'});
  const input={reference:'hml-pg-rc-ride',kind:'ride',totalCents:1234,feeCents:12,feePayerId:recipientId,recipients:[{id:recipientId,role:'driver',grossCents:1234}]};
  operation=(await s.create(input,'hml-pg-rc-key')).operation;await s.close();s=await openPostgresStore(options);
  assert.equal((await s.create(input,'hml-pg-rc-key')).operation.id,operation.id);
  for(let i=0;i<30&&(await s.getFinancial(operation.id)).state==='queued';i++)await s.drain();
  assert.equal((await s.getFinancial(operation.id)).state,'pending');await s.close();s=await openPostgresStore(options);
  const event={eventId:'hml-pg-rc-settle',evidence:{...simulate(operation),status:'settled',allocations:[{recipientId,netCents:1222}]}};
  await s.ingest(event);await s.close();s=await openPostgresStore(options);
  assert.equal((await s.ingest(event)).replayed,true);assert.equal((await s.getFinancial(operation.id)).state,'settled');
 }finally{await s.close();}
});

test('PostgreSQL real: C6 journal concurrent replay and isolated monthly ledger',{skip:!enabled},async()=>{
 const {runC6Mock}=await import('../src/c6/mock.mjs'),{withActor}=await import('../src/audit-context.mjs');
 const opts={port:pgTestPort(),password:process.env.APOIS_PAY_HML_APP_PASSWORD};let s=await openPostgresStore(opts);
 try{
 const a={attemptId:'hml-pg-c6-attempt',code:'AT_01'},mock=await runC6Mock(a.code);
 const attempts=await Promise.all([withActor('hml-op-pg-c6',()=>s.recordC6Attempt(a,mock)),withActor('hml-op-pg-c6',()=>s.recordC6Attempt(a,mock))]);
 assert.equal(attempts.filter(x=>!x.replayed).length,1);assert.equal(attempts[0].actor,'hml-op-pg-c6');
 const m={reference:'hml-pg-c6-month',partnerId:'hml-pg-c6-partner',period:'2026-12',amountCents:9900,dueDate:'2026-12-15'};
 const subs=await Promise.all([s.registerC6Subscription(m),s.registerC6Subscription(m)]);assert.equal(subs.filter(x=>!x.replayed).length,1);
 await s.recordC6Consent({eventId:'hml-pg-c6-consent',reference:m.reference,consent:'granted'});
 const e={eventId:'hml-pg-c6-receipt',reference:m.reference,e2eId:'hml-pg-c6-e2e',amountCents:9900};
 const rs=await Promise.all([s.recordC6Receipt(e),s.recordC6Receipt(e)]);assert.equal(rs.filter(x=>!x.replayed).length,1);assert.equal(rs[0].settled,false);
 await assert.rejects(s.recordC6Receipt({...e,eventId:'hml-pg-c6-other'}));
 await s.close();s=await openPostgresStore(opts);assert.equal((await s.getC6Subscription(m.reference)).status,'matched_simulated');assert.equal((await s.listC6Attempts()).find(x=>x.attemptId===a.attemptId).actor,'hml-op-pg-c6');
 }finally{await s.close();}
});

test('PG C6 renewal concurrency and persistence',{skip:!enabled},async()=>{const config={port:pgTestPort(),password:process.env.APOIS_PAY_HML_APP_PASSWORD};let s=await openPostgresStore(config);try{
 const m={reference:'hml-pg-renew-dec',partnerId:'hml-pg-renew-partner',period:'2026-12',amountCents:1000,dueDate:'2026-12-15'};
 const p={...m,previousReference:m.reference,reference:'hml-pg-renew-jan',period:'2027-01',dueDate:'2027-01-15',amountCents:1200};
 await s.registerC6Subscription(m);await s.recordC6Consent({eventId:'hml-pg-renew-grant',reference:m.reference,consent:'granted'});
 await s.recordC6Receipt({eventId:'hml-pg-renew-receipt',reference:m.reference,e2eId:'hml-pg-renew-e2e',amountCents:1000});
 const revoked=await s.recordC6Consent({eventId:'hml-pg-renew-revoke',reference:m.reference,consent:'revoked'});assert.equal(revoked.reconciliation,'matched_simulated');
 const v=await Promise.all(Array.from({length:8},()=>s.renewC6Subscription(p)));assert.equal(v.filter(x=>!x.replayed).length,1);assert.ok(v.every(x=>x.consent==='pending'&&x.previousReference===m.reference&&!x.accessPreview.enforcementEnabled));
 await assert.rejects(s.renewC6Subscription({...p,amountCents:1300}),Conflict);await assert.rejects(s.renewC6Subscription({...p,partnerId:'hml-pg-other'}),Conflict);
 await s.close();s=await openPostgresStore(config);assert.equal((await s.getC6Subscription(p.reference)).previousReference,m.reference);
 const range=await s.queryC6Subscriptions({partnerId:m.partnerId,dueFrom:'2027-01-01',dueTo:'2027-01-31'},'2027-01-01');assert.equal(range.items.length,1);assert.equal(range.items[0].reference,p.reference);assert.equal(range.items[0].duePreview.asOfDate,'2027-01-01');assert.equal(range.items[0].duePreview.daysUntilDue,14);
 const page=await s.queryC6Subscriptions({partnerId:m.partnerId,limit:'1'});assert.ok(page.next);assert.equal((await s.queryC6Subscriptions({partnerId:m.partnerId,after:page.next,limit:'1'})).items.length,1);
 const history=await s.getC6SubscriptionHistory(m.reference,{limit:'1'});assert.equal(history.items[0].type,'consent');assert.equal((await s.getC6SubscriptionHistory(m.reference,{after:String(history.next)})).items.length,2);
 const {Pool}=await import('pg');const pool=new Pool({host:'127.0.0.1',port:pgTestPort(),database:'apois_pay_hml',user:'apois_pay_app',password:config.password});const c=await pool.connect();try{await c.query('SET ROLE apois_pay_runtime');for(const privilege of ['UPDATE','DELETE','TRUNCATE'])assert.equal((await c.query("SELECT has_table_privilege(current_user,'apois_pay_hml.c6_subscription_renewals',$1) AS allowed",[privilege])).rows[0].allowed,false);}finally{c.release();await pool.end();}

 }finally{await s.close();}});

test('PG monthly reservation: concurrent retry, provider conflict and C6 isolation',{skip:!enabled},async()=>{
 const config={port:pgTestPort(),password:process.env.APOIS_PAY_HML_APP_PASSWORD};let s=await openPostgresStore(config);
 const input={partnerId:'hml-reserve-postgres',period:'2026-12',dueDate:'2026-12-15',planId:'driver',provider:'mercadopago'};
 try{
  const rs=await Promise.all(Array.from({length:8},()=>s.reserveMonthlyPix(input)));assert.equal(rs.filter(x=>!x.replayed).length,1);const first=rs[0];assert.equal(first.amountCents,9990);assert.ok(rs.every(x=>x.reference===first.reference&&!x.accessGranted&&!x.issuanceEnabled));
  await assert.rejects(s.reserveMonthlyPix({...input,provider:'c6bank'}),Conflict);
  await assert.rejects(s.recordC6Consent({eventId:'hml-pg-reserved-event',reference:first.reference,consent:'granted'}),Conflict);
  await assert.rejects(s.registerC6Subscription({reference:'hml-pg-reserve-other',partnerId:input.partnerId,period:input.period,dueDate:input.dueDate,amountCents:9990}),Conflict);
  assert.equal((await s.queryC6Subscriptions({partnerId:input.partnerId})).items.length,0);
  await s.close();s=null;s=await openPostgresStore(config);assert.equal((await s.getMonthlyPixReservation(first.reference)).provider,'mercadopago');assert.equal((await s.reserveMonthlyPix(input)).replayed,true);
  const {Pool}=await import('pg');const pool=new Pool({host:'127.0.0.1',port:pgTestPort(),database:'apois_pay_hml',user:'apois_pay_app',password:config.password});const c=await pool.connect();try{await c.query('SET ROLE apois_pay_runtime');for(const privilege of ['UPDATE','DELETE','TRUNCATE'])assert.equal((await c.query("SELECT has_table_privilege(current_user,'apois_pay_hml.monthly_pix_reservations',$1) AS allowed",[privilege])).rows[0].allowed,false);}finally{c.release();await pool.end();}
 }finally{if(s)await s.close();}
});

test('PG fixture binding: concurrent retry, unique order/payment, ACL and persistence',{skip:!enabled},async()=>{
 const config={port:pgTestPort(),password:process.env.APOIS_PAY_HML_APP_PASSWORD};let s=await openPostgresStore(config);
 const input={partnerId:'hml-bind-pg-one',period:'2026-12',dueDate:'2026-12-15',planId:'driver',provider:'mercadopago'};
 try{
  const a=await s.reserveMonthlyPix(input),b=await s.reserveMonthlyPix({...input,partnerId:'hml-bind-pg-two'});
  const fields=r=>({reference:r.reference,snapshotHash:r.snapshotHash,externalReference:r.externalReference,amountCents:r.amountCents,orderId:'hml-mp-order-pgfixture1',paymentId:'hml-mp-payment-pgfixture1'});
  const p=fields(a);await assert.rejects(async()=>s.bindMonthlyPixFixture({...p,amountCents:5000}));await assert.rejects(s.bindMonthlyPixFixture({...p,snapshotHash:'b'.repeat(64)}),Conflict);
  const rs=await Promise.all(Array.from({length:8},()=>s.bindMonthlyPixFixture(p)));assert.equal(rs.filter(x=>!x.replayed).length,1);assert.ok(rs.every(x=>!x.orderCreated&&!x.bankAuthenticated&&!x.settled&&!x.accessGranted));
  await assert.rejects(s.bindMonthlyPixFixture({...p,orderId:'hml-mp-order-different'}),Conflict);await assert.rejects(s.bindMonthlyPixFixture(fields(b)),Conflict);
  const next=await s.reserveMonthlyPix({...input,period:'2027-01',dueDate:'2027-01-15'});
  assert.notEqual(next.reference,a.reference);
  const nextFields=fields(next);
  await assert.rejects(s.bindMonthlyPixFixture({...nextFields,paymentId:'hml-mp-payment-pgnext'}),Conflict);
  await assert.rejects(s.bindMonthlyPixFixture({...nextFields,orderId:'hml-mp-order-pgnext'}),Conflict);
  const distinct=await s.bindMonthlyPixFixture({...nextFields,orderId:'hml-mp-order-pgnext',paymentId:'hml-mp-payment-pgnext'});
  assert.equal(distinct.settled,false);assert.equal(distinct.accessGranted,false);
  await s.close();s=null;s=await openPostgresStore(config);assert.equal((await s.getMonthlyPixFixtureBinding(a.reference)).paymentId,p.paymentId);
  const {Pool}=await import('pg');const pool=new Pool({host:'127.0.0.1',port:pgTestPort(),database:'apois_pay_hml',user:'apois_pay_app',password:config.password});const client=await pool.connect();
  try{await client.query('SET ROLE apois_pay_runtime');for(const privilege of ['UPDATE','DELETE','TRUNCATE'])assert.equal((await client.query("SELECT has_table_privilege(current_user,'apois_pay_hml.monthly_pix_fixture_bindings',$1) AS allowed",[privilege])).rows[0].allowed,false);
  await assert.rejects(client.query("INSERT INTO apois_pay_hml.monthly_pix_fixture_bindings VALUES($1,$2,$3,$4,$5,$6)",[b.reference,'a'.repeat(64),b.externalReference,9990,'hml-mp-order-invalid','hml-mp-payment-invalid']));
  }finally{client.release();await pool.end();}
 }finally{if(s)await s.close();}
});

test('PG webhook quarantine: concurrent deliveries, coalescing, reopen and append-only ACL',{skip:!enabled},async()=>{
 const {createHmac}=await import('node:crypto');const {Pool}=await import('pg');
 const config={port:pgTestPort(),password:process.env.APOIS_PAY_HML_APP_PASSWORD};let s=await openPostgresStore(config);
 const scope={environment:'hml',confirmTestWebhook:true,secret:'fixture-pg-inbox-secret-not-real',applicationId:'20001',sellerId:'20002'};
 const orderId='ORDPGINBOXTEST1';
 function event(rid){const ts=String(Date.now()),sig=createHmac('sha256',scope.secret).update('id:'+orderId+';request-id:'+rid+';ts:'+ts+';').digest('hex');return {method:'POST',url:'/webhooks/mercadopago/orders/test?data.id='+orderId+'&type=order',rawHeaders:['x-signature','ts='+ts+',v1='+sig,'x-request-id',rid],body:JSON.stringify({type:'order',api_version:'v1',action:'order.processed',live_mode:false,application_id:scope.applicationId,user_id:scope.sellerId,data:{id:orderId}})};}
 try{
  const a=event('pg-inbox-one'),b=event('pg-inbox-two');const rs=await Promise.all(Array.from({length:8},()=>s.quarantineMercadoPagoWebhook(scope,a)));
  assert.equal(rs.filter(r=>r.replayed===false).length,1);assert.ok(rs.every(r=>r.notificationStored&&!r.settled&&!r.accessGranted&&!r.workerEnabled));
  const cs=await Promise.all([s.quarantineMercadoPagoWebhook(scope,b),s.quarantineMercadoPagoWebhook(scope,event('pg-inbox-three'))]);assert.ok(cs.every(r=>r.coalesced));
  await s.close();s=null;s=await openPostgresStore(config);assert.equal((await s.quarantineMercadoPagoWebhook(scope,a)).replayed,true);
  const pool=new Pool({host:'127.0.0.1',port:pgTestPort(),database:'apois_pay_hml',user:'apois_pay_app',password:config.password});const client=await pool.connect();
  try{await client.query('SET ROLE apois_pay_runtime');
   const counts=await client.query('SELECT count(DISTINCT r.resource_key)::int AS resources,count(d.delivery_key)::int AS deliveries FROM apois_pay_hml.mp_hml_webhook_resources r JOIN apois_pay_hml.mp_hml_webhook_deliveries d USING(resource_key) WHERE r.order_id=$1',[orderId]);assert.deepEqual(counts.rows[0],{resources:1,deliveries:3});
   for(const table of ['mp_hml_webhook_resources','mp_hml_webhook_deliveries'])for(const privilege of ['UPDATE','DELETE','TRUNCATE'])assert.equal((await client.query('SELECT has_table_privilege(current_user,$1,$2) AS allowed',['apois_pay_hml.'+table,privilege])).rows[0].allowed,false);
  }finally{client.release();await pool.end();}
 }finally{if(s)await s.close();}
});

test('PG lookup journal: exclusive concurrent claim, newer delivery and persistent result',{skip:!enabled},async()=>{
 const {createHmac}=await import('node:crypto');const {mpLookupResourceKey}=await import('../src/mercadopago-webhook-inbox.mjs');
 const config={port:pgTestPort(),password:process.env.APOIS_PAY_HML_APP_PASSWORD};let s=await openPostgresStore(config);
 const scope={environment:'hml',confirmTestWebhook:true,secret:'fixture-pg-journal-secret-not-real',applicationId:'30001',sellerId:'30002'},orderId='ORDPGJOURNALTEST1',resourceKey=mpLookupResourceKey({...scope,orderId});
 function event(rid){const ts=String(Date.now()),sig=createHmac('sha256',scope.secret).update('id:'+orderId+';request-id:'+rid+';ts:'+ts+';').digest('hex');return {method:'POST',url:'/webhooks/mercadopago/orders/test?data.id='+orderId+'&type=order',rawHeaders:['x-signature','ts='+ts+',v1='+sig,'x-request-id',rid],body:JSON.stringify({type:'order',api_version:'v1',action:'order.processed',live_mode:false,application_id:scope.applicationId,user_id:scope.sellerId,data:{id:orderId}})};}
 try{
  await s.quarantineMercadoPagoWebhook(scope,event('journal-one'));
  const rs=await Promise.all(Array.from({length:8},()=>s.claimMercadoPagoLookup(resourceKey)));assert.equal(rs.filter(r=>r.claimed).length,1);assert.equal(rs.filter(r=>r.assessment==='lease_active').length,7);const a=rs.find(r=>r.claimed);
  await s.quarantineMercadoPagoWebhook(scope,event('journal-two'));
  const p={resourceKey,token:a.token,outcome:'inspection_recorded'},cs=await Promise.all([s.completeMercadoPagoLookup(p),s.completeMercadoPagoLookup(p)]);assert.equal(cs.filter(r=>r.replayed===false).length,1);assert.equal(cs.find(r=>!r.replayed).newerDeliveries,true);
  const b=await s.claimMercadoPagoLookup(resourceKey);assert.equal(b.generation,2);assert.equal((await s.completeMercadoPagoLookup(p)).assessment,'claim_stale');
  assert.equal((await s.completeMercadoPagoLookup({resourceKey,token:b.token,outcome:'inspection_recorded'})).accessGranted,false);
  await s.close();s=null;s=await openPostgresStore(config);assert.equal((await s.claimMercadoPagoLookup(resourceKey)).assessment,'inspection_current');
 }finally{if(s)await s.close();}
});

test('PG existing fixture executor: verified delivery, one GET and persistent completion without settlement',{skip:!enabled},async()=>{
 const {createHmac}=await import('node:crypto');const {executeExistingTestOrderLookupOnce}=await import('../src/mercadopago-lookup-executor.mjs');
 const pgConfig={port:pgTestPort(),password:process.env.APOIS_PAY_HML_APP_PASSWORD};let s=await openPostgresStore(pgConfig);
 const expected={reference:'hml-mp-pix-20261209-01',applicationId:'50001',sellerId:'50002',orderId:'ORDPGEXECUTORFIXTURE1',paymentId:'PAYPGEXECUTORFIXTURE1'};
 const scope={environment:'hml',confirmTestWebhook:true,secret:'pg-executor-fixture-webhook-secret',applicationId:expected.applicationId,sellerId:expected.sellerId},config={confirmExistingFixtureLookup:true,credentialOrigin:'test_panel_confirmed',confirmReadOnly:true,token:'pg-executor-fixture-token',expected};
 const ts=String(Date.now()),rid='pg-executor-delivery-one',signature=createHmac('sha256',scope.secret).update('id:'+expected.orderId+';request-id:'+rid+';ts:'+ts+';').digest('hex');
 const req={method:'POST',url:'/webhooks/mercadopago/orders/test?data.id='+expected.orderId+'&type=order',rawHeaders:['x-signature','ts='+ts+',v1='+signature,'x-request-id',rid],body:JSON.stringify({type:'order',api_version:'v1',action:'order.processed',live_mode:false,application_id:scope.applicationId,user_id:scope.sellerId,data:{id:expected.orderId}})};
 const body={id:expected.orderId,external_reference:expected.reference,type:'online',processing_mode:'automatic',country_code:'BRA',total_amount:'50.00',user_id:expected.sellerId,integration_data:{application_id:expected.applicationId},status:'processed',status_detail:'accredited',transactions:{payments:[{id:expected.paymentId,amount:'50.00',status:'processed',status_detail:'accredited',payment_method:{id:'pix',type:'bank_transfer'}}]}};
 try{await s.quarantineMercadoPagoWebhook(scope,req);let calls=0;const r=await executeExistingTestOrderLookupOnce(s,config,async(url,o)=>{calls++;assert.equal(o.method,'GET');return new Response(JSON.stringify(body));});assert.equal(calls,1);assert.equal(r.assessment,'inspection_recorded');assert.equal(r.completionStored,true);assert.equal(r.settled,false);
 await s.close();s=null;s=await openPostgresStore(pgConfig);assert.equal((await executeExistingTestOrderLookupOnce(s,config,async()=>assert.fail('unexpected second GET'))).assessment,'inspection_current');}finally{if(s)await s.close();}
});
