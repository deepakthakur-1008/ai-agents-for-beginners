/**
 * Notices for a device whose app is closed, in the form every browser takes them (Web Push). They are
 * sealed so that only that browser can read them (RFC 8291), and signed so that the maker of the
 * browser, who passes them on, knows that they come from this app (RFC 8292).
 */
const { subtle } = globalThis.crypto;
const SHARING = { name: 'ECDH', namedCurve: 'P-256' };
const SIGNING = { name: 'ECDSA', namedCurve: 'P-256' };
const encoder = new TextEncoder();
const RECORD_SIZE = [0, 0, 16, 0]; // 4096, the most a notice may be

export const toBase64Url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
export const fromBase64Url = (text) => Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));

const join = (...parts) => Uint8Array.from(parts.flatMap((part) => [...(typeof part === 'string' ? encoder.encode(part) : new Uint8Array(part))]));

/** The keys this app signs with. A browser that signed up remembers the public one, so they have to stay the same. */
export async function newSigningKeys() {
  const pair = await subtle.generateKey(SIGNING, true, ['sign', 'verify']);
  const { d } = await subtle.exportKey('jwk', pair.privateKey);
  return { publicKey: toBase64Url(await subtle.exportKey('raw', pair.publicKey)), privateKey: d };
}

/** Proves to the maker of the browser who is sending. Each proof is for one maker and a limited time. */
export async function authorization(endpoint, { publicKey, privateKey }, { subject, expires }) {
  const point = fromBase64Url(publicKey);
  const jwk = { kty: 'EC', crv: 'P-256', x: toBase64Url(point.slice(1, 33)), y: toBase64Url(point.slice(33)), d: privateKey };
  const key = await subtle.importKey('jwk', jwk, SIGNING, false, ['sign']);
  const claims = [{ typ: 'JWT', alg: 'ES256' }, { aud: new URL(endpoint).origin, exp: Math.floor(expires / 1000), sub: subject }]
    .map((part) => toBase64Url(encoder.encode(JSON.stringify(part)))).join('.');
  const signature = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, encoder.encode(claims));
  return `vapid t=${claims}.${toBase64Url(signature)}, k=${publicKey}`;
}

async function derive(secret, salt, info, length) {
  const key = await subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']);
  return subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info: typeof info === 'string' ? encoder.encode(info) : info }, key, length * 8);
}

/** Seals a text for one browser. The last argument is only there to check this against the example in the standard. */
export async function seal(text, { p256dh, auth }, { pair, salt } = {}) {
  const own = pair ?? (await subtle.generateKey(SHARING, true, ['deriveBits']));
  const ours = await subtle.exportKey('raw', own.publicKey);
  const theirs = fromBase64Url(p256dh);
  const grain = salt ?? globalThis.crypto.getRandomValues(new Uint8Array(16));
  const shared = await subtle.deriveBits({ name: 'ECDH', public: await subtle.importKey('raw', theirs, SHARING, false, []) }, own.privateKey, 256);
  const secret = await derive(shared, fromBase64Url(auth), join('WebPush: info\0', theirs, ours), 32);
  const key = await subtle.importKey('raw', await derive(secret, grain, 'Content-Encoding: aes128gcm\0', 16), 'AES-GCM', false, ['encrypt']);
  const iv = await derive(secret, grain, 'Content-Encoding: nonce\0', 12);
  const sealed = await subtle.encrypt({ name: 'AES-GCM', iv }, key, join(text, [2])); // 2 marks the end of the last part
  return join(grain, RECORD_SIZE, [ours.byteLength], ours, sealed);
}
