// HML isolado do pagamento da tarifa da corrida, direto passageiro -> motorista.
// Sem rede, banco, PSP, QR pagável, endpoint ou integração com aplicativos.
// O host HML deve fornecer tarifa calculada no servidor e snapshot de chave validada.
// Nunca expor esta implementação como endpoint público ou modo de produção.
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { assertSyntheticRidePixSnapshot } from './ride-direct-pix-validation.mjs';
import { previewRideCancellationSettlement } from './ride-pix-cancellation-preview.mjs';
import { buildRideExceptionReview } from './ride-pix-exception-review.mjs';

const check = (value, message) => { if (!value) throw new Error(message); };
const isId = value => typeof value === 'string' && /^hml-[A-Za-z0-9_-]{1,80}$/.test(value);
const isInt = value => Number.isSafeInteger(value) && value >= 0;
const stable = value => {
  if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
  if (value && typeof value === 'object') return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + stable(value[k])).join(',') + '}';
  return JSON.stringify(value);
};
const hash = value => createHash('sha256').update(typeof value === 'string' ? value : stable(value)).digest('hex');
const validTime = value => isInt(value);
const field = (tag, value) => {
  check(typeof value === 'string' && /^[\x20-\x7e]+$/.test(value) && value.length <= 99, 'Campo BR Code inválido');
  return tag + String(value.length).padStart(2, '0') + value;
};

