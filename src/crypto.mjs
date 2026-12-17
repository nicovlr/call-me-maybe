import { webcrypto, scryptSync, randomBytes, timingSafeEqual } from 'node:crypto';
import * as shared from '../docs/cmm-crypto.js';

// Same code as the phone page (docs/cmm-crypto.js), given Node's WebCrypto (Node 18 has no global `crypto`).
export const newKey = () => shared.newKey(webcrypto);
export const encryptJson = (key, obj) => shared.encryptJson(key, obj, webcrypto);
export const decryptJson = (key, str) => shared.decryptJson(key, str, webcrypto);
export const randomId = (bytes = 12) => shared.b64urlEncode(randomBytes(bytes));

// The PIN is stored only as a salted scrypt hash in the local config. It is never put in the agent's
// prompt or in a push: the voice agent collects what the caller said, and we check it here.
const SCRYPT = { N: 16384, r: 8, p: 1 };

export function hashPin(pin) {
  if (!/^\d{4,8}$/.test(pin)) throw new Error('PIN must be 4 to 8 digits');
  const salt = randomBytes(16);
  const hash = scryptSync(pin, salt, 32, SCRYPT);
  return { alg: 'scrypt', N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p, salt: salt.toString('base64'), hash: hash.toString('base64') };
}

export function verifyPin(pin, rec) {
  if (!rec || rec.alg !== 'scrypt' || typeof pin !== 'string' || !/^\d{4,8}$/.test(pin)) return false;
  const expected = Buffer.from(rec.hash, 'base64');
  const got = scryptSync(pin, Buffer.from(rec.salt, 'base64'), expected.length, { N: rec.N, r: rec.r, p: rec.p });
  return got.length === expected.length && timingSafeEqual(got, expected);
}
