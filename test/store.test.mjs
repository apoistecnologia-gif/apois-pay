import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openStore,Conflict,Missing} from '../src/store.mjs';
const input={reference:'ride-1',kind:'ride',totalCents:1500,feeCents:15,feePayerId:'driver-1',recipients:[{id:'driver-1',role:'driver',grossCents:1500}]};
function setup(t){const s=openStore(':memory:');t.after(()=>s.close());return s;}
test('cadastro e idempotência',t=>{const s=setup(t);s.register({id:'driver-1',role:'driver'});const a=s.create(input,'key-1');const b=s.create(input,'key-1');assert.equal(a.replayed,false);assert.equal(b.replayed,true);assert.deepEqual(a.operation,b.operation);assert.equal(s.listAudit().length,2);});
test('chave com dados diferentes',t=>{const s=setup(t);s.register({id:'driver-1',role:'driver'});s.create(input,'key-1');assert.throws(()=>s.create({...input,feeCents:16},'key-1'),Conflict);});
test('referência duplicada com outra chave',t=>{const s=setup(t);s.register({id:'driver-1',role:'driver'});s.create(input,'key-1');assert.throws(()=>s.create(input,'key-2'),Conflict);});
test('recebedor inexistente',t=>{const s=setup(t);assert.throws(()=>s.create(input,'key-1'));assert.equal(s.listAudit().length,0);});
test('recebedor inativo',t=>{const s=setup(t);s.register({id:'driver-1',role:'driver'});s.setActive('driver-1',false);assert.throws(()=>s.create(input,'key-1'));});
test('papel incompatível',t=>{const s=setup(t);s.register({id:'driver-1',role:'merchant'});assert.throws(()=>s.create(input,'key-1'));});
test('consulta inexistente',t=>assert.throws(()=>setup(t).get('unknown'),Missing));
test('persistência após reinício',t=>{const dir=mkdtempSync(join(tmpdir(),'apois-pay-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));const path=join(dir,'test.sqlite');let s=openStore(path);s.register({id:'driver-1',role:'driver'});const op=s.create(input,'key-1').operation;s.close();s=openStore(path);try{assert.deepEqual(s.get(op.id),op);assert.equal(s.create(input,'key-1').replayed,true);}finally{s.close();}});
