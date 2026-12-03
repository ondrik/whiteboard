// The keys of a shared board, and what is done with them (Web Crypto: browsers and Node).
//
// A shared board has
// - an encryption key (AES-GCM, 256 bits): every message is encrypted with it, so the relay
//   only ever passes on ciphertext. It is in the link, or derived from a password (PBKDF2).
// - a signing key pair (ECDSA P-256): changes to the board are signed with the private key,
//   which only the edit link carries; the view link carries the public key, and everyone
//   ignores changes that are not signed by the board's key. So a view link cannot edit.
//
// Pure apart from Web Crypto (crypto.subtle, in browsers and in Node), tested headless.

const subtle = () => globalThis.crypto.subtle;

/** Bytes as base64url (no padding), and back. */
export function b64u(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function unb64u(str) {
  if (!/^[A-Za-z0-9_-]*$/.test(str)) throw new Error('not base64url');
  const s = atob(str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

const random = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));

/**
 * New keys for a board about to be shared: the encryption key, and the signing key as the
 * private scalar (`d`) and the public point (`pub`: x and y), all base64url.
 */
export async function newSecrets() {
  const pair = await subtle().generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = await subtle().exportKey('jwk', pair.privateKey);
  return { key: b64u(random(32)), d: jwk.d, pub: `${jwk.x}.${jwk.y}` };
}

/** The AES key in a link. */
export async function linkKey(b64) {
  const raw = unb64u(b64);
  if (raw.length !== 32) throw new Error('bad key');
  return subtle().importKey('raw', raw, 'AES-GCM', true, ['encrypt', 'decrypt']);
}

/** The AES key of a board shared with a password: PBKDF2 over the password, salted by the board. */
export async function passwordKey(password, room, iterations = 310000) {
  const base = await subtle().importKey('raw', new TextEncoder().encode(password.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
  return subtle().deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(`whiteboard:${room}`), iterations },
    base, { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt'],
  );
}

/**
 * A short check of a password's key (its exported form), carried in the link in its place: it
 * tells a wrong password without asking anyone, and gives away no more than the messages on
 * the relay would (each of them also tells whether a guess is right).
 */
export async function passwordCheck(exported) {
  const raw = unb64u(exported);
  const h = new Uint8Array(await subtle().digest('SHA-256', new Uint8Array([...new TextEncoder().encode('whiteboard-check:'), ...raw])));
  return b64u(h.subarray(0, 9));
}

/** A key's raw bytes as base64url (to keep a password's key, not the password). */
export async function exportKey(key) { return b64u(new Uint8Array(await subtle().exportKey('raw', key))); }

/** The signing key from the private scalar and the public point. */
export async function signingKey(d, pub) {
  const [x, y] = pub.split('.');
  return subtle().importKey('jwk', { kty: 'EC', crv: 'P-256', d, x, y, ext: true }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
}

/** The key that checks signatures, from the public point. */
export async function verifyingKey(pub) {
  const [x, y] = String(pub).split('.');
  if (!x || !y) throw new Error('bad public key');
  return subtle().importKey('jwk', { kty: 'EC', crv: 'P-256', x, y, ext: true }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
}

/** iv (12 bytes) followed by the ciphertext. */
export async function encrypt(key, bytes) {
  const iv = random(12);
  const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv }, key, bytes));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv);
  out.set(ct, 12);
  return out;
}

/** The plaintext, or an exception (wrong key, or tampered with). */
export async function decrypt(key, data) {
  return new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: data.subarray(0, 12) }, key, data.subarray(12)));
}

/** A 64-byte signature. */
export async function sign(key, bytes) {
  return new Uint8Array(await subtle().sign({ name: 'ECDSA', hash: 'SHA-256' }, key, bytes));
}

export async function verify(key, signature, bytes) {
  try { return await subtle().verify({ name: 'ECDSA', hash: 'SHA-256' }, key, signature, bytes); } catch { return false; }
}

/** SHA-256 as hex. */
export async function sha256(bytes) {
  const d = new Uint8Array(await subtle().digest('SHA-256', bytes));
  return [...d].map((b) => b.toString(16).padStart(2, '0')).join('');
}
