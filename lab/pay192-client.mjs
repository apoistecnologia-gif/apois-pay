// Fixed synthetic requests to a root-created local proof socket only.
import assert from 'node:assert/strict';
import {request} from 'node:http';
import {createHmac} from 'node:crypto';
import {fixture} from './pay192-fixture.mjs';
import {productionOrdersWebhookPath as path} from '../src/mercadopago-production-signal-verifier.mjs';
const socketPath=process.argv[2],mode=process.argv[3];
assert.match(socketPath,/^\/run\/apois-pay192\.[A-Za-z0-9]+\/ingress\.sock$/);
assert.ok(['allow','deny'].includes(mode));
const ts=String(Date.now()),rid='pay192-synthetic-delivery';
function send({id=fixture.orderId,key=fixture.secret,route=path,live=true}={}){
 const body=JSON.stringify({type:'order',api_version:'v1',action:'order.processed',live_mode:live,application_id:fixture.applicationId,user_id:fixture.sellerId,data:{id}});
 const signature=createHmac('sha256',key).update('id:'+id+';request-id:'+rid+';ts:'+ts+';').digest('hex');
 return new Promise((resolve,reject)=>{
  const q=request({socketPath,path:route+'?data.id='+id+'&type=order',method:'POST',agent:false,headers:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(body),'X-Request-Id':rid,'X-Signature':'ts='+ts+',v1='+signature}},res=>{
   const chunks=[];res.on('data',x=>chunks.push(x));res.on('end',()=>resolve({status:res.statusCode,body:Buffer.concat(chunks).toString()}));
  });
  q.setTimeout(6000,()=>q.destroy(Error('fixture timeout')));q.on('error',reject);q.end(body);
 });
}
if(mode==='deny'){
 await assert.rejects(send(),e=>e.code==='EACCES'||e.code==='EPERM');
 console.log('PAY192_UNAUTHORIZED_UNIX_CLIENT_DENIED');
}else{
 for(const [opts,status] of [[{id:'ORDOTHER192'},400],[{id:'ORDTSTFIXTURE192'},400],[{key:'wrong-synthetic-key'},401],[{live:false},400],[{route:'/admin'},404]])assert.equal((await send(opts)).status,status);
 for(let n=0;n<2;n++)assert.deepEqual(await send(),{status:200,body:'{"received":true}'});
 console.log('PAY192_WWW_DATA_SIGNED_SIGNAL_AND_REPLAY_OK');
}
