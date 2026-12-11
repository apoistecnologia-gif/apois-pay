// Read-only commercial reference. Not a billing engine or an access gate.
const plans=Object.freeze([
 Object.freeze({id:'driver',label:'Motorista',monthlyCents:9990,legacyCents:Object.freeze([4990,5990]),decisionDate:'2026-11-23',launchScope:'corridas_only'}),
 Object.freeze({id:'merchant',label:'Estabelecimento',monthlyCents:6990,legacyCents:Object.freeze([]),decisionDate:'2026-11-04',launchScope:'deferred'}),
 Object.freeze({id:'courier',label:'Entregador',monthlyCents:4990,legacyCents:Object.freeze([]),decisionDate:'2026-11-04',launchScope:'deferred'})
]);
export function monthlyPlanCatalog(){return {mode:'simulation_only',currency:'BRL',commissionBasisPoints:0,plans,parameters:{graceDays:null,trialDays:null,fixedDueDay:null,noticeLeadDays:null,proration:null,renewalTerm:null},controls:{billingEnabled:false,accessEnforcementEnabled:false,automaticRenewalEnabled:false,notificationsEnabled:false},note:'Referência comercial histórica; não altera contratos, não gera cobrança e não ativa acesso.'};}
function dateOrdinal(s){if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s))throw Error('Data inválida');const t=Date.parse(s+'T00:00:00.000Z');if(!Number.isFinite(t)||new Date(t).toISOString().slice(0,10)!==s)throw Error('Data inválida');return t/86400000;}
export function previewMonthlyDue({dueDate,today,reconciliation}){const daysUntilDue=dateOrdinal(dueDate)-dateOrdinal(today);if(!['no_receipt','matched_simulated','review_required'].includes(reconciliation))throw Error('Conciliação inválida');return {mode:'simulation_only',asOfDate:today,dayBasis:'calendar_date_utc',daysUntilDue,calendarStatus:daysUntilDue>0?'upcoming':daysUntilDue===0?'due_today':'past_due',assessment:reconciliation==='review_required'?'manual_review':reconciliation==='matched_simulated'?'receipt_observed_simulated':daysUntilDue<0?'past_due_unverified':daysUntilDue===0?'due_today_unverified':'awaiting_evidence',graceDays:null,noticeLeadDays:null,noticeScheduled:false,enforcementEnabled:false,bankAuthenticated:false};}

// Explicit, per-query HML window; never a stored notification policy.
export function monthlyNoticeWindow(leadDays,today=new Date().toISOString().slice(0,10)){
 if(typeof leadDays!=='string'||! /^(?:[1-9]|[12][0-9]|30)$/.test(leadDays))throw Error('Janela de simulação inválida');
 const start=dateOrdinal(today),end=new Date((start+Number(leadDays))*86400000).toISOString().slice(0,10);
 return {dueFrom:today,dueTo:end,leadDays:Number(leadDays),mode:'simulation_only',scheduled:false,deliveryEnabled:false,policyApproved:false};
}
export function monthlyNoticeItem(row){const assessment=row.duePreview.assessment;
 return {reference:row.reference,partnerId:row.partnerId,period:row.period,dueDate:row.dueDate,daysUntilDue:row.duePreview.daysUntilDue,classification:assessment==='manual_review'?'review_only':assessment==='receipt_observed_simulated'?'receipt_observed_no_notice':'candidate_preview',scheduled:false,delivered:false,bankAuthenticated:false};
}

export function monthlyNoticeCursor(reference,window,partnerId=''){
 if(typeof reference!=='string'||!/^hml-[A-Za-z0-9_-]{1,100}$/.test(reference))throw Error('Cursor inválido');
 return Buffer.from(JSON.stringify([reference,window.dueFrom,window.leadDays,partnerId]),'utf8').toString('base64url');
}
export function readMonthlyNoticeCursor(cursor,window,partnerId=''){
 if(typeof cursor!=='string'||cursor.length>512||! /^[A-Za-z0-9_-]+$/.test(cursor))throw Error('Cursor inválido');
 const decoded=Buffer.from(cursor,'base64url');if(decoded.toString('base64url')!==cursor)throw Error('Cursor inválido');
 const v=JSON.parse(decoded.toString('utf8'));if(!Array.isArray(v)||v.length!==4||v[1]!==window.dueFrom||v[2]!==window.leadDays||v[3]!==partnerId||monthlyNoticeCursor(v[0],window,partnerId)!==cursor)throw Error('Consulta alterada ou vencida');
 return v[0];
}

