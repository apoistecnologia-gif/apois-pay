import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,fixturePath,fixtureBody,allowPixFixture,allowHistoricalPixRead} from '../src/c6/sandbox-pix-policy.mjs';
import {executeFixture,inspectCharge,runPixFixture,validBrCode} from '../src/c6/sandbox-pix.mjs';
const key='synthetic@example.invalid',token='fake-token',headers={Authorization:'Bearer '+token};
const data={txid:fixture.txid,chave:key,valor:{original:'1.00'},calendario:{expiracao:3600},revisao:0,status:'ATIVA',secret:'never-export'};
const res=(status,d)=>({status,body:Buffer.from(JSON.stringify(d))});
test('sandbox fixture allowlist restricts path, method, amount and key',async()=>{
 assert.ok(allowPixFixture({method:'GET',path:fixturePath,headers},key));
 const q={method:'PUT',path:fixturePath,headers:{...headers,'Content-Type':'application/json'},body:fixtureBody(key)};
 assert.ok(allowPixFixture(q,key));assert.equal(allowHistoricalPixRead(q,key),false);assert.equal(allowHistoricalPixRead({method:'GET',path:fixturePath,headers},key),true);assert.equal((await runPixFixture({},{verifyOnly:false})).outcome,'historical_fixture_write_retired');
 for(const bad of [{...q,method:'POST'},{...q,method:'PATCH'},{...q,path:fixturePath+'?x=1'},{...q,body:q.body.replace('1.00','2.00')},{...q,body:fixtureBody('other@example.invalid')},{...q,path:'/v2/pix/pix/1/devolucao/2'}])assert.equal(allowPixFixture(bad,key),false);
 assert.equal((await runPixFixture({})).outcome,'blocked');
});
test('preflight 404 creates once, no retry on ambiguous result, existing charge read only',async()=>{
 let methods=[];const t={request:async q=>{methods.push(q.method);return q.method==='PUT'?res(201,data):methods.length===1?res(404,{}):res(200,data);}};
 const x=await executeFixture(t,token,key);assert.deepEqual(methods,['GET','PUT','GET']);assert.equal(x.items[1].status,'response_validated');
 assert.ok(!JSON.stringify(x).includes(key));assert.ok(!JSON.stringify(x).includes(token));assert.ok(!JSON.stringify(x).includes('never-export'));
 methods=[];await executeFixture({request:async q=>{methods.push(q.method);return res(200,data);}},token,key);assert.deepEqual(methods,['GET','GET']);
 methods=[];const y=await executeFixture({request:async q=>{methods.push(q.method);if(q.method==='PUT')throw Error('timeout');return res(404,{});}},token,key);assert.deepEqual(methods,['GET','PUT']);assert.equal(y.outcome,'creation_unconfirmed_no_retry');
 methods=[];await executeFixture({request:async q=>{methods.push(q.method);return res(403,{});}},token,key);assert.deepEqual(methods,['GET']);
 assert.equal(inspectCharge(200,Buffer.from(JSON.stringify({...data,chave:'different'})),key).status,'response_schema_unconfirmed');
 assert.equal(validBrCode('0002011234567890123456789063040000'),false);
});

test('verification mode never sends PUT even after 404',async()=>{const methods=[];const x=await executeFixture({request:async q=>{methods.push(q.method);return res(404,{});}},token,key,{verifyOnly:true});assert.deepEqual(methods,['GET']);assert.equal(x.items[0].code,'P_01_04');assert.equal(x.outcome,'charge_or_qr_unconfirmed');});
