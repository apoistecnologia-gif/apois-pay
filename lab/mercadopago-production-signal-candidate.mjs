// PAY187: candidate pure verifier for ONE pre-bound production order.
// Not mounted in server.mjs. No listener, provider request, secret loader,
// persistence, credit authority or operational access. Never reuse TEST route.
import {createHmac,createHash,timingSafeEqual} from 'node:crypto';
export const candidateProductionOrdersPath='/webhooks/mercadopago/orders/production';
const flags=Object.freeze({mode:'production_signal_candidate',productionEnabled:false,networkAllowed:false,bankAuthenticated:false,environmentVerified:false,bodyAuthenticated:false,settled:false,accessGranted:false,renewalApplied:false,lookupAuthorized:false});
const result=(assessment,more={})=>Object.freeze({...flags,assessment,signatureVerified:false,signalAccepted:false,...more});
const account=/^[1-9][0-9]{0,19}$/;
const order=/^ORD(?!TST)[A-Z0-9]{1,77}$/;
const reqId=/^[A-Za-z0-9_.:-]{1,128}$/;
const match=(x,p)=>typeof x==='string'&&p.test(x);
const accountText=x=>typeof x==='string'?x:Number.isSafeInteger(x)&&x>0?String(x):null;
function single(raw,name){
 if(!Array.isArray(raw)||raw.length%2||raw.length>128)return null;
 let v=null;
 for(let i=0;i<raw.length;i+=2){
  if(typeof raw[i]!=='string'||typeof raw[i+1]!=='string')return null;
  if(raw[i].toLowerCase()===name){if(v!==null)return null;v=raw[i+1];}
 }
 return v;
}
function signature(v){
 if(typeof v!=='string'||v.length>256)return null;
 const a=Object.create(null),parts=v.split(',');
 if(parts.length!==2)return null;
 for(const p of parts){
  const m=/^\s*(ts|v1)=([A-Za-z0-9]+)\s*$/.exec(p);
  if(!m||Object.hasOwn(a,m[1]))return null;a[m[1]]=m[2];
 }
 return match(a.ts,/^(?:[1-9][0-9]{9}|[1-9][0-9]{12})$/)&&match(a.v1,/^[0-9a-fA-F]{64}$/)?a:null;
}
export function inspectBoundProductionSignalCandidate(config,req,now){
 // Config is an explicit injected candidate scope, never a proof of permission.
 if(!config||config.mode!=='offline_candidate'||!match(config.secret,/^[\x21-\x7e]{32,512}$/)||!match(config.applicationId,account)||!match(config.sellerId,account)||!match(config.orderId,order))return result('scope_blocked');
 if(!Number.isSafeInteger(now)||now<0||req?.method!=='POST'||typeof req.url!=='string'||req.url.length>2048||!req.url.startsWith(candidateProductionOrdersPath+'?')||req.url.includes('#'))return result('request_invalid');
 const q=new URLSearchParams(req.url.slice(candidateProductionOrdersPath.length+1));
 const ids=q.getAll('data.id'),types=q.getAll('type');
 if(ids.length!==1||types.length!==1||types[0]!=='order'||ids[0]!==config.orderId||[...q.keys()].some(k=>k!=='data.id'&&k!=='type'))return result('query_scope_mismatch');
 const id=ids[0],rid=single(req.rawHeaders,'x-request-id'),sig=signature(single(req.rawHeaders,'x-signature'));
 if(!match(rid,reqId)||!sig)return result('signature_headers_invalid');
 const ts=Number(sig.ts)*(sig.ts.length===10?1000:1);
 if(Math.abs(now-ts)>300000)return result('timestamp_outside_window');
 const mac=createHmac('sha256',config.secret).update('id:'+id+';request-id:'+rid+';ts:'+sig.ts+';').digest();
 if(!timingSafeEqual(mac,Buffer.from(sig.v1,'hex')))return result('signature_invalid');
 const signed={signatureVerified:true};
 if(!(Buffer.isBuffer(req.body)||typeof req.body==='string')||Buffer.byteLength(req.body)>65536)return result('body_invalid',signed);
 let body;try{body=JSON.parse(req.body.toString());}catch{return result('body_invalid',signed);}
 // The body is NOT signed. live_mode, status and account fields cannot prove
 // origin/environment or actual credit. They are consistency checks only.
 if(!body||typeof body!=='object'||Array.isArray(body)||body.type!=='order'||body.api_version!=='v1'||body.data?.id!==id||body.live_mode!==true||accountText(body.application_id)!==config.applicationId||accountText(body.user_id)!==config.sellerId||!match(body.action,/^order\.[a-z_]{1,40}$/))return result('body_scope_mismatch',signed);
 const deliveryKey=createHash('sha256').update(JSON.stringify(['apois-pay','mp-orders-production-signal-candidate-v1',config.applicationId,config.sellerId,id,rid,sig.ts])).digest('hex');
 return result('signed_bound_signal_only',{...signed,signalAccepted:true,deliveryKey});
}
