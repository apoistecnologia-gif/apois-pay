import {identifier,cents,fail} from './split.mjs';
import {exact} from './security.mjs';
export function normalizeEvent(input){
  exact(input,['eventId','evidence']);const eventId=identifier(input.eventId,'eventId');
  const e=input.evidence;
  exact(e,['provider','providerReference','operationReference','status','currency','grossCents','feeCents','allocations']);
  if(e.provider!=='simulator')fail('Somente simulador');
  identifier(e.providerReference,'providerReference');identifier(e.operationReference,'operationReference');
  if(!['pending','settled','failed','reversed'].includes(e.status)||e.currency!=='BRL')fail('Evidência inválida');
  cents(e.grossCents,'grossCents');cents(e.feeCents,'feeCents');
  if(!Array.isArray(e.allocations)||e.allocations.length>100)fail('Alocações inválidas');
  const seen=new Set();
  for(const a of e.allocations){exact(a,['recipientId','netCents']);const id=identifier(a.recipientId,'recipientId');cents(a.netCents,'netCents');if(seen.has(id))fail('Recebedor duplicado');seen.add(id);}
  return {eventId,evidence:{provider:e.provider,providerReference:e.providerReference,operationReference:e.operationReference,status:e.status,currency:e.currency,grossCents:e.grossCents,feeCents:e.feeCents,allocations:e.allocations.map(a=>({recipientId:a.recipientId,netCents:a.netCents})).sort((a,b)=>String(a.recipientId).localeCompare(String(b.recipientId)))}};
}
