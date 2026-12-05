// Explicitly synthetic tariff quotation. No platform commission, no external PSP price claim.
import {calculateSplit,cents,identifier,fail} from './split.mjs';
import {exact,operationInput} from './security.mjs';
export function quoteTariff(input){
  exact(input,['operation','tariff']);
  const op=operationInput(input.operation,false);
  if(op.feeCents!==0)fail('Cotação exige tarifa inicial zero');
  const t=input.tariff;exact(t,['id','fixedCents','basisPoints','payerId']);
  const id=identifier(t.id,'tariff.id');
  if(!id.startsWith('hml-'))fail('Tarifa fictícia HML obrigatória');
  const fixed=cents(t.fixedCents,'fixedCents'),bps=cents(t.basisPoints,'basisPoints');
  if(bps>10000)fail('Percentual fora do limite');
  const base=calculateSplit(op);
  const percent=(BigInt(base.totalCents)*BigInt(bps)+5000n)/10000n;
  const fee=BigInt(fixed)+percent;
  if(fee>BigInt(base.totalCents))fail('Tarifa excede valor bruto');
  const split=calculateSplit({...op,feeCents:Number(fee),feePayerId:identifier(t.payerId,'payerId')});
  return {tariffId:id,mode:'simulation_only',commissionCents:0,fixedCents:fixed,variableCents:Number(percent),split};
}
