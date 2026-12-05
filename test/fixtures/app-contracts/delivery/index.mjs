import {createHmlClient} from './pay-client/client-hml.mjs';
import {createDeliveryHmlBackend} from './backend.mjs';
export function createBackend({mode,token,port,loadOrder}){
  if(mode!=='simulation_only')throw new Error('HML desabilitada');
  return createDeliveryHmlBackend({mode,loadOrder,client:createHmlClient({kind:'delivery',token,port})});
}
