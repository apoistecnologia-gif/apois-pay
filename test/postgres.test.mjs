import test from 'node:test';
import assert from 'node:assert/strict';
import {openPostgresStore} from '../src/postgres-store.mjs';
import {simulate} from '../src/financial.mjs';
import {Conflict} from '../src/store.mjs';
import {makeServer} from '../src/server.mjs';
import {once} from 'node:events';
const enabled=process.env.APOIS_PAY_PG_TEST==='1';
test('PostgreSQL real: API, concorrência, idempotência, outbox e evidência', {skip:!enabled},async t=>{
  const config={password:process.env.APOIS_PAY_HML_DB_PASSWORD};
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
