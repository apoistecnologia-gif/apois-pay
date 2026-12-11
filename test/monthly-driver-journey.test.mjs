import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createHmac} from 'node:crypto';
import {makeServer} from '../src/server.mjs';
import {openStore} from '../src/store.mjs';
import {prepareReservedMonthlyPix} from '../src/mercadopago-reserved-monthly.mjs';
import {readMercadoPagoMonthlyOrder} from '../src/mercadopago-orders-read.mjs';
import {previewDriverValidity} from '../src/monthly-plan-catalog.mjs';
import {previewRenewalWithApprovedClock} from '../src/monthly-renewal-clock.mjs';
import {previewDriverNoticeChannels} from '../src/monthly-notice-channels.mjs';

const input={partnerId:'hml-pay154-driver',period:'2027-02',dueDate:'2027-02-10',planId:'driver',provider:'mercadopago'};
const expiry='2027-02-10T15:30:00.000Z',now='2027-02-12T15:30:00.000Z';
const validity=(paidThrough,receipt,extra={})=>previewDriverValidity({asOf:now,paidThrough,receipt,profile:'ready',stage:'waiting',...extra});
const notice=(hypotheticalExpiry,renewalState)=>previewDriverNoticeChannels({hypotheticalContractId:'hml-pay154-contract',hypotheticalPartnerId:input.partnerId,hypotheticalExpiry,renewalState,stage:'active_ride',asOf:now,pushCompatibility:'compatible_hypothetical',pushPermission:'allowed_hypothetical'});

test('PAY154 internal monthly journey: reservation, signed loopback webhook and injected Orders inspection never authorize access',async t=>{
 const store=openStore(':memory:');
 const scope={enabled:true,environment:'hml',confirmTestWebhook:true,secret:'synthetic-pay154-webhook-key-not-real',applicationId:'15401',sellerId:'15402'};
 const server=makeServer({store,token:'synthetic-pay154-api-token-abcdefghijklmnopqrstuvwxyz',mercadoPagoWebhookConfig:scope});
 t.after(async()=>{if(server.listening)await new Promise(resolve=>server.close(resolve));store.close();});
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const reservation=store.reserveMonthlyPix(input);
 const prepared=await prepareReservedMonthlyPix(store,reservation.reference);
 assert.equal(prepared.body.total_amount,'99.90');
 assert.equal(prepared.body.external_reference,reservation.externalReference);
 assert.equal(prepared.orderCreated,false);
 assert.equal(store.reserveMonthlyPix(input).replayed,true);
 const original=store.getMonthlyPixReservation(reservation.reference);
 const orderId='ORDPAY154SYNTHETIC',paymentId='PAYPAY154SYNTHETIC';
 const expected={reference:reservation.externalReference,applicationId:scope.applicationId,sellerId:scope.sellerId,orderId,paymentId};
 const config={credentialOrigin:'test_panel_confirmed',confirmReadOnly:true,token:'synthetic-pay154-read-token-not-real',expected};
 const ts=String(Date.now()),rid='pay154-fixture-delivery';
 const signature=createHmac('sha256',scope.secret).update('id:'+orderId+';request-id:'+rid+';ts:'+ts+';').digest('hex');
 const payload={type:'order',api_version:'v1',action:'order.processed',live_mode:false,application_id:scope.applicationId,user_id:scope.sellerId,data:{id:orderId,status:'processed',status_detail:'accredited'}};
 const url='http://127.0.0.1:'+server.address().port+'/webhooks/mercadopago/orders/test?data.id='+orderId+'&type=order';
 const send=sig=>fetch(url,{method:'POST',headers:{'Content-Type':'application/json','X-Request-Id':rid,'X-Signature':'ts='+ts+',v1='+sig},body:JSON.stringify(payload)});
 // An expired previous period is distinct from a missing receipt for a new period.
 const before=validity(expiry,'hypothetical_valid');assert.equal(before.hypotheticalEligible,false);
 assert.deepEqual(before.reasons,['paid_period_expired']);
 assert.equal(validity('','missing').hypotheticalEligible,false);
 let response=await send('0'.repeat(64));assert.equal(response.status,401);await response.text();
 for(let i=0;i<2;i++){response=await send(signature);assert.equal(response.status,200);assert.deepEqual(await response.json(),{received:true});}
 const sample={id:orderId,external_reference:expected.reference,type:'online',processing_mode:'automatic',country_code:'BRA',total_amount:'99.90',total_paid_amount:'99.90',currency_id:'BRL',live_mode:false,user_id:scope.sellerId,integration_data:{application_id:scope.applicationId},status:'processed',status_detail:'accredited',transactions:{payments:[{id:paymentId,amount:'99.90',paid_amount:'99.90',status:'processed',status_detail:'accredited',payment_method:{id:'pix',type:'bank_transfer'}}]}};
 let requests=0;
 // Injected response only: this callback never invokes a provider or the global fetch.
 const inspect=body=>readMercadoPagoMonthlyOrder(config,input,async(url,options)=>{requests++;assert.equal(url,'https://api.mercadopago.com/v1/orders/'+orderId);assert.equal(options.method,'GET');return new Response(JSON.stringify(body));});
 const observation=await inspect(sample);
 assert.equal(observation.assessment,'credited_shape_only');
 assert.equal(observation.paidAmountsExplicitMatch,true);
 const mismatch=await inspect({...sample,total_paid_amount:'99.89'});
 assert.equal(mismatch.assessment,'review_required');
 assert.equal(requests,2);
 for(const x of [observation,mismatch])for(const k of ['environmentVerified','bankAuthenticated','settled','accessGranted','productionEnabled'])assert.equal(x[k],false);
 assert.deepEqual(store.getMonthlyPixReservation(reservation.reference),original);
 assert.equal(store.queryC6Subscriptions({partnerId:input.partnerId}).items.length,0);
 assert.throws(()=>store.getMonthlyPixFixtureBinding(reservation.reference));
 assert.deepEqual(validity(expiry,'hypothetical_valid'),before);
 assert.equal(validity('','missing').hypotheticalEligible,false);
 const expired=notice(expiry,'pending_hypothetical');
 assert.equal(expired.candidate,'after_expiry');
 assert.equal(expired.continueExistingRide,true);
 assert.equal(expired.delivered,false);
});

test('PAY154 separate hypothetical confirmed scenario: renewal and eligibility previews, no payment or notification delivery',()=>{
 // This independent scenario does NOT consume a webhook, inspection result, or payment ID.
 const renewed=previewRenewalWithApprovedClock({hypotheticalFirstIndependentConfirmationAt:now,hypotheticalProviderCreditAt:null,previousAnchorDay:10,previousPaidThrough:expiry,providerClockState:'unavailable_hypothetical'});
 assert.equal(renewed.proposedPaidThrough,'2027-03-12T15:30:00.000Z');
 const eligible=validity(renewed.proposedPaidThrough,'hypothetical_valid');
 assert.equal(eligible.hypotheticalEligible,true);
 assert.equal(validity(renewed.proposedPaidThrough,'hypothetical_valid',{profile:'not_ready'}).hypotheticalEligible,false);
 assert.equal(validity(expiry,'hypothetical_valid',{stage:'active_ride'}).continueExistingRide,true);
 const suppressed=notice(expiry,'renewed_hypothetical');
 assert.equal(suppressed.channels.length,0);
 assert.equal(suppressed.delivered,false);
 for(const k of ['accessGranted','settled','bankAuthenticated','renewalApplied'])assert.equal(renewed[k],false);
 assert.equal(eligible.accessGranted,false);
 assert.equal(eligible.enforcementEnabled,false);
});
