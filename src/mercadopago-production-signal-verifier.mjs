// Production Orders webhook verifier. A valid signature authenticates only the
// notification manifest, never the unsigned JSON body or financial settlement.
import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
const path='/webhooks/mercadopago/orders/production';
const accountPattern=/^[1-9][0-9]{0,19}$/;
const orderPattern=/^ORD(?!TST)[A-Za-z0-9_-]{1,77}$/i;
const requestPattern=/^[A-Za-z0-9_.:-]{1,128}$/;
const matches=(v,r)=>typeof v==='string'&&r.test(v);
const account=v=>typeof v==='string'?v:Number.isSafeInteger(v)&&v>0?String(v):null;
const base=()=>({mode:'production_signal_only',provider:'mercadopago',assessment:'blocked',signatureVerified:false,signalAccepted:false,bodyAuthenticated:false,environmentVerified:false,bankAuthenticated:false,settled:false,accessGranted:false,renewalApplied:false,productionEnabled:false});
const result=(assessment,more={})=>({...base(),assessment,...more});
function singleHeader(raw,name){
 if(!Array.isArray(raw)||raw.length>128||raw.length%2!==0)return null;
 let found=false,value=null;
 for(let i=0;i<raw.length;i+=2){
  if(typeof raw[i]!=='string'||typeof raw[i+1]!=='string')return null;
  if(raw[i].toLowerCase()===name){if(found)return null;found=true;value=raw[i+1];}
 }
 return found?value:null;
}
function signature(value){
 if(typeof value!=='string'||value.length>256)return null;
 const fields=Object.create(null),parts=value.split(',');
 if(parts.length!==2)return null;
 for(const part of parts){
  const m=/^\s*(ts|v1)=([A-Za-z0-9]+)\s*$/.exec(part);
  if(!m||Object.hasOwn(fields,m[1]))return null;
  fields[m[1]]=m[2];
 }
 if(!matches(fields.ts,/^(?:[1-9][0-9]{9}|[1-9][0-9]{12})$/)||!matches(fields.v1,/^[0-9a-fA-F]{64}$/))return null;
 return fields;
}
const sha=value=>createHash('sha256').update(value).digest('hex');
export const productionOrdersWebhookPath=path;
export function verifyProductionOrdersSignal(config,req,nowMs=Date.now()){
 if(!config||config.environment!=='production'||config.enabled!==true||config.confirmProductionWebhook!==true||
  !matches(config.secret,/^[\x21-\x7e]{32,512}$/)||!matches(config.applicationId,accountPattern)||!matches(config.sellerId,accountPattern)||!matches(config.orderId,orderPattern))
  return result('configuration_blocked');
 if(!Number.isSafeInteger(nowMs)||nowMs<0||req?.method!=='POST'||typeof req.url!=='string'||req.url.length>2048||
  !req.url.startsWith(path+'?')||req.url.includes('#'))return result('request_invalid');
 const params=[...new URLSearchParams(req.url.slice(path.length+1))];
 if(params.length!==2||new Set(params.map(x=>x[0])).size!==2||!params.some(x=>x[0]==='data.id')||!params.some(x=>x[0]==='type'))return result('query_invalid');
 const orderId=params.find(x=>x[0]==='data.id')?.[1],type=params.find(x=>x[0]==='type')?.[1];
 if(type!=='order'||!matches(orderId,orderPattern)||orderId!==config.orderId)return result('query_invalid');
 const requestId=singleHeader(req.rawHeaders,'x-request-id'),sig=signature(singleHeader(req.rawHeaders,'x-signature'));
 if(!matches(requestId,requestPattern)||!sig)return result('signature_headers_invalid');
 const timestamp=Number(sig.ts)*(sig.ts.length===10?1000:1);
 if(Math.abs(nowMs-timestamp)>300000)return result('timestamp_outside_window');
 const manifest='id:'+orderId+';request-id:'+requestId+';ts:'+sig.ts+';';
 const expected=createHmac('sha256',config.secret).update(manifest).digest();
 if(!timingSafeEqual(expected,Buffer.from(sig.v1,'hex')))return result('signature_invalid');
 const signed={signatureVerified:true};
 if(!(Buffer.isBuffer(req.body)||typeof req.body==='string'))return result('body_invalid',signed);
 const raw=Buffer.isBuffer(req.body)?req.body:Buffer.from(req.body);
 if(raw.length>65536)return result('body_invalid',signed);
 let body;
 try{body=new TextDecoder('utf-8',{fatal:true}).decode(raw);body=JSON.parse(body);}catch{return result('body_invalid',signed);}
 if(!body||typeof body!=='object'||Array.isArray(body)||body.type!=='order'||body.api_version!=='v1'||
  body.data?.id!==orderId||body.live_mode!==true||account(body.application_id)!==config.applicationId||
  account(body.user_id)!==config.sellerId||!matches(body.action,/^order\.[a-z_]{1,40}$/))
  return result('body_scope_mismatch',signed);
 // The manifest binds data.id, request-id and timestamp. Amount/status in body
 // are unsigned hints and deliberately excluded from this persistence contract.
 const resourceKey=sha(JSON.stringify(['apois-pay','mp-orders-production-resource-v1',config.applicationId,config.sellerId,orderId]));
 const deliveryKey=sha(JSON.stringify(['apois-pay','mp-orders-production-delivery-v1',config.applicationId,config.sellerId,orderId,requestId,sig.ts]));
 return result('signed_signal_only',{...signed,signalAccepted:true,resourceKey,deliveryKey,orderId});
}
