import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openRideDirectPixLab, crc16, syntheticRideBrCode } from '../lab/ride-direct-pix.mjs';

const actors = { system: 'hml-system', passenger: 'hml-passenger', driver: 'hml-driver', reviewer: 'hml-reviewer' };
const ctx = (role, now = 1000, extra = {}) => ({ mode: 'simulation_only', role, actorId: actors[role], now, ...extra });
const key = () => ({
  key: 'motorista@example.invalid', version: 'hml-driver-key-v1', ownerId: actors.driver,
  verified: true, holderName: 'MOTORISTA HML', city: 'BRASILIA'
});
const create = (lab, extra = {}) => lab.createRide({
  rideId: 'hml-ride-1', requestId: 'hml-request-1', passengerId: actors.passenger,
  fareCents: 2500, fareVersion: 'hml-tariff-v1', ...extra
}, ctx('system'));
const accept = (lab, eventId = 'hml-accept-1') => lab.acceptDriver('hml-ride-1', eventId, key(), ctx('driver', 2000));
const ready = (lab, eventId = 'hml-ready-1', now = 3000) => lab.passengerReady('hml-ride-1', eventId, ctx('passenger', now));

test('Pix is not created until an accepted driver exists and passenger confirms readiness', () => {
  const lab = openRideDirectPixLab({ mode: 'simulation_only' });
  try {
    create(lab);
    assert.throws(() => lab.payment('hml-ride-1', ctx('passenger')));
    assert.throws(() => ready(lab));
    accept(lab);
    const state = ready(lab);
    assert.equal(state.rideStatus, 'DRIVER_ACCEPTED');
    assert.equal(state.paymentStatus, 'PIX_PRESENTED');
    assert.equal(state.fareCents, 2500);
    assert.equal(state.driverId, actors.driver);
    assert.equal(state.commissionCents, 0);
    assert.equal(state.custody, false);
    const pix = lab.payment('hml-ride-1', ctx('passenger'));
    assert.equal(pix.amountCents, 2500);
    assert.equal(pix.payeeId, actors.driver);
    assert.equal(pix.payable, false);
    assert.equal(pix.bankVerified, false);
    assert.equal(pix.custody, false);
    assert.equal(pix.commissionCents, 0);
    assert.equal(pix.qrType, 'STATIC');
    assert.ok(pix.brCode.startsWith('00020126'), 'QR estático segue a estrutura do exemplo BCB sem campo 01');
    assert.equal(pix.brCode.slice(-4), crc16(pix.brCode.slice(0, -4)));
    assert.match(pix.brCode, /br\.gov\.bcb\.pix/);
    assert.match(pix.brCode, /motorista@example\.invalid/);
    assert.match(pix.brCode, /540525\.00/);
    assert.match(pix.txid, /^[A-Z0-9]{25}$/);
  } finally { lab.close(); }
});

