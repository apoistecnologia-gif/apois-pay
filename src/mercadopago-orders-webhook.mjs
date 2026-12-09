// Internal HML verifier. No public route, queue, network, settlement or entitlement.
// Source: Mercado Pago Orders notifications + official SDK webhook documentation.
// Only the manifest is signed, not the JSON body. Body metadata is a consistency
// check, never evidence of account ownership, environment or payment.
import {createHmac,createHash,timingSafeEqual} from 'node:crypto';
const path='/webhooks/mercadopago/orders/test';
const maxBodyBytes=65536;
const toleranceMs=300000;
const orderPattern=/^ORD[A-Za-z0-9]{1,77}$/i;
const accountPattern=/^[1-9][0-9]{0,19}$/;
const requestPattern=/^[A-Za-z0-9_.:-]{1,128}$/;
const matches=(v,r)=>typeof v==='string'&&r.test(v);
const account=v=>typeof v==='string'?v:Number.isSafeInteger(v)&&v>0?String(v):null;
const output=(assessment,extra={})=>({mode:'hml_webhook_verification',provider:'mercadopago',assessment,signatureVerified:false,notificationAccepted:false,bodyAuthenticated:false,environmentVerified:false,bankAuthenticated:false,settled:false,accessGranted:false,productionEnabled:false,requiresOrderLookup:false,...extra});
function header(raw,name){
 if(!Array.isArray(raw)||raw.length>128||raw.length%2!==0)return null;
 let value=null;
 for(let i=0;i<raw.length;i+=2){
  if(typeof raw[i]!=='string'||typeof raw[i+1]!=='string')return null;
  if(raw[i].toLowerCase()===name){if(value!==null)return null;value=raw[i+1];}
 }
 return value;
}
function parseSignature(raw){
 if(typeof raw!=='string'||raw.length>256)return null;
 const parts=raw.split(',');if(parts.length!==2)return null;
 const values=Object.create(null);
 for(const part of parts){
  const m=/^\s*(ts|v1)=([A-Za-z0-9]+)\s*$/.exec(part);
  if(!m||Object.hasOwn(values,m[1]))return null;
  values[m[1]]=m[2];
 }
 if(!matches(values.ts,/^(?:[1-9][0-9]{9}|[1-9][0-9]{12})$/)||!matches(values.v1,/^[0-9a-fA-F]{64}$/))return null;
 return values;
}
export function verifyMercadoPagoOrdersWebhook(config,req,nowMs=Date.now()){
 if(!config||config.environment!=='hml'||config.confirmTestWebhook!==true||!matches(config.secret,/^[\x21-\x7e]{32,512}$/)||!matches(config.applicationId,accountPattern)||!matches(config.sellerId,accountPattern))return output('configuration_blocked');
 if(!Number.isSafeInteger(nowMs)||nowMs<0||req?.method!=='POST'||typeof req.url!=='string'||req.url.length>2048||!req.url.startsWith(path+'?')||req.url.includes('#'))return output('request_invalid');
 const query=new URLSearchParams(req.url.slice(path.length+1));
 const ids=query.getAll('data.id'),types=query.getAll('type');
 if(ids.length!==1||types.length!==1||types[0]!=='order'||!matches(ids[0],orderPattern))return output('query_invalid');
 const orderId=ids[0],requestId=header(req.rawHeaders,'x-request-id'),sig=parseSignature(header(req.rawHeaders,'x-signature'));
 if(!sig||!matches(requestId,requestPattern))return output('signature_headers_invalid');
 const timestamp=Number(sig.ts)*(sig.ts.length===10?1000:1);
 if(Math.abs(nowMs-timestamp)>toleranceMs)return output('timestamp_outside_window');
 // The SDK instructions specify raw query/header values. No body fallback,
 // case-folding retry, alternate manifest, or unsigned notification acceptance.
 const manifest='id:'+orderId+';request-id:'+requestId+';ts:'+sig.ts+';';
 const digest=createHmac('sha256',config.secret).update(manifest).digest();
 if(!timingSafeEqual(digest,Buffer.from(sig.v1,'hex')))return output('signature_invalid');
 const signed={signatureVerified:true};
 if(!(Buffer.isBuffer(req.body)||typeof req.body==='string')||Buffer.byteLength(req.body)>maxBodyBytes)return output('body_invalid',signed);
 let body;try{body=JSON.parse(Buffer.isBuffer(req.body)?req.body.toString('utf8'):req.body);}catch{return output('body_invalid',signed);}
 if(!body||typeof body!=='object'||Array.isArray(body)||body.type!=='order'||body.api_version!=='v1'||body.data?.id!==orderId||body.live_mode!==false||account(body.application_id)!==config.applicationId||account(body.user_id)!==config.sellerId||!matches(body.action,/^order\.[a-z_]{1,40}$/))return output('body_scope_mismatch',signed);
 // Same signed delivery always has the same key, even if its unsigned
 // body is altered. Retries with new request IDs are separate delivery
 // signals; the eventual resource worker must deduplicate/coalesce.
 const deliveryKey=createHash('sha256').update(JSON.stringify(['apois-pay','mp-orders-hml-webhook-v1',config.applicationId,config.sellerId,orderId,requestId,sig.ts])).digest('hex');
 return output('signed_signal_only',{...signed,notificationAccepted:true,requiresOrderLookup:true,deliveryKey,lookupOrderId:orderId});
}
