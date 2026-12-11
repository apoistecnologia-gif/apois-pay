// HML reviewer-only preview. Never authorizes retention, changes a ledger or sends Pix.
import { defaultPolicy, quotePaidCancellationEvidence } from './direct-pix-compensation.mjs';
const check=(ok,msg)=>{if(!ok)throw new Error(msg);};
const int=n=>Number.isSafeInteger(n)&&n>=0;
const id=n=>typeof n==='string'&&/^hml-[A-Za-z0-9_-]{1,80}$/.test(n);
export function previewRideCancellationSettlement(ride, input, ctx){
  check(ctx?.mode==='simulation_only'&&ctx.role==='reviewer'&&ctx.actorId==='hml-reviewer'&&int(ctx.now),'Revisor HML não autorizado');
  check(ride?.mode==='simulation_only'&&ride.rideStatus==='CANCELLED'&&id(ride.rideId)&&int(ride.version)&&
    int(ride.fareCents)&&ride.fareCents>0&&ride.fareCents<=1000000&&ctx.now>=ride.updatedAt,'Corrida cancelada HML necessária');
  check(input&&Object.getPrototypeOf(input)===Object.prototype&&Object.keys(input).every(k=>['expectedVersion','policyDisclosed','phase','evidence'].includes(k))&&
    input.expectedVersion===ride.version,'Versão desatualizada ou campos não autorizados');
  const base={mode:'simulation_only',rideId:ride.rideId,rideVersion:ride.version,txid:ride.txid,
    policyVersion:defaultPolicy.version,fareCents:ride.fareCents,bankVerified:false,
    authorization:false,requiresReview:true,transferExecuted:false,custody:false,commissionCents:0,
    additionalPixCents:0,mayIssueAdditionalPix:false};
  const review=reason=>Object.freeze({...base,status:'REVIEW_REQUIRED',reason,
    declaredReceivedCents:null,proposedRefundCents:null,proposedCompensationCents:null});
  const cancel=ride.cancel;
  if(ride.refund||ride.paymentStatus!=='REVIEW_REQUIRED'||ride.reviewReason!=='STATIC_QR_MAY_REMAIN_PAYABLE'||
    ride.disputeReason||ride.paymentClaimLate||!cancel||!int(cancel.at)||cancel.priorRideStatus!=='DRIVER_ACCEPTED'||
    !int(ride.acceptedAt)||!int(ride.paymentReportedAt)||!int(ride.driverDeclaredAt)||
    ride.paymentReportedAt<ride.acceptedAt||ride.driverDeclaredAt<ride.paymentReportedAt||ride.driverDeclaredAt>cancel.at||
    ride.driverDeclaredAmountCents!==ride.fareCents||typeof ride.txid!=='string'||!/^APOIS[A-Z0-9]{20}$/.test(ride.txid))
    return review('PAYMENT_OR_RIDE_UNCERTAIN');
  let reason;
  if(cancel.reason==='USER_CANCEL'&&cancel.actorRole==='passenger')reason='PASSENGER_CANCEL';
  else if(cancel.reason==='NO_SHOW')reason='NO_SHOW';
  else if(['SAFETY','DRIVER_CANCEL','PLATFORM_FAULT'].includes(cancel.reason))reason=cancel.reason;
  else if(cancel.actorRole==='driver')reason='DRIVER_CANCEL';
  else return review('CANCELLATION_REASON_UNCERTAIN');
  const quote=quotePaidCancellationEvidence({
    rideId:ride.rideId,passengerId:ride.passengerId,driverId:ride.driverId,
    fareCents:ride.fareCents,acceptedAt:ride.acceptedAt,cancelledAt:cancel.at,
    paymentStatus:'DRIVER_DECLARED_RECEIVED',reason,policyVersion:defaultPolicy.version,
    policyDisclosed:input.policyDisclosed===true,phase:input.phase,evidence:input.evidence
  });
  return Object.freeze({...base,status:'HML_PROPOSAL_ONLY',reason:quote.reason,
    declaredReceivedCents:ride.driverDeclaredAmountCents,
    proposedCompensationCents:quote.amountCents,
    proposedRefundCents:ride.driverDeclaredAmountCents-quote.amountCents});
}
