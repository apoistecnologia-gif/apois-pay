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

 // Fixture binding only: genuine provider IDs and financial evidence are not accepted.
export function monthlyFixtureBindingInput(input){
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).sort().join(',')!=='amountCents,externalReference,orderId,paymentId,reference,snapshotHash')throw Error('Vínculo HML inválido');
 const {reference,snapshotHash,externalReference,amountCents,orderId,paymentId}=input;
 const matches=(v,r)=>typeof v==='string'&&r.test(v);
 if(!matches(reference,/^hml-monthly-[a-f0-9]{32}$/)||!matches(snapshotHash,/^[a-f0-9]{64}$/)||!matches(externalReference,/^hml-mp-[a-f0-9]{32}$/)||!matches(orderId,/^hml-mp-order-[a-z0-9][a-z0-9_-]{1,47}$/)||!matches(paymentId,/^hml-mp-payment-[a-z0-9][a-z0-9_-]{1,47}$/)||amountCents!==9990)throw Error('Identificação ou valor HML inválido');
 return {reference,snapshotHash,externalReference,amountCents,orderId,paymentId};
}
export function assertFixtureReservation(row,p,Conflict){
 const a=monthlyReservationView(row);
 if(a.provider!=='mercadopago'||['reference','snapshotHash','externalReference','amountCents'].some(k=>a[k]!==p[k]))throw new Conflict('Vínculo incompatível com a reserva');
}
export function monthlyFixtureBindingView(row){
 return {reference:row.reference,snapshotHash:row.snapshot_hash,externalReference:row.external_reference,amountCents:Number(row.amount_cents),orderId:row.order_id,paymentId:row.payment_id,provider:'mercadopago',mode:'hml_fixture_binding_only',orderCreated:false,bankAuthenticated:false,settled:false,accessGranted:false,networkAllowed:false,issuanceEnabled:false};
}
export function assertFixtureBindingMatch(row,p,Conflict){
 const a=monthlyFixtureBindingView(row);
 if(['reference','snapshotHash','externalReference','amountCents','orderId','paymentId'].some(k=>a[k]!==p[k]))throw new Conflict('Vínculo HML conflitante');
 return a;
}
