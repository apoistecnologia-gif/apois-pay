import {createC6MtlsTransport,validateC6Pem} from './transport.mjs';
import {approvedAt01} from './sandbox-policy.mjs';
import {catalog,documentSha256} from './catalog.mjs';
const names=['C6_SANDBOX_CLIENT_ID','C6_SANDBOX_CLIENT_SECRET','C6_SANDBOX_CERT_PEM','C6_SANDBOX_KEY_PEM'];
const knownScopes=new Set([...catalog.map(c=>c.scope).filter(Boolean),'cobr.read','cobr.write','recpayload.read','recpayload.write','v2.bankslip.pix.write','bankslip.read','bankslip.write','webhook.read','webhook.write']);
const has=(env,n)=>typeof env[n]==='string'&&env[n].trim().length>0;
export function preflight(env){
 const missing=names.filter(n=>!has(env,n));
 let certificatePair='not_checked';
 if(has(env,names[2])&&has(env,names[3])){try{validateC6Pem(env[names[2]],env[names[3]]);certificatePair='valid_pair';}catch{certificatePair='invalid_pair';}}
 const oauthConfigured=names.slice(0,2).every(n=>has(env,n)&&env[n].length<=1024&&env[n].trim()===env[n]&&!/[\r\n]/.test(env[n]));
 return {mode:'sandbox_preflight',case:'AT_01',networkAttempted:false,bankAuthenticated:false,missing,oauthConfigured,certificatePair,endpointApproved:approvedAt01!==null,ready:missing.length===0&&oauthConfigured&&certificatePair==='valid_pair'&&approvedAt01!==null};
}
export function sanitizeAt01Response(httpStatus,body){
 if(!Number.isInteger(httpStatus)||httpStatus<100||httpStatus>599)throw Error('HTTP inválido');
 let d;try{d=JSON.parse(body.toString('utf8'));}catch{d=null;}
 const validObject=d&&typeof d==='object'&&!Array.isArray(d);
 const token=validObject&&typeof d.access_token==='string'&&/^[\x21-\x7e]{1,8192}$/.test(d.access_token);
 const expiry=validObject&&Number.isSafeInteger(d.expires_in)&&d.expires_in>0&&d.expires_in<=86400;
 const bearer=validObject&&typeof d.token_type==='string'&&d.token_type.toLowerCase()==='bearer';
 const raw=validObject?(d.scope??d.scopes):null;
 const list=typeof raw==='string'?raw.trim().split(/\s+/).filter(Boolean):Array.isArray(raw)?raw:null;
 const scopeValid=!!(list&&list.length<=256&&list.every(s=>typeof s==='string'&&/^[A-Za-z0-9_.:-]{1,100}$/.test(s))&&!(d.scope!==undefined&&d.scopes!==undefined));
 const scopes=scopeValid?[...new Set(list)].filter(s=>knownScopes.has(s)).sort():[];
 const unknownScopeCount=scopeValid?[...new Set(list)].filter(s=>!knownScopes.has(s)).length:null;
 const authenticated=!!(httpStatus===200&&token&&expiry&&bearer&&scopeValid);
 // Only fixed property names and documented scope literals can leave process; arbitrary error bodies omitted.
 return {httpStatus,bankAuthenticated:authenticated,status:authenticated?'response_validated':'response_not_validated',responseBody:{access_token:token?'[REDACTED]':null,expires_in:expiry?d.expires_in:null,token_type:bearer?'Bearer':null,scope:scopes,unknownScopeCount,otherFields:'[REDACTED]'},expectedExpiryMatches:!!(expiry&&[300,600].includes(d.expires_in)),expiryExampleSeconds:600};
}
export async function runAt01(env){
 const check=preflight(env);
 if(!check.ready)return {...check,status:'blocked'};
 // Transport is independently restricted to the reviewed sandbox origin and POST AT_01.
 const t=createC6MtlsTransport({enabled:true,environment:'sandbox',origin:approvedAt01.origin,certPem:env[names[2]],keyPem:env[names[3]]});
 const meta={mode:'sandbox_authenticated_attempt',case:'AT_01',documentSha256,authContractVersion:approvedAt01.contractVersion,authContractSha256:approvedAt01.contractSha256,networkAttempted:true,at:new Date().toISOString()};
 try{
  const res=await t.request({method:'POST',path:approvedAt01.path,headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:env[names[0]],client_secret:env[names[1]],grant_type:'client_credentials'}).toString()});
  return {...meta,...sanitizeAt01Response(res.status,res.body)};
 }catch{return {...meta,bankAuthenticated:false,status:'transport_error',httpStatus:null,responseBody:null};}finally{t.close();}
}
