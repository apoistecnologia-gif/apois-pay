// Internal synthetic CAS receipt protocol. No HTTP, no bank transport, no deployed authority.
// Trust requires an independently retained public key AND minimum checkpoint.
import {sign,verify,createHash,createPublicKey,randomBytes} from 'node:crypto';
import {canonicalFingerprint} from './direct-compensation-policy.mjs';
const check=(v,m)=>{if(!v)throw Error(m);};
const id=v=>typeof v==='string'&&/^hml-[A-Za-z0-9_-]{1,64}$/.test(v);
const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const seq=v=>Number.isSafeInteger(v)&&v>=0;
const claimKeys=['mode','authorityId','anchorId','operation','nonce','previousSeq','previousDigest','intentDigest'];
const receiptKeys=[...claimKeys,'result','seq','digest','networkAllowed'];
export function authorityKeyId(publicKey){const key=createPublicKey(publicKey);check(key.asymmetricKeyType==='ed25519','Chave Ed25519 obrigatória');return createHash('sha256').update(key.export({type:'spki',format:'der'})).digest('hex');}
function validClaim(c){return exact(c,claimKeys)&&c.mode==='simulation_only'&&id(c.authorityId)&&id(c.anchorId)&&['location','recurrence'].includes(c.operation)&&digest(c.nonce)&&seq(c.previousSeq)&&digest(c.previousDigest)&&digest(c.intentDigest);}
export function makeAnchorClaim({authorityId,anchorId,operation,previousSeq,previousDigest,intentDigest}){const c={mode:'simulation_only',authorityId,anchorId,operation,nonce:randomBytes(32).toString('hex'),previousSeq,previousDigest,intentDigest};check(validClaim(c),'Intenção inválida');return Object.freeze(c);}
export function signSyntheticAnchorReceipt(claim,state,privateKey){
 check(validClaim(claim)&&exact(state,['result','seq','digest'])&&['CLAIMED','ALREADY_CLAIMED','CAS_CONFLICT'].includes(state.result)&&seq(state.seq)&&digest(state.digest),'Resposta inválida');
 const receipt={...claim,...state,networkAllowed:false};return {receipt,signature:sign(null,Buffer.from(canonicalFingerprint(receipt),'hex'),privateKey).toString('base64url')};
}
export function verifyAnchorReceipt({claim,envelope,publicKey,pinnedKeyId,minimumCheckpoint}){
 check(validClaim(claim)&&exact(envelope,['receipt','signature'])&&exact(envelope.receipt,receiptKeys),'Envelope inválido');
 const r=envelope.receipt;check(claimKeys.every(k=>r[k]===claim[k])&&r.networkAllowed===false&&['CLAIMED','ALREADY_CLAIMED','CAS_CONFLICT'].includes(r.result)&&seq(r.seq)&&digest(r.digest),'Resposta não vinculada à solicitação');
 check(authorityKeyId(publicKey)===pinnedKeyId,'Identidade da autoridade divergente');
 check(typeof envelope.signature==='string'&&/^[A-Za-z0-9_-]{86}$/.test(envelope.signature)&&verify(null,Buffer.from(canonicalFingerprint(r),'hex'),publicKey,Buffer.from(envelope.signature,'base64url')),'Assinatura inválida');
 check(minimumCheckpoint&&minimumCheckpoint.anchorId===claim.anchorId&&seq(minimumCheckpoint.seq)&&digest(minimumCheckpoint.digest)&&claim.previousSeq===minimumCheckpoint.seq&&claim.previousDigest===minimumCheckpoint.digest,'Checkpoint obrigatório ou divergente');
 check(r.seq>=minimumCheckpoint.seq&&(r.seq!==minimumCheckpoint.seq||r.digest===minimumCheckpoint.digest),'Resposta regressiva');
 if(r.result==='CLAIMED')check(r.seq===claim.previousSeq+1&&r.digest!==claim.previousDigest,'CAS inválido');
 // Conflict/already-claimed may report a later head, but it is NOT a verified
 // extension without the corresponding history proof; do not advance the pin.
 return {result:r.result,signatureVerified:true,newClaim:r.result==='CLAIMED',checkpoint:r.result==='CLAIMED'?{anchorId:r.anchorId,seq:r.seq,digest:r.digest}:null,networkAllowed:false,bankAuthenticated:false,externalAnchorVerified:false};
}
