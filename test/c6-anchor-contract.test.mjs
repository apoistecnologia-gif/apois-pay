import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {authorityKeyId,makeAnchorClaim,signSyntheticAnchorReceipt,verifyAnchorReceipt} from '../lab/c6-anchor-contract.mjs';
const keypair=()=>{const {privateKey,publicKey}=generateKeyPairSync('ed25519');return {privateKey,publicKey:publicKey.export({type:'spki',format:'pem'})};};
const old='a'.repeat(64),next='b'.repeat(64);
function sample(){const {privateKey,publicKey}=keypair(),minimumCheckpoint={anchorId:'hml-anchor',seq:1,digest:old};
 const claim=makeAnchorClaim({authorityId:'hml-authority',anchorId:minimumCheckpoint.anchorId,operation:'location',previousSeq:1,previousDigest:old,intentDigest:'c'.repeat(64)});return {privateKey,publicKey,minimumCheckpoint,claim,pinnedKeyId:authorityKeyId(publicKey)};}
test('signed synthetic CAS binds nonce, authority, operation, intent and prior checkpoint',()=>{const x=sample();const envelope=signSyntheticAnchorReceipt(x.claim,{result:'CLAIMED',seq:2,digest:next},x.privateKey);const v=verifyAnchorReceipt({...x,envelope});assert.equal(v.signatureVerified,true);assert.equal(v.newClaim,true);assert.deepEqual(v.checkpoint,{anchorId:'hml-anchor',seq:2,digest:next});assert.equal(v.networkAllowed,false);assert.equal(v.externalAnchorVerified,false);
 assert.throws(()=>verifyAnchorReceipt({...x,envelope,claim:makeAnchorClaim(x.claim)}));
 assert.throws(()=>verifyAnchorReceipt({...x,envelope,publicKey:keypair().publicKey}));
 assert.throws(()=>verifyAnchorReceipt({...x,envelope:{...envelope,receipt:{...envelope.receipt,intentDigest:'d'.repeat(64)}}}));
 assert.throws(()=>verifyAnchorReceipt({...x,envelope,minimumCheckpoint:undefined}));
});
test('signed conflict does not advance checkpoint; rollback and false CAS rejected',()=>{const x=sample();const signed=state=>signSyntheticAnchorReceipt(x.claim,state,x.privateKey);for(const result of ['ALREADY_CLAIMED','CAS_CONFLICT']){const v=verifyAnchorReceipt({...x,envelope:signed({result,seq:2,digest:next})});assert.equal(v.newClaim,false);assert.equal(v.checkpoint,null);}
 for(const state of [{result:'CLAIMED',seq:3,digest:next},{result:'CLAIMED',seq:2,digest:old},{result:'CAS_CONFLICT',seq:0,digest:old},{result:'ALREADY_CLAIMED',seq:1,digest:next}])assert.throws(()=>verifyAnchorReceipt({...x,envelope:signed(state)}));
});
