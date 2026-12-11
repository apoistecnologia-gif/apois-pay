import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {createDisposableProductionSignalQuarantine} from '../lab/mercadopago-production-signal-quarantine.mjs';
import {candidateProductionOrdersPath as path} from '../lab/mercadopago-production-signal-candidate.mjs';
const id='ORDFIXTUREPAY188',secret='fictional-pay188-quarantine-not-runtime-123',now=1797000000000;
const build=(rid='fixture-0')=>({method:'POST',url:path+'?data.id='+id+'&type=order',rawHeaders:['x-request-id',rid,'x-signature','ts='+now+',v1='+createHmac('sha256',secret).update('id:'+id+';request-id:'+rid+';ts:'+now+';').digest('hex')],body:JSON.stringify({type:'order',api_version:'v1',live_mode:true,application_id:'18801',user_id:'18802',action:'order.processed',data:{id,qr_code:'NEVER_STORE_PAY188_FIXTURE'}})});
const safe=v=>{for(const k of ['networkAllowed','productionEnabled','bankAuthenticated','environmentVerified','settled','accessGranted','renewalApplied','lookupAuthorized'])assert.equal(v[k],false);};
test('PAY188 quarantine keeps only verified synthetic signal identities, replay and bounded capacity survive reopen',()=>{
 const q=createDisposableProductionSignalQuarantine();
 try{
  const req=build();
  const invalid={...req,rawHeaders:['x-request-id','fixture-0','x-signature','ts='+now+',v1='+'0'.repeat(64)]};
  assert.equal(q.accept(invalid,now).signalStored,false);
  assert.equal(q.count(),0);
  const first=q.accept(req,now);safe(first);
  assert.equal(first.assessment,'signed_signal_stored_only');
  assert.equal(first.signalStored,true);
  assert.ok(!JSON.stringify(first).includes('NEVER_STORE_PAY188_FIXTURE'));
  q.reopen();
  const replay=q.accept(req,now);safe(replay);assert.equal(replay.duplicate,true);assert.equal(q.count(),1);
  const body=JSON.parse(req.body);body.data.total_paid_amount='0.01';
  assert.equal(q.accept({...req,body:JSON.stringify(body)},now).duplicate,true);
  assert.equal(q.accept({...req,body:JSON.stringify({...body,live_mode:false})},now).signalStored,false);
  assert.equal(q.accept(req,now+300001).signalStored,false);
  for(let i=1;i<64;i++){const v=q.accept(build('fixture-'+i),now);safe(v);assert.equal(v.signalStored,true);}
  q.reopen();assert.equal(q.count(),64);
  const full=q.accept(build('fixture-overflow'),now);safe(full);assert.equal(full.assessment,'quarantine_capacity_reached');assert.equal(full.signalStored,false);
  assert.equal(q.accept(req,now).duplicate,true);assert.equal(q.count(),64);
  console.log('PAY188_QUARANTINE_DURABLE_REPLAY_AND_BOUNDED_OK');
 }finally{q.close();}
});
