import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {openStore} from '../src/store.mjs';
const config={environment:'hml',confirmTestWebhook:true,secret:'fixture-inbox-secret-not-a-real-key',applicationId:'10001',sellerId:'10002'};
function event(requestId='fixture-delivery-one',orderId='ORDINBOXTEST1',secret=config.secret){
 const ts=String(Date.now());const digest=createHmac('sha256',secret).update('id:'+orderId+';request-id:'+requestId+';ts:'+ts+';').digest('hex');
 return {method:'POST',url:'/webhooks/mercadopago/orders/test?data.id='+orderId+'&type=order',rawHeaders:['X-Signature','ts='+ts+',v1='+digest,'X-Request-Id',requestId],body:JSON.stringify({type:'order',api_version:'v1',action:'order.processed',live_mode:false,application_id:'10001',user_id:'10002',data:{id:orderId,status:'processed',extra:'not-stored'}})};
}
test('SQLite: verified quarantine only, atomic audit rollback, delivery deduplication, resource coalescing and reopen',()=>{
 const dir=mkdtempSync(join(tmpdir(),'apois-webhook-'));const path=join(dir,'hml.sqlite');let s=openStore(path),db;
 try{
  db=new DatabaseSync(path);
  const count=table=>db.prepare('SELECT count(*) n FROM '+table).get().n;
  const a=event(),b=event('fixture-delivery-two');
  assert.equal(s.quarantineMercadoPagoWebhook(config,event('invalid','ORDINBOXTEST1','wrong-key')).notificationStored,false);assert.equal(count('mp_hml_webhook_resources'),0);
  db.exec("CREATE TRIGGER fail_inbox_audit BEFORE INSERT ON audit WHEN NEW.action='monthly.mp_webhook_quarantined' BEGIN SELECT RAISE(ABORT,'fixture rollback'); END;");
  assert.throws(()=>s.quarantineMercadoPagoWebhook(config,a));assert.equal(count('mp_hml_webhook_resources'),0);assert.equal(count('mp_hml_webhook_deliveries'),0);db.exec('DROP TRIGGER fail_inbox_audit');
  const r=s.quarantineMercadoPagoWebhook(config,a);assert.equal(r.notificationStored,true);assert.equal(r.coalesced,false);assert.equal(r.lookupPending,true);
  for(const k of ['workerEnabled','bankAuthenticated','environmentVerified','settled','accessGranted','productionEnabled'])assert.equal(r[k],false);
  assert.equal(s.quarantineMercadoPagoWebhook(config,a).replayed,true);
  assert.equal(s.quarantineMercadoPagoWebhook(config,b).coalesced,true);
  assert.equal(count('mp_hml_webhook_resources'),1);assert.equal(count('mp_hml_webhook_deliveries'),2);
  assert.ok(!JSON.stringify(r).includes('ORDINBOXTEST1'));assert.ok(!JSON.stringify(r).includes(config.secret));
  assert.equal(Object.keys(db.prepare('SELECT * FROM mp_hml_webhook_deliveries').get()).sort().join(','),'created_at,delivery_key,resource_key');
  for(const table of ['mp_hml_webhook_resources','mp_hml_webhook_deliveries']){
   assert.throws(()=>db.exec('DELETE FROM '+table));assert.throws(()=>db.exec('INSERT OR REPLACE INTO '+table+' SELECT * FROM '+table));
  }
  db.close();db=null;s.close();s=null;s=openStore(path);assert.equal(s.quarantineMercadoPagoWebhook(config,a).replayed,true);assert.equal(s.quarantineMercadoPagoWebhook(config,event('fixture-delivery-three')).coalesced,true);
 }finally{if(db)db.close();if(s)s.close();rmSync(dir,{recursive:true,force:true});}
});

