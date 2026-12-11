// Offline assembly from an immutable HML reservation, never a payment executor.
// The reference is a lookup key, not an authorization or a provider order ID.
import {monthlyReservationInput} from './monthly-pix-reservation.mjs';
import {monthlyPixOrder} from './mercadopago-orders-contract.mjs';

export async function prepareReservedMonthlyPix(store, reference) {
 if(typeof reference!=='string'||!/^hml-monthly-[a-f0-9]{32}$/.test(reference)||
    !store||typeof store.getMonthlyPixReservation!=='function')throw Error('Reserva HML obrigatória');
 const row=await store.getMonthlyPixReservation(reference);
 if(!row||row.mode!=='hml_reservation_only'||row.reference!==reference||
    row.provider!=='mercadopago'||row.issuanceEnabled!==false||row.networkAllowed!==false||
    row.bankAuthenticated!==false||row.settled!==false||row.accessGranted!==false)
   throw Error('Reserva incompatível com preparação offline');
 const input={partnerId:row.partnerId,period:row.period,dueDate:row.dueDate,planId:'driver',provider:'mercadopago'};
 const expected=monthlyReservationInput(input);
 for(const k of ['reference','partnerId','period','dueDate','provider','amountCents','obligationKey','snapshotHash','externalReference']){
   if(row[k]!==expected[k])throw Error('Snapshot da reserva incompatível');
 }
 const order=monthlyPixOrder(input);
 if(order.obligationKey!==row.obligationKey||order.snapshotHash!==row.snapshotHash||
    order.externalReference!==row.externalReference||order.amountCents!==row.amountCents)
   throw Error('Contrato Orders incompatível');
 return Object.freeze({mode:'hml_reserved_order_preview',reference,
   obligationKey:order.obligationKey,snapshotHash:order.snapshotHash,externalReference:order.externalReference,
   amountCents:order.amountCents,currency:order.currency,idempotencyKey:order.idempotencyKey,
   dueDate:row.dueDate,period:row.period,method:order.method,path:order.path,body:order.body,
   reservationVerified:true,networkAllowed:false,issuanceEnabled:false,orderCreated:false,
   automaticDebitAllowed:false,bankAuthenticated:false,settled:false,accessGranted:false});
}
