import {createHmlClient} from './pay-client/client-hml.mjs';
import {createRideHmlBackend} from './backend.mjs';
export function createBackend({mode,token,port,loadRide}){
  if(mode!=='simulation_only')throw new Error('HML desabilitada');
  return createRideHmlBackend({mode,loadRide,client:createHmlClient({kind:'ride',token,port})});
}
