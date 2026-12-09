// Immutable local reservation of a new HML obligation. No payment, transport or entitlement.
import {monthlyPixContract} from './monthly-pix-contract.mjs';
export function monthlyReservationInput(input){
 const c=monthlyPixContract(input);
 if(c.dueDate.slice(0,7)!==c.period)throw Error('Vencimento fora da competência HML');
 return {...c,reference:'hml-monthly-'+c.obligationKey.slice(0,32)};
}
export function monthlyReservationView(row){
 return {reference:row.reference,partnerId:row.partner_id,period:row.period,dueDate:String(row.due_date),amountCents:Number(row.amount_cents),provider:row.provider,obligationKey:row.obligation_key,snapshotHash:row.snapshot_hash,externalReference:row.external_reference,mode:'hml_reservation_only',issuanceEnabled:false,networkAllowed:false,bankAuthenticated:false,settled:false,accessGranted:false};
}
export function assertReservationMatch(row,p,Conflict){
 const a=monthlyReservationView(row);
 for(const k of ['reference','partnerId','period','dueDate','amountCents','provider','obligationKey','snapshotHash','externalReference'])if(a[k]!==p[k])throw new Conflict('Reserva mensal conflitante');
 return a;
}
