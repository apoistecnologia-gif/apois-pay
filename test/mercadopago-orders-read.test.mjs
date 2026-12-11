import test from 'node:test';
import assert from 'node:assert/strict';
import {readMercadoPagoTestOrder,readMercadoPagoMonthlyOrder} from '../src/mercadopago-orders-read.mjs';
import {monthlyOrdersTerms} from '../src/monthly-pix-contract.mjs';
const expected={reference:'hml-mp-fixture-001',applicationId:'10001',sellerId:'10002',orderId:'ORDTEST1',paymentId:'PAYTEST1'};
const config={credentialOrigin:'test_panel_confirmed',confirmReadOnly:true,expected,token:'synthetic-test-token-not-secret'};
const sample=(e=expected,amount='50.00')=>({id:e.orderId,external_reference:e.reference,type:'online',processing_mode:'automatic',country_code:'BRA',total_amount:amount,total_paid_amount:amount,user_id:e.sellerId,integration_data:{application_id:e.applicationId},status:'processed',status_detail:'accredited',transactions:{payments:[{id:e.paymentId,amount,paid_amount:amount,status:'processed',status_detail:'accredited',payment_method:{id:'pix',type:'bank_transfer',ticket_url:'https://www.mercadopago.com.br/sandbox/payments/123/ticket?hash=synthetic-only'}}]}});
const reply=body=>async()=>new Response(JSON.stringify(body),{status:200});
test('fixed GET to official origin, no redirects or raw identifiers, response shape only',async()=>{
 let calls=0;const a=sample();a.payer={email:'synthetic-payer@example.invalid'};
 const r=await readMercadoPagoTestOrder(config,async(url,options)=>{calls++;assert.equal(url,'https://api.mercadopago.com/v1/orders/ORDTEST1');assert.equal(options.method,'GET');assert.equal(options.redirect,'error');assert.equal(options.headers.Authorization,'Bearer '+config.token);assert.equal(Object.hasOwn(options,'body'),false);assert.ok(options.signal instanceof AbortSignal);return new Response(JSON.stringify(a));});
 assert.equal(calls,1);assert.equal(r.httpStatus,200);assert.equal(r.assessment,'credited_shape_only');assert.equal(r.identityFieldsMatch,true);assert.equal(r.sandboxTicketHint,true);
 for(const k of ['environmentVerified','bankAuthenticated','productionEnabled','orderCreated','settled','accessGranted'])assert.equal(r[k],false);
 for(const hidden of [config.token,expected.orderId,expected.paymentId,'synthetic-payer','synthetic-only'])assert.ok(!JSON.stringify(r).includes(hidden));
});
test('refuses unconfirmed credentials, malformed identity and path injection before request',async()=>{
 const noRequest=async()=>{assert.fail('unexpected network request');};
 for(const change of [{credentialOrigin:'production'},{confirmReadOnly:false},{token:'bad token'},{expected:{...expected,orderId:'ORD../bad'}},{expected:{...expected,applicationId:'0'}},{expected:{...expected,extra:'unexpected'}}]){
  const r=await readMercadoPagoTestOrder({...config,...change},noRequest);assert.equal(r.assessment,'read_not_authorized');assert.equal(r.requestAttempted,false);
 }
});
test('read rejects mismatched identity, paid amount, real-mode signal and refund; sandbox hint is not proof',async()=>{
 for(const mutate of [a=>a.user_id='999',a=>a.integration_data.application_id='999',a=>a.total_paid_amount='49.99',a=>a.transactions.payments[0].paid_amount='49.99',a=>a.live_mode=true,a=>a.transactions.refunds=[{}]]){
  const a=sample();mutate(a);const r=await readMercadoPagoTestOrder(config,reply(a));assert.equal(r.assessment,'review_required');assert.equal(r.accessGranted,false);
 }
 const a=sample();a.transactions.payments[0].payment_method.ticket_url='https://www.mercadopago.com.br.evil.invalid/sandbox/payments/123/ticket';const r=await readMercadoPagoTestOrder(config,reply(a));assert.equal(r.sandboxTicketHint,false);assert.equal(r.environmentVerified,false);
});
test('HTTP errors, redirect/transport error, invalid JSON and bounded response are sanitized and never retried',async()=>{
 for(const [response,assessment,status] of [[()=>new Response('private error',{status:401}),'http_error',401],[()=>new Response('not-json'),'response_invalid',200],[()=>new Response('x'.repeat(1048577)),'response_too_large',200],[()=>{throw Error(config.token);},'transport_or_response_error',null]]){
  let calls=0;const r=await readMercadoPagoTestOrder(config,async()=>{calls++;return response();});assert.equal(calls,1);assert.equal(r.assessment,assessment);assert.equal(r.httpStatus,status);assert.ok(!JSON.stringify(r).includes(config.token));assert.equal(r.orderCreated,false);
 }
});
test('commercial read derives R$99.90 and provider reference, never adopts R$50 fixture',async()=>{
 const input={partnerId:'hml-read-driver',period:'2026-12',dueDate:'2026-12-15',planId:'driver',provider:'mercadopago'};
 const e={...expected,reference:monthlyOrdersTerms(input).external_reference},c={...config,expected:e};
 const r=await readMercadoPagoMonthlyOrder(c,input,reply(sample(e,'99.90')));assert.equal(r.assessment,'credited_shape_only');assert.equal(r.settled,false);
 assert.equal((await readMercadoPagoMonthlyOrder(c,input,reply(sample(e)))).assessment,'review_required');
 assert.equal((await readMercadoPagoMonthlyOrder(config,input,async()=>assert.fail('unexpected request'))).assessment,'monthly_reference_mismatch');
 assert.equal((await readMercadoPagoMonthlyOrder(c,{...input,provider:'c6bank'},async()=>assert.fail('unexpected request'))).assessment,'monthly_contract_invalid');
});

