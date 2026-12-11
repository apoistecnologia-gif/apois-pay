// Motor de cálculo puro, em centavos. Não executa liquidação.
export class InputError extends Error {}
export function fail(message){ throw new InputError(message); }
export function identifier(value,name='id'){
  if(typeof value!=='string'||! /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value)) fail(name+' inválido');
  return value;
}
export function cents(value,name,allowZero=true){
  if(!Number.isSafeInteger(value)||value<(allowZero?0:1)) fail(name+' deve ser inteiro em centavos');
  return value;
}
export function calculateSplit(input){
  if(!input||typeof input!=='object'||Array.isArray(input)) fail('Entrada inválida');
  const {kind,totalCents,feeCents,recipients,feePayerId}=input;
  const roles=new Map([['ride',['driver']],['delivery',['merchant','courier']],['subscription',['platform']]]);
  const required=roles.get(kind);
  if(!required) fail('Modalidade inválida');
  cents(totalCents,'totalCents',false); cents(feeCents,'feeCents');
  if(!Array.isArray(recipients)||recipients.length!==required.length||required.some(role=>recipients.filter(r=>r?.role===role).length!==1)) fail('Recebedores incompatíveis');
  const seen=new Set();
  let sum=0;
  const allocations=required.map(role=>{
    const r=recipients.find(x=>x.role===role);
    const recipientId=identifier(r.id,'recipientId');
    if(seen.has(recipientId)) fail('Recebedor duplicado');
    seen.add(recipientId);
    const grossCents=cents(r.grossCents,'grossCents',false);
    sum+=grossCents;
    if(!Number.isSafeInteger(sum)) fail('Soma excede limite');
    return {recipientId,role,grossCents};
  });
  if(sum!==totalCents) fail('Soma dos recebedores difere do total');
  if(!seen.has(feePayerId)) fail('Pagador da tarifa inválido');
  for(const a of allocations){
    a.feeCents=a.recipientId===feePayerId?feeCents:0;
    if(a.feeCents>a.grossCents) fail('Tarifa excede parcela');
    a.netCents=a.grossCents-a.feeCents;
  }
  if(allocations.reduce((s,r)=>s+r.netCents,0)!==totalCents-feeCents) throw new Error('Falha de conservação');
  return {kind,currency:'BRL',totalCents,feeCents,netCents:totalCents-feeCents,allocations,status:'calculated_only'};
}
