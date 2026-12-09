import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,copyFileSync,unlinkSync,linkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {initializeMonthlyIntent,openMonthlyIntent} from '../lab/c6-monthly-intent.mjs';
function fixture(fn){const dir=mkdtempSync(join(tmpdir(),'apois-c6-intent-'));const options={mode:'simulation_only',anchorPath:join(dir,'anchor.sqlite'),journalPath:join(dir,'journal.sqlite')};const init=initializeMonthlyIntent(options);try{return fn({...options,anchorId:init.anchorId},dir);}finally{rmSync(dir,{recursive:true,force:true});}}
test('one-shot after restart and restoration of older journal; 404 never unlocks',()=>fixture((o,dir)=>{
 let a=openMonthlyIntent(o);a.prepare('location');a.close();const saved=join(dir,'old.sqlite');copyFileSync(o.journalPath,saved);
 a=openMonthlyIntent(o);assert.equal(a.claim('location').newClaim,true);a.close();
 copyFileSync(saved,o.journalPath);a=openMonthlyIntent(o);try{assert.equal(a.status().operations[0].state,'UNCERTAIN_NO_RETRY');assert.equal(a.claim('location').newClaim,false);assert.equal(a.reconcile('location',{result:'not_found'}).state,'UNCERTAIN_NO_RETRY');assert.equal(a.claim('location').newClaim,false);assert.throws(()=>a.prepare('recurrence'));}finally{a.close();}
}));
test('two handles claim once and enforce ordered fixture, simulated reconciliation not bank consent',()=>fixture(o=>{
 const a=openMonthlyIntent(o),b=openMonthlyIntent(o);try{a.prepare('location');assert.equal(a.claim('location').newClaim,true);assert.equal(b.claim('location').newClaim,false);
 assert.throws(()=>b.prepare('recurrence'));a.observe('location',{result:'candidate_shape',reference:'hml-location'});assert.throws(()=>b.reconcile('location',{result:'matched_simulated',reference:'hml-other'}));
 assert.equal(b.reconcile('location',{result:'matched_simulated',reference:'hml-location'}).state,'RECONCILED_SIMULATED');assert.equal(a.claim('location').newClaim,false);
 b.prepare('recurrence');assert.equal(b.claim('recurrence').newClaim,true);assert.equal(a.claim('recurrence').newClaim,false);
 a.observe('recurrence',{result:'transport_error'});assert.throws(()=>b.observe('recurrence',{result:'candidate_shape',reference:'hml-recurrence'}));assert.equal(b.reconcile('recurrence',{result:'ambiguous'}).state,'UNCERTAIN_NO_RETRY');
 assert.equal(b.reconcile('recurrence',{result:'matched_simulated',reference:'hml-recurrence'}).state,'RECONCILED_SIMULATED');const out=a.status();assert.equal(out.networkAllowed,false);assert.equal(out.bankAuthenticated,false);assert.equal(out.externalAnchorVerified,false);assert.ok(!JSON.stringify(out).includes('hml-location'));
 }finally{a.close();b.close();}
}));
test('missing or rolled-back anchor, alternate identity and hardlinks fail closed',()=>fixture((o,dir)=>{
 let a=openMonthlyIntent(o);a.prepare('location');a.close();const saved=join(dir,'old-anchor.sqlite');copyFileSync(o.anchorPath,saved);
 a=openMonthlyIntent(o);a.claim('location');a.close();copyFileSync(saved,o.anchorPath);
 a=openMonthlyIntent(o);try{assert.throws(()=>a.claim('location'),/adiantado ou divergente/);}finally{a.close();}
 assert.throws(()=>openMonthlyIntent({...o,anchorId:'hml-other'}),/Identidade/);
 const alias=join(dir,'alias.sqlite');linkSync(o.anchorPath,alias);assert.throws(()=>openMonthlyIntent({...o,journalPath:alias}),/distintos/);
 unlinkSync(o.anchorPath);assert.throws(()=>openMonthlyIntent(o));assert.throws(()=>initializeMonthlyIntent(o)); // journal already exists; no usable pair
}));
test('append-only records, explicit modes and no arbitrary transport payload',()=>fixture(o=>{
 const a=openMonthlyIntent(o);try{assert.throws(()=>a.claim('location'));assert.throws(()=>a.prepare('payment'));a.prepare('location');a.claim('location');assert.throws(()=>a.observe('location',{result:'candidate_shape',reference:'real-secret'}));}finally{a.close();}
 const db=new DatabaseSync(o.anchorPath);try{assert.throws(()=>db.exec('DELETE FROM journal'),/append only/);assert.throws(()=>db.exec("UPDATE journal SET payload='{}'"),/append only/);}finally{db.close();}
 assert.throws(()=>openMonthlyIntent({...o,mode:'production'}));assert.throws(()=>initializeMonthlyIntent({...o,mode:'production'}));
}));
