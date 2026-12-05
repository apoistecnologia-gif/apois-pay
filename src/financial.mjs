// Estados e outbox exclusivamente simulados; nenhum PSP externo.
import {createHash} from 'node:crypto';
import {identifier,fail} from './split.mjs';
import {reconcile} from './reconciliation.mjs';
import {normalizeEvent} from './evidence.mjs';
export {normalizeEvent} from './evidence.mjs';
import {reportInput,compareReport,receivables,emptyCounts} from './reports.mjs';
import {adjustmentInput,adjustmentCheck,adjustmentSummary} from './adjustments.mjs';
import {monitorSnapshot} from './monitoring.mjs';
import {ledgerProjection,validateAllocation} from './ledger.mjs';
import {tariffProfile,profileKey} from './tariff-catalog.mjs';
import {financialProfile,checkProfileTransition,profileView} from './recipient-finance.mjs';
import {reviewInput,reviewView} from './review-center.mjs';
export const transitions=Object.freeze({queued:Object.freeze(['pending']),pending:Object.freeze(['settled','failed','manual_review']),settled:Object.freeze(['manual_review']),failed:Object.freeze(['manual_review']),manual_review:Object.freeze([])});
export function transition(from,to){
  if(from===to&&Object.hasOwn(transitions,from))return from;
  if(!Object.hasOwn(transitions,from)||!transitions[from].includes(to))fail('Transição financeira inválida');
  return to;
}
export function simulate(operation){
  return {provider:'simulator',providerReference:'sim-'+operation.id,operationReference:operation.reference,status:'pending',currency:'BRL',grossCents:operation.totalCents,feeCents:operation.feeCents,allocations:[]};
}
export function installFinancial(db,{tx,audit,serialize,Conflict,Missing,requireFinancialProfile=false}){
  db.exec(`
    CREATE TABLE IF NOT EXISTS financial_states(
      operation_id TEXT PRIMARY KEY REFERENCES operations(id),
      state TEXT NOT NULL CHECK(state IN ('queued','pending','settled','failed','manual_review')),
      provider_reference TEXT UNIQUE, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS financial_outbox(
      operation_id TEXT PRIMARY KEY REFERENCES financial_states(operation_id),
      attempts INTEGER NOT NULL DEFAULT 0, done INTEGER NOT NULL DEFAULT 0 CHECK(done IN(0,1)));
    CREATE TABLE IF NOT EXISTS financial_events(
      event_id TEXT PRIMARY KEY, operation_id TEXT NOT NULL REFERENCES financial_states(operation_id),
      fingerprint TEXT NOT NULL, result TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS settlement_reports(
      report_id TEXT PRIMARY KEY, operation_id TEXT NOT NULL REFERENCES financial_states(operation_id),
      fingerprint TEXT NOT NULL, result TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS settlement_report_operation ON settlement_reports(operation_id,report_id);
    CREATE TRIGGER IF NOT EXISTS settlement_reports_no_update BEFORE UPDATE ON settlement_reports BEGIN SELECT RAISE(ABORT,'report append only'); END;
    CREATE TRIGGER IF NOT EXISTS settlement_reports_no_delete BEFORE DELETE ON settlement_reports BEGIN SELECT RAISE(ABORT,'report append only'); END;
    CREATE TABLE IF NOT EXISTS simulated_adjustments(
      adjustment_id TEXT PRIMARY KEY, operation_id TEXT NOT NULL REFERENCES financial_states(operation_id),
      type TEXT NOT NULL CHECK(type IN ('refund','chargeback')), amount_cents INTEGER NOT NULL CHECK(amount_cents>0 AND amount_cents<=9007199254740991),
      fingerprint TEXT NOT NULL,result TEXT NOT NULL,created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS adjustment_operation ON simulated_adjustments(operation_id,adjustment_id);
    CREATE TRIGGER IF NOT EXISTS adjustment_no_update BEFORE UPDATE ON simulated_adjustments BEGIN SELECT RAISE(ABORT,'adjustment append only'); END;
    CREATE TRIGGER IF NOT EXISTS adjustment_no_delete BEFORE DELETE ON simulated_adjustments BEGIN SELECT RAISE(ABORT,'adjustment append only'); END;
    CREATE TRIGGER IF NOT EXISTS events_no_update BEFORE UPDATE ON financial_events BEGIN SELECT RAISE(ABORT,'event append only'); END;
    CREATE TRIGGER IF NOT EXISTS events_no_delete BEFORE DELETE ON financial_events BEGIN SELECT RAISE(ABORT,'event append only'); END;
    CREATE TABLE IF NOT EXISTS tariff_profiles(
      id TEXT NOT NULL, version INTEGER NOT NULL CHECK(version BETWEEN 1 AND 1000000), profile TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(id,version));
    CREATE TRIGGER IF NOT EXISTS tariff_no_update BEFORE UPDATE ON tariff_profiles BEGIN SELECT RAISE(ABORT,'tariff append only'); END;
    CREATE TRIGGER IF NOT EXISTS tariff_no_delete BEFORE DELETE ON tariff_profiles BEGIN SELECT RAISE(ABORT,'tariff append only'); END;
    CREATE TABLE IF NOT EXISTS recipient_finance_profiles(
      recipient_id TEXT NOT NULL REFERENCES recipients(id), version INTEGER NOT NULL CHECK(version BETWEEN 1 AND 1000000),
      status TEXT NOT NULL CHECK(status IN ('pending','approved','suspended')), reason TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(recipient_id,version));
    CREATE TRIGGER IF NOT EXISTS recipient_profile_no_update BEFORE UPDATE ON recipient_finance_profiles BEGIN SELECT RAISE(ABORT,'profile append only'); END;
    CREATE TRIGGER IF NOT EXISTS recipient_profile_no_delete BEFORE DELETE ON recipient_finance_profiles BEGIN SELECT RAISE(ABORT,'profile append only'); END;
    CREATE TABLE IF NOT EXISTS review_actions(
      seq INTEGER PRIMARY KEY AUTOINCREMENT, review_id TEXT NOT NULL UNIQUE, operation_id TEXT NOT NULL REFERENCES financial_states(operation_id),
      action TEXT NOT NULL CHECK(action IN ('acknowledged','escalated')), reason TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS review_actions_op ON review_actions(operation_id,seq);
    CREATE TRIGGER IF NOT EXISTS review_no_update BEFORE UPDATE ON review_actions BEGIN SELECT RAISE(ABORT,'review append only'); END;
    CREATE TRIGGER IF NOT EXISTS review_no_delete BEFORE DELETE ON review_actions BEGIN SELECT RAISE(ABORT,'review append only'); END;
  `);
  const now=()=>new Date().toISOString();
  const state=id=>db.prepare('SELECT * FROM financial_states WHERE operation_id=?').get(id);
  const byRef=ref=>db.prepare('SELECT * FROM operations WHERE reference=?').get(ref);
  function setState(id,to,providerRef){
    const old=state(id);if(!old)throw new Missing('Estado não encontrado');
    transition(old.state,to);
    db.prepare('UPDATE financial_states SET state=?,provider_reference=?,updated_at=? WHERE operation_id=?').run(to,providerRef??old.provider_reference,now(),id);
    if(old.state!==to)audit('simulation.'+to,id);
  }
  function getFinancial(id){
    identifier(id);const s=state(id);if(!s)throw new Missing('Estado não encontrado');
    return {operationId:id,state:s.state,providerReference:s.provider_reference,updatedAt:s.updated_at,mode:'simulation_only'};
  }
  function operation(id){
    identifier(id);const row=db.prepare('SELECT * FROM operations WHERE id=?').get(id);
    if(!row)throw new Missing('Operação não encontrada');return serialize(row);
  }
  function counts(id){
    const out=emptyCounts();
    for(const r of db.prepare("SELECT json_extract(result,'$.comparison.result') AS category,count(*) AS n FROM settlement_reports WHERE operation_id=? GROUP BY category").all(id)){
      out[r.category]=r.n;out.total+=r.n;
    }
    return out;
  }
  function adjustments(id){
    const r=db.prepare("SELECT COALESCE(SUM(CASE WHEN type='refund' THEN amount_cents ELSE 0 END),0) AS refunds,COALESCE(SUM(CASE WHEN type='chargeback' THEN amount_cents ELSE 0 END),0) AS chargebacks,count(*) AS n FROM simulated_adjustments WHERE operation_id=?").get(id);
    return adjustmentSummary(r.refunds,r.chargebacks,r.n);
  }
  const adjustmentRecords=id=>db.prepare('SELECT result FROM simulated_adjustments WHERE operation_id=? ORDER BY adjustment_id').all(id).map(r=>JSON.parse(r.result));
  const currentProfile=id=>db.prepare('SELECT version,status,reason,created_at FROM recipient_finance_profiles WHERE recipient_id=? ORDER BY version DESC LIMIT 1').get(id);
  const recipientRow=id=>{identifier(id);const r=db.prepare('SELECT * FROM recipients WHERE id=?').get(id);if(!r)throw new Missing('Recebedor não encontrado');return r;};
  const profileOut=p=>p?{version:p.version,status:p.status,reason:p.reason,createdAt:p.created_at}:null;
  const reviewOut=r=>r?{reviewId:r.review_id,operationId:r.operation_id,action:r.action,reason:r.reason,createdAt:r.created_at}:null;
  const reviewFor=(op,financial)=>{
    const c=counts(op.id),last=db.prepare('SELECT * FROM review_actions WHERE operation_id=? ORDER BY seq DESC LIMIT 1').get(op.id);
    return reviewView(op,financial,c.divergent||c.manual_review,c.matched,reviewOut(last));
  };
  return {
    getRecipientFinance(id){return tx(()=>profileView(recipientRow(id),profileOut(currentProfile(id)),requireFinancialProfile));},
    listRecipientFinance(after=''){
      if(after!=='')identifier(after,'cursor');
      return tx(()=>db.prepare('SELECT * FROM recipients WHERE id>? ORDER BY id LIMIT 100').all(after).map(r=>profileView(r,profileOut(currentProfile(r.id)),requireFinancialProfile)));
    },
    registerRecipientFinance(input){
      const p=financialProfile(input);
      return tx(()=>{
        const r=recipientRow(p.recipientId),old=db.prepare('SELECT * FROM recipient_finance_profiles WHERE recipient_id=? AND version=?').get(p.recipientId,p.version);
        if(old){if(old.status!==p.status||old.reason!==p.reason)throw new Conflict('Versão imutável');return {...p,createdAt:old.created_at,replayed:true};}
        if(p.status==='approved'&&!r.active)throw new Conflict('Recebedor inativo');
        checkProfileTransition(currentProfile(p.recipientId),p,Conflict);
        const createdAt=now();db.prepare('INSERT INTO recipient_finance_profiles VALUES(?,?,?,?,?)').run(p.recipientId,p.version,p.status,p.reason,createdAt);
        audit('recipient.finance_'+p.status,p.recipientId);return {...p,createdAt,replayed:false};
      });
    },
    listReviewCases(after=''){
      if(after!=='')identifier(after,'cursor');
      return tx(()=>db.prepare("SELECT o.* FROM operations o JOIN financial_states s ON s.operation_id=o.id WHERE o.id>? AND (s.state IN ('failed','manual_review') OR EXISTS(SELECT 1 FROM settlement_reports r WHERE r.operation_id=o.id AND json_extract(r.result,'$.comparison.result') IN ('divergent','manual_review'))) ORDER BY o.id LIMIT 100").all(after).map(r=>reviewFor(serialize(r),getFinancial(r.id))));
    },
    recordReview(id,input){
      const data=reviewInput(input);
      return tx(()=>{
        const old=db.prepare('SELECT * FROM review_actions WHERE review_id=?').get(data.reviewId);
        if(old){if(old.operation_id!==id||old.action!==data.action||old.reason!==data.reason)throw new Conflict('Revisão reutilizada');return {...reviewOut(old),replayed:true};}
        const item=reviewFor(operation(id),getFinancial(id));if(!item.reasons.length)throw new Conflict('Operação sem revisão pendente');
        const createdAt=now();db.prepare('INSERT INTO review_actions(review_id,operation_id,action,reason,created_at) VALUES(?,?,?,?,?)').run(data.reviewId,id,data.action,data.reason,createdAt);
        audit('review.'+data.action,id);return {...data,operationId:id,createdAt,replayed:false};
      });
    },
    listReviewActions(id,after=0){
      if(!Number.isSafeInteger(after)||after<0)fail('Cursor inválido');
      return tx(()=>{getFinancial(id);return db.prepare('SELECT * FROM review_actions WHERE operation_id=? AND seq>? ORDER BY seq LIMIT 100').all(id,after).map(r=>({...reviewOut(r),seq:r.seq}));});
    },
    ledger(id){return tx(()=>ledgerProjection(operation(id),getFinancial(id),adjustmentRecords(id)));},
    registerTariff(input){
      const profile=tariffProfile(input);
      return tx(()=>{
        const old=db.prepare('SELECT profile,created_at FROM tariff_profiles WHERE id=? AND version=?').get(profile.id,profile.version);
        if(old){if(JSON.stringify(JSON.parse(old.profile))!==JSON.stringify(profile))throw new Conflict('Versão imutável');return {...profile,createdAt:old.created_at,replayed:true};}
        const max=db.prepare('SELECT COALESCE(max(version),0) AS n FROM tariff_profiles WHERE id=?').get(profile.id).n;
        if(profile.version!==max+1)throw new Conflict('Versão deve ser sequencial');
        const createdAt=now();db.prepare('INSERT INTO tariff_profiles VALUES(?,?,?,?)').run(profile.id,profile.version,JSON.stringify(profile),createdAt);
        audit('tariff.profile_registered',profile.id);return {...profile,createdAt,replayed:false};
      });
    },
    getTariff(id,version){
      const k=profileKey(id,version),row=db.prepare('SELECT profile,created_at FROM tariff_profiles WHERE id=? AND version=?').get(...k);
      if(!row)throw new Missing('Perfil não encontrado');return {...JSON.parse(row.profile),createdAt:row.created_at};
    },
    listTariffs(id,after=0){
      identifier(id);if(!Number.isSafeInteger(after)||after<0||after>1000000)fail('Cursor inválido');
      return db.prepare('SELECT profile,created_at FROM tariff_profiles WHERE id=? AND version>? ORDER BY version LIMIT 100').all(id,after).map(r=>({...JSON.parse(r.profile),createdAt:r.created_at}));
    },
    monitoring(){
      return tx(()=>{
        const groups=new Map();
        for(const r of db.prepare('SELECT o.payload,s.state FROM operations o JOIN financial_states s ON s.operation_id=o.id').iterate()){
          const p=JSON.parse(r.payload),key=p.kind+':'+r.state;
          const g=groups.get(key)??{kind:p.kind,state:r.state,n:0,gross:0n,fee:0n};
          g.n++;g.gross+=BigInt(p.totalCents);g.fee+=BigInt(p.feeCents);groups.set(key,g);
        }
        const q=db.prepare('SELECT count(*) AS n,min(o.created_at) AS oldest FROM financial_outbox f JOIN operations o ON o.id=f.operation_id WHERE f.done=0').get();
        const reviews=db.prepare("SELECT count(DISTINCT operation_id) AS n FROM settlement_reports WHERE json_extract(result,'$.comparison.result') IN ('divergent','manual_review')").get().n;
        const adjusts=db.prepare('SELECT count(*) AS n FROM simulated_adjustments').get().n;
        const adjustmentGroups=new Map();
        for(const r of db.prepare('SELECT a.type,a.amount_cents,o.payload FROM simulated_adjustments a JOIN operations o ON o.id=a.operation_id').iterate()){
          const kind=JSON.parse(r.payload).kind,key=kind+':'+r.type,g=adjustmentGroups.get(key)??{kind,type:r.type,amount:0n};
          g.amount+=BigInt(r.amount_cents);adjustmentGroups.set(key,g);
        }
        return monitorSnapshot(groups.values(),q,reviews,adjusts,adjustmentGroups.values());
      });
    },
    recordAdjustment(input){
      const {data,fingerprint}=adjustmentInput(input);
      return tx(()=>{
        const old=db.prepare('SELECT * FROM simulated_adjustments WHERE adjustment_id=?').get(data.adjustmentId);
        if(old){if(old.fingerprint!==fingerprint)throw new Conflict('Ajuste reutilizado com outros dados');return {...JSON.parse(old.result),replayed:true};}
        const row=byRef(data.operationReference);if(!row)throw new Missing('Operação não encontrada');
        const op=serialize(row),financial=getFinancial(op.id);
        adjustmentCheck(op,financial,adjustments(op.id),data,Conflict);
        validateAllocation(op,financial,adjustmentRecords(op.id),data,Conflict);
        setState(op.id,'manual_review');
        const result={...data,operationId:op.id,state:'manual_review',mode:'simulation_only',custody:false,replayed:false};
        db.prepare('INSERT INTO simulated_adjustments VALUES(?,?,?,?,?,?,?)').run(data.adjustmentId,op.id,data.type,data.amountCents,fingerprint,JSON.stringify(result),now());
        audit('simulation.adjustment_recorded',op.id);return result;
      });
    },
    listAdjustments(id,after=''){
      if(after!=='')identifier(after,'cursor');
      return tx(()=>{getFinancial(id);return {summary:adjustments(id),items:db.prepare('SELECT result,created_at FROM simulated_adjustments WHERE operation_id=? AND adjustment_id>? ORDER BY adjustment_id LIMIT 100').all(id,after).map(x=>({...JSON.parse(x.result),createdAt:x.created_at}))};});
    },
    importReport(input){
      const {reportId,evidence,fingerprint}=reportInput(input);
      return tx(()=>{
        const old=db.prepare('SELECT * FROM settlement_reports WHERE report_id=?').get(reportId);
        if(old){if(old.fingerprint!==fingerprint)throw new Conflict('Relatório reutilizado com outros dados');return {...JSON.parse(old.result),replayed:true};}
        const row=byRef(identifier(evidence.operationReference));if(!row)throw new Missing('Operação não encontrada');
        const op=serialize(row),financial=getFinancial(op.id);
        const comparison=compareReport(op,financial,evidence);
        const result={reportId,operationId:op.id,evidence,comparison,replayed:false};
        db.prepare('INSERT INTO settlement_reports VALUES(?,?,?,?,?)').run(reportId,op.id,fingerprint,JSON.stringify(result),now());
        audit('simulation.report_compared',op.id);
        return result;
      });
    },
    getReceivables(id){return tx(()=>receivables(operation(id),getFinancial(id),counts(id),adjustments(id)));},
    listReports(id,after=''){
      if(after!=='')identifier(after,'cursor');
      return tx(()=>{getFinancial(id);return db.prepare('SELECT report_id,result,created_at FROM settlement_reports WHERE operation_id=? AND report_id>? ORDER BY report_id LIMIT 100').all(id,after).map(x=>({reportId:x.report_id,createdAt:x.created_at,comparison:JSON.parse(x.result).comparison,evidence:JSON.parse(x.result).evidence}));});
    },
    enqueue(id){
      db.prepare("INSERT INTO financial_states(operation_id,state,updated_at) VALUES(?,'queued',?)").run(id,now());
      db.prepare('INSERT INTO financial_outbox(operation_id) VALUES(?)').run(id);
    },
    getFinancial,
    drain(){
      return tx(()=>{
        const job=db.prepare('SELECT operation_id FROM financial_outbox WHERE done=0 ORDER BY rowid LIMIT 1').get();
        if(!job)return null;
        const op=serialize(db.prepare('SELECT * FROM operations WHERE id=?').get(job.operation_id));
        const evidence=simulate(op);
        setState(op.id,'pending',evidence.providerReference);
        db.prepare('UPDATE financial_outbox SET done=1,attempts=attempts+1 WHERE operation_id=?').run(op.id);
        return getFinancial(op.id);
      });
    },
    ingest(input){
      const {eventId,evidence}=normalizeEvent(input);
      const fingerprint=createHash('sha256').update(JSON.stringify(evidence)).digest('hex');
      return tx(()=>{
        const old=db.prepare('SELECT * FROM financial_events WHERE event_id=?').get(eventId);
        if(old){if(old.fingerprint!==fingerprint)throw new Conflict('Evento reutilizado com outros dados');return {...JSON.parse(old.result),replayed:true};}
        const row=byRef(identifier(evidence.operationReference));
        if(!row)throw new Missing('Operação não encontrada');
        const op=serialize(row),s=state(op.id);
        if(!s||!s.provider_reference||s.provider_reference!==evidence.providerReference)throw new Conflict('Referência PSP não vinculada');
        const comparison=reconcile(op,evidence);
        const next=resolveEvidenceState(s.state,evidence,comparison);
        if(next!==s.state)setState(op.id,next);
        const result={...getFinancial(op.id),comparison,evidence,replayed:false};
        db.prepare('INSERT INTO financial_events(event_id,operation_id,fingerprint,result,created_at) VALUES(?,?,?,?,?)').run(eventId,op.id,fingerprint,JSON.stringify(result),now());
        audit('simulation.evidence',op.id);
        return result;
      });
    },
    overview(after=''){
      if(after!=='')identifier(after,'cursor');
      return db.prepare('SELECT o.id,o.reference,o.payload,s.state,s.updated_at FROM financial_states s JOIN operations o ON o.id=s.operation_id WHERE o.id>? ORDER BY o.id LIMIT 100').all(after).map(row=>({id:row.id,reference:row.reference,kind:JSON.parse(row.payload).kind,totalCents:JSON.parse(row.payload).totalCents,state:row.state,updatedAt:row.updated_at}));
    }
  };
}

export function resolveEvidenceState(state,evidence,comparison){
  if(state==='manual_review')return state;
  if(comparison.result==='divergent'||evidence.status==='reversed')return 'manual_review';
  if(state==='pending'&&comparison.result==='matched')return 'settled';
  if(state==='pending'&&evidence.status==='failed')return 'failed';
  if((state==='failed'&&evidence.status==='settled')||(state==='settled'&&evidence.status==='failed'))return 'manual_review';
  return state;
}
