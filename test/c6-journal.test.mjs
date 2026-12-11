import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openStore,Conflict} from '../src/store.mjs';
import {runC6Mock} from '../src/c6/mock.mjs';
import {withActor} from '../src/audit-context.mjs';
test('C6 local evidence persists after reopening SQLite; no raw response',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'c6-journal-')),path=join(dir,'local.sqlite');let s=openStore(path);
 try{
  const a={attemptId:'hml-test-attempt',code:'AT_01'},mock=await runC6Mock(a.code);
  const result=withActor('hml-op-local',()=>s.recordC6Attempt(a,mock));assert.equal(result.actor,'hml-op-local');assert.equal(result.replayed,false);
  s.close();s=openStore(path);assert.equal(s.recordC6Attempt(a,mock).replayed,true);
  assert.equal(s.listC6Attempts().length,1);assert.equal(s.c6AttemptSummary().passed,1);assert.equal(s.listC6Attempts(result.seq).length,0);
  assert.throws(()=>s.recordC6Attempt({...a,code:'C_07'},{...mock,code:'C_07'}),Conflict);
  assert.ok(!JSON.stringify(result).includes('access_token'));assert.equal(result.bankAuthenticated,false);
 }finally{s.close();rmSync(dir,{recursive:true,force:true});}
});
test('C6 monthly ledger: duplicate period, consent, e2e replay and conflict, no financial operation',()=>{
 const s=openStore(':memory:');
 try{
 const m={reference:'hml-month-one',partnerId:'hml-partner',period:'2026-01',amountCents:1000,dueDate:'2026-01-15'};
 assert.equal(s.registerC6Subscription(m).status,'awaiting_consent');assert.equal(s.registerC6Subscription(m).replayed,true);
 assert.throws(()=>s.registerC6Subscription({...m,reference:'hml-other'}),Conflict);
 assert.throws(()=>s.registerC6Subscription({...m,period:'2026-02',dueDate:'2026-02-30'}));
 const e={eventId:'hml-receipt',reference:m.reference,e2eId:'hml-e2e',amountCents:1000};
 assert.equal(s.recordC6Receipt(e).status,'manual_review');
 assert.equal(s.recordC6Consent({eventId:'hml-consent',reference:m.reference,consent:'granted'}).status,'manual_review');
 assert.equal(s.recordC6Receipt(e).replayed,true);
 assert.throws(()=>s.recordC6Receipt({...e,eventId:'hml-replay'}),Conflict);
 assert.throws(()=>s.recordC6Receipt({...e,eventId:'hml-bad',amountCents:2000}),Conflict);
 assert.equal(s.recordC6Consent({eventId:'hml-revoke',reference:m.reference,consent:'revoked'}).consent,'revoked');
 assert.throws(()=>s.recordC6Consent({eventId:'hml-regrant',reference:m.reference,consent:'granted'}),Conflict);
 const second={...m,reference:'hml-month-two',period:'2026-02',dueDate:'2026-02-15'};s.registerC6Subscription(second);
 assert.throws(()=>s.recordC6Receipt({...e,reference:second.reference,eventId:'hml-cross'}),Conflict);
 assert.equal(s.listC6Subscriptions().length,2);assert.equal(s.getC6Subscription(m.reference).settled,false);assert.equal(s.monitoring().byKind.subscription.count,0);
 }finally{s.close();}
});

test('monthly renewal links next period; historical receipt survives revocation without enforcement',()=>{const s=openStore(':memory:');try{
 const m={reference:'hml-renew-dec',partnerId:'hml-renew-partner',period:'2026-12',amountCents:1000,dueDate:'2026-12-15'};
 const p={...m,previousReference:m.reference,reference:'hml-renew-jan',period:'2027-01',dueDate:'2027-01-15',amountCents:1200};
 s.registerC6Subscription(m);s.recordC6Consent({eventId:'hml-renew-grant',reference:m.reference,consent:'granted'});
 s.recordC6Receipt({eventId:'hml-renew-paid',reference:m.reference,e2eId:'hml-renew-e2e',amountCents:1000});
 const revoked=s.recordC6Consent({eventId:'hml-renew-revoke',reference:m.reference,consent:'revoked'});
 assert.equal(revoked.reconciliation,'matched_simulated');assert.equal(revoked.automaticDebitAllowed,false);
 const next=s.renewC6Subscription(p);assert.equal(next.previousReference,m.reference);assert.equal(next.consent,'pending');assert.equal(next.amountCents,1200);assert.equal(next.accessPreview.enforcementEnabled,false);
 assert.equal(s.renewC6Subscription(p).replayed,true);assert.throws(()=>s.renewC6Subscription({...p,amountCents:1300}),Conflict);assert.throws(()=>s.renewC6Subscription({...p,partnerId:'hml-other'}),Conflict);assert.throws(()=>s.renewC6Subscription({...p,reference:'hml-renew-mar',period:'2027-03',dueDate:'2027-03-15'}),Conflict);
 const late=s.recordC6Receipt({eventId:'hml-renew-late',reference:m.reference,e2eId:'hml-renew-e2e2',amountCents:1000});assert.equal(late.reconciliation,'review_required');assert.equal(late.accessPreview.blockNewWork,false);assert.equal(late.accessPreview.interruptActiveWork,false);assert.equal(late.accessPreview.supportAvailable,true);assert.equal(s.monitoring().byKind.subscription.count,0);
 }finally{s.close();}});
