import {pgTestPort} from './pg-test-port.mjs';
// PostgreSQL descartável HML do ciclo de pagamento direto da corrida.
// Não é endpoint, não acessa bancos externos e não possui caminho de produção.
import { Pool } from 'pg';
import { createHash } from 'node:crypto';
import { syntheticRideBrCode } from './ride-direct-pix.mjs';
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
const policy = Object.freeze({ version: 'hml-direct-pix-v1', qrType: 'STATIC' });
const cancelReasons = new Set(['USER_CANCEL', 'SAFETY', 'DRIVER_CANCEL', 'PLATFORM_FAULT', 'NO_SHOW']);
const disputeReasons = new Set(['AMOUNT_MISMATCH', 'PAYMENT_NOT_FOUND', 'DUPLICATE', 'LATE', 'OTHER']);
const table = 'apois_pay_hml.ride_direct_pix';
const events = 'apois_pay_hml.ride_direct_pix_events';

export function openPgRideDirectPixLab({ mode, password } = {}) {
  check(mode === 'simulation_only' && process.env.APOIS_PAY_PG_TEST === '1' &&
    typeof password === 'string' && password.length > 0,
    'Somente PostgreSQL descartável HML');
  const pool = new Pool({
    host: '127.0.0.1', port:pgTestPort(), database: 'apois_pay_hml',
    user: 'apois_pay_app', password, max: 6
  });
  const transaction = async fn => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SET LOCAL ROLE apois_pay_runtime');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
  };
  const get = async (client, rideId, lock = false) => {
    const result = await client.query('SELECT data FROM ' + table + ' WHERE ride_id=$1' + (lock ? ' FOR UPDATE' : ''), [rideId]);
    check(result.rowCount === 1, 'Corrida não encontrada');
    return result.rows[0].data;
  };
  const system = ctx => check(ctx?.mode === mode && ctx.role === 'system' &&
    ctx.actorId === 'hml-system' && isInt(ctx.now), 'Contexto HML de sistema inválido');
  const authorize = (ctx, ride, { allowUnassignedDriver = false } = {}) => {
    check(ctx?.mode === mode && isInt(ctx.now), 'Contexto HML inválido');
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
    canStart: ride.rideStatus === 'DRIVER_ACCEPTED' &&
      ride.paymentStatus === 'DRIVER_DECLARED_RECEIVED' && ride.passengerReadyAt !== null
  });
  const store = async (client, ride) => {
    const result = await client.query(
      'UPDATE ' + table + ' SET driver_id=$2,pix_key=$3,pix_key_version=$4,pix_key_owner_id=$5,' +
      'txid=$6,br_code=$7,ride_status=$8,payment_status=$9,version=$10,updated_at=$11,data=$12::jsonb WHERE ride_id=$1',
      [ride.rideId, ride.driverId, ride.keySnapshot?.key ?? null, ride.keySnapshot?.version ?? null,
        ride.keySnapshot?.ownerId ?? null, ride.txid, ride.brCode, ride.rideStatus,
        ride.paymentStatus, ride.version, ride.updatedAt, JSON.stringify(ride)]
    );
    check(result.rowCount === 1, 'Atualização concorrente não persistida');
  };
  const execute = (rideId, event, ctx, transition, options = {}) => transaction(async client => {
    const current = await get(client, rideId, true);
    authorize(ctx, current, options);
    check(isId(event?.eventId), 'Identificador de evento inválido');
    const fingerprint = hash({ rideId, actorId: ctx.actorId, role: ctx.role, event });
    const prior = await client.query('SELECT fingerprint,data FROM ' + events + ' WHERE event_id=$1', [event.eventId]);
    if (prior.rowCount) {
      check(prior.rows[0].fingerprint === fingerprint, 'Conflito de idempotência');
      return prior.rows[0].data.result;
    }
    check(ctx.now >= current.updatedAt, 'Evento anterior ao estado atual');
    const next = structuredClone(current);
    const details = transition(next);
    next.version = current.version + 1;
    next.updatedAt = ctx.now;
    next.lastEventId = event.eventId;
    const result = view(next);
    const audit = {
      eventId: event.eventId, rideId, type: event.type, actorId: ctx.actorId,
      actorRole: ctx.role, at: ctx.now, version: next.version,
      rideStatus: next.rideStatus, paymentStatus: next.paymentStatus,
      details: details ?? null, result
    };
    await client.query('INSERT INTO ' + events + '(event_id,ride_id,fingerprint,data,created_at) VALUES($1,$2,$3,$4::jsonb,$5)',
      [event.eventId, rideId, fingerprint, JSON.stringify(audit), ctx.now]);
    await store(client, next);
    return result;
  });

  return Object.freeze({
    close: () => pool.end(),

    createRide(input, ctx) {
      system(ctx);
      check(input && isId(input.rideId) && isId(input.requestId) && isId(input.passengerId) &&
        isId(input.fareVersion) && isInt(input.fareCents) && input.fareCents > 0 && input.fareCents <= 1000000,
        'Snapshot de tarifa/corrida HML inválido');
      const creationFingerprint = hash({
        rideId: input.rideId, requestId: input.requestId, passengerId: input.passengerId,
        fareCents: input.fareCents, fareVersion: input.fareVersion
      });
      return transaction(async client => {
        const existing = await client.query(
          'SELECT data FROM ' + table + ' WHERE ride_id=$1 OR request_id=$2 FOR UPDATE',
          [input.rideId, input.requestId]
        );
        if (existing.rowCount) {
          check(existing.rowCount === 1 && existing.rows[0].data.creationFingerprint === creationFingerprint,
            'Conflito de criação da corrida');
          return view(existing.rows[0].data);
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
        await client.query(
          'INSERT INTO ' + table + '(ride_id,request_id,passenger_id,fare_cents,fare_version,driver_id,pix_key,' +
          'pix_key_version,pix_key_owner_id,txid,br_code,ride_status,payment_status,version,created_at,updated_at,data) ' +
          'VALUES($1,$2,$3,$4,$5,NULL,NULL,NULL,NULL,NULL,NULL,$6,$7,0,$8,$8,$9::jsonb) ON CONFLICT DO NOTHING',
          [input.rideId, input.requestId, input.passengerId, input.fareCents, input.fareVersion,
            ride.rideStatus, ride.paymentStatus, ctx.now, JSON.stringify(ride)]
        );
        const persisted = await client.query('SELECT data FROM ' + table + ' WHERE ride_id=$1 OR request_id=$2 FOR UPDATE',
          [input.rideId, input.requestId]);
        check(persisted.rowCount === 1 && persisted.rows[0].data.creationFingerprint === creationFingerprint,
          'Conflito concorrente de criação da corrida');
        return view(persisted.rows[0].data);
      });
    },

    acceptDriver(rideId, eventId, keySnapshot, ctx) {
      return execute(rideId, { eventId, type: 'DRIVER_ACCEPTED', keySnapshot }, ctx, ride => {
        check(ctx.role === 'driver', 'Somente motorista pode aceitar');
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
        check(ctx.role === 'passenger', 'Somente passageiro pode confirmar disponibilidade');
        if (ride.paymentStatus !== 'NOT_CREATED') {
          check(ride.passengerReadyAt !== null, 'Não gerar outro Pix nesta corrida');
          return { existingPixPreserved: true };
        }
        check(ride.rideStatus === 'DRIVER_ACCEPTED' && ride.driverId !== null, 'Pix exige motorista aceito');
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
        check(ctx.role === 'passenger', 'Somente passageiro pode informar pagamento');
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
        check(ride.rideStatus === 'DRIVER_ACCEPTED' && ride.paymentStatus === 'PIX_PRESENTED',
          'Pagamento não pode ser informado neste estado');
        ride.paymentReportedAt = ctx.now;
        ride.paymentStatus = 'PAYMENT_REPORTED';
        return { lateClaim: false };
      });
    },

    driverConfirmPayment(rideId, eventId, amountCents, ctx) {
      return execute(rideId, { eventId, type: 'DRIVER_DECLARED_RECEIVED', amountCents }, ctx, ride => {
        check(ctx.role === 'driver', 'Somente motorista pode declarar recebimento');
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
          'Passageiro precisa informar pagamento antes da confirmação do motorista');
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
        ride.paymentStatus = ride.rideStatus === 'CANCELLED' ? 'REVIEW_REQUIRED' : 'DISPUTED';
        ride.disputeReason = reason;
        ride.reviewReason = 'BILATERAL_DISPUTE';
        return { reason, bankVerified: false };
      });
    },

    cancel(rideId, eventId, reason, ctx) {
      check(cancelReasons.has(reason), 'Motivo de cancelamento inválido');
      return execute(rideId, { eventId, type: 'CANCEL', reason }, ctx, ride => {
        check(['passenger', 'driver', 'system'].includes(ctx.role), 'Cancelamento não autorizado');
        check(['REQUESTED', 'DRIVER_ACCEPTED', 'IN_PROGRESS'].includes(ride.rideStatus), 'Corrida não pode ser cancelada');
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
          'Início exige recebimento declarado pelo motorista e PIN validado pelo servidor');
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
        check(ctx.role === 'driver', 'Somente motorista pode declarar devolução');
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
        check(ctx.role === 'passenger', 'Somente passageiro pode reconhecer devolução');
        check(ride.rideStatus === 'CANCELLED' && ride.paymentStatus === 'REFUND_DECLARED' &&
          ride.refund?.amountCents === amountCents, 'Devolução não pode ser reconhecida');
        ride.refund.acknowledgedAt = ctx.now;
        ride.paymentStatus = 'REFUND_ACKNOWLEDGED';
        return { bankVerified: false, transferExecuted: false };
      });
    },

    read(rideId, ctx) {
      return transaction(async client => {
        const ride = await get(client, rideId);
        authorize(ctx, ride);
        return view(ride);
      });
    },

    payment(rideId, ctx) {
      return transaction(async client => {
        const ride = await get(client, rideId);
        authorize(ctx, ride);
        check(ctx.role === 'passenger' && ride.rideStatus === 'DRIVER_ACCEPTED' &&
          ride.paymentStatus === 'PIX_PRESENTED' && ride.brCode,
          'Pix indisponível; não emitir segunda cobrança');
        assertSyntheticRidePixSnapshot(ride.brCode, { ...ride.keySnapshot, txid: ride.txid, amountCents: ride.fareCents });
        return {
          environment: 'HML_NON_PAYABLE', amountCents: ride.fareCents, txid: ride.txid,
          qrType: policy.qrType, payeeId: ride.driverId,
          payeeDisplayName: ride.keySnapshot.holderName, keyVersion: ride.keySnapshot.version,
          brCode: ride.brCode, payable: false, bankVerified: false, custody: false, commissionCents: 0
        };
      });
    },

    history(rideId, ctx) {
      return transaction(async client => {
        const ride = await get(client, rideId);
        authorize(ctx, ride);
        const result = await client.query('SELECT data FROM ' + events + ' WHERE ride_id=$1 ORDER BY seq', [rideId]);
        return result.rows.map(row => row.data);
      });
    },

    async previewCancellation(rideId, input, ctx) {
      check(ctx?.mode === mode && ctx.role === 'reviewer' && ctx.actorId === 'hml-reviewer', 'Revisor HML não autorizado');
      return transaction(async client => {
        const ride = await get(client, rideId, true);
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

    async exceptionReview(rideId, expectedVersion, ctx) {
      check(ctx?.mode === mode && ctx.role === 'reviewer' && ctx.actorId === 'hml-reviewer', 'Revisor HML não autorizado');
      return transaction(async client => {
        const ride = await get(client, rideId, true);
        const rows = await client.query('SELECT data FROM ' + events + ' WHERE ride_id=$1 ORDER BY seq', [rideId]);
        return buildRideExceptionReview(ride, rows.rows.map(row=>row.data), expectedVersion, ctx);
      });
    },

    reviewQueue(ctx) {
      check(ctx?.mode === mode && ctx.role === 'reviewer' && ctx.actorId === 'hml-reviewer' && isInt(ctx.now),
        'Revisor HML não autorizado');
      return transaction(async client => {
        const result = await client.query(
          "SELECT data FROM " + table + " WHERE payment_status IN ('DISPUTED','REVIEW_REQUIRED','REFUND_DECLARED') ORDER BY updated_at,ride_id"
        );
        return result.rows.map(row => view(row.data));
      });
    }
  });
}
