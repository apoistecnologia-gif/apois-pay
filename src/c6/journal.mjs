// Local-only C6 HML journal. No raw provider responses or personal/bank identifiers.
import {getCase} from './catalog.mjs';
import {previewMonthlyDue} from '../monthly-plan-catalog.mjs';
import {projectSyntheticSubscription} from './finance.mjs';
import {fail} from '../split.mjs';
import {exact} from '../security.mjs';
export const localId=v=>{if(typeof v!=='string'||!/^hml-[A-Za-z0-9_-]{1,100}$/.test(v))fail('ID fictício obrigatório');return v;};
export const cursorInput=v=>{if(!Number.isSafeInteger(v)||v<0)fail('Cursor inválido');return v;};
export function attemptInput(input){
 exact(input,['attemptId','code']);localId(input.attemptId);
 try{getCase(input.code);}catch{fail('Código C6 inválido');}
 return {attemptId:input.attemptId,code:input.code};
}
export function mockRecord(input,result){
 const c=getCase(input.code);
 if(result?.mode!=='simulated'||result.code!==c.code||!['passed','failed','blocked'].includes(result.status))fail('Resultado local inválido');
 const status=result.status,http=result.httpStatus;
 if(status==='passed'&&http!==c.expected||status==='blocked'&&http!==null||http!==null&&(!Number.isInteger(http)||http<100||http>599))fail('HTTP local inválido');
 return {attemptId:input.attemptId,code:c.code,module:c.module,status,httpStatus:http,expectedHttp:c.expected,mode:'simulated',bankAuthenticated:false};
}
export function attemptView(r){
 const c=getCase(r.code);
 return {seq:Number(r.seq),attemptId:r.attempt_id,code:r.code,module:c.module,status:r.status,httpStatus:r.http_status===null?null:Number(r.http_status),expectedHttp:c.expected,actor:r.actor,at:new Date(r.created_at).toISOString(),mode:'simulated',bankAuthenticated:false,responseBody:r.status==='blocked'?null:{mock:true,case:r.code,message:'Registro local de status; não é retorno bancário'},reason:r.status==='blocked'?c.note||'Contrato pendente':r.status==='failed'?'Falha local de contrato':undefined};
}
export function subscriptionInput(input){
 exact(input,['reference','partnerId','period','amountCents','dueDate']);
 const {reference,partnerId,period,amountCents,dueDate}=input;localId(reference);localId(partnerId);
 if(typeof period!=='string'||! /^\d{4}-(0[1-9]|1[0-2])$/.test(period)||typeof dueDate!=='string'||! /^\d{4}-\d{2}-\d{2}$/.test(dueDate)||dueDate.slice(0,7)!==period||!Number.isFinite(Date.parse(dueDate))||new Date(dueDate).toISOString().slice(0,10)!==dueDate||!Number.isSafeInteger(amountCents)||amountCents<1||amountCents>100000000)fail('Mensalidade inválida');
 return {reference,partnerId,period,amountCents,dueDate};
}
export function renewalInput(input){
 exact(input,['previousReference','reference','partnerId','period','amountCents','dueDate']);
 const {previousReference,...next}=input;localId(previousReference);const p=subscriptionInput(next);
 if(previousReference===p.reference)fail('Referência nova obrigatória');return {previousReference,...p};
}
export function assertRenewal(previous,p,Conflict){const [y,m]=previous.period.split('-').map(Number),next=(m===12?String(y+1).padStart(4,'0')+'-01':String(y).padStart(4,'0')+'-'+String(m+1).padStart(2,'0'));if(previous.partner_id!==p.partnerId||next!==p.period)throw new Conflict('Renovação deve corresponder ao mesmo parceiro e mês seguinte');}
export function consentInput(input){exact(input,['eventId','reference','consent']);localId(input.eventId);localId(input.reference);if(!['granted','revoked'].includes(input.consent))fail('Consentimento fictício inválido');return {...input};}
export function receiptInput(input){exact(input,['eventId','reference','e2eId','amountCents']);localId(input.eventId);localId(input.reference);localId(input.e2eId);if(!Number.isSafeInteger(input.amountCents)||input.amountCents<1||input.amountCents>100000000)fail('Valor fictício inválido');return {...input};}
export function subscriptionView(r,events,today=new Date().toISOString().slice(0,10)){
 let consent='pending';const receipts=[];let afterRevocation=false,receiptWithoutConsent=false,matchedBeforeRevocation=0,wrongAmount=0;
 for(const e of events){if(e.event_type==='consent'){consent=e.consent;if(consent==='revoked')afterRevocation=true;}
 else if(e.event_type==='receipt'){if(consent!=='granted'||afterRevocation)receiptWithoutConsent=true;else if(Number(e.amount_cents)===Number(r.amount_cents))matchedBeforeRevocation++;if(Number(e.amount_cents)!==Number(r.amount_cents))wrongAmount++;receipts.push({mode:'simulated',reference:r.reference,amountCents:Number(e.amount_cents),currency:'BRL',e2eId:e.e2e_id});}}
 const p=projectSyntheticSubscription({kind:'subscription',reference:r.reference,amountCents:Number(r.amount_cents),consent,receipts});
 const review=p.review||receiptWithoutConsent;
 const reconciliation=wrongAmount||receiptWithoutConsent||receipts.length>1?'review_required':matchedBeforeRevocation===1?'matched_simulated':'no_receipt';
 const periodRelation=r.period===today.slice(0,7)?'current':r.period<today.slice(0,7)?'past':'future';
 const accessPreview={mode:'simulation_only',periodRelation,assessment:reconciliation==='review_required'?'review_required':periodRelation!=='current'?'outside_current_period':reconciliation==='matched_simulated'?'payment_observed_simulated':'awaiting_evidence',commercialPolicyApproved:false,enforcementEnabled:false,blockNewWork:false,interruptActiveWork:false,supportAvailable:true};
 return {...p,reconciliation,duePreview:previewMonthlyDue({dueDate:String(r.due_date).slice(0,10),today,reconciliation}),accessPreview,renewalConsentRequired:true,automaticDebitAllowed:false,review,status:review?'manual_review':p.status,partnerId:r.partner_id,period:r.period,amountCents:Number(r.amount_cents),dueDate:String(r.due_date).slice(0,10),overdue:!review&&p.matched===0&&String(r.due_date).slice(0,10)<today,events:events.length,bankAuthenticated:false};
}
export function eventReplay(row,input,type,Conflict){
 if(!row)return false;
 if(row.reference!==input.reference||row.event_type!==type||(type==='consent'?row.consent!==input.consent:row.e2e_id!==input.e2eId||Number(row.amount_cents)!==input.amountCents))throw new Conflict('Evento fictício conflitante');
 return true;
}

