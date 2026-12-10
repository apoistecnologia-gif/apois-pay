// Isolated HML actor boundary. No HTTP listener, bank access or production identity.
// Session issuance/revocation is trusted-host only; never expose those methods to clients.
import { randomBytes, createHash } from 'node:crypto';
const check = (ok, msg) => { if (!ok) throw new Error(msg); };
const id = value => typeof value === 'string' && /^hml-[A-Za-z0-9_-]{1,80}$/.test(value);
const digest = token => createHash('sha256').update(token).digest('hex');
const mode = 'simulation_only';
const maxSessions = 1000;

export function createRidePixActorBoundary({ lab, environment, clock = Date.now, ttlMs = 300000 } = {}) {
  check(environment === mode && lab && typeof clock === 'function' &&
    Number.isSafeInteger(ttlMs) && ttlMs > 0 && ttlMs <= 300000, 'Invalid HML boundary configuration');
  const sessions = new Map();
  function now() {
    const t = clock();
    check(Number.isSafeInteger(t) && t >= 0 && t <= Number.MAX_SAFE_INTEGER - ttlMs, 'Invalid host clock');
    return t;
  }
  function tokenHash(token) {
    check(typeof token === 'string' && /^[a-f0-9]{64}$/.test(token), 'Unauthorized HML session');
    return digest(token);
  }
  function authenticate(token, role) {
    const t = now();
    const key = tokenHash(token);
    const session = sessions.get(key);
    check(session && t >= session.issuedAt && t < session.expiresAt, 'Unauthorized HML session');
    check(!role || session.role === role, 'Unauthorized HML role');
    return Object.freeze({ mode, role: session.role, actorId: session.actorId, now: t });
  }
  function validate(input, keys) {
    check(input && Object.getPrototypeOf(input) === Object.prototype &&
      Object.keys(input).length === keys.length && keys.every(k => Object.hasOwn(input,k)) &&
      id(input.rideId) && (!keys.includes('eventId') || id(input.eventId)), 'Invalid HML request');
  }
  const client = Object.freeze({
    async presentation(token, input) {
      const ctx = authenticate(token, 'passenger');
      validate(input, ['rideId']);
      // Underlying SQLite/PG adapter checks ownership and current payment state.
      const pix = await lab.payment(input.rideId, ctx);
      check(pix.environment === 'HML_NON_PAYABLE' && pix.payable === false &&
        pix.bankVerified === false && pix.custody === false && pix.commissionCents === 0,
        'Non-synthetic payment rejected');
      return Object.freeze({ ...pix, pixCopyPaste: pix.brCode, cacheControl: 'no-store' });
    },
    async reportPayment(token, input) {
      const ctx = authenticate(token, 'passenger');
      validate(input, ['rideId', 'eventId']);
      return lab.reportPayment(input.rideId, input.eventId, ctx);
    },
    // Driver-facing HML projection only; never expose Pix key, passenger identity or bank proof.
    async driverStatus(token, input) {
      const ctx = authenticate(token, 'driver');
      validate(input, ['rideId']);
      const state = await lab.read(input.rideId, ctx);
      check(state.mode === mode && state.driverId === ctx.actorId &&
        state.bankVerified === false && state.custody === false && state.commissionCents === 0,
        'Invalid HML driver payment state');
      const phase = state.rideStatus === 'CANCELLED' ? 'CANCELLED_REVIEW' :
        state.rideStatus === 'COMPLETED' ? 'TRIP_COMPLETED' :
        state.rideStatus === 'IN_PROGRESS' ? 'TRIP_IN_PROGRESS' :
        ({ NOT_CREATED: 'WAITING_PASSENGER_READY', PIX_PRESENTED: 'WAITING_PASSENGER_PAYMENT',
          PAYMENT_REPORTED: 'CHECK_OWN_BANK', DRIVER_DECLARED_RECEIVED: 'WAITING_BOARDING_PIN',
          DISPUTED: 'MANUAL_REVIEW', REVIEW_REQUIRED: 'MANUAL_REVIEW' })[state.paymentStatus];
      check(phase, 'Unrecognized HML payment phase');
      return Object.freeze({
        environment: 'HML_NON_PAYABLE', rideId: state.rideId, version: state.version,
        rideStatus: state.rideStatus, paymentStatus: state.paymentStatus, phase,
        fareCents: state.fareCents,
        canDeclareReceipt: state.rideStatus === 'DRIVER_ACCEPTED' && state.paymentStatus === 'PAYMENT_REPORTED',
        boardingPinRequired: state.rideStatus === 'DRIVER_ACCEPTED' && state.paymentStatus === 'DRIVER_DECLARED_RECEIVED',
        bankVerified: false, payable: false, custody: false, commissionCents: 0,
        canIssueAdditionalPix: false, authorization: false, cacheControl: 'no-store'
      });
    },
    async declareReceipt(token, input) {
      const ctx = authenticate(token, 'driver');
      validate(input, ['rideId', 'eventId', 'amountCents']);
      check(Number.isSafeInteger(input.amountCents) && input.amountCents > 0 &&
        input.amountCents <= 1000000, 'Invalid declared amount');
      // Amount is a declaration, never an override of the server fare.
      return lab.driverConfirmPayment(input.rideId, input.eventId, input.amountCents, ctx);
    }
  });
  return Object.freeze({
    client,
    issueSession({ actorId, role } = {}) {
      check(id(actorId) && ['passenger', 'driver'].includes(role), 'Invalid HML actor');
      const t = now();
      for (const [key,s] of sessions) if (s.expiresAt <= t) sessions.delete(key);
      check(sessions.size < maxSessions, 'HML session capacity reached');
      const token = randomBytes(32).toString('hex');
      sessions.set(digest(token), { actorId, role, issuedAt: t, expiresAt: t + ttlMs });
      return token;
    },
    revokeSession(token) { return sessions.delete(tokenHash(token)); }
  });
}
