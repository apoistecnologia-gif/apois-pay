import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {syntheticSignature,startC6Quarantine,openC6Quarantine} from '../lab/c6-webhook-quarantine.mjs';
test('synthetic loopback webhook: authenticated hints, persistent replay, no bank effect',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'c6-quarantine-')),path=join(dir,'q.sqlite'),secret=randomBytes(32),now=1796770800000;
 const opts={mode:'simulation_only',path,secret,clock:()=>now};
 let s=await startC6Quarantine(opts);
 const body=Buffer.from(JSON.stringify({mode:'simulation_only',eventId:'hml-event-1',kind:'recurrence_hint',reference:'hml-private-reference'}));
 const send=(b=body,ts=now,sig=syntheticSignature(secret,ts,b),route='/hml/c6/synthetic-notification')=>fetch(s.url+route,{method:'POST',headers:{'Content-Type':'application/json','x-apois-hml-timestamp':String(ts),'x-apois-hml-signature':sig},body:b});
 try{
  assert.equal((await send(body,now,'0'.repeat(64))).status,401);
  assert.equal((await send(body,now-300001)).status,401);
  assert.equal((await send(body,now+300001)).status,401);
  assert.equal((await send(body,now,syntheticSignature(secret,now,body),'/webhookrec')).status,404);
  const invalid=Buffer.from(JSON.stringify({mode:'simulation_only',eventId:'hml-event-1',kind:'charge_hint',reference:'hml-x',status:'APROVADA'}));
  assert.equal((await send(invalid)).status,400);
  assert.equal(s.count(),0);
  const first=await send();assert.equal(first.status,202);const result=await first.json();
  assert.equal(result.bankAuthenticated,false);assert.equal(result.consentVerified,false);assert.equal(result.settled,false);assert.equal(result.dispatchAllowed,false);
  assert.equal(s.count(),1);assert.equal((await send()).status,200);assert.equal(s.count(),1);
  const conflict=Buffer.from(body.toString().replace('recurrence_hint','charge_hint'));assert.equal((await send(conflict)).status,409);
  await s.close();s=null;s=await startC6Quarantine(opts);assert.equal((await send()).status,200);assert.equal(s.count(),1);
  const d=new DatabaseSync(path);try{const rows=d.prepare('SELECT * FROM quarantine').all();assert.ok(!JSON.stringify(rows).includes('hml-private-reference'));assert.throws(()=>d.exec('DELETE FROM quarantine'),/append only/);}finally{d.close();}
  assert.throws(()=>openC6Quarantine({...opts,mode:'production'}));
 }finally{if(s)await s.close();rmSync(dir,{recursive:true,force:true});secret.fill(0);}
});
