// Separate append-only administrative assessment of declarations; never a bank confirmation.
import {canonicalFingerprint} from './direct-compensation-policy.mjs';
const check=(v,m)=>{if(!v)throw Error(m);};
const id=v=>typeof v==='string'&&/^hml-[A-Za-z0-9_-]{1,80}$/.test(v);
export function refundReviewInput(o,d,c){
 check(c?.mode==='simulation_only'&&c.role==='reviewer'&&c.actorId==='hml-reviewer'&&Number.isSafeInteger(c.now)&&c.now>=0,'Revisor inválido');
 const keys=['reviewId','refundRef','caseVersion','outcome','reasonCode'];
 check(d&&Object.keys(d).length===keys.length&&keys.every(k=>Object.hasOwn(d,k))&&id(d.reviewId)&&id(d.refundRef)&&Number.isSafeInteger(d.caseVersion)&&d.caseVersion>=0&&['DECLARATIONS_REVIEWED','NEEDS_EVIDENCE','CONTESTED'].includes(d.outcome)&&['BILATERAL_REVIEW','EVIDENCE_INSUFFICIENT','AMOUNT_DISPUTED','DECLARATIONS_MATCH'].includes(d.reasonCode),'Revisão inválida');
 const refund=(o.refundClaims??[]).find(x=>x.refundRef===d.refundRef);check(refund,'Devolução inexistente');
 return {reviewId:d.reviewId,rideId:o.rideId,refundRef:d.refundRef,caseVersion:d.caseVersion,outcome:d.outcome,reasonCode:d.reasonCode,actorId:c.actorId,refundFingerprint:canonicalFingerprint(refund),bankVerified:false,transferExecuted:false};
}
export function assertRefundReviewCurrent(o,d,c){check(d.caseVersion===o.caseVersion&&c.now>=o.updatedAt,'Versão desatualizada');const refund=o.refundClaims.find(x=>x.refundRef===d.refundRef);check(d.outcome!=='DECLARATIONS_REVIEWED'||refund.acknowledgedAt!==null,'Declarações bilaterais ausentes');}
export function refundReviewRetry(old,d){const {createdAt,...prior}=old;check(canonicalFingerprint(prior)===canonicalFingerprint(d),'Conflito de revisão');return old;}
export function refundReviewRequestMatches(old,d,ride,ctx){check(ctx.role==='reviewer'&&ctx.actorId===old.actorId&&old.rideId===ride&&['reviewId','refundRef','caseVersion','outcome','reasonCode'].every(k=>old[k]===d[k])&&Object.keys(d).length===5,'Conflito de revisão');return old;}
