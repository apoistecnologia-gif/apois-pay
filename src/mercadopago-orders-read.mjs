// Read-only Orders transport. No CLI, server route, POST, automatic retry or access grant.
import {inspectTestPixOrder,inspectMonthlyPixOrder} from './mercadopago-orders-contract.mjs';
import {monthlyOrdersTerms} from './monthly-pix-contract.mjs';
const origin='https://api.mercadopago.com';
const maxBytes=1048576;
const safe=(value,pattern)=>typeof value==='string'&&pattern.test(value);
const expectedKeys='applicationId,orderId,paymentId,reference,sellerId';
export function validExpected(x){
 return !!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===expectedKeys&&
 safe(x.reference,/^hml-mp-[a-z0-9-]{8,48}$/)&&safe(x.applicationId,/^[1-9][0-9]{0,19}$/)&&safe(x.sellerId,/^[1-9][0-9]{0,19}$/)&&
 safe(x.orderId,/^ORD[A-Za-z0-9_-]{1,77}$/)&&safe(x.paymentId,/^PAY[A-Za-z0-9_-]{1,77}$/);
}
const base=()=>({mode:'orders_read_only_hml',provider:'mercadopago',httpStatus:null,requestAttempted:false,identityFieldsMatch:false,sandboxTicketHint:false,environmentVerified:false,bankAuthenticated:false,productionEnabled:false,orderCreated:false,settled:false,accessGranted:false});
const numericId=v=>typeof v==='string'?v:Number.isSafeInteger(v)&&v>0?String(v):null;
function matchingIdentity(order,e){
 const payments=order?.transactions?.payments;
 return order?.id===e.orderId&&order.external_reference===e.reference&&numericId(order.user_id)===e.sellerId&&numericId(order.integration_data?.application_id)===e.applicationId&&Array.isArray(payments)&&payments.length===1&&payments[0]?.id===e.paymentId;
}
function sandboxHint(order){
 const ticket=order?.transactions?.payments?.[0]?.payment_method?.ticket_url;
 if(typeof ticket!=='string'||ticket.length>2048)return false;
 try{const u=new URL(ticket);return u.origin==='https://www.mercadopago.com.br'&&!u.username&&!u.password&&/^\/sandbox\/payments\/[0-9]+\/ticket$/.test(u.pathname);}catch{return false;}
}
export function validReadConfig(config){
 return !!config&&config.credentialOrigin==='test_panel_confirmed'&&config.confirmReadOnly===true&&validExpected(config.expected)&&safe(config.token,/^[\x21-\x7e]{16,512}$/);
}
async function readOrder(config,inspect,request){
 const b=base(),result=(assessment,more={})=>({...b,...more,assessment});
 if(!validReadConfig(config)||typeof request!=='function')return result('read_not_authorized');
 const e={...config.expected};
 b.requestAttempted=true;
 try{
  const res=await request(origin+'/v1/orders/'+e.orderId,{method:'GET',headers:{Authorization:'Bearer '+config.token,Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(10000)});
  if(!Number.isInteger(res.status)||res.status<100||res.status>599)return result('response_invalid');
  b.httpStatus=res.status;
  if(res.status!==200){await res.body?.cancel();return result('http_error');}
  const reader=res.body.getReader(),chunks=[];let length=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;length+=value.length;if(length>maxBytes){await reader.cancel();return result('response_too_large');}chunks.push(Buffer.from(value));}}finally{reader.releaseLock();}
  let order;try{order=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{return result('response_invalid');}
  if(!order||typeof order!=='object'||Array.isArray(order))return result('response_invalid');
  const verified=inspect(order,e);
  return result(verified.assessment,{identityFieldsMatch:matchingIdentity(order,e),sandboxTicketHint:sandboxHint(order),...(Object.hasOwn(verified,'paidAmountsExplicitMatch')?{paidAmountsExplicitMatch:verified.paidAmountsExplicitMatch===true}:{})});
 }catch{return result('transport_or_response_error');}
}
// Test credential origin is a human/configuration attestation, not provider proof.
// A sandbox ticket is a hint only, never evidence of environment or financial settlement.
export function readMercadoPagoTestOrder(config,request=fetch){
 return readOrder(config,inspectTestPixOrder,request);
}
export function readMercadoPagoMonthlyOrder(config,input,request=fetch){
 let terms;
 try{terms=monthlyOrdersTerms(input);}catch{return Promise.resolve({...base(),assessment:'monthly_contract_invalid'});}
 if(config?.expected?.reference!==terms.external_reference)return Promise.resolve({...base(),assessment:'monthly_reference_mismatch'});
 return readOrder(config,(order,expected)=>inspectMonthlyPixOrder(order,expected,input),request);
}
