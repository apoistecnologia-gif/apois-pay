import test from 'node:test';
import assert from 'node:assert/strict';
import { syntheticRideBrCode, crc16 } from '../lab/ride-direct-pix.mjs';
import { parseSyntheticRidePix, assertSyntheticRidePixSnapshot, ridePixChecksum } from '../lab/ride-direct-pix-validation.mjs';

const expected = { key:'motorista@example.invalid', txid:'APOIS12345678901234567890', amountCents:9990, holderName:'MOTORISTA HML', city:'BRASILIA' };
const code = syntheticRideBrCode(expected);
const resign = body => body + crc16(body);
const unsigned = code.slice(0,-4);

test('independent checksum agrees with the BCB reference vector and standard CRC vector', () => {
  const official = '00020126580014br.gov.bcb.pix0136123e4567-e12b-12d1-a456-4266554400005204000053039865802BR5913Fulano de Tal6008BRASILIA62070503***6304';
  assert.equal(ridePixChecksum(official),'1D3D');
  assert.equal(ridePixChecksum('123456789'),'29B1');
  assert.equal(ridePixChecksum(unsigned),code.slice(-4));
  // A valid official CRC does not make a real-key or amountless payload eligible for HML.
  assert.throws(() => parseSyntheticRidePix(official+'1D3D'));
});

test('strict parser roundtrips all five fields across cent boundaries', () => {
  for(const amountCents of [1,9,10,99,100,9990,999999,1000000]) {
    const snapshot={...expected,amountCents};
    const payload=syntheticRideBrCode(snapshot);
    assert.deepEqual(parseSyntheticRidePix(payload),snapshot);
    assert.deepEqual(assertSyntheticRidePixSnapshot(payload,snapshot),snapshot);
  }
});

test('valid recomputed CRC cannot authorize changed fare, key, txid, name or city', () => {
  for(const changed of [
    {...expected, amountCents:1},
    {...expected, key:'outro@example.invalid'},
    {...expected, txid:'APOIS00000000000000000000'},
    {...expected, holderName:'OUTRO MOTORISTA'},
    {...expected, city:'PETROLINA'}
  ]) {
    const payload=syntheticRideBrCode(changed);
    assert.deepEqual(parseSyntheticRidePix(payload),changed);
    assert.throws(() => assertSyntheticRidePixSnapshot(payload,expected),/snapshot/);
  }
});

test('strict TLV rejects malformed fields, duplicates, alternate profile, real keys and corrupt CRC', () => {
  const invalid = [
    code.slice(0,-1),
    code.slice(0,-4)+(code.endsWith('0000')?'FFFF':'0000'),
    resign(unsigned.replace('000201','000301')),
    resign(unsigned.replace('52040000','5204000052040000')),
    resign(unsigned.replace('5303986','5303840')),
    resign(unsigned.replace('5802BR','5802US')),
    resign(unsigned.replace('br.gov.bcb.pix','br.gov.bcb.foo')),
    resign(unsigned.replace('540599.90','540509.90')),
    resign(unsigned.replace('example.invalid','example.comxxxx')),
    resign(unsigned.replace('6304','63046304')),
    resign(unsigned.replace('00020126','00020101021126')),
    resign(unsigned.replace('62070503','62070503')+'000201'),
    code+'0000'
  ];
  for(const payload of invalid) assert.throws(()=>parseSyntheticRidePix(payload));
});
