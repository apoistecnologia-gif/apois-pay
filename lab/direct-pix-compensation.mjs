// HML isolado. Nenhuma chamada bancária. Contexto, política e telemetria são fornecidos
// por um host confiável de testes; não expor estes métodos a clientes ou produção.
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {isReview,validateDecision,assertCurrentDecision,decisionContext,sameDecision} from './direct-compensation-decisions.mjs';
import {adminAuth,pageOptions,page,caseView,eventView,decisionView,evidenceReference} from './direct-compensation-admin.mjs';
import {auditRecord,inboxAuth,inboxOptions,inboxView} from './direct-compensation-audit.mjs';
import {canonicalFingerprint,legacyFingerprint,fingerprintMatches,policySnapshot,reviewWindow} from './direct-compensation-policy.mjs';
import {refundReviewInput,assertRefundReviewCurrent,refundReviewRequestMatches,refundEvidence} from './direct-compensation-refund-review.mjs';
import {protocolTypes,applyProtocol,rememberOrdinaryPayment} from './direct-compensation-protocol.mjs';
const check=(x,m)=>{if(!x)throw Error(m);};
const id=x=>typeof x==='string'&&/^hml-[A-Za-z0-9_-]{1,80}$/.test(x);
const int=(x,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(x)&&x>=0&&x<=max;
export const defaultPolicy=Object.freeze({version:'hml-v1',graceMs:120000,waitMs:300000,centsPerKm:100,centsPerMinute:20,capCents:500,reviewMs:86400000});
const reasons=new Set(['PASSENGER_CANCEL','NO_SHOW','DRIVER_FAULT','PLATFORM_FAULT','SAFETY','FORCE_MAJEURE','INSUFFICIENT_EVIDENCE','DRIVER_CANCEL']);
const exemptions=new Set(['DRIVER_FAULT','PLATFORM_FAULT','SAFETY','FORCE_MAJEURE','INSUFFICIENT_EVIDENCE','DRIVER_CANCEL']);
const hash=s=>createHash('sha256').update(s).digest('hex');
export function validatedPolicy(p){
 check(p&&id(p.version)&&['graceMs','waitMs','centsPerKm','centsPerMinute','capCents','reviewMs'].every(k=>int(p[k],86400000))&&p.capCents<=100000&&p.reviewMs>0&&p.waitMs>0,'Política HML inválida');
 return Object.freeze(policySnapshot(p));
}
export function quoteCompensation(s,p=defaultPolicy){
 return quoteCancellationEvidence(s,p,'UNPAID_CONFIRMED');
}
// Read-only HML estimate, never used to create a compensation obligation.
export function quotePaidCancellationEvidence(s,p=defaultPolicy){
 return quoteCancellationEvidence(s,p,'DRIVER_DECLARED_RECEIVED');
}
function quoteCancellationEvidence(s,p,requiredPaymentStatus){
 p=validatedPolicy(p);
 check(s&&[s.rideId,s.passengerId,s.driverId].every(id)&&s.passengerId!==s.driverId&&int(s.fareCents,1000000)&&s.fareCents>0&&reasons.has(s.reason)&&int(s.acceptedAt)&&int(s.cancelledAt)&&s.cancelledAt>=s.acceptedAt,'Snapshot HML inválido');
 const zero=reason=>({amountCents:0,reason});
 if(exemptions.has(s.reason))return zero(s.reason);
 if(s.paymentStatus!==requiredPaymentStatus)return zero('PAYMENT_REVIEW');
 if(s.policyVersion!==p.version||s.policyDisclosed!==true)return zero('POLICY_NOT_DISCLOSED');
 if(!['APPROACHING','AT_PICKUP'].includes(s.phase))return zero('PHASE_INELIGIBLE');
 if(s.cancelledAt-s.acceptedAt<=p.graceMs)return zero('GRACE');
 const e=s.evidence;
 if(!e||!id(e.evidenceId)||e.rideId!==s.rideId||e.driverId!==s.driverId||e.verified!==true||e.routeConsistent!==true||e.noDriverFault!==true||!int(e.distanceM,100000)||!int(e.travelMs,3600000)||e.travelMs>s.cancelledAt-s.acceptedAt||!int(e.observedAt)||e.observedAt<s.acceptedAt||e.observedAt>s.cancelledAt||s.cancelledAt-e.observedAt>15000||e.distanceM===0||e.travelMs===0)return zero('EVIDENCE_INSUFFICIENT');
 if(s.reason==='NO_SHOW'&&(s.phase!=='AT_PICKUP'||e.arrivalVerified!==true||e.notificationVerified!==true||e.continuousWaitVerified!==true||!int(e.arrivalAt)||e.arrivalAt<s.acceptedAt||s.cancelledAt-e.arrivalAt<p.waitMs||e.travelMs>e.arrivalAt-s.acceptedAt))return zero('WAIT_UNPROVEN');
 // Integer cents, round once, exclude waiting from travel time.
 const raw=Math.floor((e.distanceM*p.centsPerKm*60+e.travelMs*p.centsPerMinute+30000)/60000);
 return {amountCents:Math.min(p.capCents,s.fareCents,raw),reason:s.reason};
}
const field=(tag,value)=>{check(/^[\x20-\x7e]+$/.test(value)&&value.length<=99,'Campo BR Code inválido');return tag+String(value.length).padStart(2,'0')+value;};
export function crc16(s){let c=65535;for(const b of Buffer.from(s,'utf8')){c^=b<<8;for(let i=0;i<8;i++)c=((c&32768)?(c<<1)^0x1021:c<<1)&65535;}return c.toString(16).toUpperCase().padStart(4,'0');}
// Intentionally NON-payable fixture: only .invalid emails, HML name/city. No real key accepted.
export function syntheticBrCode({key,txid,amountCents}){
 check(typeof key==='string'&&/^[a-z0-9._-]{1,35}@example\.invalid$/.test(key)&&/^[A-Z0-9]{1,25}$/.test(txid)&&int(amountCents,1000000)&&amountCents>0,'Somente BR Code fictício HML');
 const value=field('00','01')+field('26',field('00','br.gov.bcb.pix')+field('01',key))+field('52','0000')+field('53','986')+field('54',(amountCents/100).toFixed(2))+field('58','BR')+field('59','MOTORISTA HML')+field('60','CIDADE HML')+field('62',field('05',txid))+'6304';
 return value+crc16(value);
}
export function openCompensationLab({mode,path=':memory:',policy=defaultPolicy}={}){
 check(mode==='simulation_only','Somente HML');const p=validatedPolicy(policy);
 const db=new DatabaseSync(path);db.exec('PRAGMA busy_timeout=3000; PRAGMA foreign_keys=ON; CREATE TABLE IF NOT EXISTS obligations (ride_id TEXT PRIMARY KEY, passenger_id TEXT NOT NULL, driver_id TEXT NOT NULL, txid TEXT NOT NULL UNIQUE, snapshot_hash TEXT NOT NULL, data TEXT NOT NULL); CREATE TABLE IF NOT EXISTS events (event_id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, ride_id TEXT NOT NULL REFERENCES obligations(ride_id), data TEXT NOT NULL);');
 db.exec(`CREATE TABLE IF NOT EXISTS admin_decisions (decision_id TEXT PRIMARY KEY, ride_id TEXT NOT NULL REFERENCES obligations(ride_id), data TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS admin_decision_consumptions (decision_id TEXT PRIMARY KEY REFERENCES admin_decisions(decision_id), event_id TEXT NOT NULL UNIQUE REFERENCES events(event_id));
 CREATE TRIGGER IF NOT EXISTS admin_decisions_no_update BEFORE UPDATE ON admin_decisions BEGIN SELECT RAISE(ABORT,'append only'); END;
 CREATE TRIGGER IF NOT EXISTS admin_decisions_no_delete BEFORE DELETE ON admin_decisions BEGIN SELECT RAISE(ABORT,'append only'); END;
 CREATE TRIGGER IF NOT EXISTS admin_consumptions_bind BEFORE INSERT ON admin_decision_consumptions
 WHEN NOT EXISTS (SELECT 1 FROM admin_decisions d JOIN events e ON e.event_id=NEW.event_id
 WHERE d.decision_id=NEW.decision_id AND d.ride_id=e.ride_id
 AND json_extract(e.data,'$.decisionId')=d.decision_id AND json_extract(e.data,'$.caseVersion')=json_extract(d.data,'$.caseVersion')+1)
 BEGIN SELECT RAISE(ABORT,'decision/event mismatch'); END;
 CREATE TRIGGER IF NOT EXISTS admin_consumptions_no_update BEFORE UPDATE ON admin_decision_consumptions BEGIN SELECT RAISE(ABORT,'append only'); END;
 CREATE TRIGGER IF NOT EXISTS admin_consumptions_no_delete BEFORE DELETE ON admin_decision_consumptions BEGIN SELECT RAISE(ABORT,'append only'); END;`);
 db.exec(`CREATE TABLE IF NOT EXISTS event_audit(event_id TEXT PRIMARY KEY REFERENCES events(event_id), data TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS notification_receipts(event_id TEXT NOT NULL REFERENCES event_audit(event_id), recipient_role TEXT NOT NULL CHECK(recipient_role IN ('passenger','driver')), read_at INTEGER NOT NULL CHECK(read_at>=0), PRIMARY KEY(event_id,recipient_role));
 CREATE INDEX IF NOT EXISTS comp_events_ride ON events(ride_id,event_id);
 CREATE TRIGGER IF NOT EXISTS comp_protocol_guard BEFORE UPDATE ON obligations WHEN (json_extract(OLD.data,'$.paymentEverReported')=1 AND json_extract(NEW.data,'$.paymentEverReported') IS NOT 1) OR (json_extract(OLD.data,'$.protocolReview')=1 AND json_extract(NEW.data,'$.protocolReview') IS NOT 1) OR (json_extract(NEW.data,'$.protocolReview')=1 AND json_extract(NEW.data,'$.status')='PENDING') BEGIN SELECT RAISE(ABORT,'protocol cannot reopen collection'); END;
 CREATE TRIGGER IF NOT EXISTS comp_evidence_immutable BEFORE UPDATE ON obligations WHEN json_extract(NEW.data,'$.evidenceRef') IS NOT json_extract(OLD.data,'$.evidenceRef') BEGIN SELECT RAISE(ABORT,'immutable evidence'); END;
 CREATE TRIGGER IF NOT EXISTS comp_events_no_update BEFORE UPDATE ON events BEGIN SELECT RAISE(ABORT,'append only'); END;
 CREATE TRIGGER IF NOT EXISTS comp_events_no_delete BEFORE DELETE ON events BEGIN SELECT RAISE(ABORT,'append only'); END;
 CREATE TRIGGER IF NOT EXISTS comp_audit_no_update BEFORE UPDATE ON event_audit BEGIN SELECT RAISE(ABORT,'append only'); END;
 CREATE TRIGGER IF NOT EXISTS comp_audit_no_delete BEFORE DELETE ON event_audit BEGIN SELECT RAISE(ABORT,'append only'); END;
 CREATE TRIGGER IF NOT EXISTS comp_receipts_no_update BEFORE UPDATE ON notification_receipts BEGIN SELECT RAISE(ABORT,'append only'); END;
 CREATE TRIGGER IF NOT EXISTS comp_receipts_no_delete BEFORE DELETE ON notification_receipts BEGIN SELECT RAISE(ABORT,'append only'); END;`);
 db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS comp_event_version ON events(ride_id,json_extract(data,'$.caseVersion')) WHERE json_type(data,'$.caseVersion')='integer';
 CREATE TRIGGER IF NOT EXISTS comp_audit_binding BEFORE INSERT ON event_audit WHEN NOT EXISTS(
 SELECT 1 FROM events e JOIN obligations o USING(ride_id)
 WHERE e.event_id=NEW.event_id AND json_extract(e.data,'$.rideId')=o.ride_id
 AND json_extract(e.data,'$.passengerId')=o.passenger_id AND json_extract(e.data,'$.driverId')=o.driver_id
 AND json_extract(NEW.data,'$.caseVersion')=COALESCE(json_extract(o.data,'$.caseVersion'),0)+1
 AND json_extract(NEW.data,'$.caseVersion')=json_extract(e.data,'$.caseVersion')
 AND json_extract(NEW.data,'$.at')=json_extract(e.data,'$.updatedAt')
 AND json_extract(NEW.data,'$.at')>=json_extract(o.data,'$.updatedAt')
 AND json_extract(NEW.data,'$.previousStatus')=json_extract(o.data,'$.status')
 AND json_extract(NEW.data,'$.actorRole')=CASE json_extract(NEW.data,'$.type') WHEN 'REPORT_PAYMENT' THEN 'passenger' WHEN 'DISPUTE' THEN 'passenger' WHEN 'REPORT_PAYMENT_EXCEPTION' THEN 'passenger' WHEN 'REFUND_ACKNOWLEDGED' THEN 'passenger' WHEN 'ACK_PAYMENT' THEN 'driver' WHEN 'DRIVER_DISPUTE' THEN 'driver' WHEN 'REFUND_DECLARED' THEN 'driver' WHEN 'ESCALATE' THEN 'system' WHEN 'REVIEW_WAIVE' THEN 'reviewer' WHEN 'REVIEW_SETTLED' THEN 'reviewer' WHEN 'REVIEW_UPHOLD' THEN 'reviewer' END
 AND json_extract(NEW.data,'$.actorId')=CASE json_extract(NEW.data,'$.actorRole') WHEN 'passenger' THEN o.passenger_id WHEN 'driver' THEN o.driver_id WHEN 'system' THEN 'hml-system' WHEN 'reviewer' THEN 'hml-reviewer' END
 AND json_extract(e.data,'$.status')=CASE json_extract(NEW.data,'$.type') WHEN 'REPORT_PAYMENT' THEN 'PAYMENT_REPORTED' WHEN 'ACK_PAYMENT' THEN 'DRIVER_DECLARED_RECEIVED' WHEN 'DISPUTE' THEN 'DISPUTED' WHEN 'REVIEW_UPHOLD' THEN 'PENDING' WHEN 'REVIEW_WAIVE' THEN 'WAIVED' WHEN 'REVIEW_SETTLED' THEN 'REVIEW_DECLARED_SETTLED' ELSE 'REVIEW_REQUIRED' END
 AND (json_extract(NEW.data,'$.actorRole')<>'reviewer' OR EXISTS(SELECT 1 FROM admin_decisions d WHERE d.ride_id=e.ride_id AND d.decision_id=json_extract(NEW.data,'$.decisionId') AND d.decision_id=json_extract(e.data,'$.decisionId') AND json_extract(d.data,'$.type')=json_extract(NEW.data,'$.type') AND json_extract(d.data,'$.caseVersion')+1=json_extract(NEW.data,'$.caseVersion')))
 ) BEGIN SELECT RAISE(ABORT,'audit binding mismatch'); END;
 CREATE TRIGGER IF NOT EXISTS comp_version_guard BEFORE UPDATE ON obligations WHEN json_extract(NEW.data,'$.evidenceRef') IS json_extract(OLD.data,'$.evidenceRef') AND (
 json_extract(NEW.data,'$.caseVersion') IS NOT COALESCE(json_extract(OLD.data,'$.caseVersion'),0)+1 OR json_extract(NEW.data,'$.updatedAt')<json_extract(OLD.data,'$.updatedAt') OR NOT EXISTS(
 SELECT 1 FROM events e JOIN event_audit a USING(event_id) WHERE e.ride_id=NEW.ride_id AND json(e.data)=json(json_remove(NEW.data,'$.key')) AND json_extract(a.data,'$.caseVersion')=json_extract(NEW.data,'$.caseVersion') AND json_extract(a.data,'$.previousStatus')=json_extract(OLD.data,'$.status'))
 OR EXISTS(SELECT 1 FROM json_each(OLD.data,'$.paymentClaims') p WHERE NOT EXISTS(SELECT 1 FROM json_each(NEW.data,'$.paymentClaims') n WHERE json(n.value)=json(p.value)))
 OR EXISTS(SELECT 1 FROM json_each(OLD.data,'$.driverDisputes') p WHERE NOT EXISTS(SELECT 1 FROM json_each(NEW.data,'$.driverDisputes') n WHERE json(n.value)=json(p.value)))
 OR EXISTS(SELECT 1 FROM json_each(OLD.data,'$.refundClaims') p WHERE NOT EXISTS(SELECT 1 FROM json_each(NEW.data,'$.refundClaims') n WHERE json(json_remove(n.value,'$.acknowledgedAt'))=json(json_remove(p.value,'$.acknowledgedAt')) AND (json_extract(n.value,'$.acknowledgedAt') IS json_extract(p.value,'$.acknowledgedAt') OR (json_extract(p.value,'$.acknowledgedAt') IS NULL AND json_extract(n.value,'$.acknowledgedAt')>=json_extract(p.value,'$.declaredAt')))))
 ) BEGIN SELECT RAISE(ABORT,'version or audit mismatch'); END;`);
 db.exec(`CREATE TABLE IF NOT EXISTS refund_reviews(review_id TEXT PRIMARY KEY,ride_id TEXT NOT NULL REFERENCES obligations(ride_id),refund_ref TEXT NOT NULL,case_version INTEGER NOT NULL,data TEXT NOT NULL,UNIQUE(ride_id,refund_ref,case_version));
 CREATE TRIGGER IF NOT EXISTS refund_review_binding BEFORE INSERT ON refund_reviews WHEN NOT EXISTS(SELECT 1 FROM obligations o,json_each(o.data,'$.refundClaims') r WHERE o.ride_id=NEW.ride_id AND json_extract(o.data,'$.caseVersion')=NEW.case_version AND json_extract(r.value,'$.refundRef')=NEW.refund_ref AND json_extract(NEW.data,'$.createdAt')>=json_extract(o.data,'$.updatedAt') AND json_extract(NEW.data,'$.reviewId')=NEW.review_id AND json_extract(NEW.data,'$.rideId')=NEW.ride_id AND json_extract(NEW.data,'$.refundRef')=NEW.refund_ref AND json_extract(NEW.data,'$.caseVersion')=NEW.case_version AND json_extract(NEW.data,'$.actorId')='hml-reviewer' AND json_extract(NEW.data,'$.bankVerified')=0 AND json_extract(NEW.data,'$.transferExecuted')=0 AND json_extract(NEW.data,'$.outcome') IN ('DECLARATIONS_REVIEWED','NEEDS_EVIDENCE','CONTESTED') AND (json_extract(NEW.data,'$.outcome')<>'DECLARATIONS_REVIEWED' OR json_extract(r.value,'$.acknowledgedAt') IS NOT NULL)) BEGIN SELECT RAISE(ABORT,'refund review binding mismatch'); END;
 CREATE TRIGGER IF NOT EXISTS refund_reviews_no_update BEFORE UPDATE ON refund_reviews BEGIN SELECT RAISE(ABORT,'append only'); END;
 CREATE TRIGGER IF NOT EXISTS refund_reviews_no_delete BEFORE DELETE ON refund_reviews BEGIN SELECT RAISE(ABORT,'append only'); END;
 CREATE TRIGGER IF NOT EXISTS comp_policy_immutable BEFORE UPDATE ON obligations WHEN json_extract(NEW.data,'$.policySnapshot') IS NOT json_extract(OLD.data,'$.policySnapshot') OR json_extract(NEW.data,'$.policyVersion') IS NOT json_extract(OLD.data,'$.policyVersion') BEGIN SELECT RAISE(ABORT,'immutable policy'); END;`);
 db.exec(`CREATE TRIGGER IF NOT EXISTS comp_amount_guard_insert BEFORE INSERT ON obligations WHEN (COALESCE(json_type(NEW.data,'$.paymentClaims'),'array')<>'array' OR COALESCE(json_type(NEW.data,'$.refundClaims'),'array')<>'array'
 OR COALESCE(json_array_length(NEW.data,'$.paymentClaims'),0)>16 OR COALESCE(json_array_length(NEW.data,'$.refundClaims'),0)>16
 OR EXISTS(SELECT 1 FROM json_each(NEW.data,'$.paymentClaims') p WHERE COALESCE(json_type(p.value,'$.paymentRef'),'')<>'text' OR COALESCE(json_extract(p.value,'$.category'),'') NOT IN ('ORDINARY','PARTIAL','DUPLICATE','LATE','UNCERTAIN') OR NOT COALESCE((json_extract(p.value,'$.category')='UNCERTAIN' AND json_type(p.value,'$.amountCents')='null') OR (json_type(p.value,'$.amountCents')='integer' AND json_extract(p.value,'$.amountCents') BETWEEN 1 AND 1000000),0) OR (json_extract(p.value,'$.category')='ORDINARY' AND json_extract(p.value,'$.amountCents')<>json_extract(NEW.data,'$.amountCents')) OR (json_extract(p.value,'$.category')='PARTIAL' AND json_extract(p.value,'$.amountCents')>=json_extract(NEW.data,'$.amountCents')))
 OR EXISTS(SELECT 1 FROM json_each(NEW.data,'$.paymentClaims') p GROUP BY json_extract(p.value,'$.paymentRef') HAVING count(*)>1)
 OR EXISTS(SELECT 1 FROM json_each(NEW.data,'$.refundClaims') r WHERE COALESCE(json_type(r.value,'$.refundRef'),'')<>'text' OR COALESCE(json_type(r.value,'$.amountCents'),'')<>'integer' OR json_extract(r.value,'$.amountCents') NOT BETWEEN 1 AND 1000000 OR NOT EXISTS(SELECT 1 FROM json_each(NEW.data,'$.paymentClaims') p WHERE json_extract(p.value,'$.paymentRef')=json_extract(r.value,'$.paymentRef') AND json_type(p.value,'$.amountCents')='integer' AND json_extract(p.value,'$.amountCents') >= (SELECT sum(json_extract(n.value,'$.amountCents')) FROM json_each(NEW.data,'$.refundClaims') n WHERE json_extract(n.value,'$.paymentRef')=json_extract(r.value,'$.paymentRef'))) OR EXISTS(SELECT 1 FROM json_each(NEW.data,'$.paymentClaims') p WHERE json_extract(p.value,'$.paymentRef')=json_extract(r.value,'$.refundRef')))
 OR EXISTS(SELECT 1 FROM json_each(NEW.data,'$.refundClaims') r GROUP BY json_extract(r.value,'$.refundRef') HAVING count(*)>1)) BEGIN SELECT RAISE(ABORT,'invalid declaration amounts'); END;
 CREATE TRIGGER IF NOT EXISTS comp_amount_guard_update BEFORE UPDATE ON obligations WHEN (COALESCE(json_type(NEW.data,'$.paymentClaims'),'array')<>'array' OR COALESCE(json_type(NEW.data,'$.refundClaims'),'array')<>'array'
 OR COALESCE(json_array_length(NEW.data,'$.paymentClaims'),0)>16 OR COALESCE(json_array_length(NEW.data,'$.refundClaims'),0)>16
 OR EXISTS(SELECT 1 FROM json_each(NEW.data,'$.paymentClaims') p WHERE COALESCE(json_type(p.value,'$.paymentRef'),'')<>'text' OR COALESCE(json_extract(p.value,'$.category'),'') NOT IN ('ORDINARY','PARTIAL','DUPLICATE','LATE','UNCERTAIN') OR NOT COALESCE((json_extract(p.value,'$.category')='UNCERTAIN' AND json_type(p.value,'$.amountCents')='null') OR (json_type(p.value,'$.amountCents')='integer' AND json_extract(p.value,'$.amountCents') BETWEEN 1 AND 1000000),0) OR (json_extract(p.value,'$.category')='ORDINARY' AND json_extract(p.value,'$.amountCents')<>json_extract(NEW.data,'$.amountCents')) OR (json_extract(p.value,'$.category')='PARTIAL' AND json_extract(p.value,'$.amountCents')>=json_extract(NEW.data,'$.amountCents')))
 OR EXISTS(SELECT 1 FROM json_each(NEW.data,'$.paymentClaims') p GROUP BY json_extract(p.value,'$.paymentRef') HAVING count(*)>1)
 OR EXISTS(SELECT 1 FROM json_each(NEW.data,'$.refundClaims') r WHERE COALESCE(json_type(r.value,'$.refundRef'),'')<>'text' OR COALESCE(json_type(r.value,'$.amountCents'),'')<>'integer' OR json_extract(r.value,'$.amountCents') NOT BETWEEN 1 AND 1000000 OR NOT EXISTS(SELECT 1 FROM json_each(NEW.data,'$.paymentClaims') p WHERE json_extract(p.value,'$.paymentRef')=json_extract(r.value,'$.paymentRef') AND json_type(p.value,'$.amountCents')='integer' AND json_extract(p.value,'$.amountCents') >= (SELECT sum(json_extract(n.value,'$.amountCents')) FROM json_each(NEW.data,'$.refundClaims') n WHERE json_extract(n.value,'$.paymentRef')=json_extract(r.value,'$.paymentRef'))) OR EXISTS(SELECT 1 FROM json_each(NEW.data,'$.paymentClaims') p WHERE json_extract(p.value,'$.paymentRef')=json_extract(r.value,'$.refundRef')))
 OR EXISTS(SELECT 1 FROM json_each(NEW.data,'$.refundClaims') r GROUP BY json_extract(r.value,'$.refundRef') HAVING count(*)>1)) BEGIN SELECT RAISE(ABORT,'invalid declaration amounts'); END;`);
 const get=rideId=>{const row=db.prepare('SELECT data FROM obligations WHERE ride_id=?').get(rideId);return row?JSON.parse(row.data):null;};
 const transaction=fn=>{db.exec('BEGIN IMMEDIATE');try{const result=fn();db.exec('COMMIT');return result;}catch(e){db.exec('ROLLBACK');throw e;}};
 const system=(ctx)=>check(ctx?.mode===mode&&ctx.role==='system'&&ctx.actorId==='hml-system'&&int(ctx.now),'Contexto HML inválido');
 const authorize=(ctx,o)=>{check(ctx?.mode===mode&&int(ctx.now),'Contexto HML inválido');check(ctx.role==='passenger'?ctx.actorId===o.passengerId:ctx.role==='driver'?ctx.actorId===o.driverId:ctx.role==='reviewer'?ctx.actorId==='hml-reviewer':ctx.role==='system'&&ctx.actorId==='hml-system','Ator não autorizado');};
 const publicView=(o)=>{const {key,...safe}=o;return structuredClone(safe);};
 const save=o=>db.prepare('UPDATE obligations SET data=? WHERE ride_id=?').run(JSON.stringify(o),o.rideId);
 return Object.freeze({
 close(){db.close();},
 issue(snapshot,ctx){
  system(ctx);check(snapshot.cancelledAt<=ctx.now,'Cancelamento futuro');
  // Reject real key even on exempt or inconsistent snapshots, before any persistence.
  check(snapshot.key==null||typeof snapshot.key==='string'&&/^[a-z0-9._-]{1,35}@example\.invalid$/.test(snapshot.key),'Somente chave fictícia HML');
  const fp=canonicalFingerprint(snapshot);
  return transaction(()=>{
   const old=db.prepare('SELECT snapshot_hash,data FROM obligations WHERE ride_id=?').get(snapshot.rideId);
   if(old){const data=JSON.parse(old.data);check(fingerprintMatches(old.snapshot_hash,snapshot,!data.policySnapshot),'Conflito de cancelamento; revisão necessária');return publicView(data);}
  const q=quoteCompensation(snapshot,p);
  // A fixture snapshot must bind the destination to the original, verified driver.
  if(q.amountCents>0)check(id(snapshot.keyVersion)&&snapshot.keyOwnerId===snapshot.driverId&&snapshot.keyVerified===true&&/^[a-z0-9._-]{1,35}@example\.invalid$/.test(snapshot.key),'Destino não verificado HML');

   const txid='APOIS'+hash(snapshot.rideId).slice(0,20).toUpperCase();
   const o={mode,rideId:snapshot.rideId,passengerId:snapshot.passengerId,driverId:snapshot.driverId,txid,amountCents:q.amountCents,reason:q.reason,policyVersion:p.version,policySnapshot:policySnapshot(p),key:q.amountCents?snapshot.key:null,keyVersion:q.amountCents?snapshot.keyVersion:null,status:q.amountCents?'PENDING':q.reason==='PAYMENT_REVIEW'?'REVIEW_REQUIRED':'WAIVED',custody:false,bankVerified:false,commissionCents:0,createdAt:ctx.now,updatedAt:ctx.now,reviewDueAt:null,paymentEverReported:false,caseVersion:0,evidenceRef:evidenceReference(snapshot)};
   db.prepare('INSERT INTO obligations VALUES (?,?,?,?,?,?)').run(o.rideId,o.passengerId,o.driverId,txid,fp,JSON.stringify(o));return publicView(o);
  });
 },
 read(rideId,ctx){const o=get(rideId);check(o,'Não encontrado');authorize(ctx,o);return publicView(o);},
 payment(rideId,ctx){
  const o=get(rideId);check(o,'Não encontrado');authorize(ctx,o);check(ctx.role==='passenger'&&o.status==='PENDING','Pix indisponível; não repetir pagamento');return {mode,amountCents:o.amountCents,txid:o.txid,brCode:syntheticBrCode(o),payable:false,bankVerified:false};
 },
 admission(passengerId,ctx){
  check(ctx?.mode===mode&&ctx.role==='passenger'&&ctx.actorId===passengerId&&id(passengerId)&&int(ctx.now),'Ator não autorizado');
  const rows=db.prepare('SELECT data FROM obligations WHERE passenger_id=?').all(passengerId).map(x=>JSON.parse(x.data));return {allowed:!rows.some(x=>x.status==='PENDING'),pendingCount:rows.filter(x=>x.status==='PENDING').length,reviewCount:rows.filter(x=>['PAYMENT_REPORTED','DISPUTED','REVIEW_REQUIRED'].includes(x.status)).length};
 },
 reviewQueue(ctx){
  check(ctx?.mode===mode&&ctx.role==='reviewer'&&ctx.actorId==='hml-reviewer'&&int(ctx.now),'Ator não autorizado');
  return db.prepare("SELECT data FROM obligations WHERE json_extract(data,'$.status') IN ('PAYMENT_REPORTED','DISPUTED','REVIEW_REQUIRED') ORDER BY json_extract(data,'$.createdAt'),ride_id LIMIT 100").all().map(x=>publicView(JSON.parse(x.data)));
 },
 adminList(q,ctx){adminAuth(ctx);const {after,limit,status,reason,review}=pageOptions(q);
  const rows=db.prepare("SELECT data FROM obligations WHERE ride_id>? AND (?='' OR json_extract(data,'$.status')=?) AND (?='' OR json_extract(data,'$.reason')=?) AND (?='' OR (?='charge' AND json_extract(data,'$.status') IN ('PAYMENT_REPORTED','DISPUTED','REVIEW_REQUIRED')) OR (?='refund' AND COALESCE(json_array_length(data,'$.refundClaims'),0)>0)) ORDER BY ride_id LIMIT ?").all(after,status,status,reason,reason,review,review,review,limit+1);
  return page(rows.map(x=>caseView(JSON.parse(x.data))),limit,'rideId');
 },
 adminRead(ride,ctx){adminAuth(ctx);const o=get(ride);check(o,'Não encontrado');return caseView(o);},
 adminHistory(ride,q,ctx){adminAuth(ctx);check(get(ride),'Não encontrado');const {after,limit,kind}=pageOptions(q,true);
  if(kind==='events'){const rows=db.prepare('SELECT e.event_id,e.data,a.data AS audit FROM events e LEFT JOIN event_audit a USING(event_id) WHERE e.ride_id=? AND e.event_id>? ORDER BY e.event_id LIMIT ?').all(ride,after,limit+1);return page(rows.map(x=>eventView(x.event_id,JSON.parse(x.data),x.audit?JSON.parse(x.audit):null)),limit,'eventId');}
  const rows=db.prepare('SELECT d.data,c.event_id FROM admin_decisions d LEFT JOIN admin_decision_consumptions c USING(decision_id) WHERE d.ride_id=? AND d.decision_id>? ORDER BY d.decision_id LIMIT ?').all(ride,after,limit+1);return page(rows.map(x=>decisionView(JSON.parse(x.data),x.event_id)),limit,'decisionId');
 },
 inbox(q,ctx){inboxAuth(ctx);const {after,limit}=inboxOptions(q);const col=ctx.role==='passenger'?'passenger_id':'driver_id';
  const rows=db.prepare('SELECT e.event_id,e.data,a.data AS audit,r.read_at FROM events e JOIN event_audit a USING(event_id) JOIN obligations o ON o.ride_id=e.ride_id LEFT JOIN notification_receipts r ON r.event_id=e.event_id AND r.recipient_role=? WHERE o.'+col+'=? AND e.event_id>? ORDER BY e.event_id LIMIT ?').all(ctx.role,ctx.actorId,after,limit+1);
  return page(rows.map(x=>inboxView(x.event_id,JSON.parse(x.data),JSON.parse(x.audit),x.read_at)),limit,'eventId');
 },
 markNotification(eventId,ctx){inboxAuth(ctx);check(id(eventId),'Evento inválido');return transaction(()=>{
  const row=db.prepare('SELECT e.ride_id,a.data FROM events e JOIN event_audit a USING(event_id) WHERE e.event_id=?').get(eventId);check(row,'Notificação inexistente');authorize(ctx,get(row.ride_id));check(ctx.now>=JSON.parse(row.data).at,'Tempo regressivo');
  db.prepare('INSERT INTO notification_receipts VALUES (?,?,?) ON CONFLICT DO NOTHING').run(eventId,ctx.role,ctx.now);
  return {eventId,readAt:db.prepare('SELECT read_at FROM notification_receipts WHERE event_id=? AND recipient_role=?').get(eventId,ctx.role).read_at};
 });},
 refundReviews(ride,q,ctx){adminAuth(ctx);const o=get(ride);check(o,'Não encontrado');const {after,limit}=inboxOptions(q);
  const rows=db.prepare('SELECT data FROM refund_reviews WHERE ride_id=? AND review_id>? ORDER BY review_id LIMIT ?').all(ride,after,limit+1).map(x=>JSON.parse(x.data));
  const currentRefundRefs=db.prepare('SELECT refund_ref FROM refund_reviews WHERE ride_id=? AND case_version=? ORDER BY refund_ref').all(ride,o.caseVersion).map(x=>x.refund_ref);
  return {...page(rows,limit,'reviewId'),currentRefundRefs};
 },
 recordRefundReview(ride,d,ctx){return transaction(()=>{
  const o=get(ride);check(o,'Não encontrado');authorize(ctx,o);const v=refundReviewInput(o,d,ctx);
  const old=db.prepare('SELECT data FROM refund_reviews WHERE review_id=?').get(v.reviewId);
  if(old)return refundReviewRequestMatches(JSON.parse(old.data),d,ride,ctx);
  assertRefundReviewCurrent(o,v,ctx);
  const rows=db.prepare("SELECT e.event_id,a.data FROM events e JOIN event_audit a USING(event_id) WHERE e.ride_id=? AND json_extract(a.data,'$.protocol.refundRef')=?").all(ride,v.refundRef).map(x=>({eventId:x.event_id,data:JSON.parse(x.data)}));
  const record={...v,...refundEvidence(o,v,rows),createdAt:ctx.now};
  db.prepare('INSERT INTO refund_reviews VALUES(?,?,?,?,?)').run(v.reviewId,ride,v.refundRef,v.caseVersion,JSON.stringify(record));return record;
 });},
 recordDecision(rideId,d,ctx){return transaction(()=>{
   const o=get(rideId);check(o,'Não encontrado');authorize(ctx,o);
   const v=validateDecision(rideId,d,ctx,o);
   const old=db.prepare('SELECT data FROM admin_decisions WHERE decision_id=?').get(v.decisionId);
   if(old)return sameDecision(JSON.parse(old.data),v);
   assertCurrentDecision(v,o,ctx);const record={...v,createdAt:ctx.now};
   db.prepare('INSERT INTO admin_decisions VALUES (?,?,?)').run(v.decisionId,rideId,JSON.stringify(record));return record;
 });},
 event(rideId,event,ctx){
  return transaction(()=>{
   const o=get(rideId);check(o,'Não encontrado');authorize(ctx,o);check(id(event?.eventId),'Evento inválido');
   const input=[rideId,ctx.actorId,ctx.role,event],fingerprint=canonicalFingerprint(input);
   const prior=db.prepare('SELECT fingerprint,data FROM events WHERE event_id=?').get(event.eventId);
   if(prior){check(prior.fingerprint===fingerprint||prior.fingerprint===legacyFingerprint(input),'Conflito de idempotência');return JSON.parse(prior.data);}
   const review=isReview(event.type);let effective=ctx;
   if(review){const row=db.prepare('SELECT data FROM admin_decisions WHERE decision_id=?').get(event.decisionId);check(row&&!db.prepare('SELECT 1 FROM admin_decision_consumptions WHERE decision_id=?').get(event.decisionId),'Decisão ausente ou consumida');effective=decisionContext(JSON.parse(row.data),o,event,ctx);}
   const previousStatus=o.status;applyCompensationTransition(o,event,effective,p);const v=publicView(o);db.prepare('INSERT INTO events VALUES (?,?,?,?)').run(event.eventId,fingerprint,rideId,JSON.stringify(v));
   db.prepare('INSERT INTO event_audit VALUES (?,?)').run(event.eventId,JSON.stringify(auditRecord(o,event,ctx,previousStatus)));save(o);
   if(review)db.prepare('INSERT INTO admin_decision_consumptions VALUES (?,?)').run(event.decisionId,event.eventId);
   return v;
  });
 }
 });
}

// Shared HML transition, called only after actor authorization and idempotency lookup.
export function applyCompensationTransition(o,event,ctx,p){
 check(ctx.now>=o.updatedAt,'Tempo regressivo');
   switch(event.type){
    case 'REPORT_PAYMENT':check(ctx.role==='passenger'&&o.status==='PENDING'&&event.amountCents===o.amountCents,'Pagamento inválido');rememberOrdinaryPayment(o,event,ctx);o.paymentEverReported=true;o.status='PAYMENT_REPORTED';o.reviewDueAt=ctx.now+reviewWindow(o);break;
    case 'ACK_PAYMENT':check(ctx.role==='driver'&&o.status==='PAYMENT_REPORTED'&&event.amountCents===o.amountCents,'Confirmação inválida');o.status='DRIVER_DECLARED_RECEIVED';o.reviewDueAt=null;break;
    case 'DISPUTE':check(ctx.role==='passenger'&&['PENDING','PAYMENT_REPORTED','DRIVER_DECLARED_RECEIVED'].includes(o.status),'Contestação inválida');o.disputeFrom=o.status;o.status='DISPUTED';o.reviewDueAt=ctx.now+reviewWindow(o);break;
    case 'ESCALATE':check(ctx.role==='system'&&['PAYMENT_REPORTED','DISPUTED'].includes(o.status)&&ctx.now>=o.reviewDueAt,'Prazo não vencido');o.status='REVIEW_REQUIRED';o.reviewDueAt=null;break;
    case 'REVIEW_UPHOLD':check(ctx.role==='reviewer'&&['DISPUTED','REVIEW_REQUIRED'].includes(o.status)&&o.disputeFrom==='PENDING'&&o.protocolReview!==true&&o.paymentEverReported===false&&o.amountCents>0&&ctx.evidenceReviewed===true&&ctx.paymentUncertain===false&&id(event.decisionId),'Reabertura insegura');o.status='PENDING';o.decisionId=event.decisionId;o.reviewDueAt=null;break;
    case 'REVIEW_WAIVE':check(ctx.role==='reviewer'&&['DISPUTED','REVIEW_REQUIRED'].includes(o.status)&&ctx.evidenceReviewed===true&&id(event.decisionId),'Revisão inválida');o.status='WAIVED';o.decisionId=event.decisionId;o.reviewDueAt=null;break;
    case 'REVIEW_SETTLED':check(ctx.role==='reviewer'&&['DISPUTED','REVIEW_REQUIRED'].includes(o.status)&&ctx.evidenceReviewed===true&&id(event.decisionId)&&o.amountCents>0,'Revisão inválida');o.status='REVIEW_DECLARED_SETTLED';o.decisionId=event.decisionId;o.reviewDueAt=null;break;
    default:if(protocolTypes.includes(event.type)){applyProtocol(o,event,ctx);break;}throw Error('Evento desconhecido');
   }
   o.updatedAt=ctx.now;o.caseVersion=(o.caseVersion??0)+1;
 return o;
}
