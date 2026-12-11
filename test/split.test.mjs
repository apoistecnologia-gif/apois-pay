import test from 'node:test';
import assert from 'node:assert/strict';
import {calculateSplit} from '../src/split.mjs';
const ride={kind:'ride',totalCents:1500,feeCents:15,feePayerId:'m1',recipients:[{id:'m1',role:'driver',grossCents:1500}]};
const delivery={kind:'delivery',totalCents:3000,feeCents:30,feePayerId:'r1',recipients:[{id:'r1',role:'merchant',grossCents:2500},{id:'e1',role:'courier',grossCents:500}]};
test('corrida sem comissão',()=>assert.equal(calculateSplit(ride).netCents,1485));
test('delivery',()=>assert.deepEqual(calculateSplit(delivery).allocations.map(a=>a.netCents),[2470,500]));
test('mensalidade',()=>assert.equal(calculateSplit({kind:'subscription',totalCents:5990,feeCents:60,feePayerId:'p',recipients:[{id:'p',role:'platform',grossCents:5990}]}).netCents,5930));
test('ordem canônica',()=>assert.deepEqual(calculateSplit(delivery),calculateSplit({...delivery,recipients:[...delivery.recipients].reverse()})));
test('tarifa zero',()=>assert.equal(calculateSplit({...ride,feeCents:0}).netCents,1500));
for(const [name,input] of Object.entries({
  'total divergente':{...ride,totalCents:1501},'tarifa superior':{...delivery,feePayerId:'e1',feeCents:501},
  'negativo':{...ride,feeCents:-1},'fracionário':{...ride,feeCents:1.1},
  'comissão':{...ride,recipients:[...ride.recipients,{id:'p',role:'platform',grossCents:1}]},
  'duplicado':{...delivery,recipients:delivery.recipients.map(r=>({...r,id:'r1'}))},
  'pagador desconhecido':{...ride,feePayerId:'x'},'overflow':{...ride,totalCents:Number.MAX_SAFE_INTEGER+1},
  'modalidade inválida':{...ride,kind:'__proto__'},'entrada nula':null
}))test('rejeita '+name,()=>assert.throws(()=>calculateSplit(input)));
test('conservação em mil divisões',()=>{for(let i=1;i<=1000;i++){const out=calculateSplit({...delivery,totalCents:i+500,feeCents:i%100,recipients:[{id:'r1',role:'merchant',grossCents:i},{id:'e1',role:'courier',grossCents:500}]});assert.equal(out.allocations.reduce((s,r)=>s+r.netCents,0)+out.feeCents,i+500);}});
test('não representa pagamento real',()=>assert.equal(calculateSplit(ride).status,'calculated_only'));
