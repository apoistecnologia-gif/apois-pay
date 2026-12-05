import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {openStore} from '../src/store.mjs';
import {openPostgresStore} from '../src/postgres-store.mjs';
import {makeServer} from '../src/server.mjs';
import {createAppDatabases} from './fixtures/app-databases.mjs';
import {createBackend as rideBackend} from './fixtures/app-contracts/ride/index.mjs';
import {createBackend as deliveryBackend} from './fixtures/app-contracts/delivery/index.mjs';
const tokens={admin:'test-admin-'+ 'a'.repeat(32),rides:'test-rides-'+ 'b'.repeat(32),deliveries:'test-deliveries-'+ 'c'.repeat(32)};
async function exercise(s){
 const db=createAppDatabases();let server;
 try{
  for(const [id,role] of [['hml-db-driver','driver'],['hml-db-merchant','merchant'],['hml-db-courier','courier']])await s.register({id,role});
  server=makeServer({store:s,tokens});server.listen(0,'127.0.0.1');await once(server,'listening');
  const port=server.address().port,mode='simulation_only';
  const ride=rideBackend({mode,token:tokens.rides,port,loadRide:db.loadRide});
  const delivery=deliveryBackend({mode,token:tokens.deliveries,port,loadOrder:db.loadOrder});
  const rr={actorId:'hml-db-passenger',rideId:'hml-db-ride',totalCents:1},dr={actorId:'hml-db-customer',orderId:'hml-db-order',totalCents:1};
  const [a,b]=await Promise.all([ride(rr),delivery(dr)]);
  assert.equal(a.operation.totalCents,1575);assert.equal(b.operation.totalCents,3725);
  assert.deepEqual(b.operation.allocations.map(x=>x.grossCents),[3110,615]);
  assert.equal((await ride(rr)).operation.id,a.operation.id);
  assert.equal((await delivery(dr)).replayed,true);
  await assert.rejects(ride({...rr,actorId:'hml-other'}));
  await assert.rejects(ride({...rr,rideId:'hml-db-cash'}));
  await assert.rejects(delivery({...dr,orderId:'hml-db-missing'}));
  const m=await s.monitoring();assert.ok(m.byKind.ride.count>=1);assert.ok(m.byKind.delivery.count>=1);assert.ok(m.queue.pending>=2);
  assert.equal((await s.getReceivables(a.operation.id)).custody,false);
 }finally{if(server)await new Promise(resolve=>server.close(resolve));db.close();await s.close();}
}
test('E2E: dois bancos SQLite de origem independentes, PAY SQLite e API HTTP',async()=>exercise(openStore(':memory:')));
test('E2E: dois bancos SQLite de origem independentes, PAY PostgreSQL e API HTTP',{skip:process.env.APOIS_PAY_PG_TEST!=='1'},async()=>exercise(await openPostgresStore({password:process.env.APOIS_PAY_HML_APP_PASSWORD})));
