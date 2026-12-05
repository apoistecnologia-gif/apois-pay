import test from 'node:test';
import assert from 'node:assert/strict';
import {openPostgresStore} from '../src/postgres-store.mjs';
import {simulate} from '../src/financial.mjs';
import {Conflict} from '../src/store.mjs';
import {makeServer} from '../src/server.mjs';
import {once} from 'node:events';
const enabled=process.env.APOIS_PAY_PG_TEST==='1';
test('PostgreSQL real: API, concorrência, idempotência, outbox e evidência', {skip:!enabled},async t=>{
  const config={password:process.env.APOIS_PAY_HML_APP_PASSWORD};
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
  const pool=new Pool({host:'127.0.0.1',port:55432,database:'apois_pay_hml',user:'apois_pay_app',password:process.env.APOIS_PAY_HML_APP_PASSWORD});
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
  const s=await openPostgresStore({password:process.env.APOIS_PAY_HML_APP_PASSWORD});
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
