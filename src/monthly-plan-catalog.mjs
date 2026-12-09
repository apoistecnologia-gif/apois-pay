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
