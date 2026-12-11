// Offline fixture from the real HML SQLite contract, never a real bank account.
import { openRideDirectPixLab } from '../lab/ride-direct-pix.mjs';
import { createRidePixActorBoundary } from '../lab/ride-direct-pix-actor.mjs';
const lab = openRideDirectPixLab({ mode: 'simulation_only' });
let now=1000;
const ctx=(role,actorId)=>({mode:'simulation_only',role,actorId,now});
const rideId='hml-qr-proof';
try {
  lab.createRide({rideId,requestId:'hml-qr-request',passengerId:'hml-passenger',fareCents:2500,
    fareVersion:'hml-tariff'},ctx('system','hml-system'));
  now++;
  lab.acceptDriver(rideId,'hml-qr-accept',{key:'driver@example.invalid',version:'hml-key',
    ownerId:'hml-driver',verified:true,holderName:'MOTORISTA HML',city:'BRASILIA'},ctx('driver','hml-driver'));
  now++;
  lab.passengerReady(rideId,'hml-qr-ready',ctx('passenger','hml-passenger'));
  const host=createRidePixActorBoundary({lab,environment:'simulation_only',clock:()=>now});
  const token=host.issueSession({actorId:'hml-passenger',role:'passenger'});
  const pix=await host.client.presentation(token,{rideId});
  process.stdout.write(JSON.stringify(pix)+'\n');
} finally { lab.close(); }