// Compare hypothetical calendar validity with the staged Motorista rule.
export function previewDriverValidity(q){
 if(!q||Object.keys(q).sort().join(',')!=='asOf,paidThrough,profile,receipt,stage')throw Error('Cenário inválido');
 const {asOf,paidThrough,profile,receipt,stage}=q;
 function instant(s){if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(s)||!Number.isFinite(Date.parse(s))||new Date(s).toISOString()!==s)throw Error('Instante inválido');return Date.parse(s);}
 const now=instant(asOf),end=paidThrough===''?null:instant(paidThrough);
 if(!['ready','not_ready'].includes(profile)||!['hypothetical_valid','missing','divergent'].includes(receipt)||!['offline','online','waiting','active_ride'].includes(stage))throw Error('Cenário inválido');
 if(receipt==='hypothetical_valid'&&end===null||receipt==='missing'&&end!==null)throw Error('Vigência hipotética incompatível');
 const reasons=[];if(profile!=='ready')reasons.push('profile_not_ready');if(receipt!=='hypothetical_valid')reasons.push(receipt==='divergent'?'manual_review':'no_verified_receipt');if(end!==null&&end<=now)reasons.push('paid_period_expired');
 const hypotheticalEligible=reasons.length===0;
 return {mode:'simulation_only',asOf,paidThrough:paidThrough||null,stage,reasons,hypotheticalEligible,hypotheticalNewOffers:hypotheticalEligible,hypotheticalNewAcceptance:hypotheticalEligible,continueExistingRide:stage==='active_ride',supportAvailable:true,historyAvailable:true,renewalAvailable:true,graceDays:null,policyApproved:false,enforcementEnabled:false,accessGranted:false,blockNewWork:false,interruptActiveWork:false,bankAuthenticated:false};
}

// Historical PAY109 preview (superseded for new contracts by the PAY121 anchored preview).
// This preview takes hypothetical instants, not payment proof. No persistence,
// entitlement, operational policy, or deduplication is performed here.
export function previewIndividualDriverRenewal(input){
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).sort().join(',')!=='hypotheticalConfirmedAt,previousPaidThrough')throw Error('Cenário de renovação inválido');
 function instant(value){
  if(typeof value!=='string'||!/^20[0-9]{2}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)||!Number.isFinite(Date.parse(value))||new Date(value).toISOString()!==value)throw Error('Instante HML inválido');
  return new Date(value);
 }
 const confirmation=instant(input.hypotheticalConfirmedAt);
 const previous=input.previousPaidThrough===null?null:instant(input.previousPaidThrough);
 const preserveRemaining=previous!==null&&previous.getTime()>confirmation.getTime();
 const start=preserveRemaining?previous:confirmation;
 // UTC calendar month; clamp an unavailable day to the target month's last day.
 // No persistent anniversary anchor is introduced by this HML preview.
 const end=new Date(start.getTime());
 const day=end.getUTCDate();
 end.setUTCDate(1);
 end.setUTCMonth(end.getUTCMonth()+1);
 const last=new Date(end.getTime());
 last.setUTCMonth(last.getUTCMonth()+1,0);
 end.setUTCDate(Math.min(day,last.getUTCDate()));
 if(end.getUTCFullYear()>2099)throw Error('Fim de vigência fora do horizonte HML');
 return Object.freeze({mode:'simulation_only',term:'individual_calendar_month',basis:preserveRemaining?'previous_paid_through':'hypothetical_confirmation',previousPaidThrough:input.previousPaidThrough,hypotheticalConfirmedAt:input.hypotheticalConfirmedAt,proposedPeriodStart:start.toISOString(),proposedPaidThrough:end.toISOString(),preservesRemainingTime:preserveRemaining,calendarBasis:'utc_clamp_preview',bankAuthenticated:false,settled:false,accessGranted:false,enforcementEnabled:false,renewalApplied:false,networkAllowed:false});
}

