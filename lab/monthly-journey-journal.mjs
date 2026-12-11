// PAY173: isolated fictional journey journal. No runtime migration or provider input.
// Every record is a simulation example, never settlement, entitlement or delivery.
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,chmodSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {monthlyReservationInput} from '../src/monthly-pix-reservation.mjs';
import {previewRenewalWithApprovedClock} from '../src/monthly-renewal-clock.mjs';
import {previewDriverNoticeChannels} from '../src/monthly-notice-channels.mjs';
import {previewDriverValidity} from '../src/monthly-plan-catalog.mjs';
const flags=Object.freeze({mode:'simulation_only',scenarioOnly:true,bankAuthenticated:false,settled:false,renewalApplied:false,accessGranted:false,enforcementEnabled:false,delivered:false,networkAllowed:false});
const check=ok=>{if(!ok)throw Error('Cenário fictício incompatível');};
const exact=(x,keys)=>check(x&&Object.getPrototypeOf(x)===Object.prototype&&Object.keys(x).sort().join(',')===keys);
const identity=x=>typeof x==='string'&&/^hml-pay173-[a-z0-9][a-z0-9_-]{1,32}$/.test(x);
const instant=x=>typeof x==='string'&&/^20[0-9]{2}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString()===x;
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
function nextPeriod(p){const [y,m]=p.split('-').map(Number);return m===12?(y+1)+'-01':y+'-'+String(m+1).padStart(2,'0');}
const schema="PRAGMA foreign_keys=ON;\nPRAGMA busy_timeout=2000;\nCREATE TABLE examples(reference TEXT PRIMARY KEY,partner TEXT NOT NULL,period TEXT NOT NULL,snapshot TEXT NOT NULL,confirmation TEXT NOT NULL,credit TEXT,clock_state TEXT NOT NULL,end_at TEXT NOT NULL,anchor INTEGER NOT NULL CHECK(anchor BETWEEN 1 AND 31),UNIQUE(partner,period));\nCREATE TABLE notice_examples(key TEXT PRIMARY KEY,reference TEXT NOT NULL REFERENCES examples(reference),channel TEXT NOT NULL CHECK(channel IN ('in_app','push')),kind TEXT NOT NULL CHECK(kind IN ('renewal_confirmed_example','five_days_before','one_day_before','due_today','after_expiry')),parent_key TEXT REFERENCES notice_examples(key),observed_at TEXT NOT NULL,UNIQUE(reference,kind,channel),CHECK((channel='in_app' AND parent_key IS NULL) OR (channel='push' AND parent_key IS NOT NULL)));\nCREATE TRIGGER example_no_replace BEFORE INSERT ON examples WHEN EXISTS(SELECT 1 FROM examples WHERE reference=NEW.reference OR (partner=NEW.partner AND period=NEW.period)) BEGIN SELECT RAISE(ABORT,'duplicate example'); END;\nCREATE TRIGGER notice_no_replace BEFORE INSERT ON notice_examples WHEN EXISTS(SELECT 1 FROM notice_examples WHERE key=NEW.key OR (reference=NEW.reference AND kind=NEW.kind AND channel=NEW.channel)) BEGIN SELECT RAISE(ABORT,'duplicate example notice'); END;\nCREATE TRIGGER notice_parent BEFORE INSERT ON notice_examples WHEN NEW.channel='push' AND NOT EXISTS(SELECT 1 FROM notice_examples WHERE key=NEW.parent_key AND reference=NEW.reference AND kind=NEW.kind AND channel='in_app') BEGIN SELECT RAISE(ABORT,'missing internal example'); END;\nCREATE TRIGGER example_no_update BEFORE UPDATE ON examples BEGIN SELECT RAISE(ABORT,'immutable example'); END;\nCREATE TRIGGER example_no_delete BEFORE DELETE ON examples BEGIN SELECT RAISE(ABORT,'immutable example'); END;\nCREATE TRIGGER notice_no_update BEFORE UPDATE ON notice_examples BEGIN SELECT RAISE(ABORT,'immutable notice'); END;\nCREATE TRIGGER notice_no_delete BEFORE DELETE ON notice_examples BEGIN SELECT RAISE(ABORT,'immutable notice'); END;";

