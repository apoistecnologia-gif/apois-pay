import {getCase} from './catalog.mjs';
import {createC6Auth} from './auth.mjs';
import {createHash} from 'node:crypto';
import {externalC6Ready} from './transport.mjs';
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
const obj=o=>o&&typeof o==='object'&&!Array.isArray(o);
const bad=()=>{throw Error('Entrada de teste C6 inválida');};
const pathValue=v=>{if(typeof v!=='string'||! /^[A-Za-z0-9_@+.-]{1,128}$/.test(v)||v==='.'||v==='..')bad();return encodeURIComponent(v);};
const cardKey=/^(?:card(?:number|holder|data|token)?|creditcard|pan|cvv|cvc|securitycode|track[12]|password|senha|clientsecret|accesstoken|refreshtoken|authorization|privatekey|certificate)$/i;
function noSecrets(o,depth=0){
 if(depth>12)bad();if(Array.isArray(o)){if(o.length>100)bad();o.forEach(v=>noSecrets(v,depth+1));}
 else if(obj(o)){for(const [k,v] of Object.entries(o)){if(cardKey.test(k.replace(/[^a-z0-9]/gi,'')))bad();noSecrets(v,depth+1);}}
 else if(typeof o==='string'&&o.length>8192)bad();
}
export function buildRequest(code,{params={},query={},body}={}){
 const c=getCase(code);if(!c.method||code==='AT_01')throw Error('Caso sem requisição direta');
 if(!obj(params)||!obj(query))bad();
 const names=[...c.path.matchAll(/\{(\w+)\}/g)].map(m=>m[1]);
 if(Object.keys(params).length!==names.length||!names.every(k=>own(params,k)))bad();
 const path=c.path.replace(/\{(\w+)\}/g,(_,k)=>pathValue(params[k]));
 if(Object.keys(query).some(k=>!c.query.includes(k)))bad();
 const required=c.code==='C_07'?['amount']:c.query;
 if(!required.every(k=>own(query,k)))bad();
 for(const v of Object.values(query))if(!['string','number'].includes(typeof v)||String(v).length>128||typeof v==='number'&&!Number.isFinite(v))bad();
 if(code==='C_07'&&!(Number(query.amount)>0&&Number.isFinite(Number(query.amount))))bad();
 if(code==='E_02'){
  const dates=[query.start_date,query.end_date];if(!dates.every(v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v))bad();
  const delta=Date.parse(dates[1])-Date.parse(dates[0]);if(delta<0||delta>30*86400000)bad();
 }
 if(c.method==='GET'&&body!==undefined)bad();
 if(c.fields.length&&(!obj(body)||!c.fields.every(k=>own(body,k))))bad();
 if(code==='C_04'&&body?.service!=='CHECKOUT')bad();
 if(code==='AP_04'&&(!Array.isArray(body)||!body.length||!body.every(x=>obj(x)&&Object.keys(x).length===1&&typeof x.id==='string'&&x.id)))bad();
 if(body!==undefined)noSecrets(body);
 const q=new URLSearchParams(Object.entries(query).map(([k,v])=>[k,String(v)])).toString();
 const encoded=body===undefined?undefined:JSON.stringify(body);
 if(encoded&&Buffer.byteLength(encoded)>16384)bad();
 return {method:c.method,path:path+(q?'?'+q:''),headers:encoded===undefined?{}:{'Content-Type':'application/json'},body:encoded};
}
// Mock-only adapter until official schemas/origin are confirmed; no automatic retries on mutation.
export function createC6Adapter({transport,clientId,clientSecret,allowedModules=[],clock}){
 if(transport?.mode!=='mock'||externalC6Ready())throw Error('Somente transporte mock nesta versão');
 const allowed=new Set(allowedModules);
 const auth=createC6Auth({transport,clientId,clientSecret,clock});
 return Object.freeze({
  mode:'simulated',
  async execute(code,input={}){
   const c=getCase(code);if(!allowed.has(c.module))throw Error('Módulo C6 não autorizado');
   if(code==='AT_01')return {status:200,body:await auth.status(),mode:'simulated'};
   if(!c.method||!c.scope||code==='BP_06')throw Error('Contrato ou escopo C6 pendente');
   const req=buildRequest(code,input);
   let bearer=await auth.authorization(c.scope);
   const send=()=>transport.request({...req,headers:{...req.headers,Authorization:bearer}});
   let res=await send();
   if(res.status===401){auth.invalidate(bearer);if(c.method==='GET'){bearer=await auth.authorization(c.scope);res=await send();}}
   if(res.status===403)auth.invalidate(bearer);
   return {...res,mode:'simulated'};
  }
 });
}
// Local stable TXID: never use it as proof of provider idempotency or settlement.
export function deriveC6Txid(reference){
 if(typeof reference!=='string'||!/^hml-[A-Za-z0-9_.:-]{1,100}$/.test(reference))bad();
 return createHash('sha256').update('c6:'+reference).digest('hex').slice(0,32);
}
