// HML-only local notice candidate history. No scheduler, queue, send or payment authority.
// Creates its own private disposable directory; does not accept a runtime database path.
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,chmodSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {previewDriverNoticeIdentity} from '../src/monthly-notice-identity.mjs';
const schema=`
CREATE TABLE notice_examples(
 notice_key TEXT PRIMARY KEY CHECK(length(notice_key)=64 AND notice_key NOT GLOB '*[^0-9a-f]*'),
 contract_id TEXT NOT NULL, partner_id TEXT NOT NULL, expiry TEXT NOT NULL,
 milestone TEXT NOT NULL CHECK(milestone IN ('five_days_before','one_day_before','due_today','after_expiry')),
 first_observed_at TEXT NOT NULL,
 UNIQUE(contract_id,partner_id,expiry,milestone)
);
CREATE TRIGGER notice_example_no_update BEFORE UPDATE ON notice_examples BEGIN SELECT RAISE(ABORT,'immutable example'); END;
CREATE TRIGGER notice_example_no_delete BEFORE DELETE ON notice_examples BEGIN SELECT RAISE(ABORT,'immutable example'); END;
CREATE TRIGGER notice_example_no_replace BEFORE INSERT ON notice_examples
 WHEN EXISTS(SELECT 1 FROM notice_examples WHERE notice_key=NEW.notice_key OR (contract_id=NEW.contract_id AND partner_id=NEW.partner_id AND expiry=NEW.expiry AND milestone=NEW.milestone))
 BEGIN SELECT RAISE(ABORT,'duplicate example'); END;
`;
export function createDisposableNoticeHistory(){
 const dir=mkdtempSync(join(tmpdir(),'apois-notice-hml-'));
 const path=join(dir,'examples.sqlite');let db=null;let destroyed=false;
 try{db=new DatabaseSync(path);chmodSync(path,0o600);db.exec(schema);}catch(e){if(db)db.close();rmSync(dir,{recursive:true,force:true});throw e;}
 function active(){if(destroyed||!db)throw Error('Histórico fictício indisponível');}
 function record(input){
  active();
  const v=previewDriverNoticeIdentity(input);
  if(v.noticeKey===null)return Object.freeze({...v,replayed:false});
  db.exec('BEGIN IMMEDIATE');
  try{
   const old=db.prepare('SELECT * FROM notice_examples WHERE notice_key=?').get(v.noticeKey);
   if(old){
    if(old.contract_id!==input.hypotheticalContractId||old.partner_id!==input.hypotheticalPartnerId||old.expiry!==input.hypotheticalExpiry||old.milestone!==v.candidate)throw Error('Identidade fictícia conflitante');
   }else db.prepare('INSERT INTO notice_examples VALUES (?,?,?,?,?,?)').run(v.noticeKey,input.hypotheticalContractId,input.hypotheticalPartnerId,input.hypotheticalExpiry,v.candidate,input.asOf);
   db.exec('COMMIT');
   return Object.freeze({...v,persisted:true,deduplicationEnforced:true,replayed:!!old,firstObservedAt:old?.first_observed_at??input.asOf});
  }catch(e){db.exec('ROLLBACK');throw e;}
 }
 return Object.freeze({
  record,
  count(){active();return db.prepare('SELECT count(*) AS n FROM notice_examples').get().n;},
  reopen(){active();db.close();db=null;db=new DatabaseSync(path);},
  close(){if(destroyed)return;if(db)db.close();db=null;destroyed=true;rmSync(dir,{recursive:true,force:true});}
 });
}
