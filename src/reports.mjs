// Projeção de recebíveis; não cria saldo, carteira, transferência nem liquidação.
import {createHash} from 'node:crypto';
import {identifier,fail} from './split.mjs';
import {exact} from './security.mjs';
import {normalizeEvent} from './evidence.mjs';
import {reconcile} from './reconciliation.mjs';
export function reportInput(input){
  exact(input,['reportId','evidence']);
  const reportId=identifier(input.reportId,'reportId');
  const {evidence}=normalizeEvent({eventId:reportId,evidence:input.evidence});
  return {reportId,evidence,fingerprint:createHash('sha256').update(JSON.stringify(evidence)).digest('hex')};
}
export function compareReport(op,financial,evidence){
  if(!financial.providerReference||financial.providerReference!==evidence.providerReference)fail('Referência PSP não vinculada');
  return {...reconcile(op,evidence),source:'simulated_statement',mode:'comparison_only',evidenceTrust:'unverified'};
}
export function reportStatus(state,counts){
  if(state==='manual_review'||counts.divergent||counts.manual_review)return 'manual_review';
  if(state==='settled'&&counts.matched)return 'matched_simulated';
  if(state==='failed'&&counts.matched)return 'manual_review';
  return counts.total?'pending':'not_reported';
}
export function receivables(op,financial,counts,adjustments){
  const reconciliation=reportStatus(financial.state,counts);
  return {operationId:op.id,reference:op.reference,kind:op.kind,currency:'BRL',state:financial.state,reconciliation,reportCount:counts.total,adjustments,mode:'simulation_only',custody:false,items:op.allocations.map(a=>({...a,classification:'expected_only'}))};
}
export function emptyCounts(){return {total:0,matched:0,divergent:0,pending:0,manual_review:0};}
