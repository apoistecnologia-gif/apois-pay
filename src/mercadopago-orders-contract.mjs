// Offline contract only. No transport, no access token, no payment or entitlement mutation.
// MP official Checkout Transparente Orders test Pix guide (reviewed 2026-12-09).
import {createHash} from 'node:crypto';
import {monthlyOrdersTerms} from './monthly-pix-contract.mjs';
const sha=value=>createHash('sha256').update(value).digest('hex');
const referencePattern=/^hml-mp-[a-z0-9-]{8,48}$/;
const idPattern=/^[A-Za-z0-9_-]{1,80}$/;
const accountIdPattern=/^[1-9][0-9]{0,19}$/;
const moneyPattern=/^(?:0|[1-9][0-9]{0,8})\.[0-9]{2}$/;
const fixtureAmount='50.00';
const isId=v=>typeof v==='string'&&idPattern.test(v);
const accountId=v=>typeof v==='string'&&accountIdPattern.test(v)?v:Number.isSafeInteger(v)&&v>0?String(v):null;
export function testPixOrder(reference){
 if(typeof reference!=='string'||!referencePattern.test(reference))throw new Error('Referência HML inválida');
 const body={type:'online',external_reference:reference,total_amount:fixtureAmount,processing_mode:'automatic',payer:{email:'test_payer@example.com',first_name:'APRO'},transactions:{payments:[{amount:fixtureAmount,payment_method:{id:'pix',type:'bank_transfer'}}]}};
 return {mode:'offline_contract',method:'POST',path:'/v1/orders',idempotencyKey:sha('apois-pay:mp:pix:test:v1:'+reference),body,networkAllowed:false};
}
// Both order AND payment must match. Inputs are examples, not independently authenticated evidence.
function inspectPixOrderShape(order,expected,amount){
 const base={mode:'offline_contract',provider:'mercadopago',bankAuthenticated:false,networkAllowed:false,accessGranted:false,settled:false};
 const result=assessment=>({...base,assessment});
 if(!expected||typeof expected.reference!=='string'||!referencePattern.test(expected.reference)||typeof expected.applicationId!=='string'||!accountIdPattern.test(expected.applicationId)||typeof expected.sellerId!=='string'||!accountIdPattern.test(expected.sellerId)||!isId(expected.orderId)||!isId(expected.paymentId))return result('review_required');
 const payments=order?.transactions?.payments;
 if(!Array.isArray(payments)||payments.length!==1)return result('review_required');
 const p=payments[0];
 if(!p||order.id!==expected.orderId||p.id!==expected.paymentId||order.external_reference!==expected.reference||accountId(order.integration_data?.application_id)!==expected.applicationId||accountId(order.user_id)!==expected.sellerId||order.type!=='online'||order.processing_mode!=='automatic'||order.country_code!=='BRA'||order.total_amount!==amount||p.amount!==amount||p.payment_method?.id!=='pix'||p.payment_method?.type!=='bank_transfer'||!moneyPattern.test(p.amount))return result('review_required');
 if(order.live_mode===true||(!Object.hasOwn(order.transactions,'refunds')?false:!Array.isArray(order.transactions.refunds)||order.transactions.refunds.length!==0)||Object.hasOwn(p,'refunded_amount')&&p.refunded_amount!=='0.00')return result('review_required');
 if(order.status==='processed'&&order.status_detail==='accredited'&&p.status==='processed'&&p.status_detail==='accredited'){
  if(Object.hasOwn(order,'total_paid_amount')&&order.total_paid_amount!==amount||Object.hasOwn(p,'paid_amount')&&p.paid_amount!==amount)return result('review_required');
  return result('credited_shape_only');
 }
 if(order.status==='action_required'&&order.status_detail==='waiting_transfer'&&p.status==='action_required'&&p.status_detail==='waiting_transfer')return result('awaiting_transfer_shape_only');
 if(order.status==='processing'&&order.status_detail==='in_process'&&p.status==='processing'&&p.status_detail==='in_process')return result('processing_shape_only');
 return result('review_required');
}

// Separate HML request contract for a new monthly membership Pix order.
 // This only constructs a deterministic request shape. It never sends the order.
 // The payer below is a synthetic Mercado Pago test user, not a real driver.
export function monthlyPixOrder(input){
 const terms=monthlyOrdersTerms(input);
 const body={
  type:'online',
  external_reference:terms.external_reference,
  total_amount:terms.total_amount,
  processing_mode:'automatic',
  payer:{email:'test_payer@example.com',first_name:'APRO'},
  transactions:{payments:[{amount:terms.payment_amount,payment_method:{id:terms.payment_method_id,type:terms.payment_method_type}}]}
 };
 return Object.freeze({
  mode:'offline_contract',provider:'mercadopago',purpose:'own_driver_membership',
  method:'POST',path:'/v1/orders',externalReference:terms.external_reference,
  obligationKey:terms.obligationKey,snapshotHash:terms.snapshotHash,
  amountCents:9990,currency:'BRL',
  idempotencyKey:sha('apois-pay:mp:monthly-pix:v1:'+terms.snapshotHash),
  body,networkAllowed:false,issuanceEnabled:false,automaticDebitAllowed:false,
  settled:false,accessGranted:false
 });
}
export function inspectTestPixOrder(order,expected){
 return inspectPixOrderShape(order,expected,fixtureAmount);
}
export function inspectMonthlyPixOrder(order,expected,input){
 const terms=monthlyOrdersTerms(input);
 // The GET schema does not document live_mode as mandatory. Absence is not
 // proof of TEST or production. A present malformed/live value or any
 // chargeback makes this HML monthly shape inconclusive.
 const explicitModeConflict=order!=null&&Object.hasOwn(order,'live_mode')&&order.live_mode!==false;
 const tx=order?.transactions;
 const chargebackConflict=tx!=null&&Object.hasOwn(tx,'chargebacks')&&(!Array.isArray(tx.chargebacks)||tx.chargebacks.length!==0);
 // GET single Orders does not guarantee currency. Search documents currency.
 // Reject conflicts in either explicit spelling, including both appearing.
 // Absence remains
 // shape-only, never proof of currency or financial authority.
 const currencyConflict=value=>value!=null&&['currency_id','currency'].some(key=>Object.hasOwn(value,key)&&value[key]!=='BRL');
 const explicitCurrencyConflict=currencyConflict(order)||(Array.isArray(tx?.payments)&&tx.payments.some(currencyConflict));
 const result=inspectPixOrderShape(expected?.reference===terms.external_reference&&!explicitModeConflict&&!chargebackConflict&&!explicitCurrencyConflict?order:null,expected,terms.total_amount);
 // A status label alone is not explicit evidence of the amounts paid.
 // This is a shape comparison only; it never authorizes settlement or access.
 const paidAmountsExplicitMatch=result.assessment==='credited_shape_only'&&
   Object.hasOwn(order,'total_paid_amount')&&order.total_paid_amount===terms.total_amount&&
   Object.hasOwn(order.transactions.payments[0],'paid_amount')&&order.transactions.payments[0].paid_amount===terms.payment_amount;
 return {...result,paidAmountsExplicitMatch};
}
