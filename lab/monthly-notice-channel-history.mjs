// PAY145 — disposable, fictional per-channel candidate journal. Never a delivery queue.
// No caller-selected DB path, real user IDs, notification body, token or transport.
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,chmodSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {previewDriverNoticeChannels} from '../src/monthly-notice-channels.mjs';
const schema=`
PRAGMA foreign_keys=ON;
CREATE TABLE fictional_channel_candidates(
 channel_key TEXT PRIMARY KEY CHECK(length(channel_key)=64 AND channel_key NOT GLOB '*[^0-9a-f]*'),
 notice_key TEXT NOT NULL CHECK(length(notice_key)=64 AND notice_key NOT GLOB '*[^0-9a-f]*'),
 channel TEXT NOT NULL CHECK(channel IN ('in_app','push')),
 parent_key TEXT REFERENCES fictional_channel_candidates(channel_key),
 first_observed_at TEXT NOT NULL,
 UNIQUE(notice_key,channel),
 CHECK((channel='in_app' AND parent_key IS NULL) OR (channel='push' AND parent_key IS NOT NULL))
);
CREATE TRIGGER require_internal BEFORE INSERT ON fictional_channel_candidates WHEN NEW.channel='push' AND NOT EXISTS(
 SELECT 1 FROM fictional_channel_candidates WHERE channel_key=NEW.parent_key AND notice_key=NEW.notice_key AND channel='in_app'
) BEGIN SELECT RAISE(ABORT,'missing internal candidate'); END;
CREATE TRIGGER no_update BEFORE UPDATE ON fictional_channel_candidates BEGIN SELECT RAISE(ABORT,'immutable candidate'); END;
CREATE TRIGGER no_delete BEFORE DELETE ON fictional_channel_candidates BEGIN SELECT RAISE(ABORT,'immutable candidate'); END;
CREATE TRIGGER no_replace BEFORE INSERT ON fictional_channel_candidates WHEN EXISTS(
 SELECT 1 FROM fictional_channel_candidates WHERE channel_key=NEW.channel_key OR (notice_key=NEW.notice_key AND channel=NEW.channel)
) BEGIN SELECT RAISE(ABORT,'duplicate candidate'); END;
`;
export function createDisposableNoticeChannelHistory(){
 const dir=mkdtempSync(join(tmpdir(),'apois-notice-channel-hml-'));
 const path=join(dir,'channels.sqlite');let db=null;let destroyed=false;
 try{db=new DatabaseSync(path);chmodSync(path,0o600);db.exec(schema);}catch(e){if(db)db.close();rmSync(dir,{recursive:true,force:true});throw e;}
 function active(){if(destroyed||!db)throw Error('Histórico fictício indisponível');}
 function record(input){
  active();const v=previewDriverNoticeChannels(input);
  const result=rows=>Object.freeze({...v,records:Object.freeze(rows),candidateHistoryPersisted:rows.length>0,deliveryEnabled:false,delivered:false,networkAllowed:false});
  if(!v.channels.length)return result([]);
  const rows=[];let internalKey=null;
  // Independent transactions: a complementary candidate cannot roll back an
  // already committed primary candidate. No delivery result is represented.
  for(const c of v.channels){
   const parent=c.channel==='push'?internalKey:null;
   if(c.channel==='push'&&!parent)throw Error('Candidato interno obrigatório');
   db.exec('BEGIN IMMEDIATE');
   try{
    const old=db.prepare('SELECT * FROM fictional_channel_candidates WHERE channel_key=?').get(c.key);
    if(old){if(old.notice_key!==v.noticeKey||old.channel!==c.channel||old.parent_key!==parent)throw Error('Identidade conflitante');}
    else db.prepare('INSERT INTO fictional_channel_candidates VALUES (?,?,?,?,?)').run(c.key,v.noticeKey,c.channel,parent,input.asOf);
    db.exec('COMMIT');
    if(c.channel==='in_app')internalKey=c.key;
    rows.push(Object.freeze({channel:c.channel,key:c.key,replayed:!!old,firstObservedAt:old?.first_observed_at??input.asOf,deliveryRecorded:false}));
   }catch(e){db.exec('ROLLBACK');throw e;}
  }
  return result(rows);
 }
 return Object.freeze({
  record,
  count(){active();return db.prepare('SELECT count(*) AS n FROM fictional_channel_candidates').get().n;},
  reopen(){active();db.close();db=null;db=new DatabaseSync(path);db.exec('PRAGMA foreign_keys=ON');},
  close(){if(destroyed)return;if(db)db.close();db=null;destroyed=true;rmSync(dir,{recursive:true,force:true});}
 });
}
