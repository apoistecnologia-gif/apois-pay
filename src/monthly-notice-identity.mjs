// PAY139: deterministic fictional notice identity. No delivery or scheduling.
import {createHash} from 'node:crypto';
import {previewApprovedDriverNotice} from './monthly-plan-catalog.mjs';
const id=/^hml-[a-z0-9][a-z0-9_-]{1,63}$/;
export function previewDriverNoticeIdentity(input){
 if(!input||Object.getPrototypeOf(input)!==Object.prototype||Object.keys(input).sort().join(',')!=='asOf,hypotheticalContractId,hypotheticalExpiry,hypotheticalPartnerId,renewalState,stage')throw Error('Cenário de identidade de aviso inválido');
 const {hypotheticalContractId,hypotheticalPartnerId,asOf,hypotheticalExpiry,renewalState,stage}=input;
 if(typeof hypotheticalContractId!=='string'||!id.test(hypotheticalContractId)||typeof hypotheticalPartnerId!=='string'||!id.test(hypotheticalPartnerId))throw Error('Identidade fictícia obrigatória');
 const result=previewApprovedDriverNotice({asOf,hypotheticalExpiry,renewalState,stage});
 // Identity is per contract, recipient, exact expiry and milestone, not
 // observation time, stage, message wording or policy version. The namespace
 // v1 defines the identity format, not the commercial policy version.
 const noticeKey=result.candidate===null?null:createHash('sha256').update(JSON.stringify(['apois-pay','driver-notice-identity-v1',hypotheticalContractId,hypotheticalPartnerId,hypotheticalExpiry,result.candidate])).digest('hex');
 return Object.freeze({...result,noticeKey,identityScope:'fictional_only',persisted:false,deduplicationEnforced:false});
}
