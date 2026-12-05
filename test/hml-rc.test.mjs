import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {request} from 'node:http';
import {spawnSync} from 'node:child_process';
import {openStore,Conflict} from '../src/store.mjs';
import {makeServer} from '../src/server.mjs';
import {hmlConfig} from '../src/hml-config.mjs';
import {simulate} from '../src/financial.mjs';
import {signature} from '../src/security.mjs';
const admin={id:'hml-op-rc-admin',role:'admin',token:'test-admin-'+ 'a'.repeat(40),totpHex:'ab'.repeat(20)};
const rides='test-rides-'+ 'b'.repeat(40),deliveries='test-delivery-'+ 'c'.repeat(40),hook='test-hook-'+ 'd'.repeat(40);
const recipientId='hml-rc-driver';
const op={reference:'hml-rc-ride',kind:'ride',totalCents:1234,feeCents:12,feePayerId:recipientId,recipients:[{id:recipientId,role:'driver',grossCents:1234}]};
function seed(s){s.register({id:recipientId,role:'driver'});s.registerRecipientFinance({recipientId,version:1,status:'pending',reason:'initial_review'});s.registerRecipientFinance({recipientId,version:2,status:'approved',reason:'fixture_verified'});}
test('CLI estrito por padrão, sem downgrade implícito',()=>{
 assert.throws(()=>hmlConfig({}),/Operadores individuais/);
 const env={APOIS_PAY_HML_OPERATORS_JSON:JSON.stringify([admin])};
 const c=hmlConfig(env);assert.equal(c.strict,true);assert.equal(c.requireFinancialProfile,true);assert.equal(c.workerEnabled,false);
 assert.throws(()=>hmlConfig({...env,APOIS_PAY_REQUIRE_FINANCIAL_PROFILE:'false'}));
 assert.throws(()=>hmlConfig({...env,APOIS_PAY_API_TOKEN:rides}));
 assert.throws(()=>hmlConfig({...env,APOIS_PAY_SIMULATOR_WORKER:'TRUE'}));
 assert.throws(()=>hmlConfig({...env,APOIS_PAY_HML_MODE:'production'}));
 assert.throws(()=>hmlConfig({...env,APOIS_PAY_HML_OPERATORS_JSON:'{secret'}),e=>!e.message.includes('secret'));
 const legacy=hmlConfig({APOIS_PAY_HML_MODE:'legacy-fixtures',APOIS_PAY_API_TOKEN:rides});assert.equal(legacy.strict,false);assert.equal(legacy.requireFinancialProfile,false);
 const p=spawnSync(process.execPath,['src/server.mjs'],{env:{PATH:process.env.PATH},encoding:'utf8',timeout:5000});assert.notEqual(p.status,0);assert.match(p.stderr,/Operadores individuais/);
});
test('strict: host, isolamento de modalidade, credenciais e campos',async t=>{
 const s=openStore(':memory:',{requireFinancialProfile:true});seed(s);
 assert.throws(()=>makeServer({store:s,token:rides,strict:true}));
 assert.throws(()=>makeServer({store:s,operators:[admin],tokens:{admin:rides},strict:true}));
 assert.throws(()=>makeServer({store:s,operators:[admin],tokens:{rides:'session_'+ 'a'.repeat(64)},strict:true}));
 const server=makeServer({store:s,operators:[admin],tokens:{rides,deliveries},strict:true,webhookKey:hook});server.listen(0,'127.0.0.1');await once(server,'listening');t.after(async()=>{await new Promise(resolve=>server.close(resolve));s.close();});
 const port=server.address().port,root='http://127.0.0.1:'+port;
 const raw=(host,path)=>new Promise((resolve,reject)=>{const q=request({hostname:'127.0.0.1',port,path,headers:{Host:host}},r=>{r.resume();r.on('end',()=>resolve(r.statusCode));});q.on('error',reject);q.end();});
 assert.equal(await raw('attacker.invalid','/health'),400);assert.equal(await raw('localhost:'+port,'http://attacker.invalid/health'),400);assert.equal(await raw('localhost:'+port,'//attacker.invalid/health'),400);
 assert.equal((await fetch(root+'/health')).headers.get('x-frame-options'),'DENY');
 const post=data=>fetch(root+'/v1/operations',{method:'POST',headers:{Authorization:'Bearer '+rides,'Content-Type':'application/json','Idempotency-Key':'hml-rc-key'},body:JSON.stringify(data)});
 assert.equal((await post({...op,recipients:[{id:'real-driver',role:'driver',grossCents:1234}]})).status,400);
 assert.equal((await post({...op,recipients:null})).status,400);
 assert.equal((await post({...op,cardNumber:'not-accepted'})).status,400);
 const res=await post(op);assert.equal(res.status,201);const id=(await res.json()).operation.id;
 for(const route of ['operations','financial','receivables']){
   const a=await fetch(root+'/v1/'+route+'/'+id,{headers:{Authorization:'Bearer '+deliveries}});
   const b=await fetch(root+'/v1/'+route+'/unknown',{headers:{Authorization:'Bearer '+deliveries}});
   assert.equal(a.status,404);assert.equal(b.status,404);assert.deepEqual(await a.json(),await b.json());
 }
 const body=JSON.stringify({x:'a'.repeat(17000)});const oversize=await fetch(root+'/v1/operations',{method:'POST',headers:{Authorization:'Bearer '+rides,'Content-Type':'application/json','Idempotency-Key':'hml-too-large'},body});assert.equal(oversize.status,400);
 const event=JSON.stringify({eventId:'hml-rc-settlement',evidence:{...simulate(s.get(id)),status:'settled',allocations:[{recipientId,netCents:1222}]}});
 s.drain();const timestamp=String(Math.floor(Date.now()/1000));
 const valid=await fetch(root+'/v1/webhooks/simulator',{method:'POST',headers:{'Content-Type':'application/json','X-Apois-Timestamp':timestamp,'X-Apois-Signature':signature(hook,timestamp,event)},body:event});assert.equal(valid.status,200);
 assert.equal(s.listAudit().find(x=>x.action==='simulation.evidence').actor,'service-simulator-webhook');
});
test('SQLite persistente: reinício entre enfileiramento, drain e evento, replay e conservação',()=>{
 const dir=mkdtempSync(join(tmpdir(),'apois-rc-recovery-'));const file=join(dir,'hml.sqlite');let s;
 try{
  s=openStore(file,{requireFinancialProfile:true});seed(s);const first=s.create(op,'hml-rc-key').operation;s.close();
  s=openStore(file,{requireFinancialProfile:true});assert.equal(s.monitoring().queue.pending,1);assert.equal(s.create(op,'hml-rc-key').operation.id,first.id);
  assert.equal(s.drain().state,'pending');s.close();
  s=openStore(file,{requireFinancialProfile:true});assert.equal(s.drain(),null);const event={eventId:'hml-rc-event',evidence:{...simulate(first),status:'settled',allocations:[{recipientId,netCents:1222}]}};
  s.ingest(event);s.close();
  s=openStore(file,{requireFinancialProfile:true});assert.equal(s.ingest(event).replayed,true);assert.equal(s.getFinancial(first.id).state,'settled');assert.equal(s.monitoring().byKind.ride.grossCents,'1234');assert.equal(s.monitoring().queue.pending,0);
 }finally{try{s?.close();}catch{}rmSync(dir,{recursive:true,force:true});}
});
