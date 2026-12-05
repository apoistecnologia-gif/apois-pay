import {identifier,fail} from './split.mjs';
import {exact} from './security.mjs';
export function reviewInput(input){
  exact(input,['reviewId','action','reason']);
  const reviewId=identifier(input.reviewId,'reviewId');
  const reasons={acknowledged:['evidence_seen','adjustment_seen','failure_seen'],escalated:['provider_confirmation_required','allocation_review','investigate_failure']};
  if(!Object.hasOwn(reasons,input.action)||!reasons[input.action].includes(input.reason))fail('Ação de revisão inválida');
  return {reviewId,action:input.action,reason:input.reason};
}
export function reviewReasons(state,reportReview,matched){
  return [...(state==='failed'?['payment_failed']:[]),...(state==='manual_review'?['financial_manual_review']:[]),...(reportReview||state==='failed'&&matched?['statement_review']:[])];
}
export function reviewView(op,financial,reportReview,matched,lastReview){
  return {id:op.id,reference:op.reference,kind:op.kind,totalCents:op.totalCents,state:financial.state,updatedAt:financial.updatedAt,reasons:reviewReasons(financial.state,reportReview,matched),lastReview:lastReview??null,mode:'simulation_only'};
}
export function consolidatedCsv(snapshot){
  const columns=['kind','operations','gross_cents','fee_cents','refund_cents','chargeback_cents','queued','pending','settled','failed','manual_review','mode'];
  const lines=Object.entries(snapshot.byKind).map(([kind,b])=>[kind,b.count,b.grossCents,b.feeCents,b.refundCents,b.chargebackCents,b.states.queued,b.states.pending,b.states.settled,b.states.failed,b.states.manual_review,'simulation_only']);
  return [columns,...lines].map(row=>row.join(',')).join('\r\n')+'\r\n';
}
