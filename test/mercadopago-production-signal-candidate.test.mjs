import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {inspectBoundProductionSignalCandidate as inspect,candidateProductionOrdersPath as path} from '../lab/mercadopago-production-signal-candidate.mjs';
const config={mode:'offline_candidate',secret:'fictional-pay187-key-not-for-runtime-123',applicationId:'18701',sellerId:'18702',orderId:'ORDFIXTUREPAY187'};
const now=1797000000000;
const body={type:'order',api_version:'v1',live_mode:true,application_id:config.applicationId,user_id:config.sellerId,action:'order.processed',data:{id:config.orderId,status:'processed',total_paid_amount:'99.90'}};
const build=(id=config.orderId,ts=String(now))=>({method:'POST',url:path+'?data.id='+id+'&type=order',rawHeaders:['x-request-id','fixture-request','x-signature','ts='+ts+',v1='+createHmac('sha256',config.secret).update('id:'+id+';request-id:fixture-request;ts:'+ts+';').digest('hex')],body:JSON.stringify(body)});
test('PAY187 production candidate authenticates only the bound signed signal, not money or environment',()=>{
 const q=build(),a=inspect(config,q,now);
 assert.equal(a.assessment,'signed_bound_signal_only');assert.equal(a.signatureVerified,true);assert.equal(a.signalAccepted,true);
 for(const k of ['productionEnabled','networkAllowed','bankAuthenticated','environmentVerified','bodyAuthenticated','settled','accessGranted','renewalApplied','lookupAuthorized'])assert.equal(a[k],false);
 // Altering unsigned amounts does not authenticate those amounts or generate a second signed identity.
 const altered={...q,body:JSON.stringify({...body,data:{...body.data,total_paid_amount:'0.01'}})};
 assert.deepEqual(inspect(config,altered,now),a);
 assert.ok(!JSON.stringify(a).includes(config.orderId));assert.ok(!JSON.stringify(a).includes(config.secret));
 for(const bad of [{...q,url:q.url.replace('/production','/test')},{...q,url:q.url+'&type=order'},build('ORDFIXTUREOTHER'),build(config.orderId,String(now-300001)),{...q,rawHeaders:[...q.rawHeaders,'X-Request-Id','duplicate']},{...q,body:JSON.stringify({...body,live_mode:false})},{...q,body:JSON.stringify({...body,application_id:'18703'})},{...q,body:JSON.stringify({...body,user_id:'18703'})}]){
  assert.equal(inspect(config,bad,now).signalAccepted,false);
 }
 assert.equal(inspect({...config,mode:'production'},q,now).signalAccepted,false);
 assert.equal(inspect({...config,orderId:'ORDTSTFIXTURE'},q,now).signalAccepted,false);
 console.log('PAY187_BOUND_SIGNAL_ONLY_NO_FINANCIAL_AUTHORITY_OK');
});