export function crc16(value) {
  let crc = 0xffff;
  for (const byte of Buffer.from(value, 'utf8')) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit++) crc = ((crc & 0x8000) ? (crc << 1) ^ 0x1021 : crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export function syntheticRideBrCode({ key, txid, amountCents, holderName = 'MOTORISTA HML', city = 'BRASILIA' }) {
  check(typeof key === 'string' && /^[a-z0-9._-]{1,35}@example\.invalid$/.test(key), 'Somente chave fictícia HML');
  check(typeof txid === 'string' && /^[A-Z0-9]{25}$/.test(txid), 'TXID HML inválido');
  check(isInt(amountCents) && amountCents > 0 && amountCents <= 1000000, 'Valor HML inválido');
  check(typeof holderName === 'string' && /^[A-Z0-9 .-]{1,25}$/.test(holderName), 'Nome do recebedor HML inválido');
  check(typeof city === 'string' && /^[A-Z0-9 .-]{1,15}$/.test(city), 'Cidade HML inválida');
  const amount = String(Math.floor(amountCents / 100)) + '.' + String(amountCents % 100).padStart(2, '0');
  const merchantAccount = field('00', 'br.gov.bcb.pix') + field('01', key);
  const additional = field('05', txid);
  const payload = field('00', '01') + field('26', merchantAccount) +
    field('52', '0000') + field('53', '986') + field('54', amount) +
    field('58', 'BR') + field('59', holderName) + field('60', city) + field('62', additional) + '6304';
  return payload + crc16(payload);
}

const policy = Object.freeze({ version: 'hml-direct-pix-v1', qrType: 'STATIC' });
const cancelReasons = new Set(['USER_CANCEL', 'SAFETY', 'DRIVER_CANCEL', 'PLATFORM_FAULT', 'NO_SHOW']);
const disputeReasons = new Set(['AMOUNT_MISMATCH', 'PAYMENT_NOT_FOUND', 'DUPLICATE', 'LATE', 'OTHER']);

export function openRideDirectPixLab({ mode, path = ':memory:' } = {}) {
  check(mode === 'simulation_only', 'Somente HML; modo de produção não implementado');
  const db = new DatabaseSync(path);
  db.exec(
    'PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;' +
    'CREATE TABLE IF NOT EXISTS ride_direct_pix (' +
    'ride_id TEXT PRIMARY KEY, request_id TEXT NOT NULL UNIQUE, passenger_id TEXT NOT NULL,' +
    'fare_cents INTEGER NOT NULL CHECK(fare_cents BETWEEN 1 AND 1000000), fare_version TEXT NOT NULL,' +
    'driver_id TEXT, pix_key TEXT, pix_key_version TEXT, pix_key_owner_id TEXT, txid TEXT UNIQUE, br_code TEXT,' +
    'ride_status TEXT NOT NULL, payment_status TEXT NOT NULL, version INTEGER NOT NULL CHECK(version >= 0),' +
    'created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, data TEXT NOT NULL);' +
    'CREATE TABLE IF NOT EXISTS ride_direct_pix_events (' +
    'event_id TEXT PRIMARY KEY, ride_id TEXT NOT NULL REFERENCES ride_direct_pix(ride_id), fingerprint TEXT NOT NULL, data TEXT NOT NULL);' +
    'CREATE INDEX IF NOT EXISTS ride_direct_pix_review_idx ON ride_direct_pix(payment_status, updated_at);' +
    'CREATE INDEX IF NOT EXISTS ride_direct_pix_events_ride_idx ON ride_direct_pix_events(ride_id, event_id);' +
    'CREATE TRIGGER IF NOT EXISTS ride_direct_pix_snapshot_immutable BEFORE UPDATE ON ride_direct_pix ' +
    'WHEN OLD.ride_id IS NOT NEW.ride_id OR OLD.request_id IS NOT NEW.request_id OR OLD.passenger_id IS NOT NEW.passenger_id ' +
    'OR OLD.fare_cents IS NOT NEW.fare_cents OR OLD.fare_version IS NOT NEW.fare_version ' +
    'OR (OLD.driver_id IS NOT NULL AND NEW.driver_id IS NOT OLD.driver_id) ' +
    'OR (OLD.pix_key IS NOT NULL AND NEW.pix_key IS NOT OLD.pix_key) ' +
    'OR (OLD.pix_key_version IS NOT NULL AND NEW.pix_key_version IS NOT OLD.pix_key_version) ' +
    'OR (OLD.pix_key_owner_id IS NOT NULL AND NEW.pix_key_owner_id IS NOT OLD.pix_key_owner_id) ' +
    'OR (OLD.txid IS NOT NULL AND NEW.txid IS NOT OLD.txid) OR (OLD.br_code IS NOT NULL AND NEW.br_code IS NOT OLD.br_code) ' +
    "BEGIN SELECT RAISE(ABORT, 'ride payment snapshot immutable'); END;" +
    "CREATE TRIGGER IF NOT EXISTS ride_direct_pix_events_no_update BEFORE UPDATE ON ride_direct_pix_events BEGIN SELECT RAISE(ABORT, 'append only'); END;" +
    "CREATE TRIGGER IF NOT EXISTS ride_direct_pix_events_no_delete BEFORE DELETE ON ride_direct_pix_events BEGIN SELECT RAISE(ABORT, 'append only'); END;"
  );

  const get = rideId => {
    const row = db.prepare('SELECT data FROM ride_direct_pix WHERE ride_id=?').get(rideId);
    return row ? JSON.parse(row.data) : null;
  };
  const transaction = fn => {
    db.exec('BEGIN IMMEDIATE');
    try { const value = fn(); db.exec('COMMIT'); return value; }
    catch (error) { db.exec('ROLLBACK'); throw error; }
  };
  const system = ctx => check(ctx?.mode === mode && ctx.role === 'system' && ctx.actorId === 'hml-system' && validTime(ctx.now), 'Contexto HML de sistema inválido');
  const authorize = (ctx, ride, { allowUnassignedDriver = false } = {}) => {
    check(ctx?.mode === mode && validTime(ctx.now), 'Contexto HML inválido');
    if (ctx.role === 'passenger') check(ctx.actorId === ride.passengerId, 'Passageiro não autorizado');
    else if (ctx.role === 'driver') {
      if (allowUnassignedDriver && ride.driverId === null) check(isId(ctx.actorId), 'Motorista HML inválido');
      else check(ctx.actorId === ride.driverId, 'Motorista não autorizado');
    } else if (ctx.role === 'reviewer') check(ctx.actorId === 'hml-reviewer', 'Revisor não autorizado');
    else if (ctx.role === 'system') check(ctx.actorId === 'hml-system', 'Sistema não autorizado');
    else throw new Error('Papel não autorizado');
  };
  const view = ride => ({
    mode,
    rideId: ride.rideId,
    requestId: ride.requestId,
    passengerId: ride.passengerId,
    driverId: ride.driverId,
    fareCents: ride.fareCents,
    fareVersion: ride.fareVersion,
    rideStatus: ride.rideStatus,
    paymentStatus: ride.paymentStatus,
    txid: ride.txid,
    passengerReadyAt: ride.passengerReadyAt,
    paymentCreatedAt: ride.paymentCreatedAt,
    paymentReportedAt: ride.paymentReportedAt,
    paymentClaimLate: ride.paymentClaimLate,
    driverDeclaredAt: ride.driverDeclaredAt,
    driverDeclaredAmountCents: ride.driverDeclaredAmountCents,
    disputeReason: ride.disputeReason,
    reviewReason: ride.reviewReason,
    cancel: ride.cancel,
    refund: ride.refund ? structuredClone(ride.refund) : null,
    cancellationProposal: ride.cancellationProposal ? structuredClone(ride.cancellationProposal) : null,
    partialRefundClaim: ride.partialRefundClaim ? structuredClone(ride.partialRefundClaim) : null,
    bankVerified: false,
    custody: false,
    commissionCents: 0,
    version: ride.version,
    createdAt: ride.createdAt,
    updatedAt: ride.updatedAt,
    canStart: ride.rideStatus === 'DRIVER_ACCEPTED' && ride.paymentStatus === 'DRIVER_DECLARED_RECEIVED' && ride.passengerReadyAt !== null
  });
  const store = ride => db.prepare(
    'UPDATE ride_direct_pix SET driver_id=?, pix_key=?, pix_key_version=?, pix_key_owner_id=?, txid=?, br_code=?,' +
    'ride_status=?, payment_status=?, version=?, updated_at=?, data=? WHERE ride_id=?'
  ).run(
    ride.driverId, ride.keySnapshot?.key ?? null, ride.keySnapshot?.version ?? null,
    ride.keySnapshot?.ownerId ?? null, ride.txid, ride.brCode, ride.rideStatus,
    ride.paymentStatus, ride.version, ride.updatedAt, JSON.stringify(ride), ride.rideId
  );
  const execute = (rideId, event, ctx, transition, options = {}) => transaction(() => {
    const current = get(rideId);
    check(current, 'Corrida não encontrada');
    authorize(ctx, current, options);
    check(isId(event?.eventId), 'Identificador de evento inválido');
    const input = { rideId, actorId: ctx.actorId, role: ctx.role, event };
    const fingerprint = hash(input);
    const prior = db.prepare('SELECT fingerprint,data FROM ride_direct_pix_events WHERE event_id=?').get(event.eventId);
    if (prior) {
      check(prior.fingerprint === fingerprint, 'Conflito de idempotência');
      return JSON.parse(prior.data).result;
    }
    check(ctx.now >= current.updatedAt, 'Evento anterior ao estado atual');
    const next = structuredClone(current);
    const details = transition(next);
    next.version = current.version + 1;
    next.updatedAt = ctx.now;
    const result = view(next);
    const audit = {
      eventId: event.eventId, rideId, type: event.type, actorId: ctx.actorId,
      actorRole: ctx.role, at: ctx.now, version: next.version,
      rideStatus: next.rideStatus, paymentStatus: next.paymentStatus, details: details ?? null, result
    };
    db.prepare('INSERT INTO ride_direct_pix_events VALUES (?,?,?,?)')
      .run(event.eventId, rideId, fingerprint, JSON.stringify(audit));
    store(next);
    return result;
  });

  return Object.freeze({
    close() { db.close(); },

    createRide(input, ctx) {
      system(ctx);
      check(input && isId(input.rideId) && isId(input.requestId) && isId(input.passengerId) &&
        isId(input.fareVersion) && isInt(input.fareCents) && input.fareCents > 0 && input.fareCents <= 1000000,
        'Snapshot de tarifa/corrida HML inválido');
      const creationFingerprint = hash({
        rideId: input.rideId, requestId: input.requestId, passengerId: input.passengerId,
        fareCents: input.fareCents, fareVersion: input.fareVersion
      });
      return transaction(() => {
        const old = db.prepare('SELECT data FROM ride_direct_pix WHERE ride_id=? OR request_id=?').get(input.rideId, input.requestId);
        if (old) {
          const prior = JSON.parse(old.data);
          check(prior.creationFingerprint === creationFingerprint, 'Conflito de criação da corrida');
          return view(prior);
        }
        const ride = {
          mode, rideId: input.rideId, requestId: input.requestId, passengerId: input.passengerId,
          fareCents: input.fareCents, fareVersion: input.fareVersion,
          driverId: null, keySnapshot: null, txid: null, brCode: null,
          rideStatus: 'REQUESTED', paymentStatus: 'NOT_CREATED',
          acceptedAt: null, passengerReadyAt: null, paymentCreatedAt: null,
          paymentReportedAt: null, paymentClaimLate: false,
          driverDeclaredAt: null, driverDeclaredAmountCents: null,
          disputeReason: null, reviewReason: null, cancel: null, refund: null,
          bankVerified: false, custody: false, commissionCents: 0,
          version: 0, createdAt: ctx.now, updatedAt: ctx.now, creationFingerprint
        };
        db.prepare(
          'INSERT INTO ride_direct_pix ' +
          '(ride_id,request_id,passenger_id,fare_cents,fare_version,driver_id,pix_key,pix_key_version,pix_key_owner_id,txid,br_code,ride_status,payment_status,version,created_at,updated_at,data) ' +
          'VALUES (?,?,?,?,?,NULL,NULL,NULL,NULL,NULL,NULL,?,?,?,?,?,?)'
        ).run(input.rideId, input.requestId, input.passengerId, input.fareCents, input.fareVersion,
          ride.rideStatus, ride.paymentStatus, ride.version, ride.createdAt, ride.updatedAt, JSON.stringify(ride));
        return view(ride);
      });
    },

    acceptDriver(rideId, eventId, keySnapshot, ctx) {
      return execute(rideId, { eventId, type: 'DRIVER_ACCEPTED', keySnapshot }, ctx, ride => {
        check(ctx.role === 'driver', 'Somente o motorista aceito pode executar este evento');
        check(ctx.actorId !== ride.passengerId, 'Passageiro não pode aceitar a própria corrida');
        if (ride.rideStatus === 'DRIVER_ACCEPTED' && ride.driverId === ctx.actorId) {
          check(hash(ride.keySnapshot) === hash(keySnapshot), 'Snapshot da chave não pode ser alterado');
          return { repeatedAcceptance: true };
        }
        check(ride.rideStatus === 'REQUESTED' && ride.paymentStatus === 'NOT_CREATED', 'Corrida não aceita novo motorista');
        check(keySnapshot && keySnapshot.ownerId === ctx.actorId && keySnapshot.verified === true &&
          isId(keySnapshot.version) && typeof keySnapshot.key === 'string' &&
          /^[a-z0-9._-]{1,35}@example\.invalid$/.test(keySnapshot.key),
          'Titularidade/chave HML não validada; somente chave .invalid');
        check(typeof keySnapshot.holderName === 'string' && /^[A-Z0-9 .-]{1,25}$/.test(keySnapshot.holderName) &&
          typeof keySnapshot.city === 'string' && /^[A-Z0-9 .-]{1,15}$/.test(keySnapshot.city),
          'Identificação HML do recebedor inválida');
        ride.driverId = ctx.actorId;
        ride.keySnapshot = structuredClone(keySnapshot);
        ride.acceptedAt = ctx.now;
        ride.rideStatus = 'DRIVER_ACCEPTED';
        return { acceptedAt: ctx.now, destinationVersion: keySnapshot.version };
      }, { allowUnassignedDriver: true });
    },

    passengerReady(rideId, eventId, ctx) {
      return execute(rideId, { eventId, type: 'PASSENGER_READY' }, ctx, ride => {
        check(ctx.role === 'passenger', 'Somente o passageiro pode confirmar disponibilidade');
        if (ride.paymentStatus !== 'NOT_CREATED') {
          check(ride.passengerReadyAt !== null, 'Não é possível gerar outro Pix nesta corrida');
          return { existingPixPreserved: true };
        }
        check(ride.rideStatus === 'DRIVER_ACCEPTED' && ride.driverId !== null, 'O Pix só aparece após o aceite do motorista');
        check(ride.keySnapshot?.verified === true && ride.keySnapshot.ownerId === ride.driverId, 'Destinatário não validado');
        const txid = 'APOIS' + hash(ride.rideId).slice(0, 20).toUpperCase();
        const brCode = syntheticRideBrCode({
          key: ride.keySnapshot.key, txid, amountCents: ride.fareCents,
          holderName: ride.keySnapshot.holderName, city: ride.keySnapshot.city
        });
        assertSyntheticRidePixSnapshot(brCode, { ...ride.keySnapshot, txid, amountCents: ride.fareCents });
        ride.txid = txid;
        ride.brCode = brCode;
        ride.passengerReadyAt = ctx.now;
        ride.paymentCreatedAt = ctx.now;
        ride.paymentStatus = 'PIX_PRESENTED';
        return { pixCreated: true, txid };
      });
    },

    reportPayment(rideId, eventId, ctx) {
      return execute(rideId, { eventId, type: 'PAYMENT_REPORTED' }, ctx, ride => {
        check(ctx.role === 'passenger', 'Somente o passageiro pode informar que pagou');
        check(ride.txid && ride.brCode, 'Pix ainda não foi apresentado');
        if (ride.rideStatus === 'CANCELLED' && ['REVIEW_REQUIRED','REFUND_DECLARED','REFUND_ACKNOWLEDGED'].includes(ride.paymentStatus)) {
          const priorPaymentStatus = ride.paymentStatus;
          ride.paymentClaimLate = true;
          ride.paymentReportedAt ??= ctx.now;
          ride.paymentStatus = 'REVIEW_REQUIRED';
          if (ride.refund || ride.partialRefundClaim || ride.driverDeclaredAt !== null)
            ride.reviewReason = 'LATE_PAYMENT_AFTER_PRIOR_DECLARATION';
          return { lateClaim: true, priorPaymentStatus, staticQrMayStillBePayable: true, bankVerified: false };
        }
        check(ride.rideStatus === 'DRIVER_ACCEPTED' && ride.paymentStatus === 'PIX_PRESENTED', 'Pagamento não pode ser reportado neste estado');
        ride.paymentReportedAt = ctx.now;
        ride.paymentStatus = 'PAYMENT_REPORTED';
        return { lateClaim: false };
      });
    },

    driverConfirmPayment(rideId, eventId, amountCents, ctx) {
      return execute(rideId, { eventId, type: 'DRIVER_DECLARED_RECEIVED', amountCents }, ctx, ride => {
        check(ctx.role === 'driver', 'Somente o motorista pode declarar recebimento');
        check(ride.txid && ride.brCode && isInt(amountCents) && amountCents > 0 && amountCents <= 1000000,
          'Declaração de recebimento inválida');
        if (ride.rideStatus === 'CANCELLED' && ride.paymentStatus === 'REVIEW_REQUIRED' && ride.paymentClaimLate) {
          const priorReceiptPreserved = ride.driverDeclaredAt !== null;
          ride.driverDeclaredAt ??= ctx.now;
          ride.driverDeclaredAmountCents ??= amountCents;
          ride.reviewReason = priorReceiptPreserved ? 'ADDITIONAL_RECEIPT_REQUIRES_RECONCILIATION' : 'LATE_PAYMENT_AFTER_CANCELLATION';
          return { lateReceiptClaim: true, claimedAmountCents: amountCents, priorReceiptPreserved, bankVerified: false };
        }
        check(ride.rideStatus === 'DRIVER_ACCEPTED' && ride.paymentStatus === 'PAYMENT_REPORTED',
          'O passageiro precisa informar o pagamento antes da confirmação do motorista');
        ride.driverDeclaredAt = ctx.now;
        ride.driverDeclaredAmountCents = amountCents;
        if (amountCents === ride.fareCents) {
          ride.paymentStatus = 'DRIVER_DECLARED_RECEIVED';
          return { bankVerified: false, exactAmountDeclared: true };
        }
        ride.paymentStatus = 'REVIEW_REQUIRED';
        ride.reviewReason = amountCents < ride.fareCents ? 'PARTIAL_OR_SHORT_PAYMENT' : 'DUPLICATE_OR_EXCESS_PAYMENT';
        return { bankVerified: false, exactAmountDeclared: false };
      });
    },

    dispute(rideId, eventId, reason, ctx) {
      check(disputeReasons.has(reason), 'Motivo de contestação inválido');
      return execute(rideId, { eventId, type: 'DISPUTE', reason }, ctx, ride => {
        check(ctx.role === 'passenger' || ctx.role === 'driver', 'Somente passageiro ou motorista podem contestar');
        check(['PIX_PRESENTED', 'PAYMENT_REPORTED', 'DRIVER_DECLARED_RECEIVED', 'REVIEW_REQUIRED'].includes(ride.paymentStatus) ||
          (ride.rideStatus === 'CANCELLED' && ['REFUND_DECLARED','REFUND_ACKNOWLEDGED'].includes(ride.paymentStatus)),
          'Não existe pagamento para contestar');
        if (ride.rideStatus === 'CANCELLED') ride.paymentStatus = 'REVIEW_REQUIRED';
        else ride.paymentStatus = 'DISPUTED';
        ride.disputeReason = reason;
        ride.reviewReason = 'BILATERAL_DISPUTE';
        return { reason, bankVerified: false };
      });
    },

    cancel(rideId, eventId, reason, ctx) {
      check(cancelReasons.has(reason), 'Motivo de cancelamento inválido');
      return execute(rideId, { eventId, type: 'CANCEL', reason }, ctx, ride => {
        check(['passenger', 'driver', 'system'].includes(ctx.role), 'Cancelamento não autorizado');
        check(['REQUESTED', 'DRIVER_ACCEPTED', 'IN_PROGRESS'].includes(ride.rideStatus), 'Corrida não pode ser cancelada neste estado');
        const priorRideStatus = ride.rideStatus;
        ride.rideStatus = 'CANCELLED';
        ride.cancel = { reason, actorRole: ctx.role, at: ctx.now, priorRideStatus };
        if (ride.paymentStatus !== 'NOT_CREATED' && ride.paymentStatus !== 'REFUND_ACKNOWLEDGED') {
          ride.paymentStatus = 'REVIEW_REQUIRED';
          ride.reviewReason = ride.txid ? 'STATIC_QR_MAY_REMAIN_PAYABLE' : 'PAYMENT_STATE_UNCERTAIN';
        }
        return { reason, priorRideStatus, staticQrMayStillBePayable: Boolean(ride.txid), noAutomaticRefund: true };
      });
    },

    startRide(rideId, eventId, ctx) {
      return execute(rideId, { eventId, type: 'START_WITH_PIN' }, ctx, ride => {
        system(ctx);
        check(ride.rideStatus === 'DRIVER_ACCEPTED' && ride.paymentStatus === 'DRIVER_DECLARED_RECEIVED' &&
          ride.passengerReadyAt !== null && ctx.pinVerified === true,
          'Início bloqueado: pagamento declarado pelo motorista e PIN válido são necessários');
        ride.rideStatus = 'IN_PROGRESS';
        return { pinVerifiedByServer: true, bankVerified: false };
      });
    },

    completeRide(rideId, eventId, ctx) {
      return execute(rideId, { eventId, type: 'COMPLETE' }, ctx, ride => {
        system(ctx);
        check(ride.rideStatus === 'IN_PROGRESS', 'Corrida não está em andamento');
        ride.rideStatus = 'COMPLETED';
        return { completedAt: ctx.now };
      });
    },

    reportRefund(rideId, eventId, amountCents, ctx) {
      return execute(rideId, { eventId, type: 'REFUND_DECLARED', amountCents }, ctx, ride => {
        check(ctx.role === 'driver', 'Somente o motorista pode declarar devolução');
        check(ride.rideStatus === 'CANCELLED' && ride.paymentStatus === 'REVIEW_REQUIRED' &&
          isInt(amountCents) && amountCents > 0 && amountCents <= 1000000 &&
          ride.driverDeclaredAmountCents === amountCents && amountCents === ride.fareCents &&
          !ride.partialRefundClaim && !ride.refund && !ride.paymentClaimLate && !ride.disputeReason,
          'Devolução declarada indisponível ou valor divergente');
        ride.refund = { amountCents, declaredAt: ctx.now, acknowledgedAt: null, bankVerified: false };
        ride.paymentStatus = 'REFUND_DECLARED';
        return { bankVerified: false, transferExecuted: false };
      });
    },

    acknowledgeRefund(rideId, eventId, amountCents, ctx) {
      return execute(rideId, { eventId, type: 'REFUND_ACKNOWLEDGED', amountCents }, ctx, ride => {
        check(ctx.role === 'passenger', 'Somente o passageiro pode reconhecer devolução');
        check(ride.rideStatus === 'CANCELLED' && ride.paymentStatus === 'REFUND_DECLARED' &&
          ride.refund?.amountCents === amountCents, 'Devolução não pode ser reconhecida');
        ride.refund.acknowledgedAt = ctx.now;
        ride.paymentStatus = 'REFUND_ACKNOWLEDGED';
        return { bankVerified: false, transferExecuted: false };
      });
    },

    read(rideId, ctx) {
      const ride = get(rideId);
      check(ride, 'Corrida não encontrada');
      authorize(ctx, ride);
      return view(ride);
    },

    payment(rideId, ctx) {
      const ride = get(rideId);
      check(ride, 'Corrida não encontrada');
      authorize(ctx, ride);
      check(ctx.role === 'passenger' && ride.rideStatus === 'DRIVER_ACCEPTED' &&
        ride.paymentStatus === 'PIX_PRESENTED' && ride.brCode,
        'Pix indisponível; não emitir segunda cobrança');
      assertSyntheticRidePixSnapshot(ride.brCode, { ...ride.keySnapshot, txid: ride.txid, amountCents: ride.fareCents });
      return {
        environment: 'HML_NON_PAYABLE',
        amountCents: ride.fareCents,
        txid: ride.txid,
        qrType: policy.qrType,
        payeeId: ride.driverId,
        payeeDisplayName: ride.keySnapshot.holderName,
        keyVersion: ride.keySnapshot.version,
        brCode: ride.brCode,
        payable: false,
        bankVerified: false,
        custody: false,
        commissionCents: 0
      };
    },

    history(rideId, ctx) {
      const ride = get(rideId);
      check(ride, 'Corrida não encontrada');
      authorize(ctx, ride);
      return db.prepare('SELECT data FROM ride_direct_pix_events WHERE ride_id=? ORDER BY rowid')
        .all(rideId).map(row => JSON.parse(row.data));
    },

    previewCancellation(rideId, input, ctx) {
      check(ctx?.mode === mode && ctx.role === 'reviewer' && ctx.actorId === 'hml-reviewer', 'Revisor HML não autorizado');
      return transaction(() => {
        const ride = get(rideId);
        check(ride, 'Corrida não encontrada');
        return previewRideCancellationSettlement(ride, input, ctx);
      });
    },

    recordCancellationProposal(rideId, eventId, input, ctx) {
      return execute(rideId, { eventId, type: 'CANCELLATION_PROPOSAL_RECORDED', input }, ctx, ride => {
        check(ctx.role === 'reviewer', 'Somente revisor HML');
        check(!ride.cancellationProposal, 'Proposta já registrada; revisão manual necessária');
        const proposal = previewRideCancellationSettlement(ride, input, ctx);
        check(proposal.status === 'HML_PROPOSAL_ONLY', 'Conciliação incerta; revisão manual necessária');
        ride.cancellationProposal = {
          ...proposal, proposalId: eventId, recordedVersion: ride.version + 1,
          recordedAt: ctx.now, evidenceId: input.evidence?.evidenceId ?? null,
          driverAcceptedAt: null, passengerAcceptedAt: null
        };
        return { proposal: structuredClone(ride.cancellationProposal), authorization: false };
      });
    },

    acknowledgeCancellationProposal(rideId, eventId, proposalId, expectedVersion, ctx) {
      return execute(rideId, { eventId, type: 'CANCELLATION_PROPOSAL_ACKNOWLEDGED', proposalId, expectedVersion }, ctx, ride => {
        check(ctx.role === 'driver' || ctx.role === 'passenger', 'Somente partes vinculadas');
        const proposal = ride.cancellationProposal;
        check(proposal && proposal.proposalId === proposalId && expectedVersion === ride.version &&
          ride.rideStatus === 'CANCELLED' && ride.paymentStatus === 'REVIEW_REQUIRED' &&
          !ride.refund && !ride.disputeReason && !ride.paymentClaimLate &&
          ride.reviewReason === 'STATIC_QR_MAY_REMAIN_PAYABLE', 'Proposta indisponível ou desatualizada');
        const acknowledgments = Number(proposal.driverAcceptedAt !== null) + Number(proposal.passengerAcceptedAt !== null);
        check(ride.version === proposal.recordedVersion + acknowledgments, 'Proposta invalidada por evento posterior');
        const field = ctx.role === 'driver' ? 'driverAcceptedAt' : 'passengerAcceptedAt';
        check(proposal[field] === null, 'Parte já reconheceu a proposta');
        proposal[field] = ctx.now;
        return { proposalId, bothAcknowledged: proposal.driverAcceptedAt !== null && proposal.passengerAcceptedAt !== null,
          authorization: false, transferExecuted: false, bankVerified: false };
      });
    },

    declarePartialRefund(rideId, eventId, proposalId, expectedVersion, amountCents, refundRef, ctx) {
      return execute(rideId, { eventId, type: 'PARTIAL_REFUND_DECLARED', proposalId, expectedVersion, amountCents, refundRef }, ctx, ride => {
        check(ctx.role === 'driver', 'Somente motorista vinculado');
        const proposal = ride.cancellationProposal;
        check(proposal && proposal.proposalId === proposalId && expectedVersion === ride.version &&
          ride.version === proposal.recordedVersion + 2 && isInt(proposal.driverAcceptedAt) &&
          isInt(proposal.passengerAcceptedAt) && ride.rideStatus === 'CANCELLED' &&
          ride.paymentStatus === 'REVIEW_REQUIRED' && !ride.refund && !ride.partialRefundClaim &&
          !ride.disputeReason && !ride.paymentClaimLate && ride.reviewReason === 'STATIC_QR_MAY_REMAIN_PAYABLE',
          'Proposta ou devolução parcial indisponível');
        check(isInt(amountCents) && amountCents > 0 && amountCents < ride.fareCents &&
          amountCents === proposal.proposedRefundCents &&
          proposal.declaredReceivedCents === ride.driverDeclaredAmountCents &&
          isId(refundRef), 'Valor ou referência HML de devolução inválido');
        ride.partialRefundClaim = {
          mode, proposalId, refundRef, txid: ride.txid, amountCents,
          declaredVersion: ride.version + 1, declaredAt: ctx.now, acknowledgedAt: null,
          bankVerified: false, authorization: false, transferExecuted: false
        };
        return { partialRefundClaim: structuredClone(ride.partialRefundClaim), requiresReview: true };
      });
    },

    acknowledgePartialRefund(rideId, eventId, refundRef, expectedVersion, amountCents, ctx) {
      return execute(rideId, { eventId, type: 'PARTIAL_REFUND_ACKNOWLEDGED', refundRef, expectedVersion, amountCents }, ctx, ride => {
        check(ctx.role === 'passenger', 'Somente passageiro vinculado');
        const claim = ride.partialRefundClaim;
        check(claim && claim.refundRef === refundRef && expectedVersion === ride.version &&
          ride.version === claim.declaredVersion && claim.acknowledgedAt === null &&
          amountCents === claim.amountCents && ride.rideStatus === 'CANCELLED' &&
          ride.paymentStatus === 'REVIEW_REQUIRED' && !ride.refund && !ride.disputeReason &&
          !ride.paymentClaimLate && ride.reviewReason === 'STATIC_QR_MAY_REMAIN_PAYABLE',
          'Declaração parcial desatualizada ou divergente');
        claim.acknowledgedAt = ctx.now;
        return { partialRefundClaim: structuredClone(claim), requiresReview: true };
      });
    },

    exceptionReview(rideId, expectedVersion, ctx) {
      check(ctx?.mode === mode && ctx.role === 'reviewer' && ctx.actorId === 'hml-reviewer', 'Revisor HML não autorizado');
      return transaction(() => {
        const ride = get(rideId);
        check(ride, 'Corrida não encontrada');
        const events = db.prepare('SELECT data FROM ride_direct_pix_events WHERE ride_id=? ORDER BY rowid')
          .all(rideId).map(row => JSON.parse(row.data));
        return buildRideExceptionReview(ride, events, expectedVersion, ctx);
      });
    },

    reviewQueue(ctx) {
      check(ctx?.mode === mode && ctx.role === 'reviewer' && ctx.actorId === 'hml-reviewer' && validTime(ctx.now),
        'Revisor HML não autorizado');
      return db.prepare("SELECT data FROM ride_direct_pix WHERE payment_status IN ('DISPUTED','REVIEW_REQUIRED','REFUND_DECLARED') ORDER BY updated_at,ride_id")
        .all().map(row => view(JSON.parse(row.data)));
    }
  });
}
