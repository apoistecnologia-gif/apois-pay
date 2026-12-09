import test from 'node:test';
import assert from 'node:assert/strict';
import {monthlyContract,sandboxWindow,inspectMonthlyResponse,monthlyExecutionGate} from '../src/c6/monthly-contract.mjs';
import {crc16} from '../lab/direct-pix-compensation.mjs';
const json=x=>Buffer.from(JSON.stringify(x));
test('monthly contract distinguishes roteiro and OpenAPI; no network permission',()=>{
 assert.equal(monthlyContract.journey,'JORNADA_2');
 const w=monthlyContract.operations.find(x=>x.code==='PA_02_03');assert.equal(w.method,'PUT');assert.equal(w.expected,200);
 assert.equal(monthlyContract.operations.find(x=>x.code==='PA_02_04').method,'GET');
 assert.equal(monthlyContract.operations.filter(x=>x.write).every(x=>x.gate),true);
 assert.equal(monthlyExecutionGate(new Date('2026-12-08T15:00:00Z')).networkAllowed,false);
 assert.equal(monthlyExecutionGate(new Date('2026-12-08T15:00:00Z')).writeAllowed,false);
});
test('planned authentication window, weekday, 07 inclusive 22 exclusive, Brasilia time',()=>{
 for(const x of ['2026-12-08T09:59:59Z','2026-12-09T01:00:00Z','2026-12-12T15:00:00Z','2026-12-13T15:00:00Z'])assert.equal(sandboxWindow(new Date(x)),false);
 for(const x of ['2026-12-08T10:00:00Z','2026-12-09T00:59:59Z'])assert.equal(sandboxWindow(new Date(x)),true);
 assert.equal(sandboxWindow(new Date(NaN)),false);
});
test('location schema drift remains visible; never exports location or ID',()=>{
 const sample={id:100,location:'private.example.invalid/qr/secret',criacao:'2026-12-08T20:00:00Z'};
 const out=inspectMonthlyResponse('location',201,json(sample));assert.equal(out.result,'contract_or_shape_unconfirmed');assert.equal(out.checks.tipoPresent,false);assert.ok(!JSON.stringify(out).includes('secret'));
 assert.equal(inspectMonthlyResponse('location',200,json(sample)).result,'http_unconfirmed');
});
test('recurrence identity, amount, dates, QR and redaction; APROVADA not bank consent',()=>{
 const code='000201'+ 'A'.repeat(25)+'6304',idRec='RN1234567820261208abcdefghijk';
 const d={idRec,status:'APROVADA',calendario:{periodicidade:'MENSAL',dataInicial:'2027-01-08'},valor:{valorRec:'1.00'},vinculo:{contrato:'hml-fixture',devedor:{nome:'private-debtor'}},recebedor:{nome:'private-receiver'},loc:{id:123,location:'private-location'},dadosQR:{jornada:'JORNADA_2',pixCopiaECola:code+crc16(code)}};
 const expected={idRec,contract:'hml-fixture',amount:'1.00',startDate:'2027-01-08',locationId:123};
 const out=inspectMonthlyResponse('recurrence',200,json(d),expected);assert.equal(out.result,'candidate_shape');assert.equal(out.consentVerified,false);assert.equal(out.settled,false);assert.equal(out.networkAttempted,false);
 assert.ok(!JSON.stringify(out).includes('private-'));assert.ok(!JSON.stringify(out).includes(idRec));assert.ok(!JSON.stringify(out).includes(code));
 assert.equal(inspectMonthlyResponse('recurrence',200,json({...d,valor:{valorRec:'2.00'}}),expected).checks.amountMatches,false);
 assert.equal(inspectMonthlyResponse('recurrence',200,json({...d,status:'UNKNOWN'}),expected).status,null);
 assert.equal(inspectMonthlyResponse('recurrence',404,json(d),expected).result,'http_unconfirmed');
 assert.equal(inspectMonthlyResponse('recurrence',200,Buffer.from('invalid')).result,'contract_or_shape_unconfirmed');
 assert.equal(inspectMonthlyResponse('recurrence',200,json(d)).result,'contract_or_shape_unconfirmed');
});
