import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {verifyProductionOrdersSignal as verify,productionOrdersWebhookPath as path} from '../src/mercadopago-production-signal-verifier.mjs';
const now=1797000000000,secret='synthetic-pay190-production-webhook-secret-123',order='ORDFIXTUREPAY190',request='pay190-request-001';
const config={environment:'production',enabled:true,confirmProductionWebhook:true,secret,applicationId:'19001',sellerId:'19002',orderId:order};
const payload=()=>({type:'order',api_version:'v1',action:'order.processed',live_mode:true,application_id:'19001',user_id:'19002',data:{id:order,status:'processed',status_detail:'accredited',total_paid_amount:'99.90'}});
function event({rid=request,id=order,ts=String(now),body=payload(),key=secret,extra=''}={}){
 const sig=createHmac('sha256',key).update('id:'+id+';request-id:'+rid+';ts:'+ts+';').digest('hex');
 return {method:'POST',url:path+'?data.id='+id+'&type=order'+extra,rawHeaders:['X-Request-Id',rid,'X-Signature','ts='+ts+',v1='+sig],body:JSON.stringify(body)};
}
test('PAY190 accepts only a correctly signed production Orders signal and never grants financial authority',()=>{
 const a=verify(config,event(),now);assert.equal(a.assessment,'signed_signal_only');assert.equal(a.signatureVerified,true);assert.equal(a.signalAccepted,true);
 assert.match(a.resourceKey,/^[a-f0-9]{64}$/);assert.match(a.deliveryKey,/^[a-f0-9]{64}$/);assert.equal(a.orderId,order);
 for(const k of ['bodyAuthenticated','environmentVerified','bankAuthenticated','settled','accessGranted','renewalApplied','productionEnabled'])assert.equal(a[k],false);
 assert.ok(!JSON.stringify(a).includes(secret));assert.ok(!JSON.stringify(a).includes(request));
 const altered=payload();altered.data.total_paid_amount='0.01';altered.data.status='refunded';
 assert.deepEqual(verify(config,event({body:altered}),now),a);
});
test('PAY190 rejects malformed or ambiguous signature manifest and stale timestamp',()=>{
 const good=event();
 for(const bad of [
  {...good,rawHeaders:[...good.rawHeaders,'x-signature',good.rawHeaders[3]]},
  {...good,rawHeaders:[...good.rawHeaders.slice(0,2),'x-request-id','duplicate',...good.rawHeaders.slice(2)]},
  {...good,url:good.url+'&type=order'},
  {...good,url:good.url+'&extra=x'},
  {...good,url:good.url.replace(order,'ORDOTHER190')},
  event({ts:String(now-300001)}),
  event({ts:String(now+300001)}),
  event({key:'different-production-fixture-key-123'})
 ])assert.equal(verify(config,bad,now).signalAccepted,false);
});
test('PAY190 requires production environment, live_mode, matching app/seller and Orders body',()=>{
 for(const change of [{environment:'hml'},{enabled:false},{confirmProductionWebhook:false},{secret:'short'},{applicationId:'0'},{sellerId:'0'}])
  assert.equal(verify({...config,...change},event(),now).signalAccepted,false);
 for(const edit of [b=>b.live_mode=false,b=>delete b.live_mode,b=>b.application_id='999',b=>b.user_id='999',b=>b.type='payment',b=>b.api_version='v2',b=>b.action='payment.created',b=>b.data.id='ORDOTHER190'])
  {const b=payload();edit(b);assert.equal(verify(config,event({body:b}),now).signalAccepted,false);}
 assert.equal(verify(config,{...event(),method:'GET'},now).signalAccepted,false);
});
test('PAY190 rejects non-UTF8, malformed JSON and oversized body after signature check',()=>{
 const good=event();for(const body of [Buffer.from([0xff,0xfe]),'{','x'.repeat(65537)])
  assert.equal(verify(config,{...good,body},now).signalAccepted,false);
});

test('PAY191 rejects even correctly signed other orders and known TEST prefixes',()=>{
 const other='ORDOTHER191',testId='ORDTSTFIXTURE191';
 for(const id of [other,testId]){
  const p=payload();p.data.id=id;
  assert.equal(verify(config,event({id,body:p}),now).signalAccepted,false);
  if(id===testId)assert.equal(verify({...config,orderId:id},event({id,body:p}),now).signalAccepted,false);
 }
 const {orderId,...unbound}=config;
 assert.equal(verify(unbound,event(),now).assessment,'configuration_blocked');
});
