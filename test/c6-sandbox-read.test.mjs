import test from 'node:test';
import assert from 'node:assert/strict';
import {readCases,allowedRead} from '../src/c6/sandbox-read-policy.mjs';
import {sanitizeRead,runReadBatch} from '../src/c6/sandbox-read.mjs';
test('read-only allowlist exact, no dynamic paths or production',async()=>{
 assert.equal(readCases.length,16);assert.equal(new Set(readCases.map(x=>x.path)).size,16);
 for(const c of readCases){assert.ok(allowedRead(c.path));assert.ok(!allowedRead(c.path+'&extra=1'));}
 for(const p of ['/v1/schedule_payments/submit','/v2/pix/cob/abc','https://baas-api.c6bank.info/v1/statement/balance','/v1/checkouts/generate/public-key'])assert.equal(allowedRead(p),false);
 assert.equal((await runReadBatch({})).auth.networkAttempted,false);
});
test('fees monetary values, reject unknown amounts and redact identifiers',()=>{
 const c=readCases[0],v={amount:1000,products:[],pix:{total_fee_percentage:1,total_fee_amount:10,net_amount:990,gross_amount:1010,secret:'not-exported'}};
 const result=sanitizeRead(c,200,Buffer.from(JSON.stringify(v)));assert.equal(result.status,'response_validated');assert.equal(result.responseBody.pix.net_amount,990);assert.ok(!JSON.stringify(result).includes('not-exported'));
 assert.equal(sanitizeRead(c,200,Buffer.from(JSON.stringify({...v,amount:5}))).status,'response_schema_unconfirmed');
 assert.equal(sanitizeRead(c,403,Buffer.from('private-error')).responseBody.errorBody,'[REDACTED]');
});
test('list does not leak card, account, personal or arbitrary fields',()=>{
 const result=sanitizeRead(readCases.find(x=>x.code==='TR_02'),200,Buffer.from(JSON.stringify({transactions:[{card_number:'secret-card',id:'secret-id'}],page:1})));
 assert.equal(result.responseBody.returnedCount,1);assert.ok(!JSON.stringify(result).includes('secret-'));
});

test('diagnostic shapes expose only allowlisted field names and types, not values',()=>{const c=readCases.find(x=>x.code==='TR_02');const d={data:[{cpf:'private-identifier'}],message:'private-error', 'private-arbitrary-key':'private-value'};for(const status of [200,404,502]){const r=sanitizeRead(c,status,Buffer.from(JSON.stringify(d)));assert.deepEqual(r.responseBody.shape.knownFields,{data:'array',message:'string'});assert.equal(r.responseBody.shape.otherFieldCount,1);assert.equal(r.responseBody.shape.expectedListPresent,false);assert.ok(!JSON.stringify(r).includes('private-'));}});
