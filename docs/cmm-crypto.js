// Shared by the CLI (Node >= 18, through src/crypto.mjs) and by docs/call.js in the phone's browser.
// AES-256-GCM through WebCrypto. Wire format: base64url(iv[12] || ciphertext+tag).
// The key never leaves the laptop and the paired phone: it travels once, in the pairing URL #fragment,
// which browsers do not send to the server.

const AAD = new TextEncoder().encode('call-me-maybe/v1');

export function b64urlEncode(bytes) {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function b64urlDecode(str) {
  if (typeof str !== 'string' || !/^[A-Za-z0-9_-]*$/.test(str)) throw new Error('bad base64url');
  const s = str.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(s + '='.repeat((4 - (s.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function importKey(c, keyB64) {
  const raw = b64urlDecode(keyB64);
  if (raw.length !== 32) throw new Error('bad key length');
  return c.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export function newKey(c = globalThis.crypto) {
  return b64urlEncode(c.getRandomValues(new Uint8Array(32)));
}

export async function encryptJson(keyB64, obj, c = globalThis.crypto) {
  const iv = c.getRandomValues(new Uint8Array(12));
  const key = await importKey(c, keyB64);
  const pt = new TextEncoder().encode(JSON.stringify(obj));
  const ct = new Uint8Array(await c.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: AAD }, key, pt));
  const out = new Uint8Array(iv.length + ct.length);
  out.set(iv);
  out.set(ct, iv.length);
  return b64urlEncode(out);
}

export async function decryptJson(keyB64, str, c = globalThis.crypto) {
  const buf = b64urlDecode(str);
  if (buf.length < 12 + 16 + 2) throw new Error('payload too short');
  const key = await importKey(c, keyB64);
  const pt = await c.subtle.decrypt({ name: 'AES-GCM', iv: buf.slice(0, 12), additionalData: AAD }, key, buf.slice(12));
  return JSON.parse(new TextDecoder().decode(pt));
}
