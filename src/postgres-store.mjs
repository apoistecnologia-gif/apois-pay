import {lookupKey,lookupCompletion,lookupDecision,lookupJournalResult} from './mercadopago-lookup-journal.mjs';
import {prepareWebhookSignal,webhookInboxResult} from './mercadopago-webhook-inbox.mjs';
import {monthlyReservationInput,monthlyReservationView,assertReservationMatch,monthlyFixtureBindingInput,assertFixtureReservation,monthlyFixtureBindingView,assertFixtureBindingMatch} from './monthly-pix-reservation.mjs';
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
import {financialProfile,checkProfileTransition,checkEligibility,profileView} from './recipient-finance.mjs';
import {reviewInput,reviewView} from './review-center.mjs';
import {currentActor} from './audit-context.mjs';
import {attemptInput,mockRecord,attemptView,cursorInput,subscriptionInput,consentInput,receiptInput,subscriptionView,eventReplay,localId,renewalInput,assertRenewal,monthlyQuery,monthlyHistoryQuery,monthlyHistoryView,monthlyPage} from './c6/journal.mjs';
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const roles=new Set(['driver','merchant','courier','platform']);
const row=async(c,sql,args=[])=> (await c.query(sql,args)).rows[0];
const audit=(c,action,target)=>c.query('INSERT INTO audit(action,target,actor) VALUES($1,$2,$3)',[action,target,currentActor()]);
const lock=(c,key)=>c.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text,0))',[key]);
const iso=v=>new Date(v).toISOString();
const recipientOut=r=>({id:r.id,role:r.role,active:Number(r.active),created_at:iso(r.created_at)});
const stateOut=r=>({operationId:r.id,state:r.state,providerReference:r.provider_reference,updatedAt:iso(r.updated_at),mode:'simulation_only'});
export async function openPostgresStore({password,port=55432,requireFinancialProfile=false}={}){
  if(typeof requireFinancialProfile!=='boolean')throw new Error('Configuração de perfil inválida');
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
  const currentProfile=(c,id)=>row(c,'SELECT version,status,reason,created_at FROM recipient_finance_profiles WHERE recipient_id=$1 ORDER BY version DESC LIMIT 1',[id]);
  const profileOut=p=>p?{version:p.version,status:p.status,reason:p.reason,createdAt:iso(p.created_at)}:null;
  const reviewOut=r=>r?{reviewId:r.review_id,operationId:r.operation_id,action:r.action,reason:r.reason,createdAt:iso(r.created_at)}:null;
  async function reviewFor(c,r){
    const counts=await row(c,"SELECT count(*) FILTER(WHERE result->'comparison'->>'result' IN ('divergent','manual_review')) AS bad,count(*) FILTER(WHERE result->'comparison'->>'result'='matched') AS matched FROM settlement_reports WHERE operation_id=$1",[r.id]);
    const last=await row(c,'SELECT * FROM review_actions WHERE operation_id=$1 ORDER BY seq DESC LIMIT 1',[r.id]);
    return reviewView(await serialize(c,r),stateOut(r),Number(counts.bad)>0,Number(counts.matched)>0,reviewOut(last));
  }
  try{await tx(async c=>{await c.query('SELECT id FROM operations LIMIT 0');await c.query('SELECT adjustment_id FROM simulated_adjustments LIMIT 0');await c.query('SELECT id FROM tariff_profiles LIMIT 0');await c.query('SELECT recipient_id FROM recipient_finance_profiles LIMIT 0');await c.query('SELECT seq FROM review_actions LIMIT 0');await c.query('SELECT operator_id FROM operator_totp_steps LIMIT 0');await c.query('SELECT actor FROM audit LIMIT 0');await c.query('SELECT seq FROM c6_mock_attempts LIMIT 0');await c.query('SELECT reference FROM c6_subscriptions LIMIT 0');await c.query('SELECT seq FROM c6_subscription_events LIMIT 0');await c.query('SELECT reference FROM c6_subscription_renewals LIMIT 0');await c.query('SELECT reference FROM monthly_pix_reservations LIMIT 0');await c.query('SELECT reference FROM monthly_pix_fixture_bindings LIMIT 0');await c.query('SELECT resource_key FROM mp_hml_webhook_resources LIMIT 0');await c.query('SELECT delivery_key FROM mp_hml_webhook_deliveries LIMIT 0');await c.query('SELECT resource_key FROM mp_hml_lookup_claims LIMIT 0');await c.query('SELECT token FROM mp_hml_lookup_results LIMIT 0');});}catch(e){await pool.end();throw e;}
  const reserved=(c,id)=>row(c,'SELECT s.*,m.provider,m.obligation_key,m.snapshot_hash,m.external_reference FROM c6_subscriptions s JOIN monthly_pix_reservations m USING(reference) WHERE s.reference=$1',[id]);
  const sub=async(c,id,locked=false)=>{if(await reserved(c,id))throw new Conflict('Reserva multibanco fora do diário C6');const r=await row(c,'SELECT * FROM c6_subscriptions WHERE reference=$1'+(locked?' FOR UPDATE':''),[id]);if(!r)throw new Missing('Mensalidade fictícia não encontrada');return r;};
  const events=async(c,id)=>(await c.query('SELECT * FROM c6_subscription_events WHERE reference=$1 ORDER BY seq',[id])).rows;
  const view=async(c,id,today)=>({...subscriptionView(await sub(c,id),await events(c,id),today),previousReference:(await row(c,'SELECT previous_reference FROM c6_subscription_renewals WHERE reference=$1',[id]))?.previous_reference??null});
  const event=(input,type)=>tx(async c=>{
    await lock(c,'c6-event:'+input.eventId);if(type==='receipt')await lock(c,'c6-e2e:'+input.e2eId);
    await lock(c,'c6-sub:'+input.reference);await sub(c,input.reference);
    const old=await row(c,'SELECT * FROM c6_subscription_events WHERE event_id=$1',[input.eventId]);
    if(eventReplay(old,input,type,Conflict))return {...await view(c,input.reference),replayed:true};
    const history=await events(c,input.reference);if(history.length>=100)throw new Conflict('Limite local de eventos');
    if(type==='receipt'){
      const prior=await row(c,'SELECT * FROM c6_subscription_events WHERE e2e_id=$1',[input.e2eId]);
      if(prior)throw new Conflict('EndToEnd fictício já vinculado a outro evento');
    }else if(history.some(e=>e.consent==='revoked'))throw new Conflict('Consentimento revogado: nova jornada necessária');
    await c.query('INSERT INTO c6_subscription_events(event_id,reference,event_type,consent,e2e_id,amount_cents) VALUES($1,$2,$3,$4,$5,$6)',[input.eventId,input.reference,type,input.consent??null,input.e2eId??null,input.amountCents??null]);
    await audit(c,'c6.subscription_'+type,input.reference);return {...await view(c,input.reference),replayed:false};
  });
  return {
    recordC6Attempt(input,result){
      const a=attemptInput(input),m=mockRecord(a,result);return tx(async c=>{
        await lock(c,'c6-attempt:'+a.attemptId);
        const old=await row(c,'SELECT * FROM c6_mock_attempts WHERE attempt_id=$1',[a.attemptId]);
        if(old){if(old.code!==a.code)throw new Conflict('Tentativa reutilizada');return {...attemptView(old),replayed:true};}
        const r=await row(c,'INSERT INTO c6_mock_attempts(attempt_id,code,status,http_status,actor) VALUES($1,$2,$3,$4,$5) RETURNING *',[a.attemptId,a.code,m.status,m.httpStatus,currentActor()]);
        await audit(c,'c6.mock_'+m.status,a.attemptId);return {...attemptView(r),replayed:false};
      });
    },
    listC6Attempts(after=0){cursorInput(after);return tx(async c=>(await c.query('SELECT * FROM c6_mock_attempts WHERE seq>$1 ORDER BY seq LIMIT 100',[after])).rows.map(attemptView),{snapshot:true});},
    c6AttemptSummary(){return tx(async c=>Object.fromEntries((await c.query('SELECT status,count(*) AS n FROM c6_mock_attempts GROUP BY status')).rows.map(r=>[r.status,Number(r.n)])),{snapshot:true});},
    claimMercadoPagoLookup(resourceKey){lookupKey(resourceKey);return tx(async c=>{
      await lock(c,'mp-webhook-resource:'+resourceKey);
      const generation=Number((await row(c,'SELECT count(*) n FROM mp_hml_webhook_deliveries WHERE resource_key=$1',[resourceKey])).n);if(!generation)return lookupJournalResult('resource_missing');
      const last=await row(c,'SELECT c.*,r.outcome,r.completed_ms FROM mp_hml_lookup_claims c LEFT JOIN mp_hml_lookup_results r USING(token) WHERE c.resource_key=$1 ORDER BY c.attempt_no DESC LIMIT 1',[resourceKey]),at=Date.now(),d=lookupDecision(generation,last,at);
      if(d.assessment!=='claim_available')return lookupJournalResult(d.assessment);
      const token=randomUUID();await c.query('INSERT INTO mp_hml_lookup_claims VALUES($1,$2,$3,$4,$5,$6)',[resourceKey,d.attemptNo,token,generation,at,d.expiresMs]);await audit(c,'monthly.mp_lookup_claimed',resourceKey);
      return lookupJournalResult('claimed',{claimed:true,token,generation,expiresMs:d.expiresMs});
    });},
    completeMercadoPagoLookup(input){const p=lookupCompletion(input);return tx(async c=>{
      await lock(c,'mp-webhook-resource:'+p.resourceKey);
      const last=await row(c,'SELECT c.*,r.outcome,r.completed_ms FROM mp_hml_lookup_claims c LEFT JOIN mp_hml_lookup_results r USING(token) WHERE c.resource_key=$1 ORDER BY c.attempt_no DESC LIMIT 1',[p.resourceKey]);
      if(!last||last.token!==p.token)return lookupJournalResult('claim_stale');
      if(last.outcome){if(last.outcome!==p.outcome)throw new Conflict('Resultado HML conflitante');return lookupJournalResult('completion_replayed',{completionStored:true,replayed:true});}
      const at=Date.now();if(at<Number(last.claimed_ms)||at>=Number(last.expires_ms))return lookupJournalResult('claim_expired');
      await c.query('INSERT INTO mp_hml_lookup_results VALUES($1,$2,$3)',[p.token,p.outcome,at]);await audit(c,'monthly.mp_lookup_recorded',p.resourceKey);
      const generation=Number((await row(c,'SELECT count(*) n FROM mp_hml_webhook_deliveries WHERE resource_key=$1',[p.resourceKey])).n);
      return lookupJournalResult('completion_recorded',{completionStored:true,replayed:false,newerDeliveries:generation>Number(last.generation)});
    });},
    quarantineMercadoPagoWebhook(config,request){const p=prepareWebhookSignal(config,request);if(!p.accepted)return Promise.resolve(webhookInboxResult(p.assessment));return tx(async c=>{
      await lock(c,'mp-webhook-resource:'+p.resourceKey);
      const old=await row(c,'SELECT resource_key FROM mp_hml_webhook_deliveries WHERE delivery_key=$1',[p.deliveryKey]);
      if(old){if(old.resource_key!==p.resourceKey)throw new Conflict('Entrega HML conflitante');return webhookInboxResult('duplicate_delivery',{notificationStored:true,lookupPending:true,replayed:true});}
      const existing=await row(c,'SELECT order_id FROM mp_hml_webhook_resources WHERE resource_key=$1',[p.resourceKey]);
      if(existing&&existing.order_id!==p.orderId)throw new Conflict('Ordem HML conflitante');
      if(!existing)await c.query('INSERT INTO mp_hml_webhook_resources(resource_key,order_id) VALUES($1,$2)',[p.resourceKey,p.orderId]);
      await c.query('INSERT INTO mp_hml_webhook_deliveries(delivery_key,resource_key) VALUES($1,$2)',[p.deliveryKey,p.resourceKey]);await audit(c,'monthly.mp_webhook_quarantined',p.deliveryKey);
      return webhookInboxResult('quarantined',{notificationStored:true,lookupPending:true,replayed:false,coalesced:!!existing});
    });},
    reserveMonthlyPix(input){const p=monthlyReservationInput(input);return tx(async c=>{
      await lock(c,'c6-sub:'+p.reference);await lock(c,'c6-period:'+p.partnerId+':'+p.period);
      const old=(await c.query('SELECT * FROM c6_subscriptions WHERE reference=$1 OR (partner_id=$2 AND period=$3)',[p.reference,p.partnerId,p.period])).rows;
      if(old.length){const r=old.length===1&&await reserved(c,old[0].reference);if(!r)throw new Conflict('Competência já cadastrada');return {...assertReservationMatch(r,p,Conflict),replayed:true};}
      await c.query('INSERT INTO c6_subscriptions(reference,partner_id,period,amount_cents,due_date) VALUES($1,$2,$3,$4,$5)',[p.reference,p.partnerId,p.period,p.amountCents,p.dueDate]);
      await c.query('INSERT INTO monthly_pix_reservations VALUES($1,$2,$3,$4,$5)',[p.reference,p.obligationKey,p.snapshotHash,p.provider,p.externalReference]);await audit(c,'monthly.pix_reserved',p.reference);return {...monthlyReservationView(await reserved(c,p.reference)),replayed:false};
    });},
    bindMonthlyPixFixture(input){const p=monthlyFixtureBindingInput(input);return tx(async c=>{
      await lock(c,'monthly-fixture:'+p.reference);
      const r=await reserved(c,p.reference);if(!r)throw new Missing('Reserva mensal não encontrada');assertFixtureReservation(r,p,Conflict);
      const old=(await c.query('SELECT * FROM monthly_pix_fixture_bindings WHERE reference=$1 OR order_id=$2 OR payment_id=$3',[p.reference,p.orderId,p.paymentId])).rows;
      if(old.length){if(old.length!==1)throw new Conflict('Identificadores HML conflitantes');return {...assertFixtureBindingMatch(old[0],p,Conflict),replayed:true};}
      const b=await row(c,'INSERT INTO monthly_pix_fixture_bindings VALUES($1,$2,$3,$4,$5,$6) RETURNING *',[p.reference,p.snapshotHash,p.externalReference,p.amountCents,p.orderId,p.paymentId]);await audit(c,'monthly.pix_fixture_bound',p.reference);return {...monthlyFixtureBindingView(b),replayed:false};
    });},
    getMonthlyPixFixtureBinding(id){return tx(async c=>{const r=await row(c,'SELECT * FROM monthly_pix_fixture_bindings WHERE reference=$1',[localId(id)]);if(!r)throw new Missing('Vínculo HML não encontrado');return monthlyFixtureBindingView(r);},{snapshot:true});},
    getMonthlyPixReservation(id){return tx(async c=>{const r=await reserved(c,localId(id));if(!r)throw new Missing('Reserva mensal não encontrada');return monthlyReservationView(r);},{snapshot:true});},
    registerC6Subscription(input){const p=subscriptionInput(input);return tx(async c=>{
      await lock(c,'c6-sub:'+p.reference);await lock(c,'c6-period:'+p.partnerId+':'+p.period);
      const old=(await c.query('SELECT * FROM c6_subscriptions WHERE reference=$1 OR (partner_id=$2 AND period=$3)',[p.reference,p.partnerId,p.period])).rows;
      if(old.length){const r=old[0];if(old.length!==1||r.reference!==p.reference||r.partner_id!==p.partnerId||r.period!==p.period||Number(r.amount_cents)!==p.amountCents||r.due_date!==p.dueDate)throw new Conflict('Mensalidade já cadastrada');return {...await view(c,p.reference),replayed:true};}
      await c.query('INSERT INTO c6_subscriptions(reference,partner_id,period,amount_cents,due_date) VALUES($1,$2,$3,$4,$5)',[p.reference,p.partnerId,p.period,p.amountCents,p.dueDate]);await audit(c,'c6.subscription_registered',p.reference);return {...await view(c,p.reference),replayed:false};
    });},
    renewC6Subscription(input){const p=renewalInput(input);return tx(async c=>{
 await lock(c,'c6-sub:'+p.reference);await lock(c,'c6-period:'+p.partnerId+':'+p.period);
 const previous=await sub(c,p.previousReference);assertRenewal(previous,p,Conflict);
 const old=(await c.query('SELECT * FROM c6_subscriptions WHERE reference=$1 OR (partner_id=$2 AND period=$3)',[p.reference,p.partnerId,p.period])).rows;
 if(old.length){const r=old[0],link=await row(c,'SELECT previous_reference FROM c6_subscription_renewals WHERE reference=$1',[p.reference]);if(old.length!==1||r.reference!==p.reference||r.partner_id!==p.partnerId||r.period!==p.period||Number(r.amount_cents)!==p.amountCents||r.due_date!==p.dueDate||link?.previous_reference!==p.previousReference)throw new Conflict('Renovação conflitante');return {...await view(c,p.reference),replayed:true};}
 await c.query('INSERT INTO c6_subscriptions(reference,partner_id,period,amount_cents,due_date) VALUES($1,$2,$3,$4,$5)',[p.reference,p.partnerId,p.period,p.amountCents,p.dueDate]);
 await c.query('INSERT INTO c6_subscription_renewals(previous_reference,reference,actor) VALUES($1,$2,$3)',[p.previousReference,p.reference,currentActor()]);await audit(c,'c6.subscription_renewed',p.reference);return {...await view(c,p.reference),replayed:false};
 });},
    recordC6Consent(input){return event(consentInput(input),'consent');},
    recordC6Receipt(input){return event(receiptInput(input),'receipt');},
    getC6Subscription(id){return tx(c=>view(c,localId(id)),{snapshot:true});},
    queryC6Subscriptions(q={},today=new Date().toISOString().slice(0,10)){const p=monthlyQuery(q);return tx(async c=>monthlyPage(await Promise.all((await c.query("SELECT reference FROM c6_subscriptions WHERE reference NOT IN (SELECT reference FROM monthly_pix_reservations) AND reference>$1 AND ($2='' OR partner_id=$2) AND ($3='' OR period=$3) AND ($4='' OR due_date::text>=$4) AND ($5='' OR due_date::text<=$5) ORDER BY reference LIMIT $6",[p.after,p.partnerId,p.period,p.dueFrom,p.dueTo,p.limit+1])).rows.map(r=>view(c,r.reference,today))),p.limit,'reference'),{snapshot:true});},
    getC6SubscriptionHistory(id,q={}){localId(id);const p=monthlyHistoryQuery(q);return tx(async c=>{const subscription=await view(c,id);return {subscription,...monthlyPage((await c.query('SELECT * FROM c6_subscription_events WHERE reference=$1 AND seq>$2 ORDER BY seq LIMIT $3',[id,p.after,p.limit+1])).rows.map(monthlyHistoryView),p.limit,'seq')};},{snapshot:true});},
    listC6Subscriptions(after=''){if(after!=='')localId(after);return tx(async c=>Promise.all((await c.query('SELECT reference FROM c6_subscriptions WHERE reference NOT IN (SELECT reference FROM monthly_pix_reservations) AND reference>$1 ORDER BY reference LIMIT 100',[after])).rows.map(r=>view(c,r.reference))),{snapshot:true});},
    consumeOperatorStep(id,step){
      if(!/^hml-op-[A-Za-z0-9_-]{1,64}$/.test(id)||!Number.isSafeInteger(step)||step<0)fail('Operador inválido');
      return tx(async c=>{
        const r=await row(c,'INSERT INTO operator_totp_steps(operator_id,last_step) VALUES($1,$2) ON CONFLICT(operator_id) DO UPDATE SET last_step=EXCLUDED.last_step WHERE operator_totp_steps.last_step<EXCLUDED.last_step RETURNING operator_id',[id,step]);
        if(!r)return false;await audit(c,'operator.login',id);return true;
      });
    },
    recordOperatorLogout(id){return tx(c=>audit(c,'operator.logout',identifier(id)));},
    getRecipientFinance(id){
      identifier(id);return tx(async c=>{const r=await row(c,'SELECT * FROM recipients WHERE id=$1',[id]);if(!r)throw new Missing('Recebedor não encontrado');return profileView(r,profileOut(await currentProfile(c,id)),requireFinancialProfile);},{snapshot:true});
    },
    listRecipientFinance(after=''){
      if(after!=='')identifier(after,'cursor');
      return tx(async c=>{const rs=(await c.query('SELECT * FROM recipients WHERE id>$1 ORDER BY id LIMIT 100',[after])).rows;return Promise.all(rs.map(async r=>profileView(r,profileOut(await currentProfile(c,r.id)),requireFinancialProfile)));},{snapshot:true});
    },
    registerRecipientFinance(input){
      const p=financialProfile(input);
      return tx(async c=>{
        const r=await row(c,'SELECT * FROM recipients WHERE id=$1 FOR UPDATE',[p.recipientId]);if(!r)throw new Missing('Recebedor não encontrado');
        const old=await row(c,'SELECT * FROM recipient_finance_profiles WHERE recipient_id=$1 AND version=$2',[p.recipientId,p.version]);
        if(old){if(old.status!==p.status||old.reason!==p.reason)throw new Conflict('Versão imutável');return {...p,createdAt:iso(old.created_at),replayed:true};}
        if(p.status==='approved'&&!r.active)throw new Conflict('Recebedor inativo');
        checkProfileTransition(await currentProfile(c,p.recipientId),p,Conflict);
        const inserted=await row(c,'INSERT INTO recipient_finance_profiles(recipient_id,version,status,reason) VALUES($1,$2,$3,$4) RETURNING created_at',[p.recipientId,p.version,p.status,p.reason]);
        await audit(c,'recipient.finance_'+p.status,p.recipientId);return {...p,createdAt:iso(inserted.created_at),replayed:false};
      });
    },
    listReviewCases(after=''){
      if(after!=='')identifier(after,'cursor');
      return tx(async c=>{const rs=(await c.query("SELECT o.* FROM operations o WHERE o.id::text>$1 AND (o.state IN ('failed','manual_review') OR EXISTS(SELECT 1 FROM settlement_reports r WHERE r.operation_id=o.id AND r.result->'comparison'->>'result' IN ('divergent','manual_review'))) ORDER BY o.id LIMIT 100",[after])).rows;return Promise.all(rs.map(r=>reviewFor(c,r)));},{snapshot:true});
    },
    recordReview(id,input){
      const data=reviewInput(input);
      return tx(async c=>{
        await lock(c,'review:'+data.reviewId);
        const old=await row(c,'SELECT * FROM review_actions WHERE review_id=$1',[data.reviewId]);
        if(old){if(old.operation_id!==id||old.action!==data.action||old.reason!==data.reason)throw new Conflict('Revisão reutilizada');return {...reviewOut(old),replayed:true};}
        const r=await operationRow(c,id,true),item=await reviewFor(c,r);if(!item.reasons.length)throw new Conflict('Operação sem revisão pendente');
        const inserted=await row(c,'INSERT INTO review_actions(review_id,operation_id,action,reason) VALUES($1,$2,$3,$4) RETURNING *',[data.reviewId,id,data.action,data.reason]);
        await audit(c,'review.'+data.action,id);return {...reviewOut(inserted),replayed:false};
      });
    },
    listReviewActions(id,after=0){
      if(!Number.isSafeInteger(after)||after<0)fail('Cursor inválido');
      return tx(async c=>{const r=await operationRow(c,id);return (await c.query('SELECT * FROM review_actions WHERE operation_id=$1 AND seq>$2 ORDER BY seq LIMIT 100',[r.id,after])).rows.map(x=>({...reviewOut(x),seq:Number(x.seq)}));},{snapshot:true});
    },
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
        const adjustmentGroups=(await c.query('SELECT o.kind,a.type,sum(a.amount_cents) AS amount FROM simulated_adjustments a JOIN operations o ON o.id=a.operation_id GROUP BY o.kind,a.type')).rows;
        return monitorSnapshot(groups,q,reviews.n,adjusts.n,adjustmentGroups);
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
        for(const a of split.allocations){const r=recipients.find(x=>x.id===a.recipientId);if(!r||!r.active||r.role!==a.role)fail('Recebedor inexistente, inativo ou incompatível');checkEligibility(await currentProfile(c,a.recipientId),requireFinancialProfile,Conflict);}
        const id=randomUUID();
        const op=await row(c,'INSERT INTO operations(id,kind,reference,idem,fingerprint,gross_cents,fee_cents) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *',[id,split.kind,reference,key,fingerprint,split.totalCents,split.feeCents]);
        for(const a of split.allocations)await c.query('INSERT INTO allocations(operation_id,recipient_id,gross_cents,fee_cents) VALUES($1,$2,$3,$4)',[id,a.recipientId,a.grossCents,a.feeCents]);
        await c.query('INSERT INTO outbox(operation_id) VALUES($1)',[id]);await audit(c,'operation.calculated',id);
        return {replayed:false,operation:await serialize(c,op)};
      });
    },
    getByReference(reference){identifier(reference,'reference');return tx(async c=>{const r=await row(c,'SELECT * FROM operations WHERE reference=$1',[reference]);if(!r)throw new Missing('Operação não encontrada');return serialize(c,r);},{snapshot:true});},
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
      return tx(async c=>(await c.query('SELECT seq,action,target,created_at,actor FROM audit WHERE seq>$1 ORDER BY seq LIMIT 100',[after])).rows.map(x=>({...x,seq:Number(x.seq),created_at:iso(x.created_at)})));
    },
    overview(after=''){
      if(after!=='')identifier(after,'cursor');
      return tx(async c=>(await c.query('SELECT id,reference,kind,gross_cents,state,updated_at FROM operations WHERE id::text>$1 ORDER BY id LIMIT 100',[after])).rows.map(x=>({id:x.id,reference:x.reference,kind:x.kind,totalCents:Number(x.gross_cents),state:x.state,updatedAt:iso(x.updated_at)})));
    },
    close(){return pool.end();}
  };
}
