// Bounded HTTPS-proxy ingress adapter for Orders TEST notifications.
// Routed by src/server.mjs at the dedicated path; unavailable unless TEST-only config is explicitly enabled.
// The API remains loopback-only; public delivery requires a separately reviewed HTTPS reverse proxy.
const path='/webhooks/mercadopago/orders/test';
const defaultMaxBody=65536;
const authenticationRejections=new Set(['signature_invalid','signature_headers_invalid','timestamp_outside_window']);
// Fixed reason codes only. Never expose request identifiers, signatures, headers, body, secret or URLs.
const defaultDiagnostic=reason=>console.warn('PAY_MP_TEST_WEBHOOK_AUTH_REJECT '+reason);
const headerValues=(raw,name)=>{
 if(!Array.isArray(raw)||raw.length>128||raw.length%2!==0)return null;
 const out=[];
 for(let i=0;i<raw.length;i+=2){
  if(typeof raw[i]!=='string'||typeof raw[i+1]!=='string')return null;
  if(raw[i].toLowerCase()===name)out.push(raw[i+1]);
 }
 return out;
};
const single=(raw,name)=>{
 const values=headerValues(raw,name);
 return values&&values.length<=1?{valid:true,value:values[0]}:{valid:false};
};
function respond(res,status,data,headers={},after){
 if(res.headersSent||res.writableEnded)return;
 res.writeHead(status,{
  'Content-Type':'application/json; charset=utf-8',
  'Cache-Control':'no-store',
  'Pragma':'no-cache',
  'X-Content-Type-Options':'nosniff',
  'Referrer-Policy':'no-referrer',
  ...headers
 });
 res.end(JSON.stringify(data),after);
}
function limiter({clock,limit,windowMs}){
 const buckets=new Map();
 return key=>{
  const now=clock();if(!Number.isSafeInteger(now)||now<0)return 1;
  if(!buckets.has(key)&&buckets.size>=4096)buckets.delete(buckets.keys().next().value);
  let b=buckets.get(key);
  if(!b||now<b.start||now-b.start>=windowMs){b={start:now,count:0};buckets.set(key,b);}
  if(b.count>=limit)return Math.max(1,Math.ceil((b.start+windowMs-now)/1000));
  b.count++;return 0;
 };
}
export function createMercadoPagoOrdersTestIngress({
 store,config,clock=Date.now,maxBodyBytes=defaultMaxBody,rateLimit=60,windowMs=60000,onAuthReject=defaultDiagnostic
}={}){
 if(typeof onAuthReject!=='function'||typeof clock!=='function'||!Number.isSafeInteger(maxBodyBytes)||maxBodyBytes<1024||maxBodyBytes>1048576||!Number.isSafeInteger(rateLimit)||rateLimit<1||rateLimit>1000||!Number.isSafeInteger(windowMs)||windowMs<1000||windowMs>3600000)throw new Error('Parâmetros do ingresso inválidos');
 const take=limiter({clock,limit:rateLimit,windowMs});
 const enabled=config?.enabled===true&&config?.environment==='hml'&&config?.confirmTestWebhook===true;
 return async function handleMercadoPagoOrdersTest(req,res){
  const security={'X-Frame-Options':'DENY'};
  if(!enabled||!store||typeof store.quarantineMercadoPagoWebhook!=='function')return respond(res,404,{error:'Not found'},security);
  if(req?.method!=='POST')return respond(res,405,{error:'Method not allowed'},{...security,'Allow':'POST'});
  if(typeof req.url!=='string'||req.url.length>2048||!req.url.startsWith(path+'?')||req.url.includes('#'))return respond(res,404,{error:'Not found'},security);
  const remote=typeof req.socket?.remoteAddress==='string'&&req.socket.remoteAddress.length<=128?req.socket.remoteAddress:'unknown';
  const wait=take(remote);if(wait)return respond(res,429,{error:'Too many requests'},{...security,'Retry-After':String(wait)});
  const ct=single(req.rawHeaders,'content-type');
  const cl=single(req.rawHeaders,'content-length');
  const te=single(req.rawHeaders,'transfer-encoding');
  const ce=single(req.rawHeaders,'content-encoding');
  if(!ct.valid||!ct.value||!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(ct.value))return respond(res,415,{error:'Unsupported media type'},security);
  if(!cl.valid||!te.valid||!ce.valid)return respond(res,400,{error:'Invalid transport headers'},security);
  if(ce.value&&ce.value.toLowerCase()!=='identity')return respond(res,415,{error:'Unsupported content encoding'},security);
  if(cl.value!==undefined&&te.value!==undefined)return respond(res,400,{error:'Ambiguous body framing'},security);
  let declared=null;
  if(cl.value!==undefined){
   if(!/^(?:0|[1-9][0-9]{0,6})$/.test(cl.value))return respond(res,400,{error:'Invalid content length'},security);
   declared=Number(cl.value);
   if(declared>maxBodyBytes)return respond(res,413,{error:'Payload too large'},{...security,'Connection':'close'},()=>req.destroy?.());
  }else if(te.value?.toLowerCase()!=='chunked')return respond(res,411,{error:'Content length required'},security);
  const chunks=[];let size=0;
  try{
   for await(const chunk of req){
    const bytes=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk);
    size+=bytes.length;
    if(size>maxBodyBytes)return respond(res,413,{error:'Payload too large'},{...security,'Connection':'close'},()=>req.destroy?.());
    chunks.push(bytes);
   }
  }catch{return respond(res,400,{error:'Incomplete request body'},security);}
  if(declared!==null&&declared!==size)return respond(res,400,{error:'Content length mismatch'},security);
  let result;
  try{
   result=await store.quarantineMercadoPagoWebhook(config,{
    method:req.method,url:req.url,rawHeaders:req.rawHeaders,body:Buffer.concat(chunks,size)
   });
  }catch{return respond(res,503,{error:'Temporarily unavailable'},security);}
  if(result?.notificationStored===true)return respond(res,200,{received:true},security);
  if(result?.assessment==='configuration_blocked')return respond(res,503,{error:'Temporarily unavailable'},security);
  if(authenticationRejections.has(result?.assessment)){
   try{onAuthReject(result.assessment);}catch{/* Diagnostics cannot change the rejection. */}
   return respond(res,401,{error:'Unauthorized'},security);
  }
  return respond(res,400,{error:'Invalid notification'},security);
 };
}
