import {identifier,fail} from './split.mjs';
import {exact} from './security.mjs';
export function normalizeEvent(input){
  exact(input,['eventId','evidence']);const eventId=identifier(input.eventId,'eventId');
  const e=input.evidence;
  exact(e,['provider','providerReference','operationReference','status','currency','grossCents','feeCents','allocations']);
  if(e.provider!=='simulator')fail('Somente simulador');
  if(!Array.isArray(e.allocations))fail('Alocações obrigatórias');
  for(const a of e.allocations)exact(a,['recipientId','netCents']);
  return {eventId,evidence:{provider:e.provider,providerReference:e.providerReference,operationReference:e.operationReference,status:e.status,currency:e.currency,grossCents:e.grossCents,feeCents:e.feeCents,allocations:e.allocations.map(a=>({recipientId:a.recipientId,netCents:a.netCents})).sort((a,b)=>String(a.recipientId).localeCompare(String(b.recipientId)))}};
}