test('SQLite: claim journal serializes inspection, preserves newer deliveries, fences stale completion and persists',async()=>{
 const {mpLookupResourceKey}=await import('../src/mercadopago-webhook-inbox.mjs');
 const {lookupDecision}=await import('../src/mercadopago-lookup-journal.mjs');
 const dir=mkdtempSync(join(tmpdir(),'apois-lookup-'));const path=join(dir,'hml.sqlite');let s=openStore(path),db;
 try{
  const resourceKey=mpLookupResourceKey({...config,orderId:'ORDINBOXTEST1'});
  assert.equal(s.claimMercadoPagoLookup(resourceKey).assessment,'resource_missing');
  s.quarantineMercadoPagoWebhook(config,event());
  const a=s.claimMercadoPagoLookup(resourceKey);assert.equal(a.generation,1);assert.equal(a.claimed,true);assert.equal(s.claimMercadoPagoLookup(resourceKey).assessment,'lease_active');
  s.quarantineMercadoPagoWebhook(config,event('lookup-second'));
  const p={resourceKey,token:a.token,outcome:'inspection_recorded'};
  assert.equal(s.completeMercadoPagoLookup(p).newerDeliveries,true);assert.equal(s.completeMercadoPagoLookup(p).replayed,true);
  const b=s.claimMercadoPagoLookup(resourceKey);assert.equal(b.generation,2);assert.equal(s.completeMercadoPagoLookup(p).assessment,'claim_stale');
  assert.throws(()=>s.completeMercadoPagoLookup({...p,token:b.token,outcome:'settled'}));
  assert.equal(s.completeMercadoPagoLookup({resourceKey,token:b.token,outcome:'inspection_recorded'}).settled,false);
  s.close();s=null;s=openStore(path);assert.equal(s.claimMercadoPagoLookup(resourceKey).assessment,'inspection_current');
  s.quarantineMercadoPagoWebhook(config,event('lookup-third'));const c=s.claimMercadoPagoLookup(resourceKey);assert.equal(c.generation,3);
  assert.equal(s.completeMercadoPagoLookup({resourceKey,token:c.token,outcome:'manual_review'}).completionStored,true);
  s.quarantineMercadoPagoWebhook(config,event('lookup-fourth'));assert.equal(s.claimMercadoPagoLookup(resourceKey).assessment,'manual_review');
  const old={attempt_no:1,generation:1,expires_ms:31000};assert.equal(lookupDecision(1,old,31000).attemptNo,2);assert.equal(lookupDecision(2,old,30999).assessment,'lease_active');
  assert.equal(lookupDecision(1,{...old,outcome:'retry_required',completed_ms:2000},31999).assessment,'retry_cooldown');
  db=new DatabaseSync(path);for(const table of ['mp_hml_lookup_claims','mp_hml_lookup_results']){assert.throws(()=>db.exec('DELETE FROM '+table));assert.throws(()=>db.exec('INSERT OR REPLACE INTO '+table+' SELECT * FROM '+table));}
 }finally{if(db)db.close();if(s)s.close();rmSync(dir,{recursive:true,force:true});}
});

test('SQLite: repeated order notifications cannot change existing monthly reservations or create C6 renewal events',()=>{
 const dir=mkdtempSync(join(tmpdir(),'apois-monthly-notifications-'));const path=join(dir,'hml.sqlite');let s=openStore(path),db;
 try{
  const input={partnerId:'hml-webhook-monthly-driver',period:'2026-12',dueDate:'2026-12-15',planId:'driver',provider:'mercadopago'};
  const a=s.reserveMonthlyPix(input),b=s.reserveMonthlyPix({...input,period:'2027-01',dueDate:'2027-01-15'});
  const fields=r=>({reference:r.reference,snapshotHash:r.snapshotHash,externalReference:r.externalReference,amountCents:r.amountCents,orderId:'hml-mp-order-monthlydec',paymentId:'hml-mp-payment-monthlydec'});
  s.bindMonthlyPixFixture(fields(a));
  assert.throws(()=>s.bindMonthlyPixFixture({...fields(b),paymentId:'hml-mp-payment-monthlyjan'}));
  assert.throws(()=>s.bindMonthlyPixFixture({...fields(b),orderId:'hml-mp-order-monthlyjan'}));
  s.bindMonthlyPixFixture({...fields(b),orderId:'hml-mp-order-monthlyjan',paymentId:'hml-mp-payment-monthlyjan'});
  db=new DatabaseSync(path);
  const tables=['c6_subscriptions','c6_subscription_events','c6_subscription_renewals','monthly_pix_reservations','monthly_pix_fixture_bindings'];
  const snapshot=()=>tables.map(t=>db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all());
  const before=snapshot(),first=event('monthly-replay-one','ORDMONTHLYSYNTHETIC');
  for(const req of [first,first,event('monthly-replay-two','ORDMONTHLYSYNTHETIC'),event('monthly-replay-three','ORDMONTHLYSYNTHETIC')]){
   const r=s.quarantineMercadoPagoWebhook(config,req);
   assert.equal(r.notificationStored,true);
   for(const k of ['workerEnabled','bankAuthenticated','settled','accessGranted'])assert.equal(r[k],false);
  }
  assert.deepEqual(snapshot(),before);
  assert.equal(db.prepare('SELECT count(*) n FROM mp_hml_webhook_resources').get().n,1);
  assert.equal(db.prepare('SELECT count(*) n FROM mp_hml_webhook_deliveries').get().n,3);
  assert.equal(s.reserveMonthlyPix(input).replayed,true);
  assert.equal(s.bindMonthlyPixFixture(fields(a)).replayed,true);
  assert.deepEqual(snapshot(),before);
 }finally{if(db)db.close();if(s)s.close();rmSync(dir,{recursive:true,force:true});}
});
