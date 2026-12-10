import test from 'node:test';
import assert from 'node:assert/strict';
import { openPgRideDirectPixLab } from '../lab/ride-direct-pix-pg.mjs';

const enabled = process.env.APOIS_PAY_PG_TEST === '1';
const actors = { system: 'hml-system', passenger: 'hml-pg-passenger', driver: 'hml-pg-driver', reviewer: 'hml-reviewer' };
const ctx = (role, now = 1000, extra = {}) => ({ mode: 'simulation_only', role, actorId: actors[role], now, ...extra });
const key = () => ({
  key: 'motorista-pg@example.invalid', version: 'hml-pg-driver-key-v1', ownerId: actors.driver,
  verified: true, holderName: 'MOTORISTA HML', city: 'BRASILIA'
});
const ride = (rideId = 'hml-pg-ride-1', requestId = 'hml-pg-request-1') => ({
  rideId, requestId, passengerId: actors.passenger, fareCents: 3775, fareVersion: 'hml-pg-tariff-v1'
});
const config = () => ({ mode: 'simulation_only', password: process.env.APOIS_PAY_HML_APP_PASSWORD });

test('PostgreSQL HML: concurrent create/accept/ready, one immutable Pix, driver receipt and PIN gate', { skip: !enabled }, async () => {
  const lab = openPgRideDirectPixLab(config());
  try {
    const created = await Promise.all(Array.from({ length: 5 }, () => lab.createRide(ride(), ctx('system'))));
    assert.ok(created.every(x => x.rideId === created[0].rideId && x.fareCents === 3775));
    await assert.rejects(lab.acceptDriver('hml-pg-ride-1','hml-pg-self-accept',{...key(),ownerId:actors.passenger},ctx('driver',2000,{actorId:actors.passenger})),/própria corrida/);
    const accepted = await Promise.all(Array.from({ length: 5 }, () =>
      lab.acceptDriver('hml-pg-ride-1', 'hml-pg-accept', key(), ctx('driver', 2000))));
    assert.ok(accepted.every(x => x.driverId === actors.driver));
    await assert.rejects(lab.passengerReady('hml-pg-ride-1','hml-pg-stale-ready',ctx('passenger',1999)),/anterior/);
    assert.equal((await lab.read('hml-pg-ride-1',ctx('passenger'))).paymentStatus,'NOT_CREATED');
    const ready = await Promise.all(Array.from({ length: 5 }, () =>
      lab.passengerReady('hml-pg-ride-1', 'hml-pg-ready', ctx('passenger', 3000))));
    assert.ok(ready.every(x => x.txid === ready[0].txid));
    const pix = await lab.payment('hml-pg-ride-1', ctx('passenger'));
    assert.equal(pix.amountCents, 3775);
    assert.equal(pix.payeeId, actors.driver);
    assert.equal(pix.payable, false);
    assert.equal(pix.qrType, 'STATIC');
    assert.ok(pix.brCode.startsWith('00020126'));
    assert.equal(pix.bankVerified, false);
    assert.equal(pix.brCode.slice(-4), (await import('../lab/ride-direct-pix.mjs')).crc16(pix.brCode.slice(0, -4)));
    await assert.rejects(lab.startRide('hml-pg-ride-1', 'hml-pg-start-early', ctx('system', 4000, { pinVerified: true })));
    await lab.reportPayment('hml-pg-ride-1', 'hml-pg-payment-report', ctx('passenger', 5000));
    const received = await lab.driverConfirmPayment('hml-pg-ride-1', 'hml-pg-driver-receipt', 3775, ctx('driver', 6000));
    assert.equal(received.paymentStatus, 'DRIVER_DECLARED_RECEIVED');
    assert.equal(received.bankVerified, false);
    await assert.rejects(lab.startRide('hml-pg-ride-1', 'hml-pg-start-no-pin', ctx('system', 7000)));
    const started = await lab.startRide('hml-pg-ride-1', 'hml-pg-start', ctx('system', 8000, { pinVerified: true }));
    assert.equal(started.rideStatus, 'IN_PROGRESS');
    assert.equal(started.bankVerified, false);
    assert.equal((await lab.completeRide('hml-pg-ride-1', 'hml-pg-complete', ctx('system', 9000))).rideStatus, 'COMPLETED');
    assert.equal((await lab.history('hml-pg-ride-1', ctx('passenger'))).length, 6);
  } finally { await lab.close(); }
});

test('PostgreSQL HML: cancellation after static QR, late payment and refund declarations stay in review', { skip: !enabled }, async () => {
  const lab = openPgRideDirectPixLab(config());
  try {
    await lab.createRide(ride('hml-pg-cancel-ride', 'hml-pg-cancel-request'), ctx('system'));
    await lab.acceptDriver('hml-pg-cancel-ride', 'hml-pg-cancel-accept', key(), ctx('driver', 2000));
    await lab.passengerReady('hml-pg-cancel-ride', 'hml-pg-cancel-ready', ctx('passenger', 3000));
    const cancelled = await lab.cancel('hml-pg-cancel-ride', 'hml-pg-cancel-event', 'USER_CANCEL', ctx('passenger', 4000));
    assert.equal(cancelled.paymentStatus, 'REVIEW_REQUIRED');
    assert.equal(cancelled.reviewReason, 'STATIC_QR_MAY_REMAIN_PAYABLE');
    await assert.rejects(lab.payment('hml-pg-cancel-ride', ctx('passenger', 5000)));
    await lab.reportPayment('hml-pg-cancel-ride', 'hml-pg-late-report', ctx('passenger', 6000));
    const late = await lab.driverConfirmPayment('hml-pg-cancel-ride', 'hml-pg-late-receipt', 3775, ctx('driver', 7000));
    assert.equal(late.paymentStatus, 'REVIEW_REQUIRED');
    assert.equal(late.bankVerified, false);
    assert.equal((await lab.reviewQueue(ctx('reviewer', 8000))).length, 1);
  } finally { await lab.close(); }
});

test('PostgreSQL HML: direct SQL cannot rewrite fare, recipient, BR Code or append-only events', { skip: !enabled }, async () => {
  const lab = openPgRideDirectPixLab(config());
  await lab.createRide(ride('hml-pg-guard-ride', 'hml-pg-guard-request'), ctx('system'));
  await lab.acceptDriver('hml-pg-guard-ride', 'hml-pg-guard-accept', key(), ctx('driver', 2000));
  await lab.passengerReady('hml-pg-guard-ride', 'hml-pg-guard-ready', ctx('passenger', 3000));
  await lab.close();
  const { Pool } = await import('pg');
  const pool = new Pool({
    host: '127.0.0.1', port: 55432, database: 'apois_pay_hml',
    user: 'apois_pay_app', password: process.env.APOIS_PAY_HML_APP_PASSWORD
  });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL ROLE apois_pay_runtime');
    await assert.rejects(client.query("UPDATE apois_pay_hml.ride_direct_pix SET fare_cents=1 WHERE ride_id='hml-pg-guard-ride'"));
    await assert.rejects(client.query("UPDATE apois_pay_hml.ride_direct_pix SET pix_key='outro@example.invalid' WHERE ride_id='hml-pg-guard-ride'"));
    await assert.rejects(client.query("UPDATE apois_pay_hml.ride_direct_pix SET br_code='tampered' WHERE ride_id='hml-pg-guard-ride'"));
    await assert.rejects(client.query("DELETE FROM apois_pay_hml.ride_direct_pix_events WHERE ride_id='hml-pg-guard-ride'"));
    await client.query('ROLLBACK');
  } finally { client.release(); await pool.end(); }
});
