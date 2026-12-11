// Private Unix-socket ingress for production Orders notification signals.
// A 200 means only that a signed signal was durably quarantined.
import {verifyProductionOrdersSignal} from './mercadopago-production-signal-verifier.mjs';
const maxBody=65536;
const authFailures=new Set(['signature_invalid','signature_headers_invalid','timestamp_outside_window']);
function response(res,status,data,headers={}){
 if(res.headersSent||res.writableEnded)return;
 res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Pragma':'no-cache','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY',...headers});
 res.end(JSON.stringify(data));
}
function single(raw,name){
 if(!Array.isArray(raw)||raw.length>128||raw.length%2!==0)return {ok:false};
 let found=false,value;
 for(let i=0;i<raw.length;i+=2){
  if(typeof raw[i]!=='string'||typeof raw[i+1]!=='string')return {ok:false};
  if(raw[i].toLowerCase()===name){if(found)return {ok:false};found=true;value=raw[i+1];}
 }
 return {ok:true,value};
}
export function createProductionSignalIngress({store,config,clock=Date.now,rateLimit=60,windowMs=60000,onAuthReject=()=>{}}={}){
 if(typeof clock!=='function'||typeof onAuthReject!=='function'||!Number.isSafeInteger(rateLimit)||rateLimit<1||rateLimit>1000||!Number.isSafeInteger(windowMs)||windowMs<1000||windowMs>3600000)throw Error('Parâmetros de ingresso inválidos');
 let bucketStart=0,bucketCount=0;
 return async function handle(req,res){
  if(config?.enabled!==true||!store||typeof store.recordSignal!=='function')return response(res,404,{error:'Not found'});
  if(req?.method!=='POST')return response(res,405,{error:'Method not allowed'},{Allow:'POST'});
  const prefix='/webhooks/mercadopago/orders/production';
  if(typeof req.url!=='string'||req.url.length>2048||!req.url.startsWith(prefix+'?')||req.url.includes('#'))return response(res,404,{error:'Not found'});
  const now=clock();if(!Number.isSafeInteger(now)||now<0)return response(res,503,{error:'Temporarily unavailable'});
  if(now<bucketStart||now-bucketStart>=windowMs){bucketStart=now;bucketCount=0;}
  if(bucketCount>=rateLimit)return response(res,429,{error:'Too many requests'},{'Retry-After':String(Math.max(1,Math.ceil((bucketStart+windowMs-now)/1000)))});
  bucketCount++;
  const ct=single(req.rawHeaders,'content-type'),cl=single(req.rawHeaders,'content-length'),te=single(req.rawHeaders,'transfer-encoding'),ce=single(req.rawHeaders,'content-encoding');
  if(!ct.ok||!ct.value||!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(ct.value))return response(res,415,{error:'Unsupported media type'});
  if(!cl.ok||!te.ok||!ce.ok)return response(res,400,{error:'Invalid transport headers'});
  if(ce.value&&ce.value.toLowerCase()!=='identity')return response(res,415,{error:'Unsupported content encoding'});
  if(cl.value!==undefined&&te.value!==undefined)return response(res,400,{error:'Ambiguous body framing'});
  let declared=null;
  if(cl.value!==undefined){
   if(!/^(?:0|[1-9][0-9]{0,6})$/.test(cl.value))return response(res,400,{error:'Invalid content length'});
   declared=Number(cl.value);if(declared>maxBody)return response(res,413,{error:'Payload too large'},{Connection:'close'});
  }else if(te.value?.toLowerCase()!=='chunked')return response(res,411,{error:'Content length required'});
  const chunks=[];let size=0;
  try{
   for await(const chunk of req){
    const bytes=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk);size+=bytes.length;
    if(size>maxBody){response(res,413,{error:'Payload too large'},{Connection:'close'});req.destroy?.();return;}
    chunks.push(bytes);
   }
  }catch{return response(res,400,{error:'Incomplete request body'});}
  if(declared!==null&&declared!==size)return response(res,400,{error:'Content length mismatch'});
  const verified=verifyProductionOrdersSignal(config,{method:req.method,url:req.url,rawHeaders:req.rawHeaders,body:Buffer.concat(chunks,size)},now);
  if(!verified.signalAccepted){
   if(authFailures.has(verified.assessment)){try{onAuthReject(verified.assessment);}catch{}return response(res,401,{error:'Unauthorized'});}
   if(verified.assessment==='configuration_blocked')return response(res,503,{error:'Temporarily unavailable'});
   return response(res,400,{error:'Invalid notification'});
  }
  let stored;
  try{stored=store.recordSignal(verified,now);}catch{return response(res,503,{error:'Temporarily unavailable'});}
  if(stored?.notificationStored===true)return response(res,200,{received:true});
  return response(res,503,{error:'Temporarily unavailable'});
 };
}