test('one immutable Pix per ride, retry and reopen preserve the exact snapshot', () => {
  const dir = mkdtempSync(join(tmpdir(), 'apois-ride-pix-'));
  const path = join(dir, 'ride.sqlite');
  let lab;
  try {
    lab = openRideDirectPixLab({ mode: 'simulation_only', path });
    create(lab);
    accept(lab);
    const first = ready(lab);
    const pix = lab.payment('hml-ride-1', ctx('passenger'));
    lab.close(); lab = null;
    lab = openRideDirectPixLab({ mode: 'simulation_only', path });
    assert.deepEqual(lab.read('hml-ride-1', ctx('passenger')), first);
    assert.deepEqual(lab.payment('hml-ride-1', ctx('passenger')), pix);
    assert.equal(ready(lab, 'hml-ready-retry', 4000).txid, first.txid);
    assert.equal(lab.payment('hml-ride-1', ctx('passenger')).brCode, pix.brCode);
    assert.throws(() => lab.acceptDriver('hml-ride-1', 'hml-accept-other', {
      ...key(), key: 'outro@example.invalid', version: 'hml-driver-key-v2'
    }, ctx('driver', 5000)));
  } finally { lab?.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('passenger report is not proof; driver declaration and server PIN are separate gates', () => {
  const lab = openRideDirectPixLab({ mode: 'simulation_only' });
  try {
    create(lab); accept(lab); ready(lab);
    assert.throws(() => lab.startRide('hml-ride-1', 'hml-start-early', ctx('system', 4000, { pinVerified: true })));
    const reported = lab.reportPayment('hml-ride-1', 'hml-paid-claim', ctx('passenger', 5000));
    assert.equal(reported.paymentStatus, 'PAYMENT_REPORTED');
    assert.equal(reported.bankVerified, false);
    assert.throws(() => lab.startRide('hml-ride-1', 'hml-start-no-driver-ack', ctx('system', 6000, { pinVerified: true })));
    const received = lab.driverConfirmPayment('hml-ride-1', 'hml-driver-received', 2500, ctx('driver', 7000));
    assert.equal(received.paymentStatus, 'DRIVER_DECLARED_RECEIVED');
    assert.equal(received.bankVerified, false);
    assert.equal(received.canStart, true);
    assert.throws(() => lab.startRide('hml-ride-1', 'hml-start-no-pin', ctx('system', 8000)));
    const started = lab.startRide('hml-ride-1', 'hml-start-valid', ctx('system', 9000, { pinVerified: true }));
    assert.equal(started.rideStatus, 'IN_PROGRESS');
    assert.equal(started.paymentStatus, 'DRIVER_DECLARED_RECEIVED');
    assert.equal(started.bankVerified, false);
    assert.equal(lab.completeRide('hml-ride-1', 'hml-complete', ctx('system', 10000)).rideStatus, 'COMPLETED');
  } finally { lab.close(); }
});

test('partial or excess amount enters review and cannot start', () => {
  const lab = openRideDirectPixLab({ mode: 'simulation_only' });
  try {
    create(lab); accept(lab); ready(lab); lab.reportPayment('hml-ride-1', 'hml-report', ctx('passenger', 4000));
    const result = lab.driverConfirmPayment('hml-ride-1', 'hml-partial', 2000, ctx('driver', 5000));
    assert.equal(result.paymentStatus, 'REVIEW_REQUIRED');
    assert.equal(result.reviewReason, 'PARTIAL_OR_SHORT_PAYMENT');
    assert.equal(result.canStart, false);
    assert.throws(() => lab.startRide('hml-ride-1', 'hml-start-blocked', ctx('system', 6000, { pinVerified: true })));
    assert.equal(lab.reviewQueue(ctx('reviewer', 7000)).length, 1);
  } finally { lab.close(); }
});

test('cancellation after QR does not pretend to revoke it or reassign the same ride', () => {
  const lab = openRideDirectPixLab({ mode: 'simulation_only' });
  try {
    create(lab); accept(lab); ready(lab);
    const cancelled = lab.cancel('hml-ride-1', 'hml-cancel-after-qr', 'USER_CANCEL', ctx('passenger', 4000));
    assert.equal(cancelled.rideStatus, 'CANCELLED');
    assert.equal(cancelled.paymentStatus, 'REVIEW_REQUIRED');
    assert.equal(cancelled.reviewReason, 'STATIC_QR_MAY_REMAIN_PAYABLE');
    assert.throws(() => lab.payment('hml-ride-1', ctx('passenger', 5000)));
    assert.throws(() => lab.acceptDriver('hml-ride-1', 'hml-new-driver', key(), ctx('driver', 6000)));
    const late = lab.reportPayment('hml-ride-1', 'hml-late-report', ctx('passenger', 7000));
    assert.equal(late.paymentClaimLate, true);
    assert.equal(late.paymentStatus, 'REVIEW_REQUIRED');
    assert.equal(late.canStart, false);
  } finally { lab.close(); }
});

test('cancel before Pix creates no payment obligation; safety cancellation remains available', () => {
  const lab = openRideDirectPixLab({ mode: 'simulation_only' });
  try {
    create(lab);
    const cancelled = lab.cancel('hml-ride-1', 'hml-cancel-before-pix', 'SAFETY', ctx('passenger', 2000));
    assert.equal(cancelled.rideStatus, 'CANCELLED');
    assert.equal(cancelled.paymentStatus, 'NOT_CREATED');
    assert.equal(cancelled.cancel.reason, 'SAFETY');
  } finally { lab.close(); }
});

test('late driver receipt after cancellation remains a declaration for review, never bank proof', () => {
  const lab = openRideDirectPixLab({ mode: 'simulation_only' });
  try {
    create(lab); accept(lab); ready(lab);
    lab.cancel('hml-ride-1', 'hml-cancel', 'USER_CANCEL', ctx('passenger', 4000));
    lab.reportPayment('hml-ride-1', 'hml-late-report', ctx('passenger', 5000));
    const late = lab.driverConfirmPayment('hml-ride-1', 'hml-late-driver-ack', 2500, ctx('driver', 6000));
    assert.equal(late.paymentStatus, 'REVIEW_REQUIRED');
    assert.equal(late.driverDeclaredAmountCents, 2500);
    assert.equal(late.bankVerified, false);
    assert.equal(late.canStart, false);
  } finally { lab.close(); }
});

test('refund declaration is bilateral and never marked bank-verified', () => {
  const lab = openRideDirectPixLab({ mode: 'simulation_only' });
  try {
    create(lab); accept(lab); ready(lab); lab.reportPayment('hml-ride-1', 'hml-report', ctx('passenger', 4000));
    lab.driverConfirmPayment('hml-ride-1', 'hml-received', 2500, ctx('driver', 5000));
    lab.cancel('hml-ride-1', 'hml-cancel', 'USER_CANCEL', ctx('passenger', 6000));
    const refund = lab.reportRefund('hml-ride-1', 'hml-refund', 2500, ctx('driver', 7000));
    assert.equal(refund.paymentStatus, 'REFUND_DECLARED');
    assert.equal(refund.refund.bankVerified, false);
    const ack = lab.acknowledgeRefund('hml-ride-1', 'hml-refund-ack', 2500, ctx('passenger', 8000));
    assert.equal(ack.paymentStatus, 'REFUND_ACKNOWLEDGED');
    assert.equal(ack.refund.bankVerified, false);
  } finally { lab.close(); }
});

test('actor isolation, HML-only mode, creation idempotency and event replay protection', () => {
  assert.throws(() => openRideDirectPixLab({ mode: 'production' }));
  const lab = openRideDirectPixLab({ mode: 'simulation_only' });
  try {
    create(lab);
    assert.deepEqual(create(lab), lab.read('hml-ride-1', ctx('passenger')));
    assert.throws(() => lab.createRide({
      rideId: 'hml-ride-1', requestId: 'hml-request-1', passengerId: actors.passenger,
      fareCents: 2600, fareVersion: 'hml-tariff-v1'
    }, ctx('system', 1100)));
    assert.throws(() => lab.acceptDriver('hml-ride-1', 'hml-bad-key', {
      ...key(), ownerId: 'hml-other-driver'
    }, ctx('driver', 2000)));
    assert.throws(() => lab.read('hml-ride-1', ctx('driver', 3000)));
    accept(lab);
    ready(lab);
    const first = lab.reportPayment('hml-ride-1', 'hml-same-event', ctx('passenger', 4000));
    assert.deepEqual(lab.reportPayment('hml-ride-1', 'hml-same-event', ctx('passenger', 5000)), first);
    assert.throws(() => lab.dispute('hml-ride-1', 'hml-same-event', 'OTHER', ctx('passenger', 6000)));
    assert.throws(() => lab.driverConfirmPayment('hml-ride-1', 'hml-driver-wrong', 2500, ctx('reviewer', 7000)));
  } finally { lab.close(); }
});

test('BR Code rejects production keys and has a valid CRC16 over the exact payload', () => {
  const args = { key: 'motorista@example.invalid', txid: 'APOIS12345678901234567890', amountCents: 9990 };
  const code = syntheticRideBrCode(args);
  assert.equal(code.slice(-4), crc16(code.slice(0, -4)));
  assert.throws(() => syntheticRideBrCode({ ...args, key: 'real@bank.com' }));
  assert.throws(() => syntheticRideBrCode({ ...args, txid: 'not-a-txid' }));
});


test('CRC16 confere com o vetor oficial de QR estático do Manual Pix BCB 2.10.0', () => {
  const vector = '00020126580014br.gov.bcb.pix0136123e4567-e12b-12d1-a456-4266554400005204000053039865802BR5913Fulano de Tal6008BRASILIA62070503***63041D3D';
  assert.equal(vector.slice(-4), '1D3D');
  assert.equal(crc16(vector.slice(0, -4)), '1D3D');
});

test('SQLite rejects self-acceptance and out-of-order new events without changing the ride', () => {
  const lab = openRideDirectPixLab({ mode:'simulation_only' });
  try {
    create(lab);
    assert.throws(() => lab.acceptDriver('hml-ride-1','hml-self-accept',{...key(),ownerId:actors.passenger},ctx('driver',2000,{actorId:actors.passenger})),/própria corrida/);
    assert.equal(lab.read('hml-ride-1',ctx('passenger')).driverId,null);
    accept(lab);
    assert.throws(()=>ready(lab,'hml-stale-ready',1999),/anterior/);
    assert.equal(lab.read('hml-ride-1',ctx('passenger')).paymentStatus,'NOT_CREATED');
    const actual=ready(lab);
    assert.equal(actual.paymentStatus,'PIX_PRESENTED');
    // Identical event replay still returns original result without mutating time.
    assert.deepEqual(ready(lab,'hml-ready-1',1000),actual);
    assert.equal(lab.history('hml-ride-1',ctx('passenger')).length,2);
  } finally {lab.close();}
});
