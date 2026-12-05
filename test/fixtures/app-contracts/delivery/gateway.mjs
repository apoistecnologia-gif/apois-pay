// Isolated Node HML server; never deploy as an active Edge Function.
import {createServer} from 'node:http';
import {once} from 'node:events';
import {createHash,timingSafeEqual} from 'node:crypto';
import {createBackend} from './index.mjs';
import {hmlId} from './backend.mjs';
import {createHmlJwtVerifier} from './jwt-hml.mjs';
const digest=x=>createHash('sha256').update(x).digest();
export async function startHmlGateway({mode,payToken,payPort,actors,jwt,loadOrder}){
 if(mode!=='simulation_only'||(jwt!==undefined?actors!==undefined||jwt?.audience!=='apois-hml-delivery':!Array.isArray(actors)||actors.length<1||actors.length>32))throw Error('Gateway HML desabilitado');
 const seen=new Set(),identities=new Set();
 const users=(actors??[]).map(a=>{
  hmlId(a.id);
  if(typeof a.token!=='string'||a.token.length<32||a.token.length>256||a.token.trim()!==a.token||a.token===payToken||seen.has(a.token)||identities.has(a.id))throw Error('Credenciais fictícias distintas obrigatórias');
  seen.add(a.token);identities.add(a.id);return {id:a.id,hash:digest('Bearer '+a.token)};
 });
 const verifyJwt=jwt===undefined?null:createHmlJwtVerifier(jwt);
 const submit=createBackend({mode,token:payToken,port:payPort,loadOrder});
 const send=(res,status,data)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(data));};
 let inFlight=0;
 const server=createServer(async(req,res)=>{
  if(!/^127\.0\.0\.1:\d{1,5}$/.test(req.headers.host??'')||req.headers.origin||req.headers['transfer-encoding']||Number(req.headers['content-length']??0)!==0){req.resume();return send(res,400,{error:'Requisição HML inválida'});}
  const match=/^\/hml\/pay\/(hml-[A-Za-z0-9][A-Za-z0-9_.:-]{0,100})$/.exec(req.url??'');
  if(!match||!['GET','POST'].includes(req.method))return send(res,404,{error:'Rota HML inexistente'});
  const candidate=digest(String(req.headers.authorization??''));let actor=verifyJwt?verifyJwt(req.headers.authorization):null;
  for(const user of users)if(timingSafeEqual(candidate,user.hash))actor=user.id;
  if(!actor)return send(res,401,{error:'Não autorizado'});
  if(inFlight>=8)return send(res,429,{error:'Limite de concorrência HML'});
  inFlight++;
  try{
   const input={actorId:actor,orderId:match[1]};
   const result=req.method==='GET'?await submit.inspect(input):await submit(input);
   return send(res,200,result);
  }catch(e){
   // Do not disclose source records, secrets, or upstream error bodies.
   const status=e?.status===409?409:e?.status===429?503:e?.status===404||/não autorizad|não elegível/i.test(e?.message??'')?404:503;
   return send(res,status,{error:status===404?'Recurso HML indisponível':'Não foi possível concluir a operação HML'});
  }finally{inFlight--;}
 });
 server.requestTimeout=10000;server.headersTimeout=5000;
 server.listen(0,'127.0.0.1');await once(server,'listening');
 return {port:server.address().port,close:()=>new Promise((resolve,reject)=>server.close(e=>e?reject(e):resolve()))};
}