export function createDisposableMonthlyJourney(){
 const dir=mkdtempSync(join(tmpdir(),'apois-pay173-fictional-'));
 const path=join(dir,'journey.sqlite');let db=null,closed=false;
 try{db=new DatabaseSync(path);chmodSync(path,0o600);db.exec(schema);}catch(e){db?.close();rmSync(dir,{recursive:true,force:true});throw e;}
 function active(){check(!closed&&db);}
 function tx(fn){active();db.exec('BEGIN IMMEDIATE');try{const result=fn();db.exec('COMMIT');return result;}catch(e){db.exec('ROLLBACK');throw e;}}
 function latest(partner){check(identity(partner));return db.prepare('SELECT * FROM examples WHERE partner=? ORDER BY period DESC LIMIT 1').get(partner);}
 function view(row,replayed){return {...flags,replayed,reference:row.reference,proposedPaidThrough:row.end_at,proposedAnchorDay:row.anchor,period:row.period};}
 function insertNotice(ref,kind,channel,key,parent,asOf){
  const old=db.prepare('SELECT * FROM notice_examples WHERE key=?').get(key);
  if(old)check(old.reference===ref&&old.kind===kind&&old.channel===channel&&old.parent_key===parent);
  else db.prepare('INSERT INTO notice_examples VALUES (?,?,?,?,?,?)').run(key,ref,channel,kind,parent,asOf);
  return {...flags,key,kind,channel,replayed:!!old};
 }
 function recordHypothesis(input){
  exact(input,'dueDate,hypotheticalConfirmationAt,hypotheticalCreditAt,partnerId,period,providerClockState');
  check(identity(input.partnerId)&&instant(input.hypotheticalConfirmationAt));
  const r=monthlyReservationInput({partnerId:input.partnerId,period:input.period,dueDate:input.dueDate,planId:'driver',provider:'mercadopago'});
  return tx(()=>{
   const old=db.prepare('SELECT * FROM examples WHERE reference=?').get(r.reference);
   const confirmed=input.hypotheticalConfirmationAt,credit=input.hypotheticalCreditAt,clock=input.providerClockState;
   if(old){
    check(old.partner===r.partnerId&&old.snapshot===r.snapshotHash&&old.confirmation===confirmed&&old.credit===credit&&old.clock_state===clock);
    return view(old,true);
   }
   const prior=latest(r.partnerId);
   if(prior)check(r.period===nextPeriod(prior.period)&&confirmed>=prior.confirmation&&(credit===null||credit>=prior.confirmation));
   const v=previewRenewalWithApprovedClock({hypotheticalFirstIndependentConfirmationAt:confirmed,hypotheticalProviderCreditAt:credit,providerClockState:clock,previousAnchorDay:prior?.anchor??null,previousPaidThrough:prior?.end_at??null});
   const row={reference:r.reference,period:r.period,end_at:v.proposedPaidThrough,anchor:v.proposedAnchorDay};
   db.prepare('INSERT INTO examples VALUES (?,?,?,?,?,?,?,?,?)').run(r.reference,r.partnerId,r.period,r.snapshotHash,confirmed,credit,clock,row.end_at,row.anchor);
   insertNotice(r.reference,'renewal_confirmed_example','in_app',hash(['pay173-example-confirmed',r.reference]),null,confirmed);
   return view(row,false);
  });
 }
 function observe(input){
  exact(input,'asOf,partnerId,profile,pushCompatibility,pushPermission,stage');
  check(identity(input.partnerId)&&instant(input.asOf));
  return tx(()=>{
   const row=latest(input.partnerId);
   if(row)check(input.asOf>=row.confirmation);
   const validity=previewDriverValidity({asOf:input.asOf,paidThrough:row?.end_at??'',receipt:row?'hypothetical_valid':'missing',profile:input.profile,stage:input.stage});
   if(!row)return {...flags,validity,candidates:[]};
   const notice=previewDriverNoticeChannels({hypotheticalContractId:input.partnerId,hypotheticalPartnerId:input.partnerId,hypotheticalExpiry:row.end_at,asOf:input.asOf,renewalState:'pending_hypothetical',stage:input.stage,pushCompatibility:input.pushCompatibility,pushPermission:input.pushPermission});
   let parent=null;const candidates=[];
   for(const c of notice.channels){
    candidates.push(insertNotice(row.reference,notice.candidate,c.channel,c.key,c.channel==='push'?parent:null,input.asOf));
    if(c.channel==='in_app')parent=c.key;
   }
   return {...flags,validity,candidates};
  });
 }
 return Object.freeze({recordHypothesis,observe,
  inbox(partner){active();check(identity(partner));return db.prepare("SELECT n.kind,n.channel,n.observed_at FROM notice_examples n JOIN examples e ON e.reference=n.reference WHERE e.partner=? AND n.channel='in_app' ORDER BY n.observed_at,n.key").all(partner).map(n=>({...n,...flags}));},
  counts(){active();return {examples:db.prepare('SELECT count(*) n FROM examples').get().n,notices:db.prepare('SELECT count(*) n FROM notice_examples').get().n};},
  reopen(){active();db.close();db=null;db=new DatabaseSync(path);db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=2000;');},
  close(){if(closed)return;closed=true;db?.close();db=null;rmSync(dir,{recursive:true,force:true});}
 });
}
