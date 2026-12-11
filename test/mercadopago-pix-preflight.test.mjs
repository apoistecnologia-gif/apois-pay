import test from 'node:test';
import assert from 'node:assert/strict';
import {classify,checkPaymentMethods} from '../scripts/mercadopago-pix-preflight.mjs';
const token='synthetic-token-only';
test('read-only request fixed and sanitized',async()=>{
 const result=await checkPaymentMethods(token,async(url,options)=>{
  assert.equal(url,'https://api.mercadopago.com/v1/payment_methods');
  assert.equal(options.method,'GET');assert.equal(options.redirect,'error');assert.equal(options.headers.Authorization,'Bearer '+token);assert.ok(!options.body);
  return new Response(JSON.stringify([{id:'pix',payment_type_id:'bank_transfer',status:'active',extra:'never export'}]),{status:200});
 });
 assert.equal(result.pixActive,true);assert.equal(result.environmentVerified,false);assert.equal(result.accountVerified,false);assert.equal(result.paymentCreated,false);assert.ok(!JSON.stringify(result).includes('never export'));
});
test('missing token makes no request; errors are sanitized',async()=>{
 let called=false;assert.equal((await checkPaymentMethods('',async()=>{called=true;})).assessment,'credential_missing_or_invalid_shape');assert.equal(called,false);
 const r=await checkPaymentMethods(token,async()=>{throw Error(token)});assert.equal(r.assessment,'transport_error');assert.ok(!JSON.stringify(r).includes(token));
});
test('invalid schema, duplicate Pix, disabled status, incorrect method and HTTP failure do not confirm Pix',()=>{
 for(const body of [null,{},[],[{id:'pix',status:'active',payment_type_id:'card'}],[{id:'pix',status:'deactive',payment_type_id:'bank_transfer'}],[{id:'pix',status:'active',payment_type_id:'bank_transfer'},{id:'pix',status:'active',payment_type_id:'bank_transfer'}]])assert.equal(classify(200,body).pixActive,false);
 assert.equal(classify(401,[]).assessment,'http_error');
});
test('oversized response rejected',async()=>{const r=await checkPaymentMethods(token,async()=>new Response('x'.repeat(1048577),{status:200}));assert.equal(r.assessment,'response_too_large');});
