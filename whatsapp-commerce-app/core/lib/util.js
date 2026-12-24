/** An error whose message is safe to show to the person using the app. */
export class AppError extends Error {
  constructor(message, { status = 400, code = 'invalid', detail } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.detail = detail;
  }
}

export function fail(message, options) {
  throw new AppError(message, options);
}

export const notFound = (what) => fail(`${what} was not found.`, { status: 404, code: 'not_found' });

const ID_ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789';
// No 0/O, 1/I/L, so people can read these out loud.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

function randomString(length, alphabet) {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(length * 2));
  const limit = 256 - (256 % alphabet.length);
  let out = '';
  for (const byte of bytes) {
    if (byte < limit) out += alphabet[byte % alphabet.length];
    if (out.length === length) return out;
  }
  return out + randomString(length - out.length, alphabet);
}

export const newId = (prefix) => `${prefix}_${randomString(16, ID_ALPHABET)}`;
export const newToken = (length = 32) => randomString(length, ID_ALPHABET);
export const newCode = (length = 6) => randomString(length, CODE_ALPHABET);

export function newDigits(length = 6) {
  return randomString(length, '0123456789');
}

export async function sha256(text) {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function parseJson(text, fallback = null) {
  if (text === null || text === undefined || text === '') return fallback;
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

/** The text of a file: UTF-8 or UTF-16 if it is that, and otherwise what older Windows programs write. */
export function decodeText(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

export const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
/** A list that came with a request. Anything else counts as empty. */
export const listOf = (value) => (Array.isArray(value) ? value : []);
/** What someone typed. A list or an object is nothing that a person types. */
export const textOf = (value) => (typeof value === 'object' ? '' : String(value ?? ''));
/** Finds something by a name from outside, but not what every object has, such as "constructor". */
export const lookUp = (table, name) => (typeof name === 'string' && Object.hasOwn(table, name) ? table[name] : undefined);

/** Made by a browser, for one order or one thing to send. */
export const isKey = (value) => typeof value === 'string' && /^\w{20,64}$/.test(value);

/** Which part of a long list was asked for. */
export function pageOf({ limit, offset }, usual, most = 200) {
  const size = Math.trunc(Number(limit));
  const skip = Math.trunc(Number(offset));
  return { limit: size >= 1 ? Math.min(size, most) : usual, offset: skip >= 1 ? Math.min(skip, 1e9) : 0 };
}

export const clean = (value, max = 500) =>
  textOf(value)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .trim()
    .slice(0, max);

export const oneLine = (value, max = 200) => clean(value, max * 2).replace(/\s+/g, ' ').slice(0, max);

export function clip(text, max) {
  const value = String(text ?? '');
  return [...value].length <= max ? value : `${[...value].slice(0, max - 1).join('').trimEnd()}…`;
}

/** Replaces {name} style placeholders. Unknown ones are left out, together with the space or comma before them. */
export const fill = (text, values) =>
  String(text ?? '')
    .replace(/\{(\w+)\}/g, (_, key) => values[key] ?? '')
    .replace(/[ \t]+([,.!?])/g, '$1')
    .replace(/,([.!?])/g, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();

export const slugify = (text) =>
  textOf(text)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'item';

export const isHttpUrl = (value) => {
  try {
    return ['http:', 'https:'].includes(new URL(value).protocol);
  } catch {
    return false;
  }
};
