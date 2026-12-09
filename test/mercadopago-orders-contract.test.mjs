import test from 'node:test';
import assert from 'node:assert/strict';
import {testPixOrder,monthlyPixOrder,inspectTestPixOrder} from '../src/mercadopago-orders-contract.mjs';
const expected={reference:'hml-mp-fixture-001',applicationId:'10001',sellerId:'10002',orderId:'ORDTEST1',paymentId:'PAYTEST1'};
const sample=()=>({id:expected.orderId,external_reference:expected.reference,type:'online',processing_mode:'automatic',country_code:'BRA',total_amount:'50.00',user_id:'10002',integration_data:{application_id:'10001'},status:'processed',status_detail:'accredited',transactions:{payments:[{id:expected.paymentId,amount:'50.00',status:'processed',status_detail:'accredited',payment_method:{id:'pix',type:'bank_transfer'}}]}});
test('fixed official test Pix payload and stable per-reference idempotency key',()=>{const a=testPixOrder(expected.reference),b=testPixOrder(expected.reference);assert.deepEqual(a,b);assert.equal(a.networkAllowed,false);assert.equal(a.body.total_amount,'50.00');assert.equal(a.body.payer.first_name,'APRO');assert.deepEqual(a.body.transactions.payments,[{amount:'50.00',payment_method:{id:'pix',type:'bank_transfer'}}]);assert.notEqual(a.idempotencyKey,testPixOrder('hml-mp-fixture-002').idempotencyKey);assert.throws(()=>testPixOrder('live-charge'));});
test('accredited shape cannot grant access, claim settlement or authenticate bank',()=>{const a=inspectTestPixOrder(sample(),expected);assert.equal(a.assessment,'credited_shape_only');for(const k of ['settled','accessGranted','bankAuthenticated','networkAllowed'])assert.equal(a[k],false);});
test('pending and processing are never credit',()=>{for(const [status,detail,assessment] of [['action_required','waiting_transfer','awaiting_transfer_shape_only'],['processing','in_process','processing_shape_only']]){const a=sample();Object.assign(a,{status,status_detail:detail});Object.assign(a.transactions.payments[0],{status,status_detail:detail});assert.equal(inspectTestPixOrder(a,expected).assessment,assessment);}});
test('fail closed for mismatched ownership, amount, reference, method, IDs, multiple payments and refunds',()=>{for(const edit of [a=>a.user_id='999',a=>a.integration_data.application_id='999',a=>a.total_amount='49.99',a=>a.external_reference='hml-mp-fixture-002',a=>a.id='ORDOTHER',a=>a.transactions.payments[0].id='PAYOTHER',a=>a.transactions.payments[0].amount='49.99',a=>a.transactions.payments[0].payment_method.id='credit_card',a=>a.transactions.payments.push(a.transactions.payments[0]),a=>a.status_detail='partially_refunded',a=>a.transactions.payments[0].status_detail='partially_refunded',a=>a.transactions.refunds=[{}],a=>a.transactions.payments[0].refunded_amount='0.01',a=>a.transactions.payments[0]=null,a=>a.country_code='USA',a=>a.processing_mode='manual']){const a=sample();edit(a);assert.equal(inspectTestPixOrder(a,expected).assessment,'review_required');}assert.equal(inspectTestPixOrder(sample(),{}).assessment,'review_required');assert.equal(inspectTestPixOrder(null,expected).assessment,'review_required');});

const monthlyInput={partnerId:'hml-monthly-driver-001',period:'2026-12',dueDate:'2026-12-15',planId:'driver',provider:'mercadopago'};
test('monthly Pix Orders request is deterministic, R$99.90, synthetic-payer and never network-enabled',()=>{
 const a=monthlyPixOrder(monthlyInput),b=monthlyPixOrder(monthlyInput);
 assert.deepEqual(a,b);assert.equal(a.mode,'offline_contract');assert.equal(a.method,'POST');assert.equal(a.path,'/v1/orders');
 assert.equal(a.amountCents,9990);assert.equal(a.body.total_amount,'99.90');
 assert.equal(a.body.transactions.payments[0].amount,'99.90');
 assert.deepEqual(a.body.transactions.payments[0].payment_method,{id:'pix',type:'bank_transfer'});
 assert.deepEqual(a.body.payer,{email:'test_payer@example.com',first_name:'APRO'});
 assert.match(a.externalReference,/^hml-mp-[a-f0-9]{32}$/);
 assert.equal(a.idempotencyKey,monthlyPixOrder(monthlyInput).idempotencyKey);
 assert.notEqual(a.idempotencyKey,monthlyPixOrder({...monthlyInput,partnerId:'hml-monthly-driver-002'}).idempotencyKey);
 assert.notEqual(a.idempotencyKey,monthlyPixOrder({...monthlyInput,period:'2027-01',dueDate:'2027-01-15'}).idempotencyKey);
 for(const k of ['networkAllowed','issuanceEnabled','automaticDebitAllowed','settled','accessGranted'])assert.equal(a[k],false);
 for(const k of ['accessToken','authorization','subscription','card_token_id'])assert.equal(JSON.stringify(a).includes(k),false);
});
test('monthly Pix Orders contract rejects provider changes and caller-supplied amount',()=>{
 assert.throws(()=>monthlyPixOrder({...monthlyInput,provider:'c6bank'}));
 assert.throws(()=>monthlyPixOrder({...monthlyInput,amountCents:1}));
 assert.throws(()=>monthlyPixOrder({...monthlyInput,planId:'merchant'}));
});
