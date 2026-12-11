// HML single-process administrative step-up. No external identity provider.
import {createHmac,createHash,randomBytes,timingSafeEqual} from 'node:crypto';
export function totpAt(secretHex,step){
  const counter=Buffer.alloc(8);counter.writeBigUInt64BE(BigInt(step));
  const mac=createHmac('sha1',Buffer.from(secretHex,'hex')).update(counter).digest();
  const offset=mac.at(-1)&15;
  return String((mac.readUInt32BE(offset)&0x7fffffff)%1000000).padStart(6,'0');
}
const hash=s=>createHash('sha256').update(s).digest('hex');
export function adminSessions(secretHex,{clock=Date.now,ttl=15*60*1000}={}){
  if(typeof secretHex!=='string'||! /^[0-9a-fA-F]{40}$/.test(secretHex))throw new Error('TOTP HML: segredo hexadecimal de 20 bytes obrigatório');
  const sessions=new Map();let lastStep=-1;
  const clean=now=>{for(const [k,expiry] of sessions)if(expiry<=now)sessions.delete(k);};
  return {
    issue(code){
      const now=clock();clean(now);
      if(typeof code!=='string'||! /^\d{6}$/.test(code))return null;
      const current=Math.floor(now/30000);let chosen=-1;
      for(const step of [current-1,current,current+1]){
        if(step<0)continue;
        if(timingSafeEqual(Buffer.from(code),Buffer.from(totpAt(secretHex,step)))&&step>lastStep)chosen=Math.max(chosen,step);
      }
      if(chosen<0)return null;
      lastStep=chosen;
      if(sessions.size>=32)sessions.delete(sessions.keys().next().value);
      const token='session_'+randomBytes(32).toString('hex');
      sessions.set(hash(token),now+ttl);return {token,expiresAt:new Date(now+ttl).toISOString()};
    },
    valid(header){
      const now=clock();clean(now);
      return typeof header==='string'&&/^Bearer session_[a-f0-9]{64}$/.test(header)&&sessions.has(hash(header.slice(7)));
    },
    revoke(header){if(typeof header==='string')sessions.delete(hash(header.slice(7)));}
  };
}
export function fixedWindowLimiter({limit,windowMs,clock=Date.now}){
  if(!Number.isSafeInteger(limit)||limit<1||!Number.isSafeInteger(windowMs)||windowMs<1)throw new Error('Rate limit inválido');
  let start=clock(),used=0;
  return ()=>{
    const now=clock();
    if(now-start>=windowMs||now<start){start=now;used=0;}
    if(used>=limit)return Math.max(1,Math.ceil((start+windowMs-now)/1000));
    used++;return 0;
  };
}