test('monthly read distinguishes explicit paid amounts from accredited status alone',async()=>{
 const input={partnerId:'hml-read-driver',period:'2026-12',dueDate:'2026-12-15',planId:'driver',provider:'mercadopago'};
 const e={...expected,reference:monthlyOrdersTerms(input).external_reference},c={...config,expected:e};
 const full=await readMercadoPagoMonthlyOrder(c,input,reply(sample(e,'99.90')));
 assert.equal(full.assessment,'credited_shape_only');assert.equal(full.paidAmountsExplicitMatch,true);
 for(const mutate of [
  a=>delete a.total_paid_amount,
  a=>delete a.transactions.payments[0].paid_amount,
  a=>{delete a.total_paid_amount;delete a.transactions.payments[0].paid_amount;}
 ]){
  const a=sample(e,'99.90');mutate(a);
  const r=await readMercadoPagoMonthlyOrder(c,input,reply(a));
  assert.equal(r.assessment,'credited_shape_only');assert.equal(r.paidAmountsExplicitMatch,false);
 }
 for(const mutate of [
  a=>a.total_paid_amount='99.89',
  a=>a.transactions.payments[0].paid_amount='100.00',
  a=>a.live_mode=true,
  a=>{a.status='processing';a.status_detail='in_process';Object.assign(a.transactions.payments[0],{status:'processing',status_detail:'in_process'});}
 ]){
  const a=sample(e,'99.90');mutate(a);
  const r=await readMercadoPagoMonthlyOrder(c,input,reply(a));
  assert.equal(r.paidAmountsExplicitMatch,false);
  assert.notEqual(r.assessment,'credited_shape_only');
 }
 for(const k of ['environmentVerified','bankAuthenticated','productionEnabled','orderCreated','settled','accessGranted'])assert.equal(full[k],false);
 const fixture=await readMercadoPagoTestOrder(config,reply(sample()));
 assert.equal(Object.hasOwn(fixture,'paidAmountsExplicitMatch'),false);
});


test('monthly HML read preserves absent live_mode as unverified and rejects chargeback or malformed explicit mode',async()=>{
 const input={partnerId:'hml-read-driver',period:'2026-12',dueDate:'2026-12-15',planId:'driver',provider:'mercadopago'};
 const e={...expected,reference:monthlyOrdersTerms(input).external_reference},c={...config,expected:e};
 for(const mutate of [a=>{},a=>a.live_mode=false,a=>a.transactions.chargebacks=[]]){
  const a=sample(e,'99.90');mutate(a);const r=await readMercadoPagoMonthlyOrder(c,input,reply(a));
  assert.equal(r.assessment,'credited_shape_only');assert.equal(r.paidAmountsExplicitMatch,true);
  assert.equal(r.environmentVerified,false);assert.equal(r.settled,false);assert.equal(r.accessGranted,false);
 }
 for(const mutate of [a=>a.live_mode=true,a=>a.live_mode='false',a=>a.live_mode=null,a=>a.live_mode=0,
  a=>a.transactions.chargebacks=[{status:'in_process'}],a=>a.transactions.chargebacks=null,a=>a.transactions.chargebacks={}]){
  const a=sample(e,'99.90');mutate(a);const r=await readMercadoPagoMonthlyOrder(c,input,reply(a));
  assert.equal(r.assessment,'review_required');assert.equal(r.paidAmountsExplicitMatch,false);
  for(const k of ['environmentVerified','bankAuthenticated','productionEnabled','settled','accessGranted'])assert.equal(r[k],false);
 }
});

