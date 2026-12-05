// Comparação de evidências normalizadas; nunca inicia transferências.
import {calculateSplit,identifier,cents,fail} from './split.mjs';
export function reconcile(operation,statement){
  if(!operation||!statement||typeof operation!=='object'||typeof statement!=='object')fail('Operação e extrato obrigatórios');
  const id=identifier(operation.id,'operation.id');
  const reference=identifier(operation.reference,'operation.reference');
  const feePayerId=operation.allocations?.find(a=>a.feeCents>0)?.recipientId??operation.allocations?.[0]?.recipientId;
  if(!Array.isArray(operation.allocations))fail('Alocações obrigatórias');
  const expected=calculateSplit({...operation,feePayerId,recipients:operation.allocations.map(a=>({id:a.recipientId,role:a.role,grossCents:a.grossCents}))});
  if(operation.currency!=='BRL'||operation.status!=='calculated_only'||operation.netCents!==expected.netCents)fail('Operação inválida');
  for(const a of expected.allocations){
    const actual=operation.allocations.find(x=>x.recipientId===a.recipientId);
    if(actual.feeCents!==a.feeCents||actual.netCents!==a.netCents)fail('Alocação inconsistente');
  }
  const provider=identifier(statement.provider,'provider');
  const providerReference=identifier(statement.providerReference,'providerReference');
  identifier(statement.operationReference,'operationReference');
  if(!['pending','settled','failed','reversed'].includes(statement.status))fail('Estado de evidência inválido');
  if(statement.currency!=='BRL')fail('Moeda não suportada');
  const gross=cents(statement.grossCents,'grossCents'),fee=cents(statement.feeCents,'feeCents');
  if(!Array.isArray(statement.allocations)||statement.allocations.length>100)fail('Alocações de extrato inválidas');
  const actual=new Map();let totalNet=0;
  for(const a of statement.allocations){
    const rid=identifier(a?.recipientId,'recipientId');
    if(actual.has(rid))fail('Recebedor duplicado no extrato');
    const net=cents(a.netCents,'netCents');
    totalNet+=net;if(!Number.isSafeInteger(totalNet))fail('Soma excede limite');
    actual.set(rid,net);
  }
  const differences=[];
  const diff=(code,expected,actual,recipientId)=>differences.push({code,expected,actual,...(recipientId?{recipientId}:{})});
  if(statement.operationReference!==reference)diff('REFERENCE_MISMATCH',reference,statement.operationReference);
  if(gross!==expected.totalCents)diff('GROSS_MISMATCH',expected.totalCents,gross);
  if(statement.status==='settled'){
    if(fee!==expected.feeCents)diff('FEE_MISMATCH',expected.feeCents,fee);
    for(const a of expected.allocations){
      if(!actual.has(a.recipientId))diff('MISSING_RECIPIENT',a.netCents,null,a.recipientId);
      else if(actual.get(a.recipientId)!==a.netCents)diff('NET_MISMATCH',a.netCents,actual.get(a.recipientId),a.recipientId);
      actual.delete(a.recipientId);
    }
    for(const [rid,net] of actual)diff('UNEXPECTED_RECIPIENT',null,net,rid);
    if(!Number.isSafeInteger(totalNet+fee)||totalNet+fee!==gross)diff('CONSERVATION_MISMATCH',gross,totalNet+fee);
  }
  const result=differences.length?'divergent':statement.status==='settled'?'matched':statement.status==='pending'?'pending':'manual_review';
  return {operationId:id,provider,providerReference,result,differences,evidenceTrust:'unverified',mode:'comparison_only'};
}
