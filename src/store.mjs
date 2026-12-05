import {DatabaseSync} from 'node:sqlite';
import {randomUUID,createHash} from 'node:crypto';
import {installFinancial} from './financial.mjs';
import {currentActor} from './audit-context.mjs';
import {checkEligibility} from './recipient-finance.mjs';
import {calculateSplit,identifier,fail} from './split.mjs';
export class Conflict extends Error {}
export class Missing extends Error {}
const roles=new Set(['driver','merchant','courier','platform']);
const json=JSON.stringify;
const hash=value=>createHash('sha256').update(json(value)).digest('hex');
export function openStore(path,{requireFinancialProfile=false}={}){
  if(typeof requireFinancialProfile!=='boolean')throw new Error('Configuração de perfil inválida');
  const db=new DatabaseSync(path);
  db.exec(`
  PRAGMA foreign_keys=ON;
  PRAGMA busy_timeout=5000;
  PRAGMA journal_mode=WAL;
  CREATE TABLE IF NOT EXISTS recipients(
    id TEXT PRIMARY KEY, role TEXT NOT NULL CHECK(role IN ('driver','merchant','courier','platform')),
    active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)), created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS operations(
    id TEXT PRIMARY KEY, reference TEXT NOT NULL UNIQUE, idem TEXT NOT NULL UNIQUE,
    fingerprint TEXT NOT NULL, payload TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status='calculated_only'), created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS audit(
    seq INTEGER PRIMARY KEY AUTOINCREMENT, action TEXT NOT NULL, target TEXT NOT NULL, created_at TEXT NOT NULL);
  CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON audit BEGIN SELECT RAISE(ABORT,'audit append only'); END;
  CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON audit BEGIN SELECT RAISE(ABORT,'audit append only'); END;
  `);
  // SQLite upgrade preserves prior audit rows, marking them unattributed.
  if(!db.prepare('PRAGMA table_info(audit)').all().some(c=>c.name==='actor')){
    db.exec("ALTER TABLE audit ADD COLUMN actor TEXT NOT NULL DEFAULT 'legacy-unattributed'");
  }
  db.exec(`CREATE TABLE IF NOT EXISTS operator_totp_steps(
    operator_id TEXT PRIMARY KEY, last_step INTEGER NOT NULL CHECK(last_step>=0));
  `);
  const now=()=>new Date().toISOString();
  const tx=fn=>{db.exec('BEGIN IMMEDIATE');try{const value=fn();db.exec('COMMIT');return value;}catch(e){db.exec('ROLLBACK');throw e;}};
  const audit=(action,target)=>db.prepare('INSERT INTO audit(action,target,created_at,actor) VALUES(?,?,?,?)').run(action,target,now(),currentActor());
  const recipient=id=>db.prepare('SELECT id,role,active,created_at FROM recipients WHERE id=?').get(id);
  const serialize=row=>({id:row.id,reference:row.reference,createdAt:row.created_at,...JSON.parse(row.payload)});
  const financial=installFinancial(db,{tx,audit,serialize,Conflict,Missing,requireFinancialProfile});
  return {
    ...financial,
    consumeOperatorStep(id,step){
      if(!/^hml-op-[A-Za-z0-9_-]{1,64}$/.test(id)||!Number.isSafeInteger(step)||step<0)fail('Operador inválido');
      return tx(()=>{
        const old=db.prepare('SELECT last_step FROM operator_totp_steps WHERE operator_id=?').get(id);
        if(old&&old.last_step>=step)return false;
        db.prepare('INSERT INTO operator_totp_steps VALUES(?,?) ON CONFLICT(operator_id) DO UPDATE SET last_step=excluded.last_step').run(id,step);
        audit('operator.login',id);return true;
      });
    },
    recordOperatorLogout(id){return tx(()=>audit('operator.logout',identifier(id)));},
    register(input){
      const id=identifier(input?.id),role=input?.role;
      if(!roles.has(role)) fail('Papel inválido');
      return tx(()=>{
        const existing=recipient(id);
        if(existing){if(existing.role!==role) throw new Conflict('Recebedor já possui outro papel');return existing;}
        db.prepare('INSERT INTO recipients(id,role,created_at) VALUES(?,?,?)').run(id,role,now());
        audit('recipient.registered',id);
        return recipient(id);
      });
    },
    setActive(id,active){
      identifier(id);
      if(typeof active!=='boolean') fail('active deve ser booleano');
      return tx(()=>{
        const old=recipient(id);if(!old)throw new Missing('Recebedor não encontrado');
        if(old.active!==Number(active)){
          db.prepare('UPDATE recipients SET active=? WHERE id=?').run(Number(active),id);
          audit(active?'recipient.enabled':'recipient.disabled',id);
        }
        return recipient(id);
      });
    },
    create(input,key){
      identifier(key,'Idempotency-Key');
      const reference=identifier(input?.reference,'reference');
      const split=calculateSplit(input);
      const fingerprint=hash({reference,split});
      return tx(()=>{
        const old=db.prepare('SELECT * FROM operations WHERE idem=?').get(key);
        if(old){if(old.fingerprint!==fingerprint)throw new Conflict('Chave reutilizada com outros dados');return {replayed:true,operation:serialize(old)};}
        if(db.prepare('SELECT id FROM operations WHERE reference=?').get(reference))throw new Conflict('Referência já registrada');
        for(const a of split.allocations){
          const r=recipient(a.recipientId);
          if(!r||!r.active||r.role!==a.role)fail('Recebedor inexistente, inativo ou incompatível');
          checkEligibility(db.prepare('SELECT status FROM recipient_finance_profiles WHERE recipient_id=? ORDER BY version DESC LIMIT 1').get(a.recipientId),requireFinancialProfile,Conflict);
        }
        const id=randomUUID(),created_at=now(),payload=json(split);
        db.prepare('INSERT INTO operations(id,reference,idem,fingerprint,payload,status,created_at) VALUES(?,?,?,?,?,?,?)').run(id,reference,key,fingerprint,payload,split.status,created_at);
        financial.enqueue(id);
        audit('operation.calculated',id);
        return {replayed:false,operation:serialize({id,reference,created_at,payload})};
      });
    },
    getByReference(reference){identifier(reference,'reference');const row=db.prepare('SELECT * FROM operations WHERE reference=?').get(reference);if(!row)throw new Missing('Operação não encontrada');return serialize(row);},
    get(id){
      identifier(id);const row=db.prepare('SELECT * FROM operations WHERE id=?').get(id);
      if(!row)throw new Missing('Operação não encontrada');return serialize(row);
    },
    listAudit(after=0){
      if(!Number.isSafeInteger(after)||after<0)fail('Cursor inválido');
      return db.prepare('SELECT seq,action,target,created_at,actor FROM audit WHERE seq>? ORDER BY seq LIMIT 100').all(after);
    },
    close(){db.close();}
  };
}
