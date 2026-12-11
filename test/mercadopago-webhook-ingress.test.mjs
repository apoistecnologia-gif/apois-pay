import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {createHmac} from 'node:crypto';
import {openStore} from '../src/store.mjs';
import {createMercadoPagoOrdersTestIngress} from '../src/mercadopago-webhook-ingress.mjs';
const secret='synthetic-ingress-secret-never-a-real-credential';
const config={enabled:true,environment:'hml',confirmTestWebhook:true,secret,applicationId:'61001',sellerId:'61002'};
const orderId='ORDINGRESSTEST01';
function event({rid='ingress-request-001',body,queryId=orderId,ts=String(Date.now()),key=secret}={}){
 const signature=createHmac('sha256',key).update('id:'+queryId+';request-id:'+rid+';ts:'+ts+';').digest('hex');
 const payload=body??{type:'order',api_version:'v1',action:'order.processed',live_mode:false,application_id:config.applicationId,user_id:config.sellerId,data:{id:orderId,status:'processed',status_detail:'accredited'}};
 const raw=Buffer.from(JSON.stringify(payload));
 return {method:'POST',url:'/webhooks/mercadopago/orders/test?data.id='+queryId+'&type=order',rawHeaders:['Content-Type','application/json','Content-Length',String(raw.length),'X-Request-Id',rid,'X-Signature','ts='+ts+',v1='+signature],headers:{},socket:{remoteAddress:'192.0.2.10'},raw};
}
function request(e,overrides={}){
 const r=Readable.from([e.raw]);r.method=e.method;r.url=e.url;r.rawHeaders=e.rawHeaders;r.headers=e.headers;r.socket=e.socket;
 for(const [k,v] of Object.entries(overrides))r[k]=v;
 return r;
}
function response(){
 return {headersSent:false,writableEnded:false,status:null,headers:null,body:null,writeHead(status,headers){this.status=status;this.headers=headers;this.headersSent=true;},end(body,callback){this.body=body;this.writableEnded=true;callback?.();}};
}
async function send(handler,e,overrides){const res=response();await handler(request(e,overrides),res);return res;}
test('ingress persists a valid signed notification before returning 200; retry is idempotent',async()=>{
 const store=openStore(':memory:');try{const h=createMercadoPagoOrdersTestIngress({store,config});const e=event();
  const a=await send(h,e);assert.equal(a.status,200);assert.deepEqual(JSON.parse(a.body),{received:true});assert.equal(a.headers['Cache-Control'],'no-store');
  const b=await send(h,e);assert.equal(b.status,200);
  const c=await send(h,event({rid:'ingress-request-002'}));assert.equal(c.status,200);
  const d=await send(h,event({rid:'ingress-request-003',key:'wrong-synthetic-key'}));assert.equal(d.status,401);
  const after=await send(h,event({rid:'ingress-request-003'}));assert.equal(after.status,200);
 }finally{store.close();}
});
test('ingress is fail-closed when disabled or wrong method/path',async()=>{
 const store=openStore(':memory:');try{
  const disabled=createMercadoPagoOrdersTestIngress({store,config:{...config,enabled:false}});
  assert.equal((await send(disabled,event())).status,404);
  const h=createMercadoPagoOrdersTestIngress({store,config});
  assert.equal((await send(h,event(),{method:'GET'})).status,405);
  assert.equal((await send(h,event(),{url:'/other?data.id='+orderId+'&type=order'})).status,404);
 }finally{store.close();}
});
test('ingress validates media type, content encoding, duplicate framing headers and length',async()=>{
 const store=openStore(':memory:');try{const h=createMercadoPagoOrdersTestIngress({store,config}),e=event();
  assert.equal((await send(h,e,{rawHeaders:['Content-Type','text/plain','Content-Length',String(e.raw.length)]})).status,415);
  assert.equal((await send(h,e,{rawHeaders:[...e.rawHeaders,'Content-Encoding','gzip']})).status,415);
  assert.equal((await send(h,e,{rawHeaders:[...e.rawHeaders,'Content-Length',String(e.raw.length)]})).status,400);
  assert.equal((await send(h,e,{rawHeaders:e.rawHeaders.map((v,i)=>i===3?String(e.raw.length+1):v)})).status,400);
  assert.equal((await send(h,e,{rawHeaders:e.rawHeaders.filter((_,i)=>i!==2&&i!==3)})).status,411);
 }finally{store.close();}
});
test('ingress rejects declared and streamed oversize bodies before persistence',async()=>{
 const store=openStore(':memory:');try{const h=createMercadoPagoOrdersTestIngress({store,config,maxBodyBytes:1024}),e=event();
  assert.equal((await send(h,e,{rawHeaders:['Content-Type','application/json','Content-Length','2048']})).status,413);
  const chunked={...e,rawHeaders:['Content-Type','application/json','Transfer-Encoding','chunked','X-Request-Id',e.rawHeaders[5],'X-Signature',e.rawHeaders[7]],raw:Buffer.alloc(2048,65)};
  const over=await send(h,chunked);assert.equal(over.status,413);
 }finally{store.close();}
});
test('ingress rate limits by socket peer, ignores spoofed forwarded addresses and emits Retry-After',async()=>{
 const store=openStore(':memory:');try{let now=Date.now();const h=createMercadoPagoOrdersTestIngress({store,config,clock:()=>now,rateLimit:1,windowMs:60000});
  assert.equal((await send(h,event())).status,200);
  const e=event({rid:'rate-limit-second'});e.rawHeaders.push('X-Forwarded-For','198.51.100.99');
  const blocked=await send(h,e);assert.equal(blocked.status,429);assert.equal(blocked.headers['Retry-After'],'60');
  now+=60001;assert.equal((await send(h,event({rid:'rate-limit-third',ts:String(now)}))).status,200);
 }finally{store.close();}
});
test('ingress does not acknowledge a notification if durable storage fails',async()=>{
 const store={quarantineMercadoPagoWebhook:async()=>{throw new Error('synthetic storage failure');}};
 const h=createMercadoPagoOrdersTestIngress({store,config});
 assert.equal((await send(h,event())).status,503);
});
test('ingress rejects invalid JSON after valid HMAC and returns generic 400',async()=>{
 const store=openStore(':memory:');try{const h=createMercadoPagoOrdersTestIngress({store,config}),e=event();
  const raw=Buffer.from('{');const ts=String(Date.now()),rid='invalid-json-signature';
  const sig=createHmac('sha256',secret).update('id:'+orderId+';request-id:'+rid+';ts:'+ts+';').digest('hex');
  const malformed={...e,raw,rawHeaders:['Content-Type','application/json','Content-Length','1','X-Request-Id',rid,'X-Signature','ts='+ts+',v1='+sig]};
  assert.equal((await send(h,malformed)).status,400);
 }finally{store.close();}
});


