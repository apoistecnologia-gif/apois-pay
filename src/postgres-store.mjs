// PostgreSQL exclusivamente local e descartável. Nenhuma conexão de produção.
import {randomUUID,createHash} from 'node:crypto';
import {calculateSplit,identifier,fail} from './split.mjs';
import {Conflict,Missing} from './store.mjs';
import {simulate,normalizeEvent,transition,resolveEvidenceState} from './financial.mjs';
import {reconcile} from './reconciliation.mjs';
import {reportInput,compareReport,receivables,emptyCounts} from './reports.mjs';
import {adjustmentInput,adjustmentCheck,adjustmentSummary} from './adjustments.mjs';
import {monitorSnapshot} from './monitoring.mjs';
import {ledgerProjection,validateAllocation} from './ledger.mjs';
import {tariffProfile,profileKey} from './tariff-catalog.mjs';
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const roles=new Set(['driver','merchant','courier','platform']);
const row=async(c,sql,args=[])=> (await c.query(sql,args)).rows[0];
const audit=(c,action,target)=>c.query('INSERT INTO audit(action,target) VALUES($1,$2)',[action,target]);
const lock=(c,key)=>c.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text,0))',[key]);
const iso=v=>new Date(v).toISOString();
const recipientOut=r=>({id:r.id,role:r.role,active:Number(r.active),created_at:iso(r.created_at)});
const stateOut=r=>({operationId:r.id,state:r.state,providerReference:r.provider_reference,updatedAt:iso(r.updated_at),mode:'simulation_only'});
export async function openPostgresStore({password,port=55432}={}){
  if(typeof password!=='string'||password.length<16)throw new Error('Senha exclusiva de HML obrigatória');
  if(!Number.isInteger(port)||port<1||port>65535)throw new Error('Porta inválida');
  const {Pool}=await import('pg');
  const pool=new Pool({host:'127.0.0.1',port,database:'apois_pay_hml',user:'apois_pay_app',password,ssl:false,max:5,connectionTimeoutMillis:5000,idleTimeoutMillis:10000});
  pool.on('error',()=>console.error('Falha de conexão PostgreSQL HML'));
  const tx=async(fn,{snapshot=false}={})=>{
    const c=await pool.connect();let broken=false;
    try{
      await c.query(snapshot?'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY':'BEGIN');
      if((await row(c,'SELECT current_database() AS name')).name!=='apois_pay_hml')throw new Error('Banco não autorizado');
      await c.query('SET LOCAL ROLE apois_pay_runtime');
      await c.query('SET LOCAL search_path=apois_pay_hml,pg_catalog');
      await c.query("SET LOCAL statement_timeout='5s'");
      const result=await fn(c);await c.query('COMMIT');return result;
    }catch(e){
      try{await c.query('ROLLBACK');}catch{broken=true;}
      if(e.code==='23505')throw new Conflict('Referência ou chave duplicada');
      throw e;
    }finally{c.release(broken);}
  };
  const operationRow=async(c,id,locked=false)=>{
    identifier(id);
    const r=await row(c,'SELECT * FROM operations WHERE id::text=$1'+(locked?' FOR UPDATE':''),[id]);
    if(!r)throw new Missing('Operação não encontrada');return r;
  };
  const serialize=async(c,r)=>{
    const a=(await c.query('SELECT a.recipient_id,r.role,a.gross_cents,a.fee_cents FROM allocations a JOIN recipients r ON r.id=a.recipient_id WHERE a.operation_id=$1',[r.id])).rows;
    const split=calculateSplit({kind:r.kind,totalCents:Number(r.gross_cents),feeCents:Number(r.fee_cents),feePayerId:(a.find(x=>Number(x.fee_cents)>0)??a[0])?.recipient_id,recipients:a.map(x=>({id:x.recipient_id,role:x.role,grossCents:Number(x.gross_cents)}))});
    return {id:r.id,reference:r.reference,createdAt:iso(r.created_at),...split};
  };
  const setState=async(c,r,next,providerRef=r.provider_reference)=>{
    transition(r.state,next);
    if(r.state===next)return r;
    const updated=await row(c,'UPDATE operations SET state=$2,provider_reference=$3,updated_at=now() WHERE id=$1 RETURNING *',[r.id,next,providerRef]);
    await audit(c,'simulation.'+next,r.id);return updated;
  };
  async function adjustments(c,id){
    const r=await row(c,"SELECT COALESCE(SUM(amount_cents) FILTER(WHERE type='refund'),0) AS refunds,COALESCE(SUM(amount_cents) FILTER(WHERE type='chargeback'),0) AS chargebacks,count(*) AS n FROM simulated_adjustments WHERE operation_id=$1",[id]);
    return adjustmentSummary(Number(r.refunds),Number(r.chargebacks),Number(r.n));
  }
  const adjustmentRecords=async(c,id)=>(await c.query('SELECT result FROM simulated_adjustments WHERE operation_id=$1 ORDER BY adjustment_id',[id])).rows.map(r=>r.result);
  try{await tx(async c=>{await c.query('SELECT id FROM operations LIMIT 0');await c.query('SELECT adjustment_id FROM simulated_adjustments LIMIT 0');await c.query('SELECT id FROM tariff_profiles LIMIT 0');});}catch(e){await pool.end();throw e;}
  return {
    ledger(id){return tx(async c=>{const r=await operationRow(c,id);return ledgerProjection(await serialize(c,r),stateOut(r),await adjustmentRecords(c,r.id));},{snapshot:true});},
    registerTariff(input){
      const profile=tariffProfile(input);
      return tx(async c=>{
        await lock(c,'tariff:'+profile.id);
        const old=await row(c,'SELECT profile,created_at FROM tariff_profiles WHERE id=$1 AND version=$2',[profile.id,profile.version]);
        if(old){if(hash(tariffProfile(old.profile))!==hash(profile))throw new Conflict('Versão imutável');return {...profile,createdAt:iso(old.created_at),replayed:true};}
        const max=await row(c,'SELECT COALESCE(max(version),0) AS n FROM tariff_profiles WHERE id=$1',[profile.id]);
        if(profile.version!==Number(max.n)+1)throw new Conflict('Versão deve ser sequencial');
        const inserted=await row(c,'INSERT INTO tariff_profiles(id,version,profile) VALUES($1,$2,$3::jsonb) RETURNING created_at',[profile.id,profile.version,JSON.stringify(profile)]);
        await audit(c,'tariff.profile_registered',profile.id);return {...profile,createdAt:iso(inserted.created_at),replayed:false};
      });
    },
    getTariff(id,version){const k=profileKey(id,version);return tx(async c=>{const r=await row(c,'SELECT profile,created_at FROM tariff_profiles WHERE id=$1 AND version=$2',k);if(!r)throw new Missing('Perfil não encontrado');return {...r.profile,createdAt:iso(r.created_at)};});},
    listTariffs(id,after=0){identifier(id);if(!Number.isSafeInteger(after)||after<0||after>1000000)fail('Cursor inválido');return tx(async c=>(await c.query('SELECT profile,created_at FROM tariff_profiles WHERE id=$1 AND version>$2 ORDER BY version LIMIT 100',[id,after])).rows.map(r=>({...r.profile,createdAt:iso(r.created_at)})));},
    monitoring(){
      return tx(async c=>{
        const groups=(await c.query('SELECT kind,state,count(*) AS n,sum(gross_cents) AS gross,sum(fee_cents) AS fee FROM operations GROUP BY kind,state')).rows;
        const q=await row(c,'SELECT count(*) AS n,min(o.created_at) AS oldest FROM outbox f JOIN operations o ON o.id=f.operation_id WHERE f.completed_at IS NULL');
        const reviews=await row(c,"SELECT count(DISTINCT operation_id) AS n FROM settlement_reports WHERE result->'comparison'->>'result' IN ('divergent','manual_review')");
        const adjusts=await row(c,'SELECT count(*) AS n FROM simulated_adjustments');
        return monitorSnapshot(groups,q,reviews.n,adjusts.n);
      },{snapshot:true});
    },
    recordAdjustment(input){
      const {data,fingerprint}=adjustmentInput(input);
      return tx(async c=>{
        await lock(c,'adjustment:simulator:'+data.adjustmentId);
        const old=await row(c,'SELECT * FROM simulated_adjustments WHERE adjustment_id=$1',[data.adjustmentId]);
        if(old){if(old.fingerprint!==fingerprint)throw new Conflict('Ajuste reutilizado com outros dados');return {...old.result,replayed:true};}
        const r=await row(c,'SELECT * FROM operations WHERE reference=$1 FOR UPDATE',[data.operationReference]);if(!r)throw new Missing('Operação não encontrada');
        const op=await serialize(c,r);adjustmentCheck(op,stateOut(r),await adjustments(c,r.id),data,Conflict);
        validateAllocation(op,stateOut(r),await adjustmentRecords(c,r.id),data,Conflict);
        const result={...data,operationId:r.id,state:'manual_review',mode:'simulation_only',custody:false,replayed:false};
        await c.query('INSERT INTO simulated_adjustments(adjustment_id,operation_id,type,amount_cents,fingerprint,result) VALUES($1,$2,$3,$4,$5,$6::jsonb)',[data.adjustmentId,r.id,data.type,data.amountCents,fingerprint,JSON.stringify(result)]);
        await setState(c,r,'manual_review');
        await audit(c,'simulation.adjustment_recorded',r.id);return result;
      });
    },
    listAdjustments(id,after=''){
      if(after!=='')identifier(after,'cursor');
      return tx(async c=>{const r=await operationRow(c,id,true);return {summary:await adjustments(c,r.id),items:(await c.query('SELECT result,created_at FROM simulated_adjustments WHERE operation_id=$1 AND adjustment_id>$2 ORDER BY adjustment_id LIMIT 100',[r.id,after])).rows.map(x=>({...x.result,createdAt:iso(x.created_at)}))};});
    },
    importReport(input){
      const {reportId,evidence,fingerprint}=reportInput(input);
      return tx(async c=>{
        await lock(c,'report:simulator:'+reportId);
        const old=await row(c,'SELECT * FROM settlement_reports WHERE report_id=$1',[reportId]);
        if(old){if(old.fingerprint!==fingerprint)throw new Conflict('Relatório reutilizado com outros dados');return {...old.result,replayed:true};}
        const r=await row(c,'SELECT * FROM operations WHERE reference=$1 FOR UPDATE',[identifier(evidence.operationReference)]);
        if(!r)throw new Missing('Operação não encontrada');
        const comparison=compareReport(await serialize(c,r),stateOut(r),evidence);
        const result={reportId,operationId:r.id,evidence,comparison,replayed:false};
        await c.query('INSERT INTO settlement_reports(report_id,operation_id,fingerprint,result) VALUES($1,$2,$3,$4::jsonb)',[reportId,r.id,fingerprint,JSON.stringify(result)]);
        await audit(c,'simulation.report_compared',r.id);return result;
      });
    },
    getReceivables(id){
      return tx(async c=>{
        const r=await operationRow(c,id,true),counts=emptyCounts();
        const groups=(await c.query("SELECT result->'comparison'->>'result' AS category,count(*) AS n FROM settlement_reports WHERE operation_id=$1 GROUP BY category",[r.id])).rows;
        for(const x of groups){counts[x.category]=Number(x.n);counts.total+=Number(x.n);}
        return receivables(await serialize(c,r),stateOut(r),counts,await adjustments(c,r.id));
      });
    },
    listReports(id,after=''){
      if(after!=='')identifier(after,'cursor');
      return tx(async c=>{
        const r=await operationRow(c,id);
        return (await c.query('SELECT report_id,result,created_at FROM settlement_reports WHERE operation_id=$1 AND report_id>$2 ORDER BY report_id LIMIT 100',[r.id,after])).rows.map(x=>({reportId:x.report_id,createdAt:iso(x.created_at),comparison:x.result.comparison,evidence:x.result.evidence}));
      });
    },
    register(input){
      const id=identifier(input?.id),role=input?.role;if(!roles.has(role))fail('Papel inválido');
      return tx(async c=>{
        const inserted=await row(c,'INSERT INTO recipients(id,role) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING *',[id,role]);
        if(inserted){await audit(c,'recipient.registered',id);return recipientOut(inserted);}
        const old=await row(c,'SELECT * FROM recipients WHERE id=$1',[id]);
        if(old.role!==role)throw new Conflict('Recebedor já possui outro papel');return recipientOut(old);
      });
    },
    setActive(id,active){
      identifier(id);if(typeof active!=='boolean')fail('active deve ser booleano');
      return tx(async c=>{
        let r=await row(c,'SELECT * FROM recipients WHERE id=$1 FOR UPDATE',[id]);if(!r)throw new Missing('Recebedor não encontrado');
        if(r.active!==active){r=await row(c,'UPDATE recipients SET active=$2 WHERE id=$1 RETURNING *',[id,active]);await audit(c,active?'recipient.enabled':'recipient.disabled',id);}
        return recipientOut(r);
      });
    },
    create(input,key){
      identifier(key,'Idempotency-Key');const reference=identifier(input?.reference,'reference'),split=calculateSplit(input),fingerprint=hash({reference,split});
      return tx(async c=>{
        for(const k of ['idem:'+key,'ref:'+reference].sort())await lock(c,k);
        const old=await row(c,'SELECT * FROM operations WHERE idem=$1',[key]);
        if(old){if(old.fingerprint!==fingerprint)throw new Conflict('Chave reutilizada com outros dados');return {replayed:true,operation:await serialize(c,old)};}
        if(await row(c,'SELECT id FROM operations WHERE reference=$1',[reference]))throw new Conflict('Referência já registrada');
        const recipients=(await c.query('SELECT id,role,active FROM recipients WHERE id=ANY($1::text[]) ORDER BY id FOR SHARE',[split.allocations.map(a=>a.recipientId)])).rows;
        for(const a of split.allocations){const r=recipients.find(x=>x.id===a.recipientId);if(!r||!r.active||r.role!==a.role)fail('Recebedor inexistente, inativo ou incompatível');}
        const id=randomUUID();
        const op=await row(c,'INSERT INTO operations(id,kind,reference,idem,fingerprint,gross_cents,fee_cents) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *',[id,split.kind,reference,key,fingerprint,split.totalCents,split.feeCents]);
        for(const a of split.allocations)await c.query('INSERT INTO allocations(operation_id,recipient_id,gross_cents,fee_cents) VALUES($1,$2,$3,$4)',[id,a.recipientId,a.grossCents,a.feeCents]);
        await c.query('INSERT INTO outbox(operation_id) VALUES($1)',[id]);await audit(c,'operation.calculated',id);
        return {replayed:false,operation:await serialize(c,op)};
      });
    },
    get(id){return tx(async c=>serialize(c,await operationRow(c,id)));},
    getFinancial(id){return tx(async c=>stateOut(await operationRow(c,id)));},
    drain(){
      return tx(async c=>{
        const job=await row(c,'SELECT operation_id FROM outbox WHERE completed_at IS NULL AND available_at<=now() ORDER BY available_at,operation_id LIMIT 1 FOR UPDATE SKIP LOCKED');
        if(!job)return null;
        const r=await operationRow(c,job.operation_id,true),op=await serialize(c,r),e=simulate(op);
        const updated=await setState(c,r,'pending',e.providerReference);
        await c.query('UPDATE outbox SET completed_at=now(),attempts=attempts+1 WHERE operation_id=$1',[r.id]);return stateOut(updated);
      });
    },
    ingest(input){
      const {eventId,evidence}=normalizeEvent(input),fingerprint=hash(evidence);
      return tx(async c=>{
        await lock(c,'event:simulator:'+eventId);
        const old=await row(c,"SELECT * FROM evidence WHERE provider='simulator' AND event_id=$1",[eventId]);
        if(old){if(old.fingerprint!==fingerprint)throw new Conflict('Evento reutilizado com outros dados');return {...old.result,replayed:true};}
        const r=await row(c,'SELECT * FROM operations WHERE reference=$1 FOR UPDATE',[identifier(evidence.operationReference)]);
        if(!r)throw new Missing('Operação não encontrada');
        if(!r.provider_reference||r.provider_reference!==evidence.providerReference)throw new Conflict('Referência PSP não vinculada');
        const comparison=reconcile(await serialize(c,r),evidence),next=resolveEvidenceState(r.state,evidence,comparison);
        const updated=await setState(c,r,next);
        const result={...stateOut(updated),comparison,evidence,replayed:false};
        await c.query("INSERT INTO evidence(provider,event_id,operation_id,fingerprint,result) VALUES('simulator',$1,$2,$3,$4::jsonb)",[eventId,r.id,fingerprint,JSON.stringify(result)]);
        await audit(c,'simulation.evidence',r.id);return result;
      });
    },
    listAudit(after=0){
      if(!Number.isSafeInteger(after)||after<0)fail('Cursor inválido');
      return tx(async c=>(await c.query('SELECT seq,action,target,created_at FROM audit WHERE seq>$1 ORDER BY seq LIMIT 100',[after])).rows.map(x=>({...x,seq:Number(x.seq),created_at:iso(x.created_at)})));
    },
    overview(after=''){
      if(after!=='')identifier(after,'cursor');
      return tx(async c=>(await c.query('SELECT id,reference,kind,gross_cents,state,updated_at FROM operations WHERE id::text>$1 ORDER BY id LIMIT 100',[after])).rows.map(x=>({id:x.id,reference:x.reference,kind:x.kind,totalCents:Number(x.gross_cents),state:x.state,updatedAt:iso(x.updated_at)})));
    },
    close(){return pool.end();}
  };
}
