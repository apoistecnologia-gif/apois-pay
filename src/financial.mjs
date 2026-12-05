// Estados e outbox exclusivamente simulados; nenhum PSP externo.
import {createHash} from 'node:crypto';
import {identifier,fail} from './split.mjs';
import {reconcile} from './reconciliation.mjs';
import {exact} from './security.mjs';
export const transitions=Object.freeze({queued:Object.freeze(['pending']),pending:Object.freeze(['settled','failed','manual_review']),settled:Object.freeze(['manual_review']),failed:Object.freeze(['manual_review']),manual_review:Object.freeze([])});
export function transition(from,to){
  if(from===to&&Object.hasOwn(transitions,from))return from;
  if(!Object.hasOwn(transitions,from)||!transitions[from].includes(to))fail('Transição financeira inválida');
  return to;
}
export function simulate(operation){
  return {provider:'simulator',providerReference:'sim-'+operation.id,operationReference:operation.reference,status:'pending',currency:'BRL',grossCents:operation.totalCents,feeCents:operation.feeCents,allocations:[]};
}
export function normalizeEvent(input){
  exact(input,['eventId','evidence']);const eventId=identifier(input.eventId,'eventId');
  const e=input.evidence;
  exact(e,['provider','providerReference','operationReference','status','currency','grossCents','feeCents','allocations']);
  if(e.provider!=='simulator')fail('Somente simulador');
  if(!Array.isArray(e.allocations))fail('Alocações obrigatórias');
  for(const a of e.allocations)exact(a,['recipientId','netCents']);
  return {eventId,evidence:{provider:e.provider,providerReference:e.providerReference,operationReference:e.operationReference,status:e.status,currency:e.currency,grossCents:e.grossCents,feeCents:e.feeCents,allocations:e.allocations.map(a=>({recipientId:a.recipientId,netCents:a.netCents})).sort((a,b)=>String(a.recipientId).localeCompare(String(b.recipientId)))}};
}
export function installFinancial(db,{tx,audit,serialize,Conflict,Missing}){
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
  return {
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
        const result={...getFinancial(op.id),comparison,replayed:false};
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
