import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
import {fail} from './split.mjs';
const digest=s=>createHash('sha256').update(s).digest();
export function secret(value){
  if(typeof value!=='string'||value.length<32||value.trim()!==value)throw new Error('Segredo aleatório de pelo menos 32 caracteres obrigatório');
  return value;
}
export function authenticate(tokens){
  const entries=Object.entries(tokens??{});
  if(!entries.length||entries.some(([role])=>!['admin','rides','deliveries','billing','auditor'].includes(role)))throw new Error('Perfis inválidos');
  const values=entries.map(([role,key])=>[role,secret(key)]);
  if(new Set(values.map(([,k])=>k)).size!==values.length)throw new Error('Segredos devem ser distintos');
  const hashes=values.map(([role,key])=>[role,digest('Bearer '+key)]);
  return header=>{
    const candidate=digest(String(header??''));
    let role=null;for(const [r,h] of hashes)if(timingSafeEqual(h,candidate))role=r;
    return role;
  };
}
export const mayKind=(role,kind)=>role==='admin'||role==='auditor'||({rides:'ride',deliveries:'delivery',billing:'subscription'})[role]===kind;
export const mayWrite=role=>['admin','rides','deliveries','billing'].includes(role);
export function signature(key,timestamp,raw){
  return createHmac('sha256',secret(key)).update(timestamp+'.').update(raw).digest('hex');
}
export function verifySignature({key,timestamp,raw,sig,now=Date.now()}){
  if(typeof timestamp!=='string'||!/^\d{10}$/.test(timestamp)||Math.abs(Math.floor(now/1000)-Number(timestamp))>300||typeof sig!=='string'||! /^[a-f0-9]{64}$/.test(sig))return false;
  return timingSafeEqual(Buffer.from(sig,'hex'),Buffer.from(signature(key,timestamp,raw),'hex'));
}
export function exact(input,keys){
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!keys.includes(k)))fail('Campos não permitidos');
}
export function operationInput(input,withReference=true){
  exact(input,['kind','totalCents','feeCents','feePayerId','recipients',...(withReference?['reference']:[])]);
  if(Array.isArray(input.recipients))for(const r of input.recipients)exact(r,['id','role','grossCents']);
  return input;
}
