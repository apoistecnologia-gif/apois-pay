import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {setTimeout as sleep} from 'node:timers/promises';
import {openStore,Conflict} from '../src/store.mjs';
import {makeServer} from '../src/server.mjs';
import {simulate} from '../src/financial.mjs';
import {ledgerCsv} from '../src/ledger.mjs';
import {quoteProfile} from '../src/tariff-catalog.mjs';
import {createSimulatorWorker} from '../src/simulator-worker.mjs';
const input={reference:'hml-ledger-order',kind:'delivery',totalCents:1000,feeCents:0,feePayerId:'hml-merchant',recipients:[{id:'hml-merchant',role:'merchant',grossCents:700},{id:'hml-courier',role:'courier',grossCents:300}]};
const profile={id:'hml-profile',version:1,kind:'delivery',fixedCents:5,basisPoints:100,payerRole:'merchant'};
function setup(){const s=openStore(':memory:');s.register({id:'hml-merchant',role:'merchant'});s.register({id:'hml-courier',role:'courier'});const op=s.create(input,'hml-key').operation;s.drain();s.ingest({eventId:'hml-settle',evidence:{...simulate(op),status:'settled',allocations:op.allocations.map(a=>({recipientId:a.recipientId,netCents:a.netCents}))}});return {s,op};}
const adj=(op,id,amountCents,allocations,type='refund')=>({adjustmentId:id,operationReference:op.reference,providerReference:'sim-'+op.id,type,amountCents,currency:'BRL',...(allocations?{allocations}:{})});
test('livro financeiro: ajustes explícitos, teto por recebedor e replay canônico',t=>{
 const {s,op}=setup();t.after(()=>s.close());
 const a=adj(op,'a',300,[{recipientId:'hml-courier',amountCents:200},{recipientId:'hml-merchant',amountCents:100}]);
 s.recordAdjustment(a);assert.equal(s.recordAdjustment({...a,allocations:[...a.allocations].reverse()}).replayed,true);
 assert.throws(()=>s.recordAdjustment(adj(op,'b',101,[{recipientId:'hml-courier',amountCents:101}])),Conflict);
 assert.throws(()=>s.recordAdjustment(adj(op,'b',1,[{recipientId:'hml-other',amountCents:1}])),Conflict);
 assert.throws(()=>s.recordAdjustment(adj(op,'b',10,[{recipientId:'hml-courier',amountCents:9}])));
 s.recordAdjustment(adj(op,'b',100,[{recipientId:'hml-courier',amountCents:100}],'chargeback'));
 const l=s.ledger(op.id);assert.equal(l.items[1].unadjustedGrossCents,0);assert.equal(l.items[0].unadjustedGrossCents,600);assert.equal(l.custody,false);assert.equal(l.grossCents,1000);
 assert.equal(l.refundCents,300);assert.equal(l.chargebackCents,100);assert.equal(l.state,'manual_review');
});
test('ajuste legado sem distribuição não é atribuído automaticamente',t=>{
 const {s,op}=setup();t.after(()=>s.close());s.recordAdjustment(adj(op,'legacy',50));
 const l=s.ledger(op.id);assert.equal(l.allocationComplete,false);assert.equal(l.unallocatedCents,50);assert.ok(l.items.every(x=>x.unadjustedGrossCents===null));
 assert.throws(()=>s.recordAdjustment(adj(op,'new',1,[{recipientId:'hml-merchant',amountCents:1}])),Conflict);
});
test('perfis de tarifa imutáveis, sequenciais, e cotação reproduzível',t=>{
 const s=openStore(':memory:');t.after(()=>s.close());
 assert.throws(()=>s.registerTariff({...profile,version:2}),Conflict);
 assert.equal(s.registerTariff(profile).replayed,false);assert.equal(s.registerTariff(profile).replayed,true);
 assert.throws(()=>s.registerTariff({...profile,fixedCents:9}),Conflict);
 s.registerTariff({...profile,version:2,fixedCents:10});
 const {reference,...operation}=input;
 assert.equal(quoteProfile(operation,s.getTariff(profile.id,1)).split.feeCents,15);
 assert.equal(quoteProfile(operation,s.getTariff(profile.id,2)).split.feeCents,20);
 assert.equal(s.listTariffs(profile.id,1).length,1);
});
test('CSV protege células de fórmula e preserva campos não distribuídos',()=>{
 const csv=ledgerCsv({operationId:'id',reference:'=1+1',kind:'delivery',state:'manual_review',unallocatedCents:5,mode:'simulation_only',items:[{recipientId:'r',role:'merchant',grossCents:100,feeCents:1,netCents:99,refundCents:0,chargebackCents:0,unadjustedGrossCents:null}]});
 assert.ok(csv.includes('"\'=1+1"'));assert.ok(csv.includes('"0","","5"'));assert.ok(csv.endsWith('\r\n'));
});
test('API: livro e exportação somente admin/auditor; cadastro de tarifa somente admin',async t=>{
 const {s,op}=setup();const keys={admin:'test-admin-'+ 'a'.repeat(32),auditor:'test-auditor-'+ 'b'.repeat(32),deliveries:'test-delivery-'+ 'c'.repeat(32)};
 const server=makeServer({store:s,tokens:keys});server.listen(0,'127.0.0.1');await once(server,'listening');t.after(async()=>{await new Promise(resolve=>server.close(resolve));s.close();});
 const root='http://127.0.0.1:'+server.address().port;
 const req=(path,role,data)=>fetch(root+path,{method:data?'POST':'GET',headers:{Authorization:'Bearer '+keys[role],...(data?{'Content-Type':'application/json'}:{})},...(data?{body:JSON.stringify(data)}:{})});
 assert.equal((await req('/v1/ledger/'+op.id,'deliveries')).status,403);
 const csv=await req('/v1/ledger/'+op.id+'?format=csv','auditor');assert.equal(csv.status,200);assert.match(csv.headers.get('content-type'),/text\/csv/);assert.match(await csv.text(),/hml-merchant/);
 assert.equal((await req('/v1/tariff-profiles','auditor',profile)).status,403);
 assert.equal((await req('/v1/tariff-profiles','admin',profile)).status,201);
 const {reference,...operation}=input;
 const q=await req('/v1/tariffs/quote-profile','deliveries',{operation,id:profile.id,version:1});assert.equal(q.status,200);assert.equal((await q.json()).split.feeCents,15);
});
test('worker local: falha transitória, retomada, sem execução sobreposta e parada',async()=>{
 let calls=0,active=0,peak=0;
 const worker=createSimulatorWorker({intervalMs:100,maxBackoffMs:200,store:{async drain(){calls++;active++;peak=Math.max(peak,active);try{if(calls===1)throw Error('transient');return {id:'job'};}finally{active--;}}}});
 worker.start();try{for(let i=0;i<60&&worker.status().processed===0;i++)await sleep(25);assert.ok(worker.status().processed>=1);assert.equal(worker.status().consecutiveFailures,0);assert.ok(worker.status().lastFailureAt);assert.equal(peak,1);}finally{await worker.stop();}
 const stopped=calls;await sleep(150);assert.equal(calls,stopped);assert.equal(worker.status().enabled,false);
});
