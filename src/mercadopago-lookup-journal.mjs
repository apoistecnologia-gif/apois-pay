// HML scheduling journal only. No transport, worker, financial authorization or route.
const leaseMs=30000;
const keyPattern=/^[a-f0-9]{64}$/;
const tokenPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const outcomes=new Set(['inspection_recorded','manual_review','retry_required']);
export function lookupKey(key){if(typeof key!=='string'||!keyPattern.test(key))throw Error('Chave HML inválida');return key;}
export function lookupCompletion(input){
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).sort().join(',')!=='outcome,resourceKey,token'||typeof input.token!=='string'||!tokenPattern.test(input.token)||!outcomes.has(input.outcome))throw Error('Conclusão HML inválida');
 return {resourceKey:lookupKey(input.resourceKey),token:input.token,outcome:input.outcome};
}
export function lookupDecision(generation,last,now){
 if(!Number.isSafeInteger(generation)||generation<1||!Number.isSafeInteger(now)||now<0)throw Error('Estado HML inválido');
 if(last){
  const number=Number(last.attempt_no),oldGeneration=Number(last.generation),expires=Number(last.expires_ms);
  if(!Number.isSafeInteger(number)||number<1||!Number.isSafeInteger(oldGeneration)||oldGeneration<1||oldGeneration>generation||!Number.isSafeInteger(expires))throw Error('Histórico HML inválido');
  if(!last.outcome&&now<expires)return {assessment:'lease_active'};
  if(last.outcome==='manual_review')return {assessment:'manual_review'};
  if(oldGeneration===generation&&last.outcome==='inspection_recorded')return {assessment:'inspection_current'};
  if(oldGeneration===generation&&last.outcome==='retry_required'&&now<Number(last.completed_ms)+leaseMs)return {assessment:'retry_cooldown'};
  // No automatic retry: a trusted future worker must explicitly request a new claim.
 }
 return {assessment:'claim_available',generation,attemptNo:last?Number(last.attempt_no)+1:1,expiresMs:now+leaseMs};
}
export function lookupJournalResult(assessment,extra={}){
 return {mode:'hml_lookup_journal',assessment,claimed:false,completionStored:false,workerEnabled:false,bankAuthenticated:false,environmentVerified:false,settled:false,accessGranted:false,productionEnabled:false,...extra};
}
