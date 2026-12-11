import {pgTestPort} from '../lab/pg-test-port.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {openStore} from '../src/store.mjs';
import {openPostgresStore} from '../src/postgres-store.mjs';
import {makeServer} from '../src/server.mjs';
import {createAppDatabases} from './fixtures/app-databases.mjs';
import {createBackend as rideBackend} from './fixtures/app-contracts/ride/index.mjs';
import {createBackend as deliveryBackend} from './fixtures/app-contracts/delivery/index.mjs';
const operators=[{id:'hml-op-apps',role:'admin',token:'test-admin-'+ 'a'.repeat(32),totpHex:'ab'.repeat(20)}];
const tokens={rides:'test-rides-'+ 'b'.repeat(32),deliveries:'test-deliveries-'+ 'c'.repeat(32)};
async function exercise(s){
 const db=createAppDatabases();let server;
 try{
  for(const [id,role] of [['hml-db-driver','driver'],['hml-db-merchant','merchant'],['hml-db-courier','courier']]){await s.register({id,role});await s.registerRecipientFinance({recipientId:id,version:1,status:'pending',reason:'initial_review'});}
  const before=await s.monitoring();
  server=makeServer({store:s,tokens,operators,strict:true});server.listen(0,'127.0.0.1');await once(server,'listening');
  const port=server.address().port,mode='simulation_only';
  const ride=rideBackend({mode,token:tokens.rides,port,loadRide:db.loadRide});
  const delivery=deliveryBackend({mode,token:tokens.deliveries,port,loadOrder:db.loadOrder});
  const rr={actorId:'hml-db-passenger',rideId:'hml-db-ride',totalCents:1},dr={actorId:'hml-db-customer',orderId:'hml-db-order',totalCents:1};
  await assert.rejects(ride(rr),e=>e.status===409);await assert.rejects(delivery(dr),e=>e.status===409);
  for(const id of ['hml-db-driver','hml-db-merchant','hml-db-courier'])await s.registerRecipientFinance({recipientId:id,version:2,status:'approved',reason:'fixture_verified'});
  const auditBefore=(await s.listAudit()).length;
  await assert.rejects(ride.inspect(rr),e=>e.status===404);
  await assert.rejects(delivery.inspect(dr),e=>e.status===404);
  assert.equal((await s.monitoring()).queue.pending,before.queue.pending);
  assert.equal((await s.listAudit()).length,auditBefore);
  const [a,b]=await Promise.all([ride(rr),delivery(dr)]);
  const [ri,di]=await Promise.all([ride.inspect({...rr,operationId:b.operation.id}),delivery.inspect({...dr,operationId:a.operation.id})]);
  assert.equal(ri.operationId,a.operation.id);assert.equal(di.operationId,b.operation.id);assert.equal(ri.custody,false);assert.equal(di.custody,false);
  await assert.rejects(ride.inspect({...rr,actorId:'hml-other'}));await assert.rejects(delivery.inspect({...dr,actorId:'hml-other'}));
  const wrong=await fetch('http://127.0.0.1:'+port+'/v1/receivables/'+b.operation.id,{headers:{Authorization:'Bearer '+tokens.rides}});assert.equal(wrong.status,404);
  assert.equal(a.operation.totalCents,1575);assert.equal(b.operation.totalCents,3725);
  assert.deepEqual(b.operation.allocations.map(x=>x.grossCents),[3110,615]);
  assert.equal((await ride(rr)).operation.id,a.operation.id);
  assert.equal((await delivery(dr)).replayed,true);
  await assert.rejects(ride({...rr,actorId:'hml-other'}));
  await assert.rejects(ride({...rr,rideId:'hml-db-cash'}));
  await assert.rejects(delivery({...dr,orderId:'hml-db-missing'}));
  await s.registerRecipientFinance({recipientId:'hml-db-courier',version:3,status:'suspended',reason:'risk_review'});
  assert.equal((await delivery(dr)).replayed,true);
  assert.equal((await delivery.inspect(dr)).operationId,b.operation.id);
  const changed=rideBackend({mode,token:tokens.rides,port,loadRide:async id=>({...await db.loadRide(id),fare_amount_cents:9999})});
  await assert.rejects(changed.inspect(rr),/Snapshot diverge/);
  const m=await s.monitoring();assert.equal(m.byKind.ride.count-before.byKind.ride.count,1);assert.equal(m.byKind.delivery.count-before.byKind.delivery.count,1);assert.equal(m.queue.pending-before.queue.pending,2);
  assert.equal(BigInt(m.byKind.ride.grossCents)-BigInt(before.byKind.ride.grossCents),1575n);
  assert.equal(BigInt(m.byKind.delivery.grossCents)-BigInt(before.byKind.delivery.grossCents),3725n);
  assert.equal((await s.getReceivables(a.operation.id)).custody,false);
 }finally{if(server)await new Promise(resolve=>server.close(resolve));db.close();await s.close();}
}
test('E2E: dois bancos SQLite de origem independentes, PAY SQLite e API HTTP',async()=>exercise(openStore(':memory:',{requireFinancialProfile:true})));
test('E2E: dois bancos SQLite de origem independentes, PAY PostgreSQL e API HTTP',{skip:process.env.APOIS_PAY_PG_TEST!=='1'},async()=>exercise(await openPostgresStore({port:pgTestPort(),password:process.env.APOIS_PAY_HML_APP_PASSWORD,requireFinancialProfile:true})));
