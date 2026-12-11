// Synthetic administrative journal contract. No free-text PII or real evidence.
const check=(v,m)=>{if(!v)throw Error(m);};
const id=v=>typeof v==='string'&&/^hml-[A-Za-z0-9_-]{1,80}$/.test(v);
export const isReview=t=>['REVIEW_UPHOLD','REVIEW_WAIVE','REVIEW_SETTLED'].includes(t);
const reasons=['EVIDENCE_CONFIRMED','EVIDENCE_INSUFFICIENT','PAYMENT_DECLARED','EXEMPTION','BILATERAL_REVIEW'];
const fields=['decisionId','caseVersion','type','reasonCode','evidenceIds','paymentUncertain'];
export function validateDecision(ride,d,ctx,o){
 check(ctx?.mode==='simulation_only'&&ctx.role==='reviewer'&&ctx.actorId==='hml-reviewer'&&Number.isSafeInteger(ctx.now)&&ctx.now>=0,'Operador não autorizado');
 check(d&&Object.keys(d).length===fields.length&&fields.every(k=>Object.hasOwn(d,k))&&id(d.decisionId)&&Number.isSafeInteger(d.caseVersion)&&d.caseVersion>=0&&isReview(d.type)&&reasons.includes(d.reasonCode)&&Array.isArray(d.evidenceIds)&&d.evidenceIds.length>=1&&d.evidenceIds.length<=8&&d.evidenceIds.every(id)&&new Set(d.evidenceIds).size===d.evidenceIds.length&&typeof d.paymentUncertain==='boolean','Decisão inválida');
 check(o.rideId===ride,'Caso inválido');
 return {decisionId:d.decisionId,rideId:ride,actorId:ctx.actorId,caseVersion:d.caseVersion,type:d.type,reasonCode:d.reasonCode,evidenceIds:[...d.evidenceIds].sort(),paymentUncertain:d.paymentUncertain};
}
export function assertCurrentDecision(d,o,ctx){
 check(d.caseVersion===(o.caseVersion??0)&&['DISPUTED','REVIEW_REQUIRED'].includes(o.status)&&ctx.now>=o.updatedAt,'Versão de caso inválida');
}
export function decisionContext(d,o,e,ctx){
 check(d&&isReview(e.type)&&d.decisionId===e.decisionId&&d.rideId===o.rideId&&d.actorId===ctx.actorId&&d.type===e.type&&ctx.role==='reviewer'&&ctx.now>=d.createdAt,'Decisão não autorizada');
 assertCurrentDecision(d,o,ctx);
 return {...ctx,evidenceReviewed:true,paymentUncertain:d.paymentUncertain};
}
export function sameDecision(old,d){const {createdAt,...prior}=old;check(Object.keys(d).every(k=>JSON.stringify(prior[k])===JSON.stringify(d[k]))&&Object.keys(prior).length===Object.keys(d).length,'Conflito de decisão');return old;}
