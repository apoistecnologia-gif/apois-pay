// PAY191 integrated local transport proof, fixed fictional data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {request} from 'node:http';
import {createHmac} from 'node:crypto';
import {createProductionSignalServer} from '../src/mercadopago-production-signal-server.mjs';
import {openProductionSignalStore} from '../src/mercadopago-production-signal-store.mjs';
import {createProductionSignalIngress} from '../src/mercadopago-production-signal-ingress.mjs';
import {productionOrdersWebhookPath as path} from '../src/mercadopago-production-signal-verifier.mjs';
const config={environment:'production',enabled:true,confirmProductionWebhook:true,applicationId:'19101',sellerId:'19102',orderId:'ORDFIXTUREPAY191',secret:'synthetic-pay191-only-never-real-secret-123'};
const now=1797000000000;
test('PAY191 signed bound signal over Unix HTTP commits once across receiver restart',async()=>{
 const d=mkdtempSync(join(tmpdir(),'pay191-http-')),socketPath=join(d,'receiver.sock'),databasePath=join(d,'signals.sqlite');
 let store,server;
 async function start(){
  store=openProductionSignalStore({databasePath,maxResources:1,maxDeliveries:1024});
  server=createProductionSignalServer({handler:createProductionSignalIngress({store,config,clock:()=>now})});
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(socketPath,resolve);});
  assert.equal(server.address(),socketPath);
 }
 async function stop(){
  if(server?.listening)await new Promise((resolve,reject)=>server.close(e=>e?reject(e):resolve()));
  server=null;store?.close();store=null;
 }
 const send=({id=config.orderId,key=config.secret,method='POST',route=path,live=true}={})=>new Promise((resolve,reject)=>{
  const rid='fixture-pay191-http',body=JSON.stringify({type:'order',api_version:'v1',action:'order.processed',live_mode:live,application_id:config.applicationId,user_id:config.sellerId,data:{id}});
  const sig=createHmac('sha256',key).update('id:'+id+';request-id:'+rid+';ts:'+now+';').digest('hex');
  const req=request({socketPath,path:route+'?data.id='+id+'&type=order',method,agent:false,headers:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(body),'X-Request-Id':rid,'X-Signature':'ts='+now+',v1='+sig}},res=>{
   const chunks=[];res.on('data',c=>chunks.push(c));res.on('end',()=>resolve({status:res.statusCode,body:JSON.parse(Buffer.concat(chunks).toString())}));
  });req.setTimeout(3000,()=>req.destroy(Error('timeout')));req.on('error',reject);req.end(body);
 });
 try{
  await start();
  for(const [arg,status] of [[{id:'ORDOTHER191'},400],[{id:'ORDTSTFIXTURE191'},400],[{key:'wrong-fixture-key'},401],[{live:false},400],[{route:'/admin'},404],[{method:'GET'},405]])assert.equal((await send(arg)).status,status);
  assert.deepEqual(store.counts(),{resources:0,deliveries:0});
  assert.deepEqual(await send(),{status:200,body:{received:true}});
  assert.deepEqual(store.counts(),{resources:1,deliveries:1});
  await stop();await start();
  assert.deepEqual(await send(),{status:200,body:{received:true}});
  assert.deepEqual(store.counts(),{resources:1,deliveries:1});
  console.log('PAY191_BOUND_UNIX_HTTP_REPLAY_OK');
 }finally{await stop();rmSync(d,{recursive:true,force:true});}
});
