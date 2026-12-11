// Disposable PAY181 specimen journal. No configurable path, no provider calls.
// Reserve once before any hypothetical I/O. Crash or missing result consumes slot.
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,chmodSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {evidenceSpecimenScope,specimenObservation} from './monthly-evidence-specimen.mjs';
const check=ok=>{if(!ok)throw Error('Reserva de espécime indisponível');};
const schema=[
 'PRAGMA foreign_keys=ON',
 'CREATE TABLE scope_specimen(digest TEXT PRIMARY KEY, reference TEXT NOT NULL UNIQUE, order_id TEXT NOT NULL UNIQUE,payment_id TEXT NOT NULL UNIQUE,body TEXT NOT NULL)',
 'CREATE TABLE attempt_specimen(digest TEXT PRIMARY KEY REFERENCES scope_specimen(digest),reserved_at TEXT NOT NULL)',
 'CREATE TABLE observation_specimen(digest TEXT PRIMARY KEY REFERENCES attempt_specimen(digest),body TEXT NOT NULL)',
 ...['scope_specimen','attempt_specimen','observation_specimen'].flatMap(t=>[
  'CREATE TRIGGER '+t+'_no_update BEFORE UPDATE ON '+t+" BEGIN SELECT RAISE(ABORT,'immutable specimen'); END",
  'CREATE TRIGGER '+t+'_no_delete BEFORE DELETE ON '+t+" BEGIN SELECT RAISE(ABORT,'immutable specimen'); END",
  'CREATE TRIGGER '+t+'_no_replace BEFORE INSERT ON '+t+' WHEN EXISTS(SELECT 1 FROM '+t+" WHERE digest=NEW.digest) BEGIN SELECT RAISE(ABORT,'duplicate specimen'); END"
 ])
].join(';')+';';
export function createDisposableEvidenceSpecimen(){
 const dir=mkdtempSync(join(tmpdir(),'apois-pay181-specimen-')),path=join(dir,'evidence.sqlite');let db=null,closed=false;
 try{db=new DatabaseSync(path);chmodSync(path,0o600);db.exec(schema);}catch(e){db?.close();rmSync(dir,{recursive:true,force:true});throw e;}
 const active=()=>check(!closed&&db);
 function tx(fn){active();db.exec('BEGIN IMMEDIATE');try{const out=fn();db.exec('COMMIT');return out;}catch(e){db.exec('ROLLBACK');throw e;}}
 function reserve(input,binding,reservedAt){
  const scope=evidenceSpecimenScope(input,binding);
  // Reuse strict timestamp validation without recording a result.
  specimenObservation(input,binding,{scopeDigest:scope.scopeDigest,reservedAt},{httpStatus:null,observedAt:reservedAt,order:null});
  return tx(()=>{
   db.prepare('INSERT INTO scope_specimen VALUES (?,?,?,?,?)').run(scope.scopeDigest,scope.reference,scope.orderId,scope.paymentId,JSON.stringify(scope));
   db.prepare('INSERT INTO attempt_specimen VALUES (?,?)').run(scope.scopeDigest,reservedAt);
   return Object.freeze({scopeDigest:scope.scopeDigest,reservedAt,retryAllowed:false,scenarioOnly:true});
  });
 }
 function complete(input,binding,response){
  const scope=evidenceSpecimenScope(input,binding);
  return tx(()=>{
   const a=db.prepare('SELECT reserved_at FROM attempt_specimen WHERE digest=?').get(scope.scopeDigest);
   check(a);
   const result=specimenObservation(input,binding,{scopeDigest:scope.scopeDigest,reservedAt:a.reserved_at},response);
   db.prepare('INSERT INTO observation_specimen VALUES (?,?)').run(scope.scopeDigest,JSON.stringify(result));
   return result;
  });
 }
 function state(input,binding){
  active();const scope=evidenceSpecimenScope(input,binding);
  const a=db.prepare('SELECT reserved_at FROM attempt_specimen WHERE digest=?').get(scope.scopeDigest);
  const o=db.prepare('SELECT body FROM observation_specimen WHERE digest=?').get(scope.scopeDigest);
  return {scenarioOnly:true,assessment:!a?'unreserved':o?'recorded_no_retry':'reserved_no_retry',retryAllowed:false,settled:false,accessGranted:false,observation:o?JSON.parse(o.body):null};
 }
 return Object.freeze({reserve,complete,state,
  reopen(){active();db.close();db=null;db=new DatabaseSync(path);db.exec('PRAGMA foreign_keys=ON');},
  close(){if(closed)return;closed=true;db?.close();db=null;rmSync(dir,{recursive:true,force:true});}
 });
}
