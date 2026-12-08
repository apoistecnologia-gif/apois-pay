// Isolated policy laboratory. No bank calls, custody, QR issuance or production authorization.
// The host must authenticate actors and provide server timestamps/telemetry. Never expose this reducer as a public API.
const id=v=>typeof v==='string'&&/^hml-[a-zA-Z0-9_-]{1,80}$/.test(v);
const integer=v=>Number.isSafeInteger(v)&&v>=0;
const check=(ok,msg)=>{if(!ok)throw new Error(msg);};
const copy=x=>structuredClone(x);
export const policy=Object.freeze({paymentWindowMs:120000,waitMs:300000,refundReviewMs:86400000,arrivalRadiusM:100,accuracyMaxM:30});
export function createProtectionLab({mode,rideId,passengerId,driverId,fareCents,reserveCents,now}){
 check(mode==='simulation_only','Somente HML');
 check([rideId,passengerId,driverId].every(id)&&passengerId!==driverId,'Identidades HML inválidas');
 check(integer(fareCents)&&fareCents>0&&fareCents<=1000000&&integer(reserveCents)&&reserveCents>0&&reserveCents<fareCents,'Valores inválidos');
 check(integer(now),'Tempo inválido');
 return {mode,rideId,passengerId,driverId,fareCents,reserveCents,commissionCents:0,custody:false,bankVerified:false,phase:'AWAITING_RESERVATION',acceptedAt:now,updatedAt:now,arrivalAt:null,arrivalEvidence:false,legs:{reserve:{amountCents:reserveCents,reported:false,acknowledged:false},balance:{amountCents:fareCents-reserveCents,reported:false,acknowledged:false}},cancel:null,refund:null,dispute:null,events:{}};
}
export function protectionView(s){
 return {phase:s.phase,canApproach:s.phase==='APPROACHING',canStart:s.phase==='READY_FOR_PIN',reportedCents:Object.values(s.legs).filter(x=>x.reported||x.acknowledged).reduce((n,x)=>n+x.amountCents,0),acknowledgedCents:Object.values(s.legs).filter(x=>x.acknowledged).reduce((n,x)=>n+x.amountCents,0),bankVerified:false,custody:false,refund:s.refund?copy(s.refund):null,dispute:s.dispute?copy(s.dispute):null};
}
export function applyProtectionEvent(state,e,context){
 check(state?.mode==='simulation_only'&&context?.mode==='simulation_only','Somente HML');
 check(e&&id(e.eventId)&&integer(context.now)&&context.now>=state.updatedAt,'Evento ou tempo inválido');
 check(['passenger','driver','system','reviewer'].includes(context.role),'Papel inválido');
 check(context.role==='passenger'?context.actorId===state.passengerId:context.role==='driver'?context.actorId===state.driverId:context.actorId==='hml-'+context.role,'Ator não autorizado');
 const fingerprint=JSON.stringify([context.role,context.actorId,e]);
 if(Object.hasOwn(state.events,e.eventId)){check(state.events[e.eventId]===fingerprint,'Conflito de idempotência');return copy(state);}
 const s=copy(state),role=context.role,now=context.now;
 const by=(...r)=>check(r.includes(role),'Papel não autorizado');
 const phase=(...p)=>check(p.includes(s.phase),'Transição inválida');
 const leg=()=>{check(['reserve','balance'].includes(e.leg),'Parcela inválida');return s.legs[e.leg];};
 const paid=()=>Object.values(s.legs).filter(l=>l.acknowledged).reduce((n,l)=>n+l.amountCents,0);
 const reported=()=>Object.values(s.legs).some(l=>l.reported&&!l.acknowledged);
 const review=(reason)=>{s.dispute={status:'REVIEW_REQUIRED',reason};};
 const refund=(amount)=>{s.refund=amount>0?{amountCents:amount,status:'PENDING_DRIVER',dueAt:now+policy.refundReviewMs,bankVerified:false}:null;};
 const cancelled=()=>s.phase==='CANCELLED';
 switch(e.type){
 case 'REPORT_PAYMENT':{
  by('passenger');const l=leg();
  if(cancelled()){
   // A copied static Pix can still be paid. Never reopen or silently ignore.
   l.reported=true;review('LATE_OR_UNCONFIRMED_PAYMENT');break;
  }
  phase(e.leg==='reserve'?'AWAITING_RESERVATION':'AWAITING_BALANCE');
  l.reported=true;break;
 }
 case 'ACK_PAYMENT':{
  by('driver');const l=leg();
  if(cancelled()){l.acknowledged=true;review('LATE_OR_UNCONFIRMED_PAYMENT');break;}
  phase(e.leg==='reserve'?'AWAITING_RESERVATION':'AWAITING_BALANCE');
  check(l.reported,'Passageiro deve informar pagamento');
  if(e.leg==='reserve')check(now<s.acceptedAt+policy.paymentWindowMs,'Prazo expirado; encaminhar suporte');
  l.acknowledged=true;s.phase=e.leg==='reserve'?'APPROACHING':'READY_FOR_PIN';break;
 }
 case 'ARRIVAL':{
  by('system');phase('APPROACHING');
  // Trusted server must derive these from telemetry, not passenger/driver input.
  const v=context.telemetry;
  check(v?.driverId===s.driverId&&v.rideId===s.rideId&&v.verified===true&&integer(v.observedAt)&&v.observedAt<=now&&now-v.observedAt<=15000&&Number.isFinite(v.distanceM)&&v.distanceM>=0&&v.distanceM<=policy.arrivalRadiusM&&Number.isFinite(v.accuracyM)&&v.accuracyM>=0&&v.accuracyM<=policy.accuracyMaxM,'Chegada não comprovada');
  s.arrivalAt=now;s.arrivalEvidence=true;s.phase='AWAITING_BALANCE';break;
 }
 case 'START':{
  by('system');phase('READY_FOR_PIN');check(context.pinVerified===true,'PIN não verificado');s.phase='IN_PROGRESS';break;
 }
 case 'COMPLETE':by('system');phase('IN_PROGRESS');s.phase='COMPLETED';break;
 case 'EXPIRE':{
  by('system');phase('AWAITING_RESERVATION');check(now>=s.acceptedAt+policy.paymentWindowMs,'Prazo não vencido');
  s.phase='CANCELLED';s.cancel={reason:'PAYMENT_TIMEOUT',at:now};
  if(reported())review('LATE_OR_UNCONFIRMED_PAYMENT');break;
 }
 case 'CANCEL':{
  by('passenger','driver','system');phase('AWAITING_RESERVATION','APPROACHING','AWAITING_BALANCE','READY_FOR_PIN','IN_PROGRESS');
  const prior=s.phase;
  const reason=e.reason;check(['USER_CANCEL','SAFETY','NO_SHOW','DRIVER_CANCEL','INTERRUPTED'].includes(reason),'Motivo inválido');
  if(reason==='NO_SHOW'){
   by('driver');phase('AWAITING_BALANCE','READY_FOR_PIN');
   check(s.arrivalEvidence&&now>=s.arrivalAt+policy.waitMs,'Espera insuficiente');
   // Presence at the end and notification delivery must be independently evidenced.
   const v=context.telemetry;
   check(v?.verified===true&&v.driverId===s.driverId&&v.rideId===s.rideId&&v.notified===true&&v.continuousWaitVerified===true&&integer(v.observedAt)&&v.observedAt<=now&&now-v.observedAt<=15000&&Number.isFinite(v.distanceM)&&v.distanceM>=0&&v.distanceM<=policy.arrivalRadiusM&&Number.isFinite(v.accuracyM)&&v.accuracyM>=0&&v.accuracyM<=policy.accuracyMaxM,'Ausência exige evidência contínua e notificação');
  }
  if(reason==='DRIVER_CANCEL')by('driver');
  s.phase='CANCELLED';s.cancel={reason,by:role,at:now,previousPhase:prior};
  // Full refund by default. No-show retention/partial service never automatic in this lab.
  refund(paid());
  if(reported()||reason==='NO_SHOW'||prior==='IN_PROGRESS'||(role==='passenger'&&prior!=='AWAITING_RESERVATION'))review('CANCELLATION_REVIEW');
  break;
 }
 case 'RESOLVE_REVIEW':{
  by('reviewer');phase('CANCELLED');check(s.dispute?.status==='REVIEW_REQUIRED','Sem revisão pendente');
  check(context.policyApproved===true&&context.evidenceReviewed===true,'Política/evidência pendente');
  // No monetary retention implemented until policy approved; reconcile only acknowledged payments.
  check(e.refundCents===paid(),'Retenção ou valor não confirmado bloqueado');
  check(!s.refund||s.refund.status==='PENDING_DRIVER','Devolução já iniciada; revisão manual');
  check(!reported(),'Pagamento alegado pendente de conciliação');
  refund(paid());s.dispute={status:'RESOLVED_DECLARED',reason:s.dispute.reason};break;
 }
 case 'REPORT_REFUND':{
  by('driver');phase('CANCELLED');check(s.refund?.status==='PENDING_DRIVER'&&s.dispute?.status!=='REVIEW_REQUIRED','Devolução indisponível durante revisão');
  check(e.amountCents===s.refund.amountCents,'Valor divergente');
  s.refund.status='DRIVER_DECLARED';break;
 }
 case 'ACK_REFUND':{
  by('passenger');phase('CANCELLED');check(s.refund?.status==='DRIVER_DECLARED'&&e.amountCents===s.refund.amountCents,'Devolução não conciliada');
  s.refund.status='PASSENGER_DECLARED_RECEIVED';break;
 }
 case 'DISPUTE':by('passenger','driver');phase('CANCELLED');review('USER_DISPUTE');break;
 default:throw new Error('Evento desconhecido');
 }
 s.updatedAt=now;s.events[e.eventId]=fingerprint;return s;
}