test('authentication rejection reports only fixed private reason codes, preserves generic 401 and allows valid delivery',async()=>{
 const store=openStore(':memory:');try{
  const reasons=[], h=createMercadoPagoOrdersTestIngress({store,config,onAuthReject:reason=>reasons.push(reason)});
  const wrong=event({rid:'private-marker-001',key:'wrong-synthetic-key'});
  const missing=event({rid:'private-marker-002'});
  const stale=event({rid:'private-marker-003',ts:String(Date.now()-600000)});
  for(const res of [await send(h,wrong),await send(h,missing,{rawHeaders:missing.rawHeaders.slice(0,6)}),await send(h,stale)]){
   assert.equal(res.status,401);assert.deepEqual(JSON.parse(res.body),{error:'Unauthorized'});
  }
  assert.deepEqual(reasons,['signature_invalid','signature_headers_invalid','timestamp_outside_window']);
  assert.equal((await send(h,event({rid:'private-marker-004'}))).status,200);
  assert.equal(reasons.length,3);
  const broken=createMercadoPagoOrdersTestIngress({store,config,onAuthReject:()=>{throw Error('diagnostic failed');}});
  assert.equal((await send(broken,wrong)).status,401);
 }finally{store.close();}
});
test('non-authentication rejection and unknown assessments never enter private diagnostic',async()=>{
 const reasons=[], h=createMercadoPagoOrdersTestIngress({config,store:{quarantineMercadoPagoWebhook:async()=>({assessment:'untrusted-content'})},onAuthReject:x=>reasons.push(x)});
 assert.equal((await send(h,event())).status,400);
 assert.deepEqual(reasons,[]);
});
