// HML declarations only: no bank call, new charge, balance or verified payment.
const check=(v,m)=>{if(!v)throw Error(m);};
const id=v=>typeof v==='string'&&/^hml-[A-Za-z0-9_-]{1,80}$/.test(v);
const amount=v=>Number.isSafeInteger(v)&&v>0&&v<=1000000;
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
export const protocolTypes=['REPORT_PAYMENT_EXCEPTION','DRIVER_DISPUTE','REFUND_DECLARED','REFUND_ACKNOWLEDGED'];
const categories=['PARTIAL','DUPLICATE','LATE','UNCERTAIN'];
const driverReasons=['PAYMENT_NOT_IDENTIFIED','CANCELLATION_DISPUTED','REFUND_DISPUTED','OTHER_REVIEW'];
export function validateProtocolEvent(e,ctx){
 check(id(e?.eventId),'Evento inválido');
 switch(e.type){
 case 'REPORT_PAYMENT_EXCEPTION':
  check(ctx.role==='passenger'&&exact(e,['eventId','type','category','paymentRef','amountCents'])&&categories.includes(e.category)&&id(e.paymentRef)&&(e.category==='UNCERTAIN'?e.amountCents===null||amount(e.amountCents):amount(e.amountCents)),'Declaração inválida');break;
 case 'DRIVER_DISPUTE':
  check(ctx.role==='driver'&&exact(e,['eventId','type','reasonCode'])&&driverReasons.includes(e.reasonCode),'Contestação inválida');break;
 case 'REFUND_DECLARED':
  check(ctx.role==='driver'&&exact(e,['eventId','type','paymentRef','refundRef','amountCents'])&&id(e.paymentRef)&&id(e.refundRef)&&e.paymentRef!==e.refundRef&&amount(e.amountCents),'Devolução inválida');break;
 case 'REFUND_ACKNOWLEDGED':
  check(ctx.role==='passenger'&&exact(e,['eventId','type','refundRef','amountCents'])&&id(e.refundRef)&&amount(e.amountCents),'Recebimento inválido');break;
 default:throw Error('Protocolo desconhecido');
 }
}
export function rememberOrdinaryPayment(o,e,ctx){
 o.paymentClaims??=[];check(!o.paymentClaims.some(x=>x.paymentRef===e.eventId),'Referência repetida');
 o.paymentClaims.push({paymentRef:e.eventId,category:'ORDINARY',amountCents:e.amountCents,at:ctx.now});
}
export function applyProtocol(o,e,ctx){
 validateProtocolEvent(e,ctx);
 o.paymentClaims??=[];o.refundClaims??=[];o.driverDisputes??=[];
 if(e.type==='REPORT_PAYMENT_EXCEPTION'){
  check(o.paymentClaims.length<16&&!o.paymentClaims.some(x=>x.paymentRef===e.paymentRef)&&!o.refundClaims.some(x=>x.refundRef===e.paymentRef),'Referência repetida ou limite HML');
  check(e.category!=='PARTIAL'||e.amountCents<o.amountCents,'Valor parcial inválido');
  // A duplicate may be alleged even if the first transfer was not recorded here.
  o.paymentClaims.push({paymentRef:e.paymentRef,category:e.category,amountCents:e.amountCents,at:ctx.now});
  o.paymentEverReported=true;
 }else if(e.type==='DRIVER_DISPUTE'){
  check(o.driverDisputes.length<16,'Limite HML; encaminhar suporte');
  o.driverDisputes.push({eventId:e.eventId,reasonCode:e.reasonCode,at:ctx.now});
 }else if(e.type==='REFUND_DECLARED'){
  const p=o.paymentClaims.find(x=>x.paymentRef===e.paymentRef);
  check(p&&amount(p.amountCents)&&o.refundClaims.length<16&&!o.refundClaims.some(x=>x.refundRef===e.refundRef)&&!o.paymentClaims.some(x=>x.paymentRef===e.refundRef),'Pagamento original não identificado ou referência repetida');
  const used=o.refundClaims.filter(x=>x.paymentRef===e.paymentRef).reduce((n,x)=>n+x.amountCents,0);
  check(used+e.amountCents<=p.amountCents,'Devolução excede valor declarado');
  o.refundClaims.push({paymentRef:e.paymentRef,refundRef:e.refundRef,amountCents:e.amountCents,declaredAt:ctx.now,acknowledgedAt:null});
  o.paymentEverReported=true;
 }else{
  const refund=o.refundClaims.find(x=>x.refundRef===e.refundRef);
  check(refund&&refund.amountCents===e.amountCents&&refund.acknowledgedAt===null,'Devolução inexistente ou já reconhecida');
  refund.acknowledgedAt=ctx.now;
  o.paymentEverReported=true;
 }
 // All new protocol events suspend collection; no automatic settlement or reissuance.
 o.protocolReview=true;o.status='REVIEW_REQUIRED';o.reviewDueAt=null;
}