test('PAY150 monthly HML read rejects explicitly conflicting currency without treating absence as proof',async()=>{
 const input={partnerId:'hml-read-driver',period:'2026-12',dueDate:'2026-12-15',planId:'driver',provider:'mercadopago'};
 const e={...expected,reference:monthlyOrdersTerms(input).external_reference},c={...config,expected:e};
 for(const mutate of [a=>{},a=>a.currency_id='BRL',a=>a.transactions.payments[0].currency_id='BRL',a=>{a.currency_id='BRL';a.transactions.payments[0].currency_id='BRL';}]){
  const a=sample(e,'99.90');mutate(a);const r=await readMercadoPagoMonthlyOrder(c,input,reply(a));
  assert.equal(r.assessment,'credited_shape_only');assert.equal(r.paidAmountsExplicitMatch,true);
  for(const k of ['environmentVerified','bankAuthenticated','settled','accessGranted'])assert.equal(r[k],false);
 }
 for(const invalid of ['USD','ARS','brl','',null,0,{},['BRL']])for(const level of ['order','payment']){
  const a=sample(e,'99.90');a.currency_id='BRL';a.transactions.payments[0].currency_id='BRL';
  (level==='order'?a:a.transactions.payments[0]).currency_id=invalid;
  const r=await readMercadoPagoMonthlyOrder(c,input,reply(a));
  assert.equal(r.assessment,'review_required');assert.equal(r.paidAmountsExplicitMatch,false);
  for(const k of ['environmentVerified','bankAuthenticated','productionEnabled','settled','accessGranted'])assert.equal(r[k],false);
 }
 // Historical R$50 fixture projection remains unchanged.
 const a=sample();a.currency_id='USD';const r=await readMercadoPagoTestOrder(config,reply(a));
 assert.equal(r.assessment,'credited_shape_only');assert.equal(r.accessGranted,false);
});

test('PAY171 monthly HML inspector rejects conflicting currency aliases and retains missing amounts as inspection only',async()=>{
 const input={partnerId:'hml-pay171-driver',period:'2026-12',dueDate:'2026-12-15',planId:'driver',provider:'mercadopago'};
 const e={...expected,reference:monthlyOrdersTerms(input).external_reference},c={...config,expected:e};
 const inspect=async a=>{
  let calls=0;
  const r=await readMercadoPagoMonthlyOrder(c,input,async()=>{calls++;return new Response(JSON.stringify(a));});
  assert.equal(calls,1);
  for(const k of ['environmentVerified','bankAuthenticated','productionEnabled','orderCreated','settled','accessGranted'])assert.equal(r[k],false);
  return r;
 };
 for(const key of ['currency','currency_id'])for(const level of ['order','payment']){
  const a=sample(e,'99.90');(level==='order'?a:a.transactions.payments[0])[key]='BRL';
  const r=await inspect(a);assert.equal(r.assessment,'credited_shape_only');assert.equal(r.paidAmountsExplicitMatch,true);
  for(const invalid of ['USD','ARS','brl','',null,0,{},['BRL']]){
   const a=sample(e,'99.90');
   const v=level==='order'?a:a.transactions.payments[0];
   v.currency='BRL';v.currency_id='BRL';v[key]=invalid;
   const r=await inspect(a);assert.equal(r.assessment,'review_required');assert.equal(r.paidAmountsExplicitMatch,false);
  }
 }
 for(const mutate of [
  a=>delete a.id,a=>delete a.external_reference,a=>delete a.integration_data,
  a=>delete a.user_id,a=>delete a.transactions.payments[0].id,
  a=>delete a.transactions.payments[0].payment_method.type,
  a=>a.transactions.payments[0].payment_method.type='credit_card',
  a=>a.transactions.payments.push({...a.transactions.payments[0]}),
  a=>a.total_paid_amount='49.90',a=>a.transactions.payments[0].paid_amount='49.90',
  a=>a.total_paid_amount='99.900',a=>a.transactions.payments[0].paid_amount=99.9
 ]){
  const a=sample(e,'99.90');mutate(a);const r=await inspect(a);
  assert.equal(r.assessment,'review_required');assert.equal(r.paidAmountsExplicitMatch,false);
 }
 for(const mutate of [a=>delete a.total_paid_amount,a=>delete a.transactions.payments[0].paid_amount]){
  const a=sample(e,'99.90');mutate(a);const r=await inspect(a);
  assert.equal(r.assessment,'credited_shape_only');assert.equal(r.paidAmountsExplicitMatch,false);
 }
 // Historical fixture remains unchanged; this is not a payment or access decision.
 const old=sample();old.currency='USD';
 assert.equal((await readMercadoPagoTestOrder(config,reply(old))).assessment,'credited_shape_only');
});
