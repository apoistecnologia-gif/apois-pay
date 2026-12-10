import {pgTestPort} from '../lab/pg-test-port.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {randomBytes,generateKeyPairSync,sign} from 'node:crypto';
import {openStore} from '../src/store.mjs';
import {openPostgresStore} from '../src/postgres-store.mjs';
import {makeServer} from '../src/server.mjs';
import {createAppDatabases} from './fixtures/app-databases.mjs';
import {startHmlGateway as rideGateway} from './fixtures/app-contracts/ride/gateway.mjs';
import {startHmlGateway as deliveryGateway} from './fixtures/app-contracts/delivery/gateway.mjs';
const secret=()=>randomBytes(32).toString('hex');
async function exercise(store){
 let db,server,ride,delivery;
 try{
  db=createAppDatabases({namespace:'gw'});
  const tokens={rides:secret(),deliveries:secret()},operators=[{id:'hml-op-gateway',role:'admin',token:secret(),totpHex:randomBytes(20).toString('hex')}];
  const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
  const pem=publicKey.export({type:'spki',format:'pem'}),issuer='urn:apois:hml:integration';
  const now=Math.floor(Date.now()/1000);
  const jwt=(sub,aud,changes={},header={alg:'RS256',typ:'JWT'},signingKey=privateKey)=>{
   const encode=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
   const payload={iss:issuer,aud,sub,iat:now,exp:now+240,role:'authenticated',mode:'simulation_only',...changes};
   const prefix=encode(header)+'.'+encode(payload);
   return prefix+'.'+sign('RSA-SHA256',Buffer.from(prefix),signingKey).toString('base64url');
  };
  const rideAud='apois-hml-ride',deliveryAud='apois-hml-delivery';
  const users={passenger:jwt('hml-gw-passenger',rideAud),customer:jwt('hml-gw-customer',deliveryAud),other:jwt('hml-other',rideAud)};
  for(const [id,role] of [['hml-gw-driver','driver'],['hml-gw-merchant','merchant'],['hml-gw-courier','courier']]){
   await store.register({id,role});await store.registerRecipientFinance({recipientId:id,version:1,status:'pending',reason:'initial_review'});
  }
  // Monthly receipts are administrative synthetic data, not an entitlement or fare.
  const monthly={reference:'hml-gw-month-driver',partnerId:'hml-gw-driver',period:'2026-12',dueDate:'2026-12-15',amountCents:9990};
  const before=await store.monitoring();
  await store.registerC6Subscription(monthly);
  await store.recordC6Consent({eventId:'hml-gw-month-consent',reference:monthly.reference,consent:'granted'});
  await store.recordC6Receipt({eventId:'hml-gw-month-receipt',reference:monthly.reference,e2eId:'hml-gw-month-e2e',amountCents:9990});
  const matched=await store.getC6Subscription(monthly.reference);
  assert.equal(matched.reconciliation,'matched_simulated');assert.equal(matched.settled,false);assert.equal(matched.accessPreview.enforcementEnabled,false);
  assert.equal((await store.getRecipientFinance(monthly.partnerId)).profile.status,'pending');
  assert.equal((await store.monitoring()).byKind.subscription.count,before.byKind.subscription.count);
  assert.equal((await store.monitoring()).queue.pending,before.queue.pending);
  server=makeServer({store,tokens,operators,strict:true});server.listen(0,'127.0.0.1');await once(server,'listening');
  const payPort=server.address().port,mode='simulation_only';
  ride=await rideGateway({mode,payToken:tokens.rides,payPort,loadRide:db.loadRide,jwt:{publicKey:pem,issuer,audience:rideAud}});
  delivery=await deliveryGateway({mode,payToken:tokens.deliveries,payPort,loadOrder:db.loadOrder,jwt:{publicKey:pem,issuer,audience:deliveryAud}});
  const request=(g,id,token,method='GET',extra={})=>fetch('http://127.0.0.1:'+g.port+'/hml/pay/'+id,{method,headers:{Authorization:'Bearer '+token,...extra.headers},...(extra.body?{body:extra.body}:{})});
  const rr='hml-gw-ride',dr='hml-gw-order';
  assert.equal((await request(ride,rr,tokens.rides)).status,401);
  for(const token of [tokens.rides,tokens.deliveries]){
   for(const route of ['/v1/monthly-plans','/v1/providers/c6bank/subscriptions','/v1/providers/c6bank/subscriptions/'+monthly.reference+'/history','/v1/monthly-notice-preview?leadDays=7']){
    const res=await fetch('http://127.0.0.1:'+payPort+route,{headers:{Authorization:'Bearer '+token}});assert.equal(res.status,403);
   }
   const res=await fetch('http://127.0.0.1:'+payPort+'/v1/providers/c6bank/subscriptions/receipt',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({eventId:'hml-gw-forbidden',reference:monthly.reference,e2eId:'hml-gw-forbidden',amountCents:9990})});assert.equal(res.status,403);
  }
  assert.equal((await store.getC6Subscription(monthly.reference)).events,2);
  const invalid=[
   jwt('hml-gw-passenger',rideAud,{exp:now-1,iat:now-60}),
   jwt('hml-gw-passenger',rideAud,{iat:now+30,exp:now+60}),
   jwt('hml-gw-passenger',rideAud,{nbf:now+60}),
   jwt('hml-gw-passenger',rideAud,{exp:now+3600}),
   jwt('hml-gw-passenger',rideAud,{iss:'urn:apois:hml:wrong'}),
   jwt('hml-gw-passenger',rideAud,{role:'service_role'}),
   jwt('hml-gw-passenger',rideAud,{mode:'production'}),
   jwt('real-user',rideAud),jwt('hml-gw-passenger',rideAud,{}, {alg:'none',typ:'JWT'}),
   jwt('hml-gw-passenger',rideAud,{}, {alg:'HS256',typ:'JWT'}),
   jwt('hml-gw-passenger',rideAud,{}, {alg:'RS256',typ:'JWT',jku:'https://example.invalid'}),
   jwt('hml-gw-passenger',rideAud,{}, {alg:'RS256',typ:'JWT'},generateKeyPairSync('rsa',{modulusLength:2048}).privateKey),
   users.passenger.slice(0,-8)+'AAAAAAAA'
  ];
  for(const token of invalid)assert.equal((await request(ride,rr,token)).status,401);
  assert.equal((await request(delivery,dr,jwt('hml-gw-customer',rideAud))).status,401);

  assert.equal((await request(ride,rr,users.customer)).status,401);
  assert.equal((await request(ride,rr,users.other)).status,404);
  assert.equal((await request(delivery,dr,users.passenger)).status,401);
  assert.equal((await request(ride,rr,users.passenger,'POST',{body:JSON.stringify({actorId:'hml-other',totalCents:1})})).status,400);
  assert.equal((await request(ride,rr+'?amount=1',users.passenger,'POST')).status,404);
  assert.equal((await request(ride,rr,users.passenger,'POST',{headers:{Origin:'https://example.invalid'}})).status,400);
  assert.equal((await request(ride,'real-id',users.passenger)).status,404);
  assert.equal((await request(ride,'hml-gw-cash',users.passenger,'POST')).status,404);
  assert.equal((await request(ride,rr,users.passenger,'POST')).status,409);
  assert.equal((await request(delivery,dr,users.customer,'POST')).status,409);
  for(const id of ['hml-gw-driver','hml-gw-merchant','hml-gw-courier'])await store.registerRecipientFinance({recipientId:id,version:2,status:'approved',reason:'fixture_verified'});
  assert.equal((await request(ride,rr,users.passenger)).status,404);
  assert.equal((await request(delivery,dr,users.customer)).status,404);
  assert.equal((await store.monitoring()).queue.pending,before.queue.pending);
  const [a,b]=await Promise.all([request(ride,rr,users.passenger,'POST'),request(delivery,dr,users.customer,'POST')]);
  assert.equal(a.status,200);assert.equal(b.status,200);
  const ar=await a.json(),br=await b.json();
  assert.equal(ar.mode,'simulation_only');assert.equal(br.mode,'simulation_only');
  assert.equal(ar.operation.totalCents,1575);assert.equal(br.operation.totalCents,3725);
  assert.deepEqual(ar.operation.allocations.map(x=>x.netCents),[1575]);
  assert.deepEqual(br.operation.allocations.map(x=>x.netCents),[3110,615]);
  const replay=await (await request(ride,rr,users.passenger,'POST')).json();assert.equal(replay.replayed,true);assert.equal(replay.operation.id,ar.operation.id);
  const [ri,di]=await Promise.all([request(ride,rr,users.passenger),request(delivery,dr,users.customer)]);
  const rj=await ri.json(),dj=await di.json();
  assert.equal(rj.operationId,ar.operation.id);assert.equal(dj.operationId,br.operation.id);assert.equal(rj.custody,false);assert.equal(dj.custody,false);
  assert.equal((await request(ride,dr,users.passenger)).status,404);
  const cross=await fetch('http://127.0.0.1:'+payPort+'/v1/receivables/'+br.operation.id,{headers:{Authorization:'Bearer '+tokens.rides}});assert.equal(cross.status,404);
  await store.registerRecipientFinance({recipientId:'hml-gw-courier',version:3,status:'suspended',reason:'risk_review'});
  assert.equal((await (await request(delivery,dr,users.customer,'POST')).json()).replayed,true);
  await store.recordC6Consent({eventId:'hml-gw-month-revocation',reference:monthly.reference,consent:'revoked'});
  assert.equal((await store.getC6Subscription(monthly.reference)).reconciliation,'matched_simulated');
  assert.equal((await store.getRecipientFinance(monthly.partnerId)).profile.status,'approved');
  const preserved=await (await request(ride,rr,users.passenger)).json();assert.equal(preserved.operationId,ar.operation.id);assert.equal(preserved.custody,false);
  const after=await store.monitoring();assert.equal(after.byKind.subscription.count,before.byKind.subscription.count);
  assert.equal(after.byKind.ride.count-before.byKind.ride.count,1);assert.equal(after.byKind.delivery.count-before.byKind.delivery.count,1);
  assert.equal(after.queue.pending-before.queue.pending,2);
  assert.equal((await db.loadRide(rr)).fare_amount_cents,1575);assert.equal((await db.loadOrder(dr)).order.total,'37.25');
 }finally{await Promise.all([ride?.close(),delivery?.close()]);if(server)await new Promise(resolve=>server.close(resolve));db?.close();await store.close();}
}
test('Três serviços HTTP isolados: JWT RSA de laboratório, PAY SQLite e conservação',async()=>exercise(openStore(':memory:',{requireFinancialProfile:true})));
test('Três serviços HTTP isolados: JWT RSA de laboratório e PAY PostgreSQL',{skip:process.env.APOIS_PAY_PG_TEST!=='1'},async()=>exercise(await openPostgresStore({port:pgTestPort(),password:process.env.APOIS_PAY_HML_APP_PASSWORD,requireFinancialProfile:true})));