export function monthlyQuery(q={}){if(Object.keys(q).some(k=>!['after','partnerId','period','limit','dueFrom','dueTo'].includes(k)))fail('Filtro inválido');const {after='',partnerId='',period='',limit='100',dueFrom='',dueTo=''}=q;if(after)localId(after);if(partnerId)localId(partnerId);if(period&&!/^\d{4}-(0[1-9]|1[0-2])$/.test(period))fail('Competência inválida');if(!/^(?:[1-9]|[1-9][0-9]|100)$/.test(String(limit)))fail('Limite inválido');for(const d of [dueFrom,dueTo])if(d!==''&&(typeof d!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(d)||!Number.isFinite(Date.parse(d))||new Date(d).toISOString().slice(0,10)!==d))fail('Data inválida');if(dueFrom&&dueTo&&dueFrom>dueTo)fail('Intervalo inválido');return {after,partnerId,period,dueFrom,dueTo,limit:Number(limit)};}
export function monthlyHistoryQuery(q={}){if(Object.keys(q).some(k=>!['after','limit'].includes(k)))fail('Filtro inválido');const after=Number(q.after??0);cursorInput(after);if(!/^(?:0|[1-9][0-9]*)$/.test(String(q.after??0)))fail('Cursor inválido');const limit=monthlyQuery({limit:q.limit??'25'}).limit;return {after,limit};}
export function monthlyHistoryView(e){return {seq:Number(e.seq),eventId:e.event_id,type:e.event_type,consent:e.consent??null,amountCents:e.amount_cents===null?null:Number(e.amount_cents),at:new Date(e.created_at).toISOString(),mode:'simulation_only',bankAuthenticated:false};}
export function monthlyPage(rows,limit,key){return {items:rows.slice(0,limit),next:rows.length>limit?rows[limit-1][key]:null,mode:'simulation_only',bankAuthenticated:false};}
