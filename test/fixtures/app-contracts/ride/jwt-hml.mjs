// Local synthetic JWT verification. No discovery, network, Supabase session or production trust.
import {createPublicKey,verify} from 'node:crypto';
import {hmlId} from './backend.mjs';
const part=/^[A-Za-z0-9_-]+$/;
function decode(s){if(!part.test(s))throw Error('JWT inválido');const b=Buffer.from(s,'base64url');if(b.toString('base64url')!==s)throw Error('JWT inválido');const x=JSON.parse(b.toString('utf8'));if(!x||typeof x!=='object'||Array.isArray(x))throw Error('JWT inválido');return x;}
export function createHmlJwtVerifier({publicKey,issuer,audience,clock=Date.now}){
 if(typeof issuer!=='string'||!/^urn:apois:hml:[a-z-]{1,40}$/.test(issuer)||typeof audience!=='string'||!/^apois-hml-(ride|delivery)$/.test(audience)||typeof clock!=='function')throw Error('Configuração JWT HML inválida');
 const key=createPublicKey(publicKey);if(key.asymmetricKeyType!=='rsa'||key.asymmetricKeyDetails.modulusLength<2048)throw Error('Chave RSA HML inválida');
 return header=>{
  try{
   if(typeof header!=='string'||header.length>4096||!header.startsWith('Bearer '))return null;
   const pieces=header.slice(7).split('.');if(pieces.length!==3||!pieces.every(x=>part.test(x)))return null;
   const [h,p,s]=pieces,head=decode(h);
   if(head.alg!=='RS256'||head.typ!=='JWT'||Object.keys(head).some(k=>!['alg','typ'].includes(k)))return null;
   const signature=Buffer.from(s,'base64url');if(signature.toString('base64url')!==s||!verify('RSA-SHA256',Buffer.from(h+'.'+p),key,signature))return null;
   const claims=decode(p),now=Math.floor(clock()/1000);
   if(claims.iss!==issuer||claims.aud!==audience||claims.role!=='authenticated'||claims.mode!=='simulation_only'||!Number.isSafeInteger(claims.iat)||!Number.isSafeInteger(claims.exp)||claims.exp<=now||claims.iat>now||claims.exp<=claims.iat||claims.exp-claims.iat>300||claims.nbf!==undefined&&(!Number.isSafeInteger(claims.nbf)||claims.nbf>now))return null;
   return hmlId(claims.sub);
  }catch{return null;}
 };
}
