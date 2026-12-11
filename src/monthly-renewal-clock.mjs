// PAY148: arithmetic only, not a confirmation verifier or operational authority.
import {previewAnchoredDriverRenewal} from './monthly-plan-catalog.mjs';
const policy=Object.freeze({version:'pay148',scope:'new_driver_contracts',preferredClock:'provider_credit_instant',fallbackClock:'first_independent_financial_confirmation',policyApproved:true,operationalEnabled:false});
export function approvedRenewalClockPolicy(){return policy;}
function instant(s){
 if(typeof s!=='string'||!/^20[0-9]{2}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(s)||!Number.isFinite(Date.parse(s))||new Date(s).toISOString()!==s)throw Error('Instante fictício inválido');
 return Date.parse(s);
}
export function previewRenewalWithApprovedClock(input){
 if(!input||Object.getPrototypeOf(input)!==Object.prototype||Object.keys(input).sort().join(',')!=='hypotheticalFirstIndependentConfirmationAt,hypotheticalProviderCreditAt,previousAnchorDay,previousPaidThrough,providerClockState')throw Error('Cenário de relógio inválido');
 const {hypotheticalFirstIndependentConfirmationAt:confirmation,hypotheticalProviderCreditAt:credit,previousAnchorDay,previousPaidThrough,providerClockState}=input;
 const confirmed=instant(confirmation);
 let basis,reference;
 if(providerClockState==='available_hypothetical'){
  if(instant(credit)>confirmed)throw Error('Crédito posterior à confirmação');
  basis=policy.preferredClock;reference=credit;
 }else if(providerClockState==='unavailable_hypothetical'&&credit===null){
  basis=policy.fallbackClock;reference=confirmation;
 }else throw Error('Relógio do provedor inconclusivo');
 const result=previewAnchoredDriverRenewal({hypotheticalConfirmedAt:reference,previousAnchorDay,previousPaidThrough});
 // A provider credit instant can be earlier than verification; the projected
 // commercial period is not an authorization to operate retroactively.
 return Object.freeze({...result,clockPolicyVersion:policy.version,clockBasis:basis,hypotheticalProviderCreditAt:credit,hypotheticalFirstIndependentConfirmationAt:confirmation,operationalNotBeforeHypothetical:confirmation,authorityVerified:false,persisted:false,operationalEnabled:false});
}
