// Read model for the isolated compensation lab. No real identities or bank information.
const check=(v,m)=>{if(!v)throw Error(m);};
const id=v=>typeof v==='string'&&/^hml-[A-Za-z0-9_-]{1,80}$/.test(v);
export const statuses=['PENDING','PAYMENT_REPORTED','DRIVER_DECLARED_RECEIVED','DISPUTED','REVIEW_REQUIRED','WAIVED','REVIEW_DECLARED_SETTLED'];
export const reasons=['PASSENGER_CANCEL','NO_SHOW','DRIVER_FAULT','PLATFORM_FAULT','SAFETY','FORCE_MAJEURE','INSUFFICIENT_EVIDENCE','DRIVER_CANCEL','PAYMENT_REVIEW','POLICY_NOT_DISCLOSED','PHASE_INELIGIBLE','GRACE','EVIDENCE_INSUFFICIENT','WAIT_UNPROVEN'];
export function adminAuth(c){check(c?.mode==='simulation_only'&&Number.isSafeInteger(c.now)&&c.now>=0&&((c.role==='reviewer'&&c.actorId==='hml-reviewer')||(c.role==='auditor'&&c.actorId==='hml-auditor')),'Ator não autorizado');}
export function pageOptions(q={},history=false){
 const keys=history?['after','limit','kind']:['after','limit','status','reason','review'];
 check(q&&Object.keys(q).every(k=>keys.includes(k)),'Filtro inválido');
 const {after='',limit=25,status='',reason='',kind='events',review=''}=q;
 check((after===''||id(after))&&Number.isSafeInteger(limit)&&limit>=1&&limit<=100&&(!status||statuses.includes(status))&&(!reason||reasons.includes(reason))&&['events','decisions'].includes(kind)&&['','charge','refund'].includes(review),'Filtro inválido');
 return {after,limit,status,reason,kind,review};
}
export function page(rows,limit,key){const items=rows.slice(0,limit);return {items,next:rows.length>limit?items.at(-1)[key]:null};}
export function caseView(o){const {rideId,status,reason,amountCents,policyVersion,createdAt,updatedAt,reviewDueAt,paymentEverReported,disputeFrom,evidenceRef}=o;return {rideId,status,reason,amountCents,policyVersion,policySnapshot:o.policySnapshot??null,legacyPolicy:!o.policySnapshot,createdAt,updatedAt,reviewDueAt,paymentEverReported,disputeFrom:disputeFrom??null,caseVersion:o.caseVersion??0,evidenceRef:evidenceRef??null,protocolReview:o.protocolReview===true,paymentClaims:o.paymentClaims??[],refundClaims:o.refundClaims??[],chargeReview:['PAYMENT_REPORTED','DISPUTED','REVIEW_REQUIRED'].includes(status),refundReview:(o.refundClaims??[]).length>0,refundAcknowledgedCount:(o.refundClaims??[]).filter(x=>x.acknowledgedAt!==null).length,driverDisputes:o.driverDisputes??[],bankVerified:false};}
export function eventView(eventId,o,a){return {eventId,status:o.status,caseVersion:o.caseVersion??null,updatedAt:o.updatedAt,lastDecisionId:o.decisionId??null,type:a?.type??null,actorId:a?.actorId??null,actorRole:a?.actorRole??null,previousStatus:a?.previousStatus??null,decisionId:a?.decisionId??null,auditRecorded:!!a,protocol:a?.protocol??null,bankVerified:false};}
export function decisionView(d,eventId){return {decisionId:d.decisionId,actorId:d.actorId,caseVersion:d.caseVersion,type:d.type,reasonCode:d.reasonCode,evidenceIds:d.evidenceIds,paymentUncertain:d.paymentUncertain,createdAt:d.createdAt,consumedEventId:eventId??null};}
export function evidenceReference(s){const e=s.evidence;return e&&id(e.evidenceId)&&e.rideId===s.rideId&&e.driverId===s.driverId&&e.verified===true?e.evidenceId:null;}
export function adminDecision(o,d){check(d&&Object.keys(d).length===5&&['decisionId','caseVersion','type','reasonCode','paymentUncertain'].every(k=>Object.hasOwn(d,k))&&id(o.evidenceRef),'Evidência HML ausente ou decisão inválida');return {...d,evidenceIds:[o.evidenceRef]};}
