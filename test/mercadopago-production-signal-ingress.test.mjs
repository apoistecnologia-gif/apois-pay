import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {createHmac} from 'node:crypto';
import {createProductionSignalIngress} from '../src/mercadopago-production-signal-ingress.mjs';
import {productionOrdersWebhookPath as path} from '../src/mercadopago-production-signal-verifier.mjs';
const now=1797000000000,secret='synthetic-pay190-production-webhook-secret-123',id='ORDFIXTUREPAY190';
const config={environment:'production',enabled:true,confirmProductionWebhook:true,secret,applicationId:'19001',sellerId:'19002',orderId:id};
function event({rid='ingress-pay190-001',ts=String(now),key=secret,body={type:'order',api_version:'v1',action:'order.processed',live_mode:true,application_id:'19001',user_id:'19002',data:{id,status:'processed',status_detail:'accredited'}}}={}){
 const signature=createHmac('sha256',key).update('id:'+id+';request-id:'+rid+';ts:'+ts+';').digest('hex');
 const raw=Buffer.from(JSON.stringify(body));
 return {method:'POST',url:path+'?data.id='+id+'&type=order',rawHeaders:['Content-Type','application/json','Content-Length',String(raw.length),'X-Request-Id',rid,'X-Signature','ts='+ts+',v1='+signature],raw};
}
function req(e,overrides={}){const r=Readable.from([e.raw]);r.method=e.method;r.url=e.url;r.rawHeaders=e.rawHeaders;r.headers={};for(const [k,v] of Object.entries(overrides))r[k]=v;return r;}
function res(){return {headersSent:false,writableEnded:false,writeHead(s,h){this.status=s;this.headers=h;this.headersSent=true;},end(b){this.body=b;this.writableEnded=true;}};}
async function send(h,e,overrides){const out=res();await h(req(e,overrides),out);return out;}
function memoryStore(){const rows=new Map();return {rows,recordSignal(v){if(rows.has(v.deliveryKey))return {notificationStored:true,duplicate:true};rows.set(v.deliveryKey,v);return {notificationStored:true};}};}
test('PAY190 returns 200 only after durable signal-store acknowledgement; no settlement fields',async()=>{
 const store=memoryStore(),h=createProductionSignalIngress({store,config,clock:()=>now});
 const a=await send(h,event());assert.equal(a.status,200);assert.deepEqual(JSON.parse(a.body),{received:true});assert.equal(store.rows.size,1);
 const b=await send(h,event());assert.equal(b.status,200);assert.equal(store.rows.size,1);
});
test('PAY190 rejects invalid signatures and does not store them',async()=>{
 const reasons=[],store=memoryStore(),h=createProductionSignalIngress({store,config,clock:()=>now,onAuthReject:x=>reasons.push(x)});
 const e=event({key:'wrong-secret-for-pay190-123456789'});
 assert.equal((await send(h,e)).status,401);assert.equal(store.rows.size,0);assert.deepEqual(reasons,['signature_invalid']);
});
test('PAY190 ingress rejects method, path, duplicate framing, missing length and oversize body',async()=>{
 const h=createProductionSignalIngress({store:memoryStore(),config,clock:()=>now}),e=event();
 assert.equal((await send(h,e,{method:'GET'})).status,405);
 assert.equal((await send(h,e,{url:'/other?data.id='+id+'&type=order'})).status,404);
 assert.equal((await send(h,e,{rawHeaders:[...e.rawHeaders,'Content-Length','1']})).status,400);
 assert.equal((await send(h,e,{rawHeaders:e.rawHeaders.filter((_,i)=>i!==2&&i!==3)})).status,411);
 const big={...e,raw:Buffer.alloc(65537),rawHeaders:['Content-Type','application/json','Content-Length','65537','X-Request-Id','x','X-Signature','x']};
 assert.equal((await send(h,big)).status,413);
});
test('PAY190 ingress never acknowledges failed storage and is disabled fail-closed',async()=>{
 const broken=createProductionSignalIngress({store:{recordSignal(){throw Error('fixture');}},config,clock:()=>now});
 assert.equal((await send(broken,event())).status,503);
 const disabled=createProductionSignalIngress({store:memoryStore(),config:{...config,enabled:false},clock:()=>now});
 assert.equal((await send(disabled,event())).status,404);
});
test('PAY190 ingress has bounded global rate and generic responses',async()=>{
 const h=createProductionSignalIngress({store:memoryStore(),config,clock:()=>now,rateLimit:1});
 assert.equal((await send(h,event())).status,200);
 const blocked=await send(h,event({rid:'ingress-pay190-002'}));assert.equal(blocked.status,429);
 assert.equal(blocked.body.includes(id),false);assert.equal(blocked.body.includes(secret),false);
});
