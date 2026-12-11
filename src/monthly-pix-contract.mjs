// Pure commercial contract: no transport, database writes or customer credentials.
// For new HML driver memberships only. Existing contracts must be migrated separately.
import {createHash} from 'node:crypto';
import {monthlyPlanCatalog,previewMonthlyDue} from './monthly-plan-catalog.mjs';
const hash=(parts)=>createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const centsText=cents=>Math.floor(cents/100)+'.'+String(cents%100).padStart(2,'0');
const partnerPattern=/^hml-[a-z0-9][a-z0-9_-]{1,79}$/;
const periodPattern=/^20[0-9]{2}-(?:0[1-9]|1[0-2])$/;
export function monthlyPixContract(input){
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).sort().join(',')!=='dueDate,partnerId,period,planId,provider')throw Error('Contrato mensal inválido');
 const {partnerId,period,dueDate,planId,provider}=input;
 if(typeof partnerId!=='string'||!partnerPattern.test(partnerId)||typeof period!=='string'||!periodPattern.test(period)||planId!=='driver'||!['mercadopago','c6bank'].includes(provider))throw Error('Contrato mensal inválido');
 // Date is explicit; no inference about commercial grace, calendar or renewal.
 previewMonthlyDue({dueDate,today:dueDate,reconciliation:'no_receipt'});
 const plan=monthlyPlanCatalog().plans.find(p=>p.id===planId);
 const obligationKey=hash(['apois-pay','monthly-obligation','v1',planId,partnerId,period]);
 const snapshotHash=hash(['apois-pay','monthly-snapshot','v1',obligationKey,dueDate,plan.monthlyCents,plan.decisionDate,provider]);
 return Object.freeze({mode:'offline_contract',purpose:'own_driver_membership',provider,partnerId,period,dueDate,planId,amountCents:plan.monthlyCents,amount:centsText(plan.monthlyCents),currency:'BRL',catalogDecisionDate:plan.decisionDate,obligationKey,snapshotHash,externalReference:(provider==='mercadopago'?'hml-mp-':'hml-c6-')+obligationKey.slice(0,32),networkAllowed:false,issuanceEnabled:false,settled:false,accessGranted:false,automaticDebitAllowed:false});
}
// Only serialize the amount and reference for the future Orders adapter.
// No payer or API request is constructed. The official fixed R$50 test fixture remains separate.
export function monthlyOrdersTerms(input){
 const c=monthlyPixContract(input);
 if(c.provider!=='mercadopago')throw Error('Provedor incorreto');
 return Object.freeze({mode:c.mode,obligationKey:c.obligationKey,snapshotHash:c.snapshotHash,external_reference:c.externalReference,total_amount:c.amount,payment_amount:c.amount,payment_method_id:'pix',payment_method_type:'bank_transfer',networkAllowed:false,issuanceEnabled:false});
}
