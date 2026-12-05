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

// The loader must use an authorized, isolated server-side fixture. No request amount is accepted.
export function createRideHmlBackend({mode,loadRide,client}){
  assertHml(mode,loadRide,client);
  async function snapshot({actorId,rideId}){
    hmlId(actorId);hmlId(rideId);
    const ride=await loadRide(rideId);
    if(!ride||ride.id!==rideId||ride.passenger_id!==actorId)throw new Error('Corrida não autorizada');
    if(ride.status!=='finalizada'||ride.payment_method!=='pix'||ride.payment_provider!=null||ride.provider_payment_id!=null)throw new Error('Corrida não elegível para simulação');
    const driverId=hmlId(ride.driver_id),totalCents=cents(ride.fare_amount_cents);
    if(ride.accepted_driver_id!=null&&ride.accepted_driver_id!==driverId)throw new Error('Motorista inconsistente');
    return {orderId:rideId,totalCents,feeCents:0,feePayerId:driverId,recipients:[{id:driverId,role:'driver',grossCents:totalCents}]};
  }
  async function submitRide(input){return client.submit(await snapshot(input));}
  submitRide.inspect=async input=>{
    if(typeof client.inspectOrder!=='function')throw new Error('Consulta HML indisponível');
    return client.inspectOrder(await snapshot(input));
  };
  return submitRide;
}
