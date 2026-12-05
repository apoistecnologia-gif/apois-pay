// Individual local HML operators. Configuration is injected through the environment, never persisted.
import {createHash,randomBytes,timingSafeEqual} from 'node:crypto';
import {totpAt,fixedWindowLimiter} from './admin-security.mjs';
import {secret,exact} from './security.mjs';
const hash=v=>createHash('sha256').update(v).digest();
const hashHex=v=>hash(v).toString('hex');
export function operatorSessions(config,{reservedSecrets=[],consumeStep,clock=Date.now,ttl=15*60*1000,loginLimit=5}={}){
  if(!Array.isArray(config)||config.length<1||config.length>32||typeof consumeStep!=='function')throw new Error('Configuração de operadores inválida');
  const ids=new Set(),keys=new Set(reservedSecrets.filter(Boolean)),otpKeys=new Set();
  const users=config.map(u=>{
    exact(u,['id','role','token','totpHex']);
    if(typeof u.id!=='string'||!/^hml-op-[A-Za-z0-9_-]{1,64}$/.test(u.id)||ids.has(u.id)||!['admin','auditor'].includes(u.role))throw new Error('Operador HML inválido');
    const token=secret(u.token);
    if(keys.has(token)||/^session_/.test(token)||typeof u.totpHex!=='string'||! /^[a-fA-F0-9]{40}$/.test(u.totpHex)||otpKeys.has(u.totpHex.toLowerCase()))throw new Error('Segredos de operadores devem ser exclusivos');
    ids.add(u.id);keys.add(token);otpKeys.add(u.totpHex.toLowerCase());
    return {id:u.id,role:u.role,tokenHash:hash('Bearer '+token),totpHex:u.totpHex,allow:fixedWindowLimiter({limit:loginLimit,windowMs:60000,clock})};
  });
  if(!users.some(u=>u.role==='admin'))throw new Error('Administrador individual obrigatório');
  const sessions=new Map();
  function clean(now){for(const [k,s] of sessions)if(s.expiry<=now)sessions.delete(k);}
  function authenticate(header){
    const candidate=hash(String(header??''));let found=null;
    for(const u of users)if(timingSafeEqual(u.tokenHash,candidate))found=u;
    return found;
  }
  function valid(header){
    clean(clock());if(typeof header!=='string'||!/^Bearer session_[a-f0-9]{64}$/.test(header))return null;
    const s=sessions.get(hashHex(header.slice(7)));return s?{id:s.id,role:s.role}:null;
  }
  return {
    async issue(header,code){
      const u=authenticate(header);if(!u)return {denied:true};
      const retry=u.allow();if(retry)return {retry};
      if(typeof code!=='string'||!/^\d{6}$/.test(code))return {denied:true};
      const now=clock(),current=Math.floor(now/30000);let chosen=-1;
      for(const step of [current-1,current,current+1])if(step>=0&&timingSafeEqual(Buffer.from(code),Buffer.from(totpAt(u.totpHex,step))))chosen=Math.max(chosen,step);
      if(chosen<0||!await consumeStep(u.id,chosen))return {denied:true};
      clean(now);for(const [k,s] of sessions)if(s.id===u.id)sessions.delete(k);
      if(sessions.size>=32)sessions.delete(sessions.keys().next().value);
      const token='session_'+randomBytes(32).toString('hex'),expiry=now+ttl;
      sessions.set(hashHex(token),{id:u.id,role:u.role,expiry});
      return {token,expiresAt:new Date(expiry).toISOString(),operator:{id:u.id,role:u.role}};
    },
    valid,
    revoke(header){const u=valid(header);if(u)sessions.delete(hashHex(header.slice(7)));return u;}
  };
}
