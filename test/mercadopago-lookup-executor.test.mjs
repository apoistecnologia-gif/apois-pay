import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {openStore} from '../src/store.mjs';
import {executeExistingTestOrderLookupOnce as execute} from '../src/mercadopago-lookup-executor.mjs';
const expected={reference:'hml-mp-pix-20261209-01',applicationId:'40001',sellerId:'40002',orderId:'ORDEXECUTORFIXTURE1',paymentId:'PAYEXECUTORFIXTURE1'};
const config={confirmExistingFixtureLookup:true,credentialOrigin:'test_panel_confirmed',confirmReadOnly:true,token:'synthetic-executor-token-not-real',expected};
const scope={environment:'hml',confirmTestWebhook:true,secret:'synthetic-executor-webhook-secret',applicationId:expected.applicationId,sellerId:expected.sellerId};
function event(rid='executor-delivery-one'){
 const ts=String(Date.now()),signature=createHmac('sha256',scope.secret).update('id:'+expected.orderId+';request-id:'+rid+';ts:'+ts+';').digest('hex');
 return {method:'POST',url:'/webhooks/mercadopago/orders/test?data.id='+expected.orderId+'&type=order',rawHeaders:['x-signature','ts='+ts+',v1='+signature,'x-request-id',rid],body:JSON.stringify({type:'order',api_version:'v1',action:'order.processed',live_mode:false,application_id:scope.applicationId,user_id:scope.sellerId,data:{id:expected.orderId}})};
}
function order(){return {id:expected.orderId,external_reference:expected.reference,type:'online',processing_mode:'automatic',country_code:'BRA',total_amount:'50.00',user_id:expected.sellerId,integration_data:{application_id:expected.applicationId},status:'processed',status_detail:'accredited',transactions:{payments:[{id:expected.paymentId,amount:'50.00',status:'processed',status_detail:'accredited',payment_method:{id:'pix',type:'bank_transfer'}}]}};}
test('existing fixture executor requires explicit scope and quarantined resource, never issues a payment',async()=>{
 const s=openStore(':memory:');try{
  const no=async()=>assert.fail('unexpected network');
  for(const x of [{confirmExistingFixtureLookup:false},{expected:{...expected,reference:'hml-mp-other-fixture'}},{token:'bad'}])assert.equal((await execute(s,{...config,...x},no)).assessment,'executor_blocked');
  assert.equal((await execute(s,config,no)).assessment,'resource_missing');
  s.quarantineMercadoPagoWebhook(scope,event());let calls=0;
  const r=await execute(s,config,async(url,o)=>{calls++;assert.equal(url,'https://api.mercadopago.com/v1/orders/'+expected.orderId);assert.equal(o.method,'GET');assert.equal(Object.hasOwn(o,'body'),false);return new Response(JSON.stringify(order()));});
  assert.equal(calls,1);assert.equal(r.assessment,'inspection_recorded');assert.equal(r.lookupAssessment,'credited_shape_only');assert.equal(r.completionStored,true);
  for(const k of ['workerEnabled','environmentVerified','bankAuthenticated','settled','accessGranted','orderCreated','productionEnabled'])assert.equal(r[k],false);
  assert.ok(!JSON.stringify(r).includes(config.token));assert.ok(!JSON.stringify(r).includes(expected.orderId));assert.equal((await execute(s,config,no)).assessment,'inspection_current');
 }finally{s.close();}
});
test('one-shot executor preserves new delivery during lookup and blocks concurrent same-order read',async()=>{
 const s=openStore(':memory:');try{
  s.quarantineMercadoPagoWebhook(scope,event());let calls=0;
  const r=await execute(s,config,async()=>{calls++;assert.equal((await execute(s,config,async()=>assert.fail('second GET'))).assessment,'lease_active');s.quarantineMercadoPagoWebhook(scope,event('executor-delivery-two'));return new Response(JSON.stringify(order()));});
  assert.equal(r.newerDeliveries,true);assert.equal(r.completionStored,true);
  const second=await execute(s,config,async()=>{calls++;return new Response(JSON.stringify(order()));});
  assert.equal(second.completionStored,true);assert.equal(calls,2);
 }finally{s.close();}
});
test('one-shot executor routes discrepancies to manual review and transient failures to cooldown',async()=>{
 for(const [response,assessment,subsequent] of [[()=>new Response('unavailable',{status:503}),'retry_required','retry_cooldown'],[()=>new Response(JSON.stringify({...order(),user_id:'999'})),'manual_review','manual_review'],[()=>new Response('unauthorized',{status:401}),'manual_review','manual_review']]){
  const s=openStore(':memory:');try{s.quarantineMercadoPagoWebhook(scope,event());let calls=0;const r=await execute(s,config,async()=>{calls++;return response();});assert.equal(r.assessment,assessment);assert.equal(r.completionStored,true);assert.equal(r.settled,false);assert.equal(calls,1);assert.equal((await execute(s,config,async()=>assert.fail('unexpected retry'))).assessment,subsequent);}finally{s.close();}
 }
});
