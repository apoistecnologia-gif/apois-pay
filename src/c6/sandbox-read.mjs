import {createC6MtlsTransport} from './transport.mjs';
import {approvedAt01} from './sandbox-policy.mjs';
import {preflight,sanitizeAt01Response} from './sandbox-at01.mjs';
import {readCases} from './sandbox-read-policy.mjs';
const obj=x=>!!x&&typeof x==='object'&&!Array.isArray(x);
const num=x=>typeof x==='number'&&Number.isFinite(x)&&Math.abs(x)<=1e9;
const brands=new Set(['AMEX','HIPER','MASTER','MASTERCARD','ELO','VISA','DEFAULT','HIPERCARD']);
const products=new Set(['C6PAY_LINK','C6PAY_CHECKOUT','C6PAY']);
const plans=new Set(['D1','D14','D31','D0','D2','D30']);
const moneyKeys=['total_fee_percentage','total_fee_amount','net_amount','gross_amount','installment_gross_amount','installment_net_amount','total_fee_amount_to_be_charged','total_fee_percentage_to_be_charged'];
function amounts(x){if(!obj(x)||!moneyKeys.slice(0,4).every(k=>num(x[k])))throw Error('schema');return Object.fromEntries(moneyKeys.filter(k=>num(x[k])).map(k=>[k,x[k]]));}
export function describeReadShape(c,body){try{if(!Buffer.isBuffer(body)||body.length>1048576)return {format:'unconfirmed'};const d=JSON.parse(body.toString('utf8'));if(!obj(d))return {format:Array.isArray(d)?'array':'other'};const keys=['receivables','transactions','items','data','content','results','recs','cobsr','loc','pix','entries','lotes','cobs','page','pagination','error','errors','message','status','type','title','detail'];const shape=Object.fromEntries(keys.filter(k=>Object.hasOwn(d,k)).map(k=>[k,Array.isArray(d[k])?'array':d[k]===null?'null':typeof d[k]]));return {format:'object',knownFields:shape,otherFieldCount:Object.keys(d).filter(k=>!keys.includes(k)).length,expectedListPresent:typeof c.key==='string'&&Array.isArray(d[c.key])};}catch{return {format:'unconfirmed'};}}
export function sanitizeRead(c,status,body){
 if(status!==200)return {status:'http_error',httpStatus:status,responseBody:{errorBody:'[REDACTED]',shape:describeReadShape(c,body)}};
 try{
 const d=JSON.parse(body.toString('utf8'));if(!obj(d))throw Error('schema');let output;
 if(c.kind==='fees'){
  const expected=Number(new URL(c.path,approvedAt01.origin).searchParams.get('amount'));
  if(d.amount!==expected||!Array.isArray(d.products)||d.products.length>20)throw Error('schema');
  let count=0;
  output={amount:d.amount,currency:'BRL',products:d.products.map(p=>{
   if(!obj(p)||!Array.isArray(p.brands)||p.brands.length>20)throw Error('schema');
   return {product_type:products.has(p.product_type)?p.product_type:'[REDACTED]',brands:p.brands.map(b=>{
    if(!obj(b)||!Array.isArray(b.operations)||b.operations.length>8)throw Error('schema');
    return {brand_name:brands.has(b.brand_name)?b.brand_name:'[REDACTED]',operations:b.operations.map(o=>{
     if(!obj(o)||!['CREDIT','DEBIT'].includes(o.payment_type)||!Array.isArray(o.fees)||o.fees.length>60)throw Error('schema');
     return {payment_type:o.payment_type,fees:o.fees.map(v=>{if(++count>240||!Number.isInteger(v.installment)||v.installment<1||v.installment>18)throw Error('schema');return {installment:v.installment,receiving_plan:plans.has(v.receiving_plan)?v.receiving_plan:'[REDACTED]',...amounts(v)};})};
    })};
   })};
  }),pix:d.pix===undefined?null:amounts(d.pix)};
  if(!count&&!output.pix)throw Error('schema');
 }else if(c.kind==='balance'){
  if(!num(d.available))throw Error('schema');
  output=Object.fromEntries(['available','locked','future','charges','total_available','total_available_with_exceed_limit'].filter(k=>num(d[k])).map(k=>[k,d[k]]));
  if(d.currency_code==='BRL')output.currency_code='BRL';
  for(const k of ['limit','exceeds_limit'])if(obj(d[k]))output[k]=Object.fromEntries(['total','used','available'].filter(n=>num(d[k][n])).map(n=>[n,d[k][n]]));
 }else{
  if(!Array.isArray(d[c.key]))throw Error('schema');
  output={[c.key]:d[c.key].length? '[REDACTED]':[],returnedCount:d[c.key].length};
  for(const k of ['page','last_page','last-page','items'])if(Number.isSafeInteger(d[k])&&d[k]>=0)output[k]=d[k];
 }
 return {status:'response_validated',httpStatus:status,responseBody:output};
 }catch{return {status:'response_schema_unconfirmed',httpStatus:status,responseBody:{body:'[REDACTED]',shape:describeReadShape(c,body)}};}
}
export async function runReadBatch(env){
 const check=preflight(env);if(!check.ready)return {mode:'sandbox_read_batch',auth:check,items:[]};
 const t=createC6MtlsTransport({enabled:true,environment:'sandbox',origin:approvedAt01.origin,certPem:env.C6_SANDBOX_CERT_PEM,keyPem:env.C6_SANDBOX_KEY_PEM,readBatch:true});
 const items=[];let auth;
 try{
 const a=await t.request({method:'POST',path:approvedAt01.path,headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:env.C6_SANDBOX_CLIENT_ID,client_secret:env.C6_SANDBOX_CLIENT_SECRET,grant_type:'client_credentials'}).toString()});
 auth=sanitizeAt01Response(a.status,a.body);
 if(!auth.bankAuthenticated)return {mode:'sandbox_read_batch',auth,items};
 const token=JSON.parse(a.body.toString('utf8')).access_token;
 for(const c of readCases){
  const base={code:c.code,method:'GET',path:c.path,scope:c.scope,at:new Date().toISOString(),bankAuthenticated:true};
  if(!auth.responseBody.scope.includes(c.scope)){items.push({...base,status:'scope_blocked',networkAttempted:false,httpStatus:null});continue;}
  try{const res=await t.request({method:'GET',path:c.path,headers:{Authorization:'Bearer '+token,'Content-Type':'application/x-www-form-urlencoded'}});
   items.push({...base,networkAttempted:true,...sanitizeRead(c,res.status,res.body)});
   if(res.status===401||res.status===429)break;
  }catch{items.push({...base,networkAttempted:true,status:'transport_error',httpStatus:null});}
 }
 return {mode:'sandbox_read_batch',auth,items};
 }catch{return {mode:'sandbox_read_batch',auth:auth??{bankAuthenticated:false,status:'transport_error'},items};}finally{t.close();}
}
