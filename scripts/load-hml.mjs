import {pgTestPort} from '../lab/pg-test-port.mjs';
// Bounded synthetic workload, never accepts a remote URL or real credentials.
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {performance} from 'node:perf_hooks';
import {randomBytes,randomUUID} from 'node:crypto';
import {openStore} from '../src/store.mjs';
import {openPostgresStore} from '../src/postgres-store.mjs';
import {makeServer} from '../src/server.mjs';
const pg=process.env.APOIS_PAY_PG_TEST==='1';
const store=pg?await openPostgresStore({port:pgTestPort(),password:process.env.APOIS_PAY_HML_APP_PASSWORD,requireFinancialProfile:true}):openStore(':memory:',{requireFinancialProfile:true});
const tag='hml-load-'+randomUUID(),recipientId=tag+'-driver';
const token=randomBytes(32).toString('hex');
const admin={id:'hml-op-load',role:'admin',token:randomBytes(32).toString('hex'),totpHex:randomBytes(20).toString('hex')};
let server;
try{
 await store.register({id:recipientId,role:'driver'});
 await store.registerRecipientFinance({recipientId,version:1,status:'pending',reason:'initial_review'});
 await store.registerRecipientFinance({recipientId,version:2,status:'approved',reason:'fixture_verified'});
 const before=await store.monitoring();
 server=makeServer({store,operators:[admin],tokens:{rides:token},strict:true,rateLimit:4000});
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const root='http://127.0.0.1:'+server.address().port;
 const N=200,concurrency=8,times=[],ids=new Set();let next=0;
 const request=async i=>{
   const ref=tag+'-'+i,input={reference:ref,kind:'ride',totalCents:1000,feeCents:0,feePayerId:recipientId,recipients:[{id:recipientId,role:'driver',grossCents:1000}]};
   const start=performance.now();
   const res=await fetch(root+'/v1/operations',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json','Idempotency-Key':ref},body:JSON.stringify(input),signal:AbortSignal.timeout(10000)});
   assert.ok([200,201].includes(res.status),'HTTP '+res.status);const data=await res.json();times.push(performance.now()-start);assert.equal(data.operation.reference,ref);ids.add(data.operation.id);return data;
 };
 const started=performance.now();
 await Promise.all(Array.from({length:concurrency},async()=>{while(true){const i=next++;if(i>=N*2)return;await request(i%N);}}));
 const elapsed=performance.now()-started;
 assert.equal(ids.size,N);
 const after=await store.monitoring();assert.equal(after.byKind.ride.count-before.byKind.ride.count,N);
 assert.equal(BigInt(after.byKind.ride.grossCents)-BigInt(before.byKind.ride.grossCents),BigInt(N*1000));
 assert.equal(after.queue.pending-before.queue.pending,N);
 times.sort((a,b)=>a-b);
 console.log('LOAD_HML '+JSON.stringify({storage:pg?'postgres':'sqlite',requests:times.length,unique:N,concurrency,errors:0,elapsedMs:Math.round(elapsed),p50Ms:Math.round(times[Math.ceil(times.length*.5)-1]),p95Ms:Math.round(times[Math.ceil(times.length*.95)-1]),p99Ms:Math.round(times[Math.ceil(times.length*.99)-1]),requestsPerSecond:Math.round(times.length*1000/elapsed)}));
}finally{if(server)await new Promise(resolve=>server.close(resolve));await store.close();}
