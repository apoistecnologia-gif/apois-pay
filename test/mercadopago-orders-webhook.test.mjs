import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {verifyMercadoPagoOrdersWebhook as verify} from '../src/mercadopago-orders-webhook.mjs';
const now=1796810400000,ts=String(now),order='ORDTESTABC1',request='fixture-request-001';
const config={environment:'hml',confirmTestWebhook:true,secret:'synthetic-webhook-secret-not-a-real-key',applicationId:'10001',sellerId:'10002'};
const body=()=>({type:'order',api_version:'v1',action:'order.processed',live_mode:false,application_id:'10001',user_id:'10002',data:{id:order,status:'processed',status_detail:'accredited'}});
function event({time=ts,id=order,rid=request,payload=body(),secret=config.secret}={}){
 const hash=createHmac('sha256',secret).update('id:'+id+';request-id:'+rid+';ts:'+time+';').digest('hex');
 return {method:'POST',url:'/webhooks/mercadopago/orders/test?data.id='+id+'&type=order',rawHeaders:['X-Signature','ts='+time+',v1='+hash,'X-Request-Id',rid],body:JSON.stringify(payload)};
}
test('signed Orders delivery only requests independent lookup; unsigned body never authorizes settlement',()=>{
 const r=verify(config,event(),now);assert.equal(r.assessment,'signed_signal_only');assert.equal(r.signatureVerified,true);assert.equal(r.notificationAccepted,true);assert.equal(r.requiresOrderLookup,true);assert.equal(r.lookupOrderId,order);assert.match(r.deliveryKey,/^[a-f0-9]{64}$/);
 for(const key of ['bodyAuthenticated','environmentVerified','bankAuthenticated','settled','accessGranted','productionEnabled'])assert.equal(r[key],false);
 assert.ok(!JSON.stringify(r).includes(config.secret));assert.ok(!JSON.stringify(r).includes(request));
 const modified=body();modified.data.status='refunded';modified.data.total_amount='999999.00';
 const second=verify(config,event({payload:modified}),now);assert.deepEqual(second,r);
 assert.notEqual(verify(config,event({rid:'fixture-request-002'}),now).deliveryKey,r.deliveryKey);
});
test('signature rejects wrong key, tampered signed query and request id, duplicate headers and duplicate signature fields',()=>{
 const attempts=[event({secret:'incorrect-fixture-secret'}),event(),event(),event(),event()];
 attempts[1].url=attempts[1].url.replace(order,'ORDOTHER1');
 attempts[2].rawHeaders[3]='other-request';
 attempts[3].rawHeaders.push('x-signature',attempts[3].rawHeaders[1]);
 attempts[4].rawHeaders[1]+=',ts='+ts;
 for(const e of attempts){const r=verify(config,e,now);assert.equal(r.notificationAccepted,false);assert.equal(r.signatureVerified,false);}
});
test('seconds and milliseconds accepted within fixed tolerance; past and future rejected outside',()=>{
 for(const t of [ts,String(now/1000),String(now-300000),String(now+300000)])assert.equal(verify(config,event({time:t}),now).notificationAccepted,true);
 for(const t of [String(now-300001),String(now+300001)])assert.equal(verify(config,event({time:t}),now).assessment,'timestamp_outside_window');
});
test('requires one explicit Orders query and test configuration; no body fallback or ambiguous routing',()=>{
 const a=event();for(const url of [a.url+'&data.id='+order,a.url+'&type=order','/webhooks/mercadopago/orders/test?type=order',a.url.replace('type=order','type=payment'),a.url.replace('/test?','/prod?')]){
  assert.equal(verify(config,{...a,url},now).notificationAccepted,false);
 }
 for(const change of [{environment:'production'},{confirmTestWebhook:false},{secret:'short'},{sellerId:'0'}])assert.equal(verify({...config,...change},a,now).assessment,'configuration_blocked');
 assert.equal(verify(config,{...a,method:'GET'},now).notificationAccepted,false);
});
test('signed event with mismatched unsigned scope, oversized body or malformed JSON stays blocked',()=>{
 for(const edit of [b=>b.live_mode=true,b=>delete b.live_mode,b=>b.application_id='999',b=>b.user_id='999',b=>b.data.id='ORDOTHER1',b=>b.type='payment',b=>b.api_version='v2']){
  const b=body();edit(b);const r=verify(config,event({payload:b}),now);assert.equal(r.signatureVerified,true);assert.equal(r.notificationAccepted,false);assert.equal(r.assessment,'body_scope_mismatch');assert.equal(Object.hasOwn(r,'lookupOrderId'),false);
 }
 for(const invalid of ['{','x'.repeat(65537)])assert.equal(verify(config,{...event(),body:invalid},now).assessment,'body_invalid');
});
