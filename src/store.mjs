import {lookupKey,lookupCompletion,lookupDecision,lookupJournalResult} from './mercadopago-lookup-journal.mjs';
import {prepareWebhookSignal,webhookInboxResult} from './mercadopago-webhook-inbox.mjs';
import {monthlyReservationInput,monthlyReservationView,assertReservationMatch,monthlyFixtureBindingInput,assertFixtureReservation,monthlyFixtureBindingView,assertFixtureBindingMatch} from './monthly-pix-reservation.mjs';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID,createHash} from 'node:crypto';
import {installFinancial} from './financial.mjs';
import {currentActor} from './audit-context.mjs';
import {attemptInput,mockRecord,attemptView,cursorInput,subscriptionInput,consentInput,receiptInput,subscriptionView,eventReplay,localId,renewalInput,assertRenewal,monthlyQuery,monthlyHistoryQuery,monthlyHistoryView,monthlyPage} from './c6/journal.mjs';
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
  db.exec(`CREATE TABLE IF NOT EXISTS c6_mock_attempts(
 seq INTEGER PRIMARY KEY AUTOINCREMENT, attempt_id TEXT NOT NULL UNIQUE, code TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('passed','failed','blocked')), http_status INTEGER CHECK(http_status BETWEEN 100 AND 599),
 actor TEXT NOT NULL, created_at TEXT NOT NULL, CHECK(status<>'blocked' OR http_status IS NULL));
CREATE TABLE IF NOT EXISTS c6_subscriptions(
 reference TEXT PRIMARY KEY,partner_id TEXT NOT NULL,period TEXT NOT NULL,amount_cents INTEGER NOT NULL CHECK(amount_cents BETWEEN 1 AND 100000000),due_date TEXT NOT NULL,created_at TEXT NOT NULL,UNIQUE(partner_id,period));
CREATE TABLE IF NOT EXISTS c6_subscription_events(
 seq INTEGER PRIMARY KEY AUTOINCREMENT,event_id TEXT UNIQUE NOT NULL,reference TEXT NOT NULL REFERENCES c6_subscriptions(reference),
 event_type TEXT NOT NULL CHECK(event_type IN ('consent','receipt')),consent TEXT,e2e_id TEXT UNIQUE,amount_cents INTEGER,created_at TEXT NOT NULL,
 CHECK((event_type='consent' AND consent IS NOT NULL AND consent IN ('granted','revoked') AND e2e_id IS NULL AND amount_cents IS NULL) OR (event_type='receipt' AND consent IS NULL AND e2e_id IS NOT NULL AND amount_cents IS NOT NULL AND amount_cents BETWEEN 1 AND 100000000)));
CREATE TABLE IF NOT EXISTS c6_subscription_renewals(previous_reference TEXT NOT NULL UNIQUE REFERENCES c6_subscriptions(reference),reference TEXT PRIMARY KEY REFERENCES c6_subscriptions(reference),actor TEXT NOT NULL,created_at TEXT NOT NULL,CHECK(previous_reference<>reference));
CREATE TRIGGER IF NOT EXISTS c6_renewal_binding BEFORE INSERT ON c6_subscription_renewals WHEN NOT EXISTS(SELECT 1 FROM c6_subscriptions p JOIN c6_subscriptions n ON n.reference=NEW.reference WHERE p.reference=NEW.previous_reference AND p.partner_id=n.partner_id AND n.period=strftime('%Y-%m',p.period||'-01','+1 month')) BEGIN SELECT RAISE(ABORT,'C6 renewal mismatch'); END;
CREATE TRIGGER IF NOT EXISTS c6_renewal_no_update BEFORE UPDATE ON c6_subscription_renewals BEGIN SELECT RAISE(ABORT,'C6 append only'); END;
CREATE TRIGGER IF NOT EXISTS c6_renewal_no_delete BEFORE DELETE ON c6_subscription_renewals BEGIN SELECT RAISE(ABORT,'C6 append only'); END;
CREATE TRIGGER IF NOT EXISTS c6_mock_attempts_no_update BEFORE UPDATE ON c6_mock_attempts BEGIN SELECT RAISE(ABORT,'C6 append only'); END;
CREATE TRIGGER IF NOT EXISTS c6_mock_attempts_no_delete BEFORE DELETE ON c6_mock_attempts BEGIN SELECT RAISE(ABORT,'C6 append only'); END;
CREATE TRIGGER IF NOT EXISTS c6_subscriptions_no_update BEFORE UPDATE ON c6_subscriptions BEGIN SELECT RAISE(ABORT,'C6 append only'); END;
CREATE TRIGGER IF NOT EXISTS c6_subscriptions_no_delete BEFORE DELETE ON c6_subscriptions BEGIN SELECT RAISE(ABORT,'C6 append only'); END;
CREATE TRIGGER IF NOT EXISTS c6_subscription_events_no_update BEFORE UPDATE ON c6_subscription_events BEGIN SELECT RAISE(ABORT,'C6 append only'); END;
CREATE TRIGGER IF NOT EXISTS c6_subscription_events_no_delete BEFORE DELETE ON c6_subscription_events BEGIN SELECT RAISE(ABORT,'C6 append only'); END;`);
  db.exec(`CREATE TABLE IF NOT EXISTS monthly_pix_reservations(
 reference TEXT NOT NULL PRIMARY KEY REFERENCES c6_subscriptions(reference),
 obligation_key TEXT NOT NULL UNIQUE CHECK(length(obligation_key)=64 AND obligation_key NOT GLOB '*[^0-9a-f]*'),
 snapshot_hash TEXT NOT NULL UNIQUE CHECK(length(snapshot_hash)=64 AND snapshot_hash NOT GLOB '*[^0-9a-f]*'),
 provider TEXT NOT NULL CHECK(provider IN ('mercadopago','c6bank')),
 external_reference TEXT NOT NULL UNIQUE,
 CHECK(reference='hml-monthly-'||substr(obligation_key,1,32)),
 CHECK(external_reference=(CASE provider WHEN 'mercadopago' THEN 'hml-mp-' ELSE 'hml-c6-' END)||substr(obligation_key,1,32)));
CREATE TRIGGER IF NOT EXISTS monthly_pix_no_update BEFORE UPDATE ON monthly_pix_reservations BEGIN SELECT RAISE(ABORT,'monthly reservation immutable'); END;
CREATE TRIGGER IF NOT EXISTS monthly_pix_no_delete BEFORE DELETE ON monthly_pix_reservations BEGIN SELECT RAISE(ABORT,'monthly reservation immutable'); END;
CREATE TRIGGER IF NOT EXISTS monthly_pix_binding BEFORE INSERT ON monthly_pix_reservations WHEN NOT EXISTS(SELECT 1 FROM c6_subscriptions s WHERE s.reference=NEW.reference AND s.amount_cents=9990 AND substr(s.due_date,1,7)=s.period) OR EXISTS(SELECT 1 FROM c6_subscription_events WHERE reference=NEW.reference) OR EXISTS(SELECT 1 FROM c6_subscription_renewals WHERE reference=NEW.reference OR previous_reference=NEW.reference) BEGIN SELECT RAISE(ABORT,'monthly reservation binding'); END;
CREATE TRIGGER IF NOT EXISTS monthly_pix_guard_c6_events BEFORE INSERT ON c6_subscription_events WHEN EXISTS(SELECT 1 FROM monthly_pix_reservations WHERE reference=NEW.reference) BEGIN SELECT RAISE(ABORT,'monthly reservation not C6 journal'); END;
CREATE TRIGGER IF NOT EXISTS monthly_pix_guard_c6_renewal BEFORE INSERT ON c6_subscription_renewals WHEN EXISTS(SELECT 1 FROM monthly_pix_reservations WHERE reference=NEW.reference OR reference=NEW.previous_reference) BEGIN SELECT RAISE(ABORT,'monthly reservation not C6 renewal'); END;
`);
  db.exec(`CREATE TABLE IF NOT EXISTS monthly_pix_fixture_bindings(
 reference TEXT NOT NULL PRIMARY KEY REFERENCES monthly_pix_reservations(reference),
 snapshot_hash TEXT NOT NULL,
 external_reference TEXT NOT NULL UNIQUE,
 amount_cents INTEGER NOT NULL CHECK(amount_cents=9990),
 order_id TEXT NOT NULL UNIQUE CHECK(substr(order_id,1,13)='hml-mp-order-' AND length(order_id) BETWEEN 15 AND 61 AND substr(order_id,14) GLOB '[a-z0-9]*' AND substr(order_id,14) NOT GLOB '*[^a-z0-9_-]*'),
 payment_id TEXT NOT NULL UNIQUE CHECK(substr(payment_id,1,15)='hml-mp-payment-' AND length(payment_id) BETWEEN 17 AND 63 AND substr(payment_id,16) GLOB '[a-z0-9]*' AND substr(payment_id,16) NOT GLOB '*[^a-z0-9_-]*'));
CREATE TRIGGER IF NOT EXISTS monthly_fixture_binding_insert BEFORE INSERT ON monthly_pix_fixture_bindings WHEN NOT EXISTS(SELECT 1 FROM monthly_pix_reservations m JOIN c6_subscriptions s USING(reference) WHERE m.reference=NEW.reference AND m.provider='mercadopago' AND m.snapshot_hash=NEW.snapshot_hash AND m.external_reference=NEW.external_reference AND s.amount_cents=NEW.amount_cents) OR EXISTS(SELECT 1 FROM monthly_pix_fixture_bindings b WHERE b.reference=NEW.reference OR b.external_reference=NEW.external_reference OR b.order_id=NEW.order_id OR b.payment_id=NEW.payment_id) BEGIN SELECT RAISE(ABORT,'monthly fixture binding conflict'); END;
CREATE TRIGGER IF NOT EXISTS monthly_fixture_binding_no_update BEFORE UPDATE ON monthly_pix_fixture_bindings BEGIN SELECT RAISE(ABORT,'monthly fixture binding immutable'); END;
CREATE TRIGGER IF NOT EXISTS monthly_fixture_binding_no_delete BEFORE DELETE ON monthly_pix_fixture_bindings BEGIN SELECT RAISE(ABORT,'monthly fixture binding immutable'); END;
CREATE TRIGGER IF NOT EXISTS monthly_reservation_no_replace BEFORE INSERT ON monthly_pix_reservations WHEN EXISTS(SELECT 1 FROM monthly_pix_reservations m WHERE m.reference=NEW.reference OR m.obligation_key=NEW.obligation_key OR m.snapshot_hash=NEW.snapshot_hash OR m.external_reference=NEW.external_reference) BEGIN SELECT RAISE(ABORT,'monthly reservation immutable'); END;
`);
  db.exec(`CREATE TABLE IF NOT EXISTS mp_hml_webhook_resources(
 resource_key TEXT PRIMARY KEY NOT NULL CHECK(length(resource_key)=64 AND resource_key NOT GLOB '*[^0-9a-f]*'),
 order_id TEXT NOT NULL CHECK(length(order_id) BETWEEN 4 AND 80 AND upper(substr(order_id,1,3))='ORD' AND order_id NOT GLOB '*[^A-Za-z0-9]*'),
 created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS mp_hml_webhook_deliveries(
 delivery_key TEXT PRIMARY KEY NOT NULL CHECK(length(delivery_key)=64 AND delivery_key NOT GLOB '*[^0-9a-f]*'),
 resource_key TEXT NOT NULL REFERENCES mp_hml_webhook_resources(resource_key),
 created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS mp_hml_webhook_deliveries_resource ON mp_hml_webhook_deliveries(resource_key);
CREATE TRIGGER IF NOT EXISTS mp_hml_resource_no_update BEFORE UPDATE ON mp_hml_webhook_resources BEGIN SELECT RAISE(ABORT,'webhook resource immutable'); END;
CREATE TRIGGER IF NOT EXISTS mp_hml_resource_no_delete BEFORE DELETE ON mp_hml_webhook_resources BEGIN SELECT RAISE(ABORT,'webhook resource immutable'); END;
CREATE TRIGGER IF NOT EXISTS mp_hml_resource_no_replace BEFORE INSERT ON mp_hml_webhook_resources WHEN EXISTS(SELECT 1 FROM mp_hml_webhook_resources WHERE resource_key=NEW.resource_key) BEGIN SELECT RAISE(ABORT,'webhook resource immutable'); END;
CREATE TRIGGER IF NOT EXISTS mp_hml_delivery_no_update BEFORE UPDATE ON mp_hml_webhook_deliveries BEGIN SELECT RAISE(ABORT,'webhook delivery immutable'); END;
CREATE TRIGGER IF NOT EXISTS mp_hml_delivery_no_delete BEFORE DELETE ON mp_hml_webhook_deliveries BEGIN SELECT RAISE(ABORT,'webhook delivery immutable'); END;
CREATE TRIGGER IF NOT EXISTS mp_hml_delivery_no_replace BEFORE INSERT ON mp_hml_webhook_deliveries WHEN EXISTS(SELECT 1 FROM mp_hml_webhook_deliveries WHERE delivery_key=NEW.delivery_key) BEGIN SELECT RAISE(ABORT,'webhook delivery immutable'); END;`);
  db.exec(`CREATE TABLE IF NOT EXISTS mp_hml_lookup_claims(
 resource_key TEXT NOT NULL REFERENCES mp_hml_webhook_resources(resource_key),
 attempt_no INTEGER NOT NULL CHECK(attempt_no>0),
 token TEXT NOT NULL UNIQUE,
 generation INTEGER NOT NULL CHECK(generation>0),
 claimed_ms INTEGER NOT NULL CHECK(claimed_ms>=0),
 expires_ms INTEGER NOT NULL CHECK(expires_ms=claimed_ms+30000),
 PRIMARY KEY(resource_key,attempt_no));
CREATE TABLE IF NOT EXISTS mp_hml_lookup_results(
 token TEXT PRIMARY KEY NOT NULL REFERENCES mp_hml_lookup_claims(token),
 outcome TEXT NOT NULL CHECK(outcome IN('inspection_recorded','manual_review','retry_required')),
 completed_ms INTEGER NOT NULL CHECK(completed_ms>=0));
CREATE TRIGGER IF NOT EXISTS mp_lookup_claim_guard BEFORE INSERT ON mp_hml_lookup_claims WHEN NEW.generation<>(SELECT count(*) FROM mp_hml_webhook_deliveries WHERE resource_key=NEW.resource_key) OR NEW.attempt_no<>(SELECT coalesce(max(attempt_no),0)+1 FROM mp_hml_lookup_claims WHERE resource_key=NEW.resource_key) OR EXISTS(SELECT 1 FROM mp_hml_lookup_claims WHERE token=NEW.token) BEGIN SELECT RAISE(ABORT,'lookup claim conflict'); END;
CREATE TRIGGER IF NOT EXISTS mp_lookup_result_guard BEFORE INSERT ON mp_hml_lookup_results WHEN NOT EXISTS(SELECT 1 FROM mp_hml_lookup_claims c WHERE c.token=NEW.token AND NEW.completed_ms>=c.claimed_ms AND NEW.completed_ms<c.expires_ms AND c.attempt_no=(SELECT max(attempt_no) FROM mp_hml_lookup_claims WHERE resource_key=c.resource_key)) OR EXISTS(SELECT 1 FROM mp_hml_lookup_results WHERE token=NEW.token) BEGIN SELECT RAISE(ABORT,'lookup result conflict'); END;
CREATE TRIGGER IF NOT EXISTS mp_lookup_claim_no_update BEFORE UPDATE ON mp_hml_lookup_claims BEGIN SELECT RAISE(ABORT,'lookup claim immutable'); END;
CREATE TRIGGER IF NOT EXISTS mp_lookup_claim_no_delete BEFORE DELETE ON mp_hml_lookup_claims BEGIN SELECT RAISE(ABORT,'lookup claim immutable'); END;
CREATE TRIGGER IF NOT EXISTS mp_lookup_result_no_update BEFORE UPDATE ON mp_hml_lookup_results BEGIN SELECT RAISE(ABORT,'lookup result immutable'); END;
CREATE TRIGGER IF NOT EXISTS mp_lookup_result_no_delete BEFORE DELETE ON mp_hml_lookup_results BEGIN SELECT RAISE(ABORT,'lookup result immutable'); END;`);
  const now=()=>new Date().toISOString();
  const tx=fn=>{db.exec('BEGIN IMMEDIATE');try{const value=fn();db.exec('COMMIT');return value;}catch(e){db.exec('ROLLBACK');throw e;}};
  const audit=(action,target)=>db.prepare('INSERT INTO audit(action,target,created_at,actor) VALUES(?,?,?,?)').run(action,target,now(),currentActor());
  const recipient=id=>db.prepare('SELECT id,role,active,created_at FROM recipients WHERE id=?').get(id);
  const serialize=row=>({id:row.id,reference:row.reference,createdAt:row.created_at,...JSON.parse(row.payload)});
  const financial=installFinancial(db,{tx,audit,serialize,Conflict,Missing,requireFinancialProfile});
  const reserved=id=>db.prepare('SELECT s.*,m.provider,m.obligation_key,m.snapshot_hash,m.external_reference FROM c6_subscriptions s JOIN monthly_pix_reservations m USING(reference) WHERE s.reference=?').get(id);
  const sub=id=>{if(reserved(id))throw new Conflict('Reserva multibanco fora do diário C6');const r=db.prepare('SELECT * FROM c6_subscriptions WHERE reference=?').get(id);if(!r)throw new Missing('Mensalidade fictícia não encontrada');return r;};
  const events=id=>db.prepare('SELECT * FROM c6_subscription_events WHERE reference=? ORDER BY seq').all(id);
  const view=(id,today)=>({...subscriptionView(sub(id),events(id),today),previousReference:db.prepare('SELECT previous_reference FROM c6_subscription_renewals WHERE reference=?').get(id)?.previous_reference??null});
  const event=(input,type)=>tx(()=>{
    sub(input.reference);const old=db.prepare('SELECT * FROM c6_subscription_events WHERE event_id=?').get(input.eventId);
    if(eventReplay(old,input,type,Conflict))return {...view(input.reference),replayed:true};
    const history=events(input.reference);if(history.length>=100)throw new Conflict('Limite local de eventos');
    if(type==='receipt'){
      const prior=db.prepare('SELECT * FROM c6_subscription_events WHERE e2e_id=?').get(input.e2eId);
      if(prior)throw new Conflict('EndToEnd fictício já vinculado a outro evento');
    }else if(history.some(e=>e.consent==='revoked'))throw new Conflict('Consentimento revogado: nova jornada necessária');
    db.prepare('INSERT INTO c6_subscription_events(event_id,reference,event_type,consent,e2e_id,amount_cents,created_at) VALUES(?,?,?,?,?,?,?)').run(input.eventId,input.reference,type,input.consent??null,input.e2eId??null,input.amountCents??null,now());
    audit('c6.subscription_'+type,input.reference);return {...view(input.reference),replayed:false};
  });
  return {
    ...financial,
    recordC6Attempt(input,result){
      const a=attemptInput(input),m=mockRecord(a,result);
      return tx(()=>{const old=db.prepare('SELECT * FROM c6_mock_attempts WHERE attempt_id=?').get(a.attemptId);
        if(old){if(old.code!==a.code)throw new Conflict('Tentativa reutilizada');return {...attemptView(old),replayed:true};}
        db.prepare('INSERT INTO c6_mock_attempts(attempt_id,code,status,http_status,actor,created_at) VALUES(?,?,?,?,?,?)').run(a.attemptId,a.code,m.status,m.httpStatus,currentActor(),now());
        audit('c6.mock_'+m.status,a.attemptId);return {...attemptView(db.prepare('SELECT * FROM c6_mock_attempts WHERE attempt_id=?').get(a.attemptId)),replayed:false};
      });
    },
    listC6Attempts(after=0){cursorInput(after);return db.prepare('SELECT * FROM c6_mock_attempts WHERE seq>? ORDER BY seq LIMIT 100').all(after).map(attemptView);},
    c6AttemptSummary(){return Object.fromEntries(db.prepare('SELECT status,count(*) AS n FROM c6_mock_attempts GROUP BY status').all().map(r=>[r.status,r.n]));},
    claimMercadoPagoLookup(resourceKey){lookupKey(resourceKey);return tx(()=>{
      const generation=db.prepare('SELECT count(*) n FROM mp_hml_webhook_deliveries WHERE resource_key=?').get(resourceKey).n;
      if(!generation)return lookupJournalResult('resource_missing');
      const last=db.prepare('SELECT c.*,r.outcome,r.completed_ms FROM mp_hml_lookup_claims c LEFT JOIN mp_hml_lookup_results r USING(token) WHERE c.resource_key=? ORDER BY c.attempt_no DESC LIMIT 1').get(resourceKey),at=Date.now(),d=lookupDecision(generation,last,at);
      if(d.assessment!=='claim_available')return lookupJournalResult(d.assessment);
      const token=randomUUID();db.prepare('INSERT INTO mp_hml_lookup_claims VALUES(?,?,?,?,?,?)').run(resourceKey,d.attemptNo,token,generation,at,d.expiresMs);audit('monthly.mp_lookup_claimed',resourceKey);
      return lookupJournalResult('claimed',{claimed:true,token,generation,expiresMs:d.expiresMs});
    });},
    completeMercadoPagoLookup(input){const p=lookupCompletion(input);return tx(()=>{
      const last=db.prepare('SELECT c.*,r.outcome,r.completed_ms FROM mp_hml_lookup_claims c LEFT JOIN mp_hml_lookup_results r USING(token) WHERE c.resource_key=? ORDER BY c.attempt_no DESC LIMIT 1').get(p.resourceKey);
      if(!last||last.token!==p.token)return lookupJournalResult('claim_stale');
      if(last.outcome){if(last.outcome!==p.outcome)throw new Conflict('Resultado HML conflitante');return lookupJournalResult('completion_replayed',{completionStored:true,replayed:true});}
      const at=Date.now();if(at<last.claimed_ms||at>=last.expires_ms)return lookupJournalResult('claim_expired');
      db.prepare('INSERT INTO mp_hml_lookup_results VALUES(?,?,?)').run(p.token,p.outcome,at);audit('monthly.mp_lookup_recorded',p.resourceKey);
      const generation=db.prepare('SELECT count(*) n FROM mp_hml_webhook_deliveries WHERE resource_key=?').get(p.resourceKey).n;
      return lookupJournalResult('completion_recorded',{completionStored:true,replayed:false,newerDeliveries:generation>last.generation});
    });},
    quarantineMercadoPagoWebhook(config,request){const p=prepareWebhookSignal(config,request);if(!p.accepted)return webhookInboxResult(p.assessment);return tx(()=>{
      const old=db.prepare('SELECT resource_key FROM mp_hml_webhook_deliveries WHERE delivery_key=?').get(p.deliveryKey);
      if(old){if(old.resource_key!==p.resourceKey)throw new Conflict('Entrega HML conflitante');return webhookInboxResult('duplicate_delivery',{notificationStored:true,lookupPending:true,replayed:true});}
      const existing=db.prepare('SELECT order_id FROM mp_hml_webhook_resources WHERE resource_key=?').get(p.resourceKey);
      if(existing&&existing.order_id!==p.orderId)throw new Conflict('Ordem HML conflitante');
      if(!existing)db.prepare('INSERT INTO mp_hml_webhook_resources VALUES(?,?,?)').run(p.resourceKey,p.orderId,now());
      db.prepare('INSERT INTO mp_hml_webhook_deliveries VALUES(?,?,?)').run(p.deliveryKey,p.resourceKey,now());audit('monthly.mp_webhook_quarantined',p.deliveryKey);
      return webhookInboxResult('quarantined',{notificationStored:true,lookupPending:true,replayed:false,coalesced:!!existing});
    });},
    reserveMonthlyPix(input){const p=monthlyReservationInput(input);return tx(()=>{
      const old=db.prepare('SELECT * FROM c6_subscriptions WHERE reference=? OR (partner_id=? AND period=?)').all(p.reference,p.partnerId,p.period);
      if(old.length){const r=old.length===1&&reserved(old[0].reference);if(!r)throw new Conflict('Competência já cadastrada');return {...assertReservationMatch(r,p,Conflict),replayed:true};}
      db.prepare('INSERT INTO c6_subscriptions VALUES(?,?,?,?,?,?)').run(p.reference,p.partnerId,p.period,p.amountCents,p.dueDate,now());
      db.prepare('INSERT INTO monthly_pix_reservations VALUES(?,?,?,?,?)').run(p.reference,p.obligationKey,p.snapshotHash,p.provider,p.externalReference);audit('monthly.pix_reserved',p.reference);return {...monthlyReservationView(reserved(p.reference)),replayed:false};
    });},
    bindMonthlyPixFixture(input){const p=monthlyFixtureBindingInput(input);return tx(()=>{
      const r=reserved(p.reference);if(!r)throw new Missing('Reserva mensal não encontrada');assertFixtureReservation(r,p,Conflict);
      const old=db.prepare('SELECT * FROM monthly_pix_fixture_bindings WHERE reference=? OR order_id=? OR payment_id=?').all(p.reference,p.orderId,p.paymentId);
      if(old.length){if(old.length!==1)throw new Conflict('Identificadores HML conflitantes');return {...assertFixtureBindingMatch(old[0],p,Conflict),replayed:true};}
      db.prepare('INSERT INTO monthly_pix_fixture_bindings VALUES(?,?,?,?,?,?)').run(p.reference,p.snapshotHash,p.externalReference,p.amountCents,p.orderId,p.paymentId);
      audit('monthly.pix_fixture_bound',p.reference);return {...monthlyFixtureBindingView(db.prepare('SELECT * FROM monthly_pix_fixture_bindings WHERE reference=?').get(p.reference)),replayed:false};
    });},
    getMonthlyPixFixtureBinding(id){const r=db.prepare('SELECT * FROM monthly_pix_fixture_bindings WHERE reference=?').get(localId(id));if(!r)throw new Missing('Vínculo HML não encontrado');return monthlyFixtureBindingView(r);},
    getMonthlyPixReservation(id){const r=reserved(localId(id));if(!r)throw new Missing('Reserva mensal não encontrada');return monthlyReservationView(r);},
    registerC6Subscription(input){const p=subscriptionInput(input);return tx(()=>{
      const old=db.prepare('SELECT * FROM c6_subscriptions WHERE reference=? OR (partner_id=? AND period=?)').all(p.reference,p.partnerId,p.period);
      if(old.length){const r=old[0];if(old.length!==1||r.reference!==p.reference||r.partner_id!==p.partnerId||r.period!==p.period||r.amount_cents!==p.amountCents||r.due_date!==p.dueDate)throw new Conflict('Mensalidade já cadastrada');return {...view(p.reference),replayed:true};}
      db.prepare('INSERT INTO c6_subscriptions VALUES(?,?,?,?,?,?)').run(p.reference,p.partnerId,p.period,p.amountCents,p.dueDate,now());audit('c6.subscription_registered',p.reference);return {...view(p.reference),replayed:false};
    });},
    renewC6Subscription(input){const p=renewalInput(input);return tx(()=>{
 const previous=sub(p.previousReference);assertRenewal(previous,p,Conflict);
 const old=db.prepare('SELECT * FROM c6_subscriptions WHERE reference=? OR (partner_id=? AND period=?)').all(p.reference,p.partnerId,p.period);
 if(old.length){const r=old[0],link=db.prepare('SELECT previous_reference FROM c6_subscription_renewals WHERE reference=?').get(p.reference);if(old.length!==1||r.reference!==p.reference||r.partner_id!==p.partnerId||r.period!==p.period||r.amount_cents!==p.amountCents||r.due_date!==p.dueDate||link?.previous_reference!==p.previousReference)throw new Conflict('Renovação conflitante');return {...view(p.reference),replayed:true};}
 db.prepare('INSERT INTO c6_subscriptions VALUES(?,?,?,?,?,?)').run(p.reference,p.partnerId,p.period,p.amountCents,p.dueDate,now());
 db.prepare('INSERT INTO c6_subscription_renewals VALUES(?,?,?,?)').run(p.previousReference,p.reference,currentActor(),now());audit('c6.subscription_renewed',p.reference);return {...view(p.reference),replayed:false};
 });},
    recordC6Consent(input){return event(consentInput(input),'consent');},
    recordC6Receipt(input){return event(receiptInput(input),'receipt');},
    getC6Subscription(id){return view(localId(id));},
    queryC6Subscriptions(q={},today=new Date().toISOString().slice(0,10)){const p=monthlyQuery(q);return tx(()=>monthlyPage(db.prepare("SELECT reference FROM c6_subscriptions WHERE reference NOT IN (SELECT reference FROM monthly_pix_reservations) AND reference>? AND (?='' OR partner_id=?) AND (?='' OR period=?) AND (?='' OR due_date>=?) AND (?='' OR due_date<=?) ORDER BY reference LIMIT ?").all(p.after,p.partnerId,p.partnerId,p.period,p.period,p.dueFrom,p.dueFrom,p.dueTo,p.dueTo,p.limit+1).map(r=>view(r.reference,today)),p.limit,'reference'));},
    getC6SubscriptionHistory(id,q={}){localId(id);const p=monthlyHistoryQuery(q);return tx(()=>{const subscription=view(id);return {subscription,...monthlyPage(db.prepare('SELECT * FROM c6_subscription_events WHERE reference=? AND seq>? ORDER BY seq LIMIT ?').all(id,p.after,p.limit+1).map(monthlyHistoryView),p.limit,'seq')};});},
    listC6Subscriptions(after=''){if(after!=='')localId(after);return db.prepare('SELECT reference FROM c6_subscriptions WHERE reference NOT IN (SELECT reference FROM monthly_pix_reservations) AND reference>? ORDER BY reference LIMIT 100').all(after).map(r=>view(r.reference));},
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
