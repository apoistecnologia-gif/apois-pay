import {pgTestPort} from './pg-test-port.mjs';
// Isolated disposable PG laboratory only; not an HTTP route.
import {Pool} from 'pg';
import {createHash} from 'node:crypto';
import {isReview,validateDecision,assertCurrentDecision,decisionContext,sameDecision} from './direct-compensation-decisions.mjs';
import {adminAuth,pageOptions,page,caseView,eventView,decisionView,evidenceReference} from './direct-compensation-admin.mjs';
import {auditRecord,inboxAuth,inboxOptions,inboxView} from './direct-compensation-audit.mjs';
import {canonicalFingerprint,legacyFingerprint,fingerprintMatches,policySnapshot,reviewWindow} from './direct-compensation-policy.mjs';
import {refundReviewInput,assertRefundReviewCurrent,refundReviewRequestMatches,refundEvidence} from './direct-compensation-refund-review.mjs';
import {openCompensationLab,defaultPolicy,validatedPolicy,applyCompensationTransition,syntheticBrCode} from './direct-pix-compensation.mjs';
const check=(v,m)=>{if(!v)throw Error(m);};
const id=v=>typeof v==='string'&&/^hml-[A-Za-z0-9_-]{1,80}$/.test(v);
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const safe=o=>{const {key,...rest}=o;return rest;};
const table='apois_pay_hml.direct_compensations',events='apois_pay_hml.direct_compensation_events',decisions='apois_pay_hml.direct_compensation_decisions',consumptions='apois_pay_hml.direct_compensation_consumptions',audit='apois_pay_hml.direct_compensation_event_audit',receipts='apois_pay_hml.direct_compensation_notification_receipts',refundReviews='apois_pay_hml.direct_compensation_refund_reviews';
export function openPgCompensationLab({mode,password,policy=defaultPolicy}={}){
 check(mode==='simulation_only'&&process.env.APOIS_PAY_PG_TEST==='1'&&typeof password==='string'&&password.length>0,'Somente PostgreSQL descartável HML');
 const p=validatedPolicy(policy),pool=new Pool({host:'127.0.0.1',port:pgTestPort(),database:'apois_pay_hml',user:'apois_pay_app',password,max:4});
 const authorize=(o,c)=>{check(c?.mode===mode&&Number.isSafeInteger(c.now)&&c.now>=0,'Contexto inválido');check(c.role==='passenger'?c.actorId===o.passengerId:c.role==='driver'?c.actorId===o.driverId:c.role==='system'?c.actorId==='hml-system':c.role==='reviewer'&&c.actorId==='hml-reviewer','Ator não autorizado');};
 async function tx(fn){const c=await pool.connect();try{await c.query('BEGIN');await c.query('SET LOCAL ROLE apois_pay_runtime');const v=await fn(c);await c.query('COMMIT');return v;}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}}
 async function get(c,ride,lock=false){const o=(await c.query('SELECT data FROM '+table+' WHERE ride_id=$1'+(lock?' FOR UPDATE':''),[ride])).rows[0]?.data;check(o,'Não encontrado');return o;}
 return Object.freeze({
 close:()=>pool.end(),
 async issue(snapshot,ctx){
  check(ctx?.mode===mode&&ctx.role==='system'&&ctx.actorId==='hml-system'&&Number.isSafeInteger(ctx.now)&&ctx.now>=0&&snapshot.cancelledAt<=ctx.now,'Contexto inválido');
  check(snapshot.key==null||typeof snapshot.key==='string'&&/^[a-z0-9._-]{1,35}@example\.invalid$/.test(snapshot.key),'Somente chave fictícia HML');
  const fp=canonicalFingerprint(snapshot);
  return tx(async c=>{
   const existing=(await c.query('SELECT fingerprint,data FROM '+table+' WHERE ride_id=$1 FOR UPDATE',[snapshot.rideId])).rows[0];
   if(existing){check(fingerprintMatches(existing.fingerprint,snapshot,!existing.data.policySnapshot),'Conflito de cancelamento');return safe(existing.data);}
   const tmp=openCompensationLab({mode,policy:p});let o;try{o=tmp.issue(snapshot,ctx);}finally{tmp.close();}
   const data={...o,key:o.amountCents?snapshot.key:null};
   await c.query('INSERT INTO '+table+'(ride_id,passenger_id,driver_id,txid,fingerprint,amount_cents,data) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING',[o.rideId,o.passengerId,o.driverId,o.txid,fp,o.amountCents,JSON.stringify(data)]);
   const row=(await c.query('SELECT fingerprint,data FROM '+table+' WHERE ride_id=$1 FOR UPDATE',[o.rideId])).rows[0];check(row&&fingerprintMatches(row.fingerprint,snapshot,!row.data.policySnapshot),'Conflito de cancelamento ou TXID');return safe(row.data);});
 },
 read:(ride,ctx)=>tx(async c=>{const o=await get(c,ride);authorize(o,ctx);return safe(o);}),
 payment:(ride,ctx)=>tx(async c=>{const o=await get(c,ride);authorize(o,ctx);check(ctx.role==='passenger'&&o.status==='PENDING','Pix indisponível');return {mode,amountCents:o.amountCents,txid:o.txid,brCode:syntheticBrCode(o),payable:false,bankVerified:false};}),
 admission:(passenger,ctx)=>tx(async c=>{authorize({passengerId:passenger},ctx);check(ctx.role==='passenger'&&id(passenger),'Ator não autorizado');const rows=(await c.query('SELECT data FROM '+table+' WHERE passenger_id=$1',[passenger])).rows.map(x=>x.data.status);return {allowed:!rows.includes('PENDING'),pendingCount:rows.filter(x=>x==='PENDING').length,reviewCount:rows.filter(x=>['PAYMENT_REPORTED','DISPUTED','REVIEW_REQUIRED'].includes(x)).length};}),
 reviewQueue:ctx=>tx(async c=>{check(ctx?.mode===mode&&ctx.role==='reviewer'&&ctx.actorId==='hml-reviewer'&&Number.isSafeInteger(ctx.now)&&ctx.now>=0,'Ator não autorizado');return (await c.query("SELECT data FROM "+table+" WHERE data->>'status' IN ('PAYMENT_REPORTED','DISPUTED','REVIEW_REQUIRED') ORDER BY (data->>'createdAt')::bigint,ride_id LIMIT 100")).rows.map(x=>safe(x.data));}),
 adminList:(q,ctx)=>tx(async c=>{adminAuth(ctx);const {after,limit,status,reason,review}=pageOptions(q);
  const rows=(await c.query("SELECT data FROM "+table+" WHERE ride_id>$1 AND ($2='' OR data->>'status'=$2) AND ($3='' OR data->>'reason'=$3) AND ($4='' OR ($4='charge' AND data->>'status' IN ('PAYMENT_REPORTED','DISPUTED','REVIEW_REQUIRED')) OR ($4='refund' AND jsonb_array_length(COALESCE(data->'refundClaims','[]'))>0)) ORDER BY ride_id LIMIT $5",[after,status,reason,review,limit+1])).rows;
  return page(rows.map(x=>caseView(x.data)),limit,'rideId');
 }),
 adminRead:(ride,ctx)=>tx(async c=>{adminAuth(ctx);return caseView(await get(c,ride));}),
 adminHistory:(ride,q,ctx)=>tx(async c=>{adminAuth(ctx);await get(c,ride);const {after,limit,kind}=pageOptions(q,true);
  if(kind==='events'){const rows=(await c.query('SELECT e.event_id,e.result,a.data AS audit FROM '+events+' e LEFT JOIN '+audit+' a USING(event_id) WHERE e.ride_id=$1 AND e.event_id>$2 ORDER BY e.event_id LIMIT $3',[ride,after,limit+1])).rows;return page(rows.map(x=>eventView(x.event_id,x.result,x.audit)),limit,'eventId');}
  const rows=(await c.query('SELECT d.data,c.event_id FROM '+decisions+' d LEFT JOIN '+consumptions+' c USING(decision_id) WHERE d.ride_id=$1 AND d.decision_id>$2 ORDER BY d.decision_id LIMIT $3',[ride,after,limit+1])).rows;return page(rows.map(x=>decisionView(x.data,x.event_id)),limit,'decisionId');
 }),
 inbox:(q,ctx)=>tx(async c=>{inboxAuth(ctx);const {after,limit}=inboxOptions(q),col=ctx.role==='passenger'?'passenger_id':'driver_id';
  const rows=(await c.query('SELECT e.event_id,e.result,a.data AS audit,r.read_at FROM '+events+' e JOIN '+audit+' a USING(event_id) JOIN '+table+' o ON o.ride_id=e.ride_id LEFT JOIN '+receipts+' r ON r.event_id=e.event_id AND r.recipient_role=$1 WHERE o.'+col+'=$2 AND e.event_id>$3 ORDER BY e.event_id LIMIT $4',[ctx.role,ctx.actorId,after,limit+1])).rows;
  return page(rows.map(x=>inboxView(x.event_id,x.result,x.audit,x.read_at)),limit,'eventId');
 }),
 markNotification:(eventId,ctx)=>tx(async c=>{inboxAuth(ctx);check(id(eventId),'Evento inválido');
  const row=(await c.query('SELECT e.ride_id,a.data FROM '+events+' e JOIN '+audit+' a USING(event_id) WHERE e.event_id=$1',[eventId])).rows[0];check(row,'Notificação inexistente');authorize(await get(c,row.ride_id),ctx);check(ctx.now>=row.data.at,'Tempo regressivo');
  await c.query('INSERT INTO '+receipts+' VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[eventId,ctx.role,ctx.now]);
  return {eventId,readAt:Number((await c.query('SELECT read_at FROM '+receipts+' WHERE event_id=$1 AND recipient_role=$2',[eventId,ctx.role])).rows[0].read_at)};
 }),
 refundReviews:(ride,q,ctx)=>tx(async c=>{adminAuth(ctx);const o=await get(c,ride);const {after,limit}=inboxOptions(q);
  const rows=(await c.query('SELECT data FROM '+refundReviews+' WHERE ride_id=$1 AND review_id>$2 ORDER BY review_id LIMIT $3',[ride,after,limit+1])).rows.map(x=>x.data);
  const currentRefundRefs=(await c.query('SELECT refund_ref FROM '+refundReviews+' WHERE ride_id=$1 AND case_version=$2 ORDER BY refund_ref',[ride,o.caseVersion])).rows.map(x=>x.refund_ref);
  return {...page(rows,limit,'reviewId'),currentRefundRefs};
 }),
 recordRefundReview:(ride,d,ctx)=>tx(async c=>{
  const o=await get(c,ride,true);authorize(o,ctx);const v=refundReviewInput(o,d,ctx);
  const old=(await c.query('SELECT data FROM '+refundReviews+' WHERE review_id=$1',[v.reviewId])).rows[0]?.data;
  if(old)return refundReviewRequestMatches(old,d,ride,ctx);
  assertRefundReviewCurrent(o,v,ctx);
  const rows=(await c.query("SELECT e.event_id,a.data FROM "+events+" e JOIN "+audit+" a USING(event_id) WHERE e.ride_id=$1 AND a.data#>>'{protocol,refundRef}'=$2",[ride,v.refundRef])).rows.map(x=>({eventId:x.event_id,data:x.data}));
  const record={...v,...refundEvidence(o,v,rows),createdAt:ctx.now};
  await c.query('INSERT INTO '+refundReviews+' VALUES($1,$2,$3,$4,$5)',[v.reviewId,ride,v.refundRef,v.caseVersion,JSON.stringify(record)]);return record;
 }),
 recordDecision:(ride,d,ctx)=>tx(async c=>{
  const o=await get(c,ride,true);authorize(o,ctx);const v=validateDecision(ride,d,ctx,o);
  // Stable JSON ordering for equality independent of jsonb key ordering.
  const old=(await c.query('SELECT data FROM '+decisions+' WHERE decision_id=$1',[v.decisionId])).rows[0]?.data;
  if(old)return sameDecision(old,v);
  assertCurrentDecision(v,o,ctx);const record={...v,createdAt:ctx.now};
  await c.query('INSERT INTO '+decisions+'(decision_id,ride_id,data) VALUES($1,$2,$3)',[v.decisionId,ride,JSON.stringify(record)]);return record;
 }),
 event:(ride,event,ctx)=>tx(async c=>{
  const o=await get(c,ride,true);authorize(o,ctx);check(id(event?.eventId),'Evento inválido');
  const input=[ride,ctx.actorId,ctx.role,event],fp=canonicalFingerprint(input);
  const prior=(await c.query('SELECT fingerprint,result FROM '+events+' WHERE event_id=$1',[event.eventId])).rows[0];
  if(prior){check(prior.fingerprint===fp||prior.fingerprint===legacyFingerprint(input),'Conflito de idempotência');return prior.result;}
  const review=isReview(event.type);let effective=ctx;
  if(review){const d=(await c.query('SELECT data FROM '+decisions+' WHERE decision_id=$1',[event.decisionId])).rows[0]?.data;
   check(d&&!(await c.query('SELECT 1 FROM '+consumptions+' WHERE decision_id=$1',[event.decisionId])).rowCount,'Decisão ausente ou consumida');
   effective=decisionContext(d,o,event,ctx);
  }
  const previousStatus=o.status;applyCompensationTransition(o,event,effective,p);const v=safe(o);
  await c.query('INSERT INTO '+events+' VALUES($1,$2,$3,$4)',[event.eventId,ride,fp,JSON.stringify(v)]);
  await c.query('INSERT INTO '+audit+' VALUES($1,$2)',[event.eventId,JSON.stringify(auditRecord(o,event,ctx,previousStatus))]);
  await c.query('UPDATE '+table+' SET data=$2 WHERE ride_id=$1',[ride,JSON.stringify(o)]);
  if(review)await c.query('INSERT INTO '+consumptions+' VALUES($1,$2)',[event.decisionId,event.eventId]);
  return v;
 })
 });
}
