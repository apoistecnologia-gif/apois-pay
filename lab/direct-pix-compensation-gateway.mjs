// Laboratory loopback only. Signed synthetic identities, no real sessions, banks or app deployment.
import {createServer} from 'node:http';
import {createPublicKey,verify} from 'node:crypto';
const id=v=>typeof v==='string'&&/^hml-[A-Za-z0-9_-]{1,80}$/.test(v);
const check=(v,m)=>{if(!v)throw Error(m);};
function decode(s){check(/^[A-Za-z0-9_-]+$/.test(s),'JWT');const b=Buffer.from(s,'base64url');check(b.toString('base64url')===s,'JWT');const v=JSON.parse(b.toString('utf8'));check(v&&typeof v==='object'&&!Array.isArray(v),'JWT');return v;}
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
export function makeCompensationGateway({mode,store,publicKey,actors,loadDecision,clock=Date.now}={}){
 check(mode==='simulation_only'&&store&&typeof clock==='function'&&typeof loadDecision==='function','Somente HML');
 const key=createPublicKey(publicKey);check(key.asymmetricKeyType==='rsa'&&key.asymmetricKeyDetails.modulusLength>=2048,'Chave HML inválida');
 const map=new Map(Object.entries(actors??{}));for(const [sub,role] of map)check(id(sub)&&['passenger','driver','reviewer'].includes(role)&&(role==='reviewer'?sub==='hml-reviewer':sub!=='hml-reviewer'&&sub!=='hml-system'),'Ator HML inválido');
 function auth(h){
  try{
   if(typeof h!=='string'||h.length>4096||!h.startsWith('Bearer '))return null;
   const parts=h.slice(7).split('.');if(parts.length!==3)return null;
   const [a,b,c]=parts,head=decode(a),claims=decode(b),sig=Buffer.from(c,'base64url');
   if(!exact(head,['alg','typ'])||head.alg!=='RS256'||head.typ!=='JWT'||sig.toString('base64url')!==c||!verify('RSA-SHA256',Buffer.from(a+'.'+b),key,sig))return null;
   const now=clock(),secs=Math.floor(now/1000),role=map.get(claims.sub);
   if(!role||claims.iss!=='urn:apois:hml:compensation'||claims.aud!=='apois-hml-compensation'||claims.mode!==mode||claims.role!=='authenticated'||!Number.isSafeInteger(claims.iat)||!Number.isSafeInteger(claims.exp)||claims.iat>secs||claims.exp<=secs||claims.exp-claims.iat>300||claims.exp<=claims.iat||claims.nbf!==undefined&&(!Number.isSafeInteger(claims.nbf)||claims.nbf>secs))return null;
   return {mode,actorId:claims.sub,role,now};
  }catch{return null;}
 }
 const send=(res,status,data)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(data));};
 async function body(req){check(req.headers['content-type']==='application/json'&&req.headers['content-encoding']===undefined,'Formato');let n=0;const chunks=[];for await(const chunk of req){n+=chunk.length;if(n>2048)throw Error('Limite');chunks.push(chunk);}return JSON.parse(Buffer.concat(chunks).toString('utf8'));}
 const server=createServer({requestTimeout:5000,headersTimeout:5000,maxHeaderSize:8192},async(req,res)=>{
  try{
   if(req.socket.remoteAddress!=='127.0.0.1')return send(res,403,{error:'local_only'});
   const ctx=auth(req.headers.authorization);if(!ctx)return send(res,401,{error:'unauthorized'});
   const path=req.url??'',m=/^\/hml\/compensations\/(hml-[A-Za-z0-9_-]{1,80})(?:\/(pix|events))?$/.exec(path);
   if(req.method==='GET'){
    if(req.headers['transfer-encoding']||Number(req.headers['content-length']??0)!==0)return send(res,400,{error:'invalid_request'});
    if(path==='/hml/admission'&&ctx.role==='passenger')return send(res,200,await store.admission(ctx.actorId,ctx));
    if(path==='/hml/reviews'&&ctx.role==='reviewer')return send(res,200,await store.reviewQueue(ctx));
    if(m&&!m[2])return send(res,200,await store.read(m[1],ctx));
    if(m&&m[2]==='pix'&&ctx.role==='passenger')return send(res,200,await store.payment(m[1],ctx));
   }
   if(req.method==='POST'&&m?.[2]==='events'){
    const e=await body(req);if(!id(e?.eventId))return send(res,400,{error:'invalid_event'});
    const payment=['REPORT_PAYMENT','ACK_PAYMENT'].includes(e.type),review=['REVIEW_WAIVE','REVIEW_SETTLED','REVIEW_UPHOLD'].includes(e.type);
    if(payment){check(exact(e,['eventId','type','amountCents'])&&Number.isSafeInteger(e.amountCents)&&e.amountCents>0&&(e.type==='REPORT_PAYMENT'?ctx.role==='passenger':ctx.role==='driver'),'Evento inválido');}
    else if(e.type==='DISPUTE'){check(ctx.role==='passenger'&&exact(e,['eventId','type']),'Evento inválido');}
    else if(review){
     check(ctx.role==='reviewer'&&exact(e,['eventId','type','decisionId'])&&id(e.decisionId),'Evento inválido');
     const d=await loadDecision({rideId:m[1],decisionId:e.decisionId,actorId:ctx.actorId});
     check(d?.rideId===m[1]&&d.decisionId===e.decisionId&&d.actorId===ctx.actorId&&d.type===e.type&&d.evidenceReviewed===true,'Decisão não autorizada');
     ctx.evidenceReviewed=true;ctx.paymentUncertain=d.paymentUncertain;
    }else return send(res,400,{error:'invalid_event'});
    return send(res,200,await store.event(m[1],e,ctx));
   }
   return send(res,404,{error:'not_found'});
  }catch{if(!res.headersSent&&!res.destroyed)send(res,409,{error:'request_denied'});}
 });
 // Caller cannot select host/port or expose via returned server object.
 return Object.freeze({async start(){check(!server.listening,'Já iniciado');await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',()=>{server.off('error',reject);resolve();});});return 'http://127.0.0.1:'+server.address().port;},async close(){if(server.listening)await new Promise((resolve,reject)=>server.close(e=>e?reject(e):resolve()));}});
}