// PAY121: approved anniversary rule for new driver contracts. Pure preview only.
// Previous anchor must come from the trusted hypothetical contract; never infer
// it from a shortened February/April date or from the payment competence.
const renewalCalendarZone='America/Fortaleza';
const renewalFormatter=new Intl.DateTimeFormat('en-GB',{timeZone:renewalCalendarZone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',fractionalSecondDigits:3,hourCycle:'h23'});
function renewalLocal(t){
 const p=Object.fromEntries(renewalFormatter.formatToParts(t).filter(x=>x.type!=='literal').map(x=>[x.type,Number(x.value)]));
 // Current Brazilian commercial UTC-03 calendar; fail closed if zone rules change.
 const wall=Date.UTC(p.year,p.month-1,p.day,p.hour,p.minute,p.second,p.fractionalSecond);
 if(wall!==t-10800000||p.year<2026||p.year>2099)throw Error('Calendário HML fora do horizonte ou fuso esperado');
 return {year:p.year,month:p.month,day:p.day,hour:p.hour,minute:p.minute,second:p.second,ms:p.fractionalSecond,wall,date:new Date(wall).toISOString().slice(0,10)};
}
function renewalInstant(s){
 if(typeof s!=='string'||!/^20[0-9]{2}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(s)||!Number.isFinite(Date.parse(s))||new Date(s).toISOString()!==s)throw Error('Instante HML inválido');
 return Date.parse(s);
}
function renewalMonthDays(year,month){return new Date(Date.UTC(year,month,0)).getUTCDate();}
export function previewAnchoredDriverRenewal(input){
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.getPrototypeOf(input)!==Object.prototype||Object.keys(input).sort().join(',')!=='hypotheticalConfirmedAt,previousAnchorDay,previousPaidThrough')throw Error('Cenário de renovação inválido');
 const confirmed=renewalInstant(input.hypotheticalConfirmedAt),current=renewalLocal(confirmed);
 const previous=input.previousPaidThrough===null?null:renewalInstant(input.previousPaidThrough);
 const prior=previous===null?null:renewalLocal(previous),anchor=input.previousAnchorDay;
 if(prior===null?anchor!==null:(!Number.isInteger(anchor)||anchor<1||anchor>31||prior.day!==Math.min(anchor,renewalMonthDays(prior.year,prior.month))))throw Error('Âncora de vigência incompatível');
 // On the commercial due date preserve the anniversary even if the exact
 // prior instant already passed. Never backdate the start or grant grace.
 const keepAnchor=prior!==null&&current.date<=prior.date;
 const start=previous!==null&&previous>confirmed?previous:confirmed;
 const base=renewalLocal(start),nextAnchor=keepAnchor?anchor:current.day;
 const first=new Date(Date.UTC(base.year,base.month,1));
 const y=first.getUTCFullYear(),m=first.getUTCMonth()+1,d=Math.min(nextAnchor,renewalMonthDays(y,m));
 const end=Date.UTC(y,m-1,d,base.hour,base.minute,base.second,base.ms)+10800000;
 const localEnd=renewalLocal(end);
 if(localEnd.year!==y||localEnd.month!==m||localEnd.day!==d||end<=start)throw Error('Fim de vigência inválido');
 return Object.freeze({mode:'simulation_only',term:'individual_calendar_month_anchored',calendarBasis:renewalCalendarZone,previousPaidThrough:input.previousPaidThrough,previousAnchorDay:anchor,hypotheticalConfirmedAt:input.hypotheticalConfirmedAt,proposedPeriodStart:new Date(start).toISOString(),proposedPaidThrough:new Date(end).toISOString(),proposedLocalDueDate:localEnd.date,proposedAnchorDay:nextAnchor,preservesAnniversary:keepAnchor,preservesRemainingTime:previous!==null&&previous>confirmed,bankAuthenticated:false,settled:false,accessGranted:false,enforcementEnabled:false,renewalApplied:false,networkAllowed:false});
}


// PAY137: owner-approved notice milestones for new driver contracts.
 // Independent of the historical UTC query preview. No schedule, queue or delivery.
const driverNoticeMilestones=Object.freeze([5,1,0]);
const driverNoticePolicy=Object.freeze({version:'pay137',scope:'new_driver_contracts',calendarBasis:renewalCalendarZone,leadDays:driverNoticeMilestones,afterExpiry:true,policyApproved:true,deliveryEnabled:false,enforcementEnabled:false});
export function approvedDriverNoticePolicy(){return driverNoticePolicy;}
export function previewApprovedDriverNotice(input){
 if(!input||Object.getPrototypeOf(input)!==Object.prototype||Object.keys(input).sort().join(',')!=='asOf,hypotheticalExpiry,renewalState,stage')throw Error('Cenário de aviso inválido');
 const now=renewalInstant(input.asOf),end=renewalInstant(input.hypotheticalExpiry);
 const localNow=renewalLocal(now),localEnd=renewalLocal(end);
 if(!['pending_hypothetical','renewed_hypothetical','uncertain'].includes(input.renewalState)||!['offline','online','waiting','active_ride'].includes(input.stage))throw Error('Estado de aviso inválido');
 const daysUntilDue=dateOrdinal(localEnd.date)-dateOrdinal(localNow.date);
 const expired=now>=end;
 let candidate=null;
 // Uncertainty or a hypothetical completed renewal suppresses all candidates.
 // At the actual expiry instant the post-expiry category supersedes due-day.
 if(input.renewalState==='pending_hypothetical'){
  if(expired)candidate='after_expiry';
  else if(daysUntilDue===5)candidate='five_days_before';
  else if(daysUntilDue===1)candidate='one_day_before';
  else if(daysUntilDue===0)candidate='due_today';
 }
 return Object.freeze({mode:'simulation_only',policyVersion:driverNoticePolicy.version,policyApproved:true,scope:driverNoticePolicy.scope,calendarBasis:renewalCalendarZone,localDueDate:localEnd.date,localAsOfDate:localNow.date,daysUntilDue,hypotheticallyExpired:expired,candidate,continueExistingRide:input.stage==='active_ride',supportAvailable:true,historyAvailable:true,renewalAvailable:true,scheduled:false,delivered:false,deliveryEnabled:false,bankAuthenticated:false,settled:false,accessGranted:false,enforcementEnabled:false,blockNewWork:false,interruptActiveWork:false,networkAllowed:false});
}
