// Synthetic eligibility register, not KYC, bank account or payment-provider onboarding.
import {identifier,cents,fail} from './split.mjs';
import {exact} from './security.mjs';
const reasons={pending:['initial_review','reassessment'],approved:['fixture_verified'],suspended:['risk_review','fixture_invalid','administrative_hold']};
export function financialProfile(input){
  exact(input,['recipientId','version','status','reason']);
  const recipientId=identifier(input.recipientId,'recipientId');
  if(!recipientId.startsWith('hml-'))fail('Recebedor fictício HML obrigatório');
  const version=cents(input.version,'version',false);
  if(version>1000000||!Object.hasOwn(reasons,input.status)||!reasons[input.status].includes(input.reason))fail('Perfil financeiro inválido');
  return {recipientId,version,status:input.status,reason:input.reason};
}
export function checkProfileTransition(previous,next,Conflict){
  if(next.version!==(previous?.version??0)+1)throw new Conflict('Versão deve ser sequencial');
  if(!previous&&next.status!=='pending')throw new Conflict('Cadastro deve iniciar em análise');
  if(previous?.status==='suspended'&&next.status==='approved')throw new Conflict('Reavaliar antes de aprovar');
}
export function checkEligibility(profile,strict,Conflict){
  if((!profile&&strict)||(profile&&profile.status!=='approved'))throw new Conflict('Recebedor sem habilitação financeira simulada');
}
export function profileView(recipient,profile,strict){
  return {recipientId:recipient.id,role:recipient.role,active:Boolean(recipient.active),profile:profile??null,eligible:Boolean(recipient.active)&&((!profile&&!strict)||profile?.status==='approved'),mode:'simulation_only',custody:false};
}
