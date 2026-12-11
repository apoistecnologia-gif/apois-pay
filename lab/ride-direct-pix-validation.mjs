// Strict decoder of the APOIS synthetic static Pix profile, not a general Pix validator.
// No I/O, real keys, bank verification, or production transport.
const require = (ok, message) => { if (!ok) throw new Error(message); };

// Independent byte-wise CRC implementation; intentionally does not import the generator.
export function ridePixChecksum(text) {
  let crc = 0xffff;
  for (const byte of Buffer.from(text, 'ascii')) {
    let x = ((crc >>> 8) ^ byte) & 255;
    x ^= x >>> 4;
    crc = ((crc << 8) ^ (x << 12) ^ (x << 5) ^ x) & 65535;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

function fields(value, expectedTags) {
  let offset = 0;
  const result = Object.create(null);
  for (const tag of expectedTags) {
    const header = value.slice(offset, offset + 4);
    require(/^[0-9]{4}$/.test(header) && header.slice(0, 2) === tag, 'Campo Pix ausente, duplicado ou fora da ordem');
    const length = Number(header.slice(2));
    require(length > 0 && offset + 4 + length <= value.length, 'Comprimento Pix inválido');
    result[tag] = value.slice(offset + 4, offset + 4 + length);
    offset += 4 + length;
  }
  require(offset === value.length, 'Campos Pix excedentes');
  return result;
}

export function parseSyntheticRidePix(code) {
  require(typeof code === 'string' && code.length <= 512 && /^[\x20-\x7e]+$/.test(code), 'BR Code HML inválido');
  const root = fields(code, ['00','26','52','53','54','58','59','60','62','63']);
  require(root['00'] === '01' && root['52'] === '0000' && root['53'] === '986' && root['58'] === 'BR', 'Perfil Pix HML inválido');
  require(/^[A-F0-9]{4}$/.test(root['63']) && ridePixChecksum(code.slice(0, -4)) === root['63'], 'CRC Pix inválido');
  const account = fields(root['26'], ['00','01']);
  const additional = fields(root['62'], ['05']);
  require(account['00'] === 'br.gov.bcb.pix' && /^[a-z0-9._-]{1,35}@example\.invalid$/.test(account['01']), 'Somente chave Pix sintética HML');
  require(/^[A-Z0-9]{25}$/.test(additional['05']), 'TXID Pix inválido');
  require(/^(?:0|[1-9][0-9]{0,4})\.[0-9]{2}$/.test(root['54']), 'Valor Pix inválido');
  const [whole, cents] = root['54'].split('.');
  const amountCents = Number(whole) * 100 + Number(cents);
  require(Number.isSafeInteger(amountCents) && amountCents > 0 && amountCents <= 1000000, 'Valor Pix HML fora do limite');
  require(/^[A-Z0-9 .-]{1,25}$/.test(root['59']) && /^[A-Z0-9 .-]{1,15}$/.test(root['60']), 'Identificação Pix inválida');
  return Object.freeze({ key: account['01'], txid: additional['05'], amountCents, holderName: root['59'], city: root['60'] });
}

export function assertSyntheticRidePixSnapshot(code, expected) {
  const parsed = parseSyntheticRidePix(code);
  require(expected && ['key','txid','amountCents','holderName','city'].every(k => parsed[k] === expected[k]), 'BR Code diverge do snapshot imutável da corrida');
  return parsed;
}
