// Laboratory only: do not import from active Edge Functions or deploy.
export function hmlId(value){
  if(typeof value!=='string'||!/^hml-[A-Za-z0-9][A-Za-z0-9_.:-]{0,100}$/.test(value))throw new Error('Identificador sintético HML obrigatório');
  return value;
}
export function cents(value){
  if(!Number.isSafeInteger(value)||value<=0)throw new Error('Centavos positivos obrigatórios');
  return value;
}
export function assertHml(mode,load,client){
  if(mode!=='simulation_only'||typeof load!=='function'||typeof client?.submit!=='function')throw new Error('Integração HML desabilitada');
}

export function decimalCents(value){
  if(typeof value!=='string'&&typeof value!=='number')throw new Error('Valor decimal inválido');
  const match=/^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(String(value));
  if(!match)throw new Error('Valor decimal inválido');
  return cents(Number(BigInt(match[1])*100n+BigInt((match[2]??'').padEnd(2,'0'))));
}
// Source: orders.total, orders.courier_earnings, delivery_jobs.courier_id.
// Simulation after completed delivery only; not a change to existing merchant manual settlement.
export function createDeliveryHmlBackend({mode,loadOrder,client}){
  assertHml(mode,loadOrder,client);
  async function submitDelivery({actorId,orderId}){
    hmlId(actorId);hmlId(orderId);
    const snapshot=await loadOrder(orderId),order=snapshot?.order,job=snapshot?.job;
    if(!order||order.id!==orderId||order.customer_user_id!==actorId)throw new Error('Pedido não autorizado');
    if(order.status!=='delivered'||order.payment_method!=='pix'||order.fulfillment_type!=='delivery'||!job||job.order_id!==orderId||job.merchant_id!==order.merchant_id||job.status!=='delivered')throw new Error('Pedido não elegível para simulação');
    const merchantId=hmlId(order.merchant_id),courierId=hmlId(job.courier_id);
    if(merchantId===courierId)throw new Error('Recebedores inválidos');
    const totalCents=decimalCents(order.total),courierCents=decimalCents(order.courier_earnings),merchantCents=cents(totalCents-courierCents);
    return client.submit({orderId,totalCents,feeCents:0,feePayerId:merchantId,recipients:[{id:merchantId,role:'merchant',grossCents:merchantCents},{id:courierId,role:'courier',grossCents:courierCents}]});
  }
  // Revalidate ownership and snapshot before querying; may create a simulated operation.
  submitDelivery.inspect=async function(input){
    if(typeof client.inspect!=='function')throw new Error('Consulta HML indisponível');
    const result=await submitDelivery(input);
    const data=await client.inspect(result.operation.id);
    if(data.reference!==result.operation.reference)throw new Error('Referência HML inconsistente');
    return data;
  };
  return submitDelivery;
}
