// Registro de eventos fictícios de estorno/chargeback; não executa devoluções.
import {createHash} from 'node:crypto';
import {identifier,cents,fail} from './split.mjs';
import {exact} from './security.mjs';
export function adjustmentInput(input){
  exact(input,['adjustmentId','operationReference','providerReference','type','amountCents','currency']);
  const adjustmentId=identifier(input.adjustmentId,'adjustmentId');
  const operationReference=identifier(input.operationReference,'operationReference');
  const providerReference=identifier(input.providerReference,'providerReference');
  if(!['refund','chargeback'].includes(input.type)||input.currency!=='BRL')fail('Ajuste inválido');
  const amountCents=cents(input.amountCents,'amountCents',false);
  const data={adjustmentId,operationReference,providerReference,type:input.type,amountCents,currency:'BRL'};
  return {data,fingerprint:createHash('sha256').update(JSON.stringify(data)).digest('hex')};
}
export function adjustmentCheck(op,financial,previous,data,Conflict){
  if(!financial.providerReference||financial.providerReference!==data.providerReference)throw new Conflict('Referência PSP não vinculada');
  if(financial.state!=='settled'&&!(financial.state==='manual_review'&&previous.totalCents>0))throw new Conflict('Ajuste exige liquidação simulada anterior');
  if(data.amountCents>op.totalCents-previous.totalCents)throw new Conflict('Ajustes excedem valor bruto original');
}
export function adjustmentSummary(refundCents=0,chargebackCents=0,count=0){
  return {refundCents,chargebackCents,totalCents:refundCents+chargebackCents,count,mode:'simulation_only',custody:false};
}
