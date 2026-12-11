// PAY181: offline contract for an isolated evidence specimen. NOT an executor.
// No provider credential, transport, runtime route, settlement, or permission.
// Fixed fictional IDs only; do not import PAY126 or accept real Orders IDs.
import {createHash} from 'node:crypto';
import {monthlyReservationInput,monthlyFixtureBindingInput} from '../src/monthly-pix-reservation.mjs';
import {inspectMonthlyPixOrder} from '../src/mercadopago-orders-contract.mjs';
const flags=Object.freeze({mode:'controlled_evidence_specimen',scenarioOnly:true,networkAllowed:false,productionEnabled:false,environmentVerified:false,bankAuthenticated:false,settled:false,renewalApplied:false,accessGranted:false,retryAllowed:false});
const check=ok=>{if(!ok)throw Error('Espécime de evidência incompatível');};
const exact=(v,keys)=>check(v&&Object.getPrototypeOf(v)===Object.prototype&&Object.keys(v).sort().join(',')===keys);
const instant=v=>typeof v==='string'&&/^20[0-9]{2}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v;
const sha=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
export function evidenceSpecimenScope(input,binding){
 const r=monthlyReservationInput(input),f=monthlyFixtureBindingInput(binding);
 check(/^hml-pay181-[a-z0-9][a-z0-9_-]{1,32}$/.test(r.partnerId)&&r.provider==='mercadopago');
 check(['reference','snapshotHash','externalReference','amountCents'].every(k=>r[k]===f[k]));
 // Scope identifiers are fixed fictional account/application values, not supplied by a client.
 const scope={reference:r.reference,snapshotHash:r.snapshotHash,externalReference:r.externalReference,amountCents:r.amountCents,currency:'BRL',provider:r.provider,partnerId:r.partnerId,period:r.period,applicationId:'18101',sellerId:'18102',orderId:f.orderId,paymentId:f.paymentId};
 return Object.freeze({...flags,...scope,scopeDigest:sha(['pay181-scope-v1',scope])});
}
export function specimenObservation(input,binding,attempt,res){
 const scope=evidenceSpecimenScope(input,binding);
 exact(attempt,'reservedAt,scopeDigest');
 check(attempt.scopeDigest===scope.scopeDigest&&instant(attempt.reservedAt));
 exact(res,'httpStatus,observedAt,order');
 check(instant(res.observedAt)&&res.observedAt>=attempt.reservedAt);
 check(res.httpStatus===null||Number.isInteger(res.httpStatus)&&res.httpStatus>=100&&res.httpStatus<=599);
 // Transport metadata here is only injected test data, never trusted financial provenance.
 const o=res.httpStatus===200&&res.order&&Object.getPrototypeOf(res.order)===Object.prototype?res.order:null;
 const inspection=inspectMonthlyPixOrder(o,{reference:scope.externalReference,applicationId:scope.applicationId,sellerId:scope.sellerId,orderId:scope.orderId,paymentId:scope.paymentId},input);
 // GET may omit currency. Explicit order-level BRL is required for this candidate
 // shape classification; currency absence remains inconclusive. No independent
 // environment proof is synthesized even if live_mode is explicitly false.
 const currencyExplicit=o!==null&&(o.currency==='BRL'||o.currency_id==='BRL');
 const paidShapeComplete=res.httpStatus===200&&inspection.assessment==='credited_shape_only'&&inspection.paidAmountsExplicitMatch===true&&currencyExplicit;
 const assessment=res.httpStatus!==200?'transport_or_http_inconclusive':paidShapeComplete?'complete_fixture_shape_only':'incomplete_or_divergent';
 // Digest only approved derived fields; no raw provider body, tokens or personal data.
 const summary={scopeDigest:scope.scopeDigest,attemptDigest:sha(['pay181-attempt-v1',scope.scopeDigest,attempt.reservedAt]),reservedAt:attempt.reservedAt,observedAt:res.observedAt,httpStatus:res.httpStatus,assessment,paidShapeComplete,currencyExplicit};
 return Object.freeze({...flags,...summary,observationDigest:sha(['pay181-observation-v1',summary])});
}
