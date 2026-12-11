// Read-only HML administrative evidence bundle. Never a settlement, debt or bank proof.
const check=(v,m)=>{if(!v)throw Error(m);};
const id=v=>typeof v==='string'&&/^hml-[A-Za-z0-9_-]{1,80}$/.test(v);
const int=v=>Number.isSafeInteger(v)&&v>=0;
export function buildRideExceptionReview(ride, events, expectedVersion, ctx){
 check(ctx?.mode==='simulation_only'&&ctx.role==='reviewer'&&ctx.actorId==='hml-reviewer'&&int(ctx.now),'Revisor HML não autorizado');
 check(ride?.mode==='simulation_only'&&id(ride.rideId)&&int(ride.version)&&
  expectedVersion===ride.version&&ctx.now>=ride.updatedAt&&
  ['DISPUTED','REVIEW_REQUIRED','REFUND_DECLARED'].includes(ride.paymentStatus),'Revisão indisponível ou desatualizada');
 check(Array.isArray(events)&&events.length===ride.version&&events.every((e,i)=>
  e.rideId===ride.rideId&&e.version===i+1&&id(e.eventId)&&int(e.at)&&e.at<=ride.updatedAt),
  'Histórico inconsistente; revisão bloqueada');
 const flags=[];
 if(ride.paymentClaimLate)flags.push('LATE_PAYMENT');
 if(ride.disputeReason)flags.push('DISPUTE');
 if(ride.driverDeclaredAmountCents===null)flags.push('RECEIPT_NOT_DECLARED');
 else if(ride.driverDeclaredAmountCents!==ride.fareCents)flags.push('AMOUNT_MISMATCH');
 if(ride.refund)flags.push('FULL_REFUND_DECLARED');
 if(ride.partialRefundClaim)flags.push('PARTIAL_REFUND_DECLARED');
 if(ride.cancel?.priorRideStatus==='IN_PROGRESS')flags.push('RIDE_STARTED');
 const lateClaims=events.filter(e=>e.type==='PAYMENT_REPORTED'&&e.details?.lateClaim===true)
  .map(e=>({eventId:e.eventId,at:e.at}));
 const additionalReceiptClaims=events.filter(e=>e.type==='DRIVER_DECLARED_RECEIVED'&&e.details?.lateReceiptClaim===true)
  .map(e=>({eventId:e.eventId,at:e.at,claimedAmountCents:e.details.claimedAmountCents,
    priorReceiptPreserved:e.details.priorReceiptPreserved===true,bankVerified:false}));
 // No arithmetic over claims: they can describe the same transfer.
 return {mode:'simulation_only',rideId:ride.rideId,rideVersion:ride.version,txid:ride.txid,
  status:'REVIEW_REQUIRED',flags,reviewReason:ride.reviewReason,disputeReason:ride.disputeReason,
  fareCents:ride.fareCents,firstDeclaredReceiptCents:ride.driverDeclaredAmountCents,
  firstReportedAt:ride.paymentReportedAt,firstDeclaredAt:ride.driverDeclaredAt,
  fullRefund:ride.refund?structuredClone(ride.refund):null,
  partialRefund:ride.partialRefundClaim?structuredClone(ride.partialRefundClaim):null,
  lateClaims,additionalReceiptClaims,evidenceEventIds:events.map(e=>e.eventId),
  nextAction:'MANUAL_RECONCILIATION',bankVerified:false,authorization:false,transferExecuted:false,
  additionalPixCents:0,mayIssueAdditionalPix:false,verifiedNetCents:null};
}
