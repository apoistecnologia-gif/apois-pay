import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {catalog,getCase,modules} from '../src/c6/catalog.mjs';
import {buildRequest,createC6Adapter,deriveC6Txid} from '../src/c6/adapter.mjs';
import {createC6MtlsTransport} from '../src/c6/transport.mjs';
import {createC6Auth} from '../src/c6/auth.mjs';
import {createC6MockTransport,runC6Mock,mockScopes} from '../src/c6/mock.mjs';
import {projectSyntheticSubscription,compareSyntheticReceipt} from '../src/c6/finance.mjs';
import {makeServer} from '../src/server.mjs';
import {openStore} from '../src/store.mjs';
import {totpAt} from '../src/admin-security.mjs';
const buffer=o=>Buffer.from(JSON.stringify(o));
test('roteiro C6: 63 resultados e C_06 sem procedimento, oito APIs, identificadores únicos',()=>{
 assert.equal(catalog.length,64);assert.equal(new Set(catalog.map(c=>c.code)).size,64);assert.equal(modules.length,8);
 assert.deepEqual(Object.fromEntries(modules.map(m=>[m,catalog.filter(c=>c.module===m).length])),{auth:1,schedule:6,checkout:8,statement:2,pix:24,receivables:2,automatic:15,bolepix:6});
 assert.equal(getCase('C_06').expected,null);assert.equal(getCase('AP_05').method,null);assert.equal(getCase('C_0502').method,null);
});
test('C6 fail-closed: produção, sandbox não confirmado, transporte externo',()=>{
 for(const environment of ['production','sandbox'])assert.throws(()=>createC6MtlsTransport({enabled:true,environment,origin:'https://example.invalid',crtPath:'a',keyPath:'b'}),/bloqueado/);
 assert.throws(()=>createC6Adapter({transport:{mode:'sandbox'},clientId:'x',clientSecret:'y'}));
});
test('C6 request contracts: params, dates, filters, no PAN, no arbitrary URL',()=>{
 assert.equal(buildRequest('P_01_04',{params:{txid:'hml-tx'}}).path,'/pix/cob/hml-tx');
 assert.equal(buildRequest('C_07',{query:{amount:'1000',brand_name:'VISA'}}).path,'/checkouts/tax-rate-simulator?amount=1000&brand_name=VISA');
 assert.throws(()=>buildRequest('C_07',{query:{amount:0}}));
 assert.throws(()=>buildRequest('P_01_04',{params:{txid:'../transfer'}}));
 assert.throws(()=>buildRequest('E_02',{query:{start_date:'2026-01-01',end_date:'2026-02-02'}}));
 assert.throws(()=>buildRequest('E_02',{query:{start_date:'2026-02-30',end_date:'2026-03-05'}}));
 assert.throws(()=>buildRequest('C_01',{body:{amount:100,payment:{card_number:'not-allowed'}}}));
 assert.throws(()=>buildRequest('C_01',{body:{amount:100}}));
 assert.throws(()=>buildRequest('C_07',{query:{amount:100,redirect:'https://example.invalid'}}));
 assert.equal(deriveC6Txid('hml-order').length,32);assert.equal(deriveC6Txid('hml-order'),deriveC6Txid('hml-order'));assert.notEqual(deriveC6Txid('hml-other'),deriveC6Txid('hml-order'));
});
test('C6 OAuth: form, single-flight, refresh, scope and no token in status',async()=>{
 let now=100000,calls=0;
 const transport=createC6MockTransport({respond:req=>{assert.equal(req.path,'/auth');calls++;assert.equal(req.headers['Content-Type'],'application/x-www-form-urlencoded');assert.equal(new URLSearchParams(req.body).get('grant_type'),'client_credentials');return {status:200,body:buffer({access_token:'mock-token-'+calls,expires_in:300,token_type:'Bearer',scope:'statement.read'})};}});
 const auth=createC6Auth({transport,clientId:'mock-id',clientSecret:'mock-secret',clock:()=>now});
 const [a,b]=await Promise.all([auth.authorization('statement.read'),auth.authorization('statement.read')]);assert.equal(a,b);assert.equal(calls,1);assert.equal((await auth.status()).access_token,undefined);
 await assert.rejects(auth.authorization('pix.write'),e=>e.status===403);
 now+=271000;assert.notEqual(await auth.authorization('statement.read'),a);assert.equal(calls,2);
});
test('C6 401 retry only GET; writes not automatically repeated, module denial',async()=>{
 let reads=0,writes=0;
 const transport=createC6MockTransport({respond:req=>req.path==='/auth'?null:req.method==='GET'?{status:++reads===1?401:200,body:buffer({mock:true})}:{status:(writes++,401),body:buffer({mock:true})}});
 const adapter=createC6Adapter({transport,clientId:'mock-id',clientSecret:'mock-secret',allowedModules:['statement','pix']});
 assert.equal((await adapter.execute('E_01')).status,200);assert.equal(reads,2);
 assert.equal((await adapter.execute('P_04_01',{body:{tipoCob:'hml-fixture'}})).status,401);assert.equal(writes,1);
 await assert.rejects(adapter.execute('C_07',{query:{amount:100}}),/autorizado/);
 await assert.rejects(adapter.execute('P_06_01'),/pendente/);
});
test('C6 scope refusal before request and 403 no retry',async()=>{
 let calls=0;const t=createC6MockTransport({scopes:['statement.read'],respond:req=>req.path==='/auth'?null:{status:(calls++,403),body:buffer({mock:true})}});
 const a=createC6Adapter({transport:t,clientId:'x',clientSecret:'y',allowedModules:['statement','pix']});
 await assert.rejects(a.execute('P_01_04',{params:{txid:'hml-x'}}),e=>e.status===403);assert.equal(calls,0);
 assert.equal((await a.execute('E_01')).status,403);assert.equal(calls,1);
});
test('C6 full mock catalog: no false bank evidence, blocked ambiguity, no token',async()=>{
 const results=await Promise.all(catalog.map(c=>runC6Mock(c.code)));
 assert.equal(results.length,64);assert.ok(results.every(x=>x.mode==='simulated'));
 assert.equal(results.filter(x=>x.status==='failed').length,0);
 assert.ok(results.filter(x=>x.status==='blocked').length>=8);
 const auth=results.find(x=>x.code==='AT_01');assert.equal(auth.status,'passed');assert.ok(!JSON.stringify(auth).includes('access_token'));
});
test('C6 internal synthetic monthly consent, matching and dedup; no settlement',()=>{
 const e={mode:'simulated',reference:'hml-month',amountCents:9000,currency:'BRL',e2eId:'hml-e2e'};
 const input={kind:'subscription',reference:'hml-month',amountCents:9000,consent:'granted'};
 assert.equal(projectSyntheticSubscription({...input,receipts:[e,e]}).matched,1);
 assert.equal(projectSyntheticSubscription({...input,receipts:[e,{...e,amountCents:8000}]}).status,'manual_review');
 assert.equal(projectSyntheticSubscription({...input,consent:'pending',receipts:[e]}).review,true);
 assert.equal(projectSyntheticSubscription({...input,receipts:[e]}).settled,false);
 assert.throws(()=>projectSyntheticSubscription({...input,kind:'ride'}));
 assert.throws(()=>compareSyntheticReceipt({mode:'simulation_only',reference:'hml-month',amountCents:9000},{...e,mode:'bank'}));
});
test('C6 API: admin individual only mock, auditor read-only, service denied',async t=>{
 const s=openStore(':memory:'),admin={id:'hml-op-c6-admin',role:'admin',token:'mock-admin-'+ 'a'.repeat(32),totpHex:'11'.repeat(20)},auditor={id:'hml-op-c6-auditor',role:'auditor',token:'mock-auditor-'+ 'b'.repeat(32),totpHex:'22'.repeat(20)},rides='mock-rides-'+ 'c'.repeat(32);
 const server=makeServer({store:s,operators:[admin,auditor],tokens:{rides},strict:true,loginLimit:10});server.listen(0,'127.0.0.1');await once(server,'listening');t.after(async()=>{await new Promise(resolve=>server.close(resolve));s.close();});
 const root='http://127.0.0.1:'+server.address().port;
 const req=(path,token,body)=>fetch(root+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
 async function login(u){return (await (await req('/v1/admin/session',u.token,{code:totpAt(u.totpHex,Math.floor(Date.now()/30000))})).json()).token;}
 const a=await login(admin),b=await login(auditor);
 const base='/v1/providers/c6bank/';
 assert.equal((await req('/v1/monthly-plans',rides)).status,403);const plans=await (await req('/v1/monthly-plans',b)).json();assert.deepEqual(plans.plans.map(x=>x.monthlyCents),[9990,6990,4990]);assert.equal(plans.controls.accessEnforcementEnabled,false);assert.equal((await req('/v1/monthly-plans',a)).status,200);
 const validity='/v1/monthly-validity-preview?'+new URLSearchParams({asOf:'2026-12-15T12:00:00.000Z',paidThrough:'2026-12-15T12:00:00.000Z',profile:'ready',receipt:'hypothetical_valid',stage:'active_ride'});assert.equal((await req(validity,rides)).status,403);const vv=await (await req(validity,b)).json();assert.equal(vv.continueExistingRide,true);assert.equal(vv.accessGranted,false);assert.equal(vv.hypotheticalEligible,false);assert.equal((await req(validity+'&profile=ready',a)).status,400);
 assert.equal((await req('/v1/monthly-notice-preview?leadDays=7',rides)).status,403);assert.equal((await req('/v1/monthly-notice-preview',b)).status,400);assert.equal((await req('/v1/monthly-notice-preview?leadDays=31',b)).status,400);assert.equal((await req('/v1/monthly-notice-preview?leadDays=3&leadDays=7',b)).status,400);
 const today=new Date().toISOString().slice(0,10),due={reference:'hml-preview-month',partnerId:'hml-preview-partner',period:today.slice(0,7),dueDate:today,amountCents:1234};
 assert.equal((await req(base+'readiness',rides)).status,403);
 const readiness=await (await req(base+'readiness',b)).json();assert.equal(readiness.officialCases,64);assert.equal(readiness.authenticatedTests,0);const historic=readiness.historicalHomologation;assert.equal(historic.observed,14);assert.equal(historic.locallyValidated,10);assert.equal(historic.divergentOrUnconfirmed,4);assert.equal(historic.bankApprovalVerified,false);assert.equal(historic.receiptVerified,false);assert.deepEqual(historic.modules.filter(x=>x.priority==='phase_1').map(x=>x.module).sort(),['auth','pix','statement']);assert.equal(historic.modules.find(x=>x.module==='automatic').priority,'phase_2');assert.equal(readiness.productionEnabled,false);
 assert.equal((await req(base+'test-local',b,{code:'AT_01'})).status,403);
 assert.equal((await req(base+'test-local',a,{code:'INVALID',attemptId:'hml-invalid'})).status,400);
 const result=await (await req(base+'test-local',a,{code:'AT_01',attemptId:'hml-attempt-api'})).json();assert.equal(result.mode,'simulated');assert.equal(result.status,'passed');assert.equal(result.actor,admin.id);
 const replay=await (await req(base+'test-local',a,{code:'AT_01',attemptId:'hml-attempt-api'})).json();assert.equal(replay.replayed,true);
 assert.equal((await req(base+'test-local',a,{code:'C_07',attemptId:'hml-attempt-api'})).status,409);
 assert.equal((await (await req(base+'history',b)).json()).items.length,1);
 assert.equal((await req(base+'history',rides)).status,403);
 const sub={reference:'hml-api-month',partnerId:'hml-api-partner',period:'2026-12',amountCents:9900,dueDate:'2026-12-15'};
 assert.equal((await req(base+'subscriptions',b,sub)).status,403);assert.equal((await req(base+'subscriptions',a,sub)).status,201);
 assert.equal((await req(base+'subscriptions/consent',a,{eventId:'hml-api-consent',reference:sub.reference,consent:'granted'})).status,201);
 assert.equal((await req(base+'subscriptions/receipt',a,{eventId:'hml-api-receipt',reference:sub.reference,e2eId:'hml-api-e2e',amountCents:9900})).status,201);
 const monthly=(await (await req(base+'subscriptions',b)).json()).items[0];assert.equal(monthly.status,'matched_simulated');assert.equal(monthly.settled,false);
 const renewal={...sub,reference:'hml-api-next-month',previousReference:sub.reference,period:'2027-01',dueDate:'2027-01-15',amountCents:10000};assert.equal((await req(base+'subscriptions/renew',b,renewal)).status,403);assert.equal((await req(base+'subscriptions/renew',rides,renewal)).status,403);const renewed=await req(base+'subscriptions/renew',a,renewal);assert.equal(renewed.status,201);const v=await renewed.json();assert.equal(v.consent,'pending');assert.equal(v.previousReference,sub.reference);assert.equal(v.accessPreview.enforcementEnabled,false);assert.equal((await req(base+'subscriptions/renew',a,renewal)).status,200);
 const filtered=await (await req(base+'subscriptions?partnerId='+sub.partnerId+'&limit=1',b)).json();assert.equal(filtered.items.length,1);assert.ok(filtered.next);const page2=await (await req(base+'subscriptions?partnerId='+sub.partnerId+'&limit=1&after='+filtered.next,b)).json();assert.equal(page2.items.length,1);assert.equal(page2.next,null);
 const hist=await (await req(base+'subscriptions/'+sub.reference+'/history?limit=1',b)).json();assert.equal(hist.items[0].type,'consent');assert.ok(hist.next);const hist2=await (await req(base+'subscriptions/'+sub.reference+'/history?after='+hist.next,b)).json();assert.equal(hist2.items[0].type,'receipt');assert.equal(hist2.items[0].amountCents,9900);assert.equal(hist2.bankAuthenticated,false);assert.equal((await req(base+'subscriptions/consent',a,{eventId:'hml-api-revoke',reference:sub.reference,consent:'revoked'})).status,201);const revoked=(await (await req(base+'subscriptions?partnerId='+sub.partnerId+'&period='+sub.period,b)).json()).items[0];assert.equal(revoked.reconciliation,'matched_simulated');assert.equal(revoked.status,'manual_review');assert.equal(revoked.accessPreview.enforcementEnabled,false);assert.equal((await req(base+'subscriptions',a,due)).status,201);const preview=await (await req('/v1/monthly-notice-preview?leadDays=1&partnerId='+due.partnerId,b)).json();assert.equal(preview.items.length,1);assert.equal(preview.items[0].classification,'candidate_preview');assert.equal(preview.scheduled,false);
 const secondDue={...due,reference:'hml-preview-month2',partnerId:'hml-preview-partner2'};assert.equal((await req(base+'subscriptions',a,secondDue)).status,201);const notice1=await (await req('/v1/monthly-notice-preview?leadDays=1&limit=1',b)).json();assert.equal(notice1.items.length,1);assert.ok(notice1.next);const notice2=await (await req('/v1/monthly-notice-preview?leadDays=1&limit=1&after='+encodeURIComponent(notice1.next),b)).json();assert.equal(notice2.items.length,1);assert.notEqual(notice2.items[0].reference,notice1.items[0].reference);assert.equal(notice2.dueFrom,notice1.dueFrom);assert.equal((await req('/v1/monthly-notice-preview?leadDays=3&after='+encodeURIComponent(notice1.next),b)).status,400);assert.equal((await req(base+'subscriptions?dueFrom='+today+'&dueTo='+today+'&partnerId='+due.partnerId,b)).status,200);
 assert.equal((await req(base+'subscriptions/'+sub.reference+'/history',rides)).status,403);assert.equal((await req(base+'subscriptions?limit=0',b)).status,400);assert.equal((await req(base+'subscriptions?period=2026-12&period=2027-01',b)).status,400);
});
