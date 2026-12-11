// PAY188: disposable quarantine of synthetic signed signals only.
// No API, network, real credential, provider request, payment or entitlement.
// The fixed scope is deliberately fictional; no caller may supply a scope or path.
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,chmodSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {inspectBoundProductionSignalCandidate} from './mercadopago-production-signal-candidate.mjs';
const fixture=Object.freeze({mode:'offline_candidate',secret:'fictional-pay188-quarantine-not-runtime-123',applicationId:'18801',sellerId:'18802',orderId:'ORDFIXTUREPAY188'});
const flags=Object.freeze({mode:'fictional_signal_quarantine',scenarioOnly:true,networkAllowed:false,productionEnabled:false,bankAuthenticated:false,environmentVerified:false,settled:false,accessGranted:false,renewalApplied:false,lookupAuthorized:false});
const schema=[
 'PRAGMA foreign_keys=ON',
 "CREATE TABLE signals(delivery_key TEXT PRIMARY KEY CHECK(length(delivery_key)=64 AND delivery_key NOT GLOB '*[^0-9a-f]*'),observed_ms INTEGER NOT NULL CHECK(observed_ms>=0))",
 "CREATE TRIGGER no_update BEFORE UPDATE ON signals BEGIN SELECT RAISE(ABORT,'immutable signal'); END",
 "CREATE TRIGGER no_delete BEFORE DELETE ON signals BEGIN SELECT RAISE(ABORT,'immutable signal'); END",
 "CREATE TRIGGER no_replace BEFORE INSERT ON signals WHEN EXISTS(SELECT 1 FROM signals WHERE delivery_key=NEW.delivery_key) BEGIN SELECT RAISE(ABORT,'duplicate signal'); END",
 "CREATE TRIGGER bounded BEFORE INSERT ON signals WHEN (SELECT count(*) FROM signals)>=64 BEGIN SELECT RAISE(ABORT,'quarantine full'); END"
].join(';')+';';
export function createDisposableProductionSignalQuarantine(){
 const dir=mkdtempSync(join(tmpdir(),'apois-pay188-quarantine-'));
 const path=join(dir,'signals.sqlite');let db=null,closed=false;
 try{db=new DatabaseSync(path);chmodSync(path,0o600);db.exec(schema);}catch(e){db?.close();rmSync(dir,{recursive:true,force:true});throw e;}
 const active=()=>{if(closed||!db)throw Error('Quarentena fictícia indisponível');};
 const count=()=>{active();return db.prepare('SELECT count(*) AS n FROM signals').get().n;};
 function accept(req,now){
  active();
  const v=inspectBoundProductionSignalCandidate(fixture,req,now);
  const result=(assessment,stored=false,duplicate=false)=>Object.freeze({...flags,assessment,signalStored:stored,duplicate,signatureVerified:v.signatureVerified});
  if(!v.signalAccepted)return result(v.assessment);
  db.exec('BEGIN IMMEDIATE');
  try{
   const old=db.prepare('SELECT observed_ms FROM signals WHERE delivery_key=?').get(v.deliveryKey);
   if(old){db.exec('COMMIT');return result('duplicate_signal_only',true,true);}
   if(count()>=64){db.exec('COMMIT');return result('quarantine_capacity_reached');}
   db.prepare('INSERT INTO signals VALUES (?,?)').run(v.deliveryKey,now);
   db.exec('COMMIT');
   return result('signed_signal_stored_only',true);
  }catch(e){db.exec('ROLLBACK');throw e;}
 }
 return Object.freeze({accept,count,
  reopen(){active();db.close();db=null;db=new DatabaseSync(path);db.exec('PRAGMA foreign_keys=ON');},
  close(){if(closed)return;closed=true;db?.close();db=null;rmSync(dir,{recursive:true,force:true});}
 });
}
