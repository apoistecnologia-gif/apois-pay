import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createHmac} from 'node:crypto';
import {makeServer} from '../src/server.mjs';
import {openStore} from '../src/store.mjs';
import {hmlConfig} from '../src/hml-config.mjs';
const token='server-test-token-abcdefghijklmnopqrstuvwxyz-123';
const secret='synthetic-server-webhook-secret-not-real';
const operator={id:'hml-op-mp-test',role:'admin',token:'operator-token-'+ 'x'.repeat(36),totpHex:'ab'.repeat(20)};
test('HML config keeps Mercado Pago ingress disabled by default and validates explicit TEST opt-in',()=>{
 const base={APOIS_PAY_HML_OPERATORS_JSON:JSON.stringify([operator])};
 const disabled=hmlConfig(base);assert.equal(disabled.mercadoPagoWebhook.enabled,false);
 const enabled=hmlConfig({...base,APOIS_PAY_MERCADOPAGO_TEST_WEBHOOK_ENABLED:'true',APOIS_PAY_MERCADOPAGO_TEST_WEBHOOK_CONFIRM:'true',APOIS_PAY_MERCADOPAGO_TEST_WEBHOOK_SECRET:secret,APOIS_PAY_MERCADOPAGO_TEST_APPLICATION_ID:'70001',APOIS_PAY_MERCADOPAGO_TEST_SELLER_ID:'70002'});
 assert.equal(enabled.mercadoPagoWebhook.enabled,true);assert.equal(enabled.mercadoPagoWebhook.environment,'hml');
 assert.throws(()=>hmlConfig({...base,APOIS_PAY_MERCADOPAGO_TEST_WEBHOOK_ENABLED:'true',APOIS_PAY_MERCADOPAGO_TEST_WEBHOOK_SECRET:secret,APOIS_PAY_MERCADOPAGO_TEST_APPLICATION_ID:'70001',APOIS_PAY_MERCADOPAGO_TEST_SELLER_ID:'70002'}));
 assert.throws(()=>hmlConfig({...base,APOIS_PAY_MERCADOPAGO_TEST_WEBHOOK_ENABLED:'true',APOIS_PAY_MERCADOPAGO_TEST_WEBHOOK_CONFIRM:'true',APOIS_PAY_MERCADOPAGO_TEST_WEBHOOK_SECRET:operator.token,APOIS_PAY_MERCADOPAGO_TEST_APPLICATION_ID:'70001',APOIS_PAY_MERCADOPAGO_TEST_SELLER_ID:'70002'}));
 assert.throws(()=>hmlConfig({...base,APOIS_PAY_MERCADOPAGO_TEST_WEBHOOK_ENABLED:'true',APOIS_PAY_MERCADOPAGO_TEST_WEBHOOK_CONFIRM:'true',APOIS_PAY_MERCADOPAGO_TEST_WEBHOOK_SECRET:secret,APOIS_PAY_MERCADOPAGO_TEST_APPLICATION_ID:'0',APOIS_PAY_MERCADOPAGO_TEST_SELLER_ID:'70002'}));
 assert.throws(()=>hmlConfig({...base,APOIS_PAY_MERCADOPAGO_TEST_WEBHOOK_ENABLED:'true',APOIS_PAY_MERCADOPAGO_TEST_WEBHOOK_CONFIRM:'true',APOIS_PAY_MERCADOPAGO_TEST_WEBHOOK_SECRET:'é'.repeat(40),APOIS_PAY_MERCADOPAGO_TEST_APPLICATION_ID:'70001',APOIS_PAY_MERCADOPAGO_TEST_SELLER_ID:'70002'}));
});
test('loopback API wires the dedicated Orders TEST path only after explicit opt-in; no API bearer needed',async t=>{
 const store=openStore(':memory:');const config={enabled:true,environment:'hml',confirmTestWebhook:true,secret,applicationId:'71001',sellerId:'71002'};
 const server=makeServer({store,token,mercadoPagoWebhookConfig:config});
 server.listen(0,'127.0.0.1');await once(server,'listening');t.after(async()=>{await new Promise(resolve=>server.close(resolve));store.close();});
 const root='http://127.0.0.1:'+server.address().port,orderId='ORDSERVERINGRESS01',rid='server-ingress-001',ts=String(Date.now());
 const sig=createHmac('sha256',secret).update('id:'+orderId+';request-id:'+rid+';ts:'+ts+';').digest('hex');
 const payload={type:'order',api_version:'v1',action:'order.processed',live_mode:false,application_id:config.applicationId,user_id:config.sellerId,data:{id:orderId,status:'processed',status_detail:'accredited'}};
 const headers={'Content-Type':'application/json','X-Request-Id':rid,'X-Signature':'ts='+ts+',v1='+sig};
 const url='/webhooks/mercadopago/orders/test?data.id='+orderId+'&type=order';
 let r=await fetch(root+url,{method:'POST',headers,body:JSON.stringify(payload)});assert.equal(r.status,200);assert.deepEqual(await r.json(),{received:true});
 r=await fetch(root+url,{method:'POST',headers,body:JSON.stringify(payload)});assert.equal(r.status,200);
 r=await fetch(root+url,{method:'POST',headers:{...headers,'X-Signature':'ts='+ts+',v1='+'0'.repeat(64)},body:JSON.stringify(payload)});assert.equal(r.status,401);
 r=await fetch(root+url,{method:'GET'});assert.equal(r.status,405);
});
test('server refuses a webhook secret reused as an API bearer token',()=>{
 const store=openStore(':memory:');try{assert.throws(()=>makeServer({store,token,mercadoPagoWebhookConfig:{enabled:true,environment:'hml',confirmTestWebhook:true,secret:token,applicationId:'71001',sellerId:'71002'}}));}finally{store.close();}
});
test('loopback API keeps Orders TEST path unavailable when configuration is absent',async t=>{
 const store=openStore(':memory:');const server=makeServer({store,token});
 server.listen(0,'127.0.0.1');await once(server,'listening');t.after(async()=>{await new Promise(resolve=>server.close(resolve));store.close();});
 const root='http://127.0.0.1:'+server.address().port;
 const r=await fetch(root+'/webhooks/mercadopago/orders/test?data.id=ORDDISABLED1&type=order',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
 assert.equal(r.status,404);
});
