import test from 'node:test';
import assert from 'node:assert/strict';
import {monthlyPixContract,monthlyOrdersTerms} from '../src/monthly-pix-contract.mjs';
const input={partnerId:'hml-driver-001',period:'2026-12',dueDate:'2026-12-15',planId:'driver',provider:'mercadopago'};
test('new monthly driver contract derives exact amount from catalog and has no live authorization',()=>{
 const a=monthlyPixContract(input);assert.equal(a.amountCents,9990);assert.equal(a.amount,'99.90');assert.equal(a.currency,'BRL');assert.equal(a.purpose,'own_driver_membership');assert.ok(Object.isFrozen(a));
 for(const k of ['networkAllowed','issuanceEnabled','settled','accessGranted','automaticDebitAllowed'])assert.equal(a[k],false);
 assert.equal(monthlyOrdersTerms(input).total_amount,'99.90');assert.equal(monthlyOrdersTerms(input).payment_amount,'99.90');
});
test('same competence retains obligation identity across provider changes; snapshot differs',()=>{
 const a=monthlyPixContract(input),b=monthlyPixContract({...input,provider:'c6bank'});assert.deepEqual(monthlyPixContract(input),a);assert.equal(a.obligationKey,b.obligationKey);assert.notEqual(a.snapshotHash,b.snapshotHash);
 const revised=monthlyPixContract({...input,dueDate:'2026-12-16'});assert.equal(a.obligationKey,revised.obligationKey);assert.notEqual(a.snapshotHash,revised.snapshotHash);
 assert.notEqual(a.obligationKey,monthlyPixContract({...input,period:'2027-01',dueDate:'2027-01-15'}).obligationKey);
 assert.notEqual(a.obligationKey,monthlyPixContract({...input,partnerId:'hml-driver-002'}).obligationKey);
 assert.throws(()=>monthlyOrdersTerms({...input,provider:'c6bank'}));
});
test('reject caller supplied amount, entitlement, other plans, unknown providers and malformed identifiers',()=>{
 for(const change of [{amountCents:1},{accessGranted:true},{legacyCents:4990},{planId:'merchant'},{planId:'courier'},{provider:'other'},{partnerId:'real-driver-1'},{period:'2026-13'},{dueDate:'2026-02-30'},{dueDate:null}])assert.throws(()=>monthlyPixContract({...input,...change}));
});
test('contract has no payer, credential or charge body and keeps fixed sandbox fixture separate',()=>{
 const a=monthlyOrdersTerms(input);assert.match(a.external_reference,/^hml-mp-[a-f0-9]{32}$/);assert.equal(a.payment_method_id,'pix');assert.equal(a.payment_method_type,'bank_transfer');assert.equal(a.networkAllowed,false);assert.equal(a.issuanceEnabled,false);for(const k of ['payer','body','accessToken','authorization'])assert.equal(Object.hasOwn(a,k),false);
});
