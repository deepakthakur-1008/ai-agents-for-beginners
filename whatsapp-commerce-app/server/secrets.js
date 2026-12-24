import { createCipheriv, createDecipheriv, createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';

const deriveKey = promisify(scrypt);

/** Encrypts access tokens and payment keys before they are saved in the database. */
export function createSecrets(dataDir, fromEnvironment) {
  let key;
  if (fromEnvironment) key = createHash('sha256').update(fromEnvironment).digest();
  else {
    const file = join(dataDir, 'secret.key');
    if (!existsSync(file)) writeFileSync(file, randomBytes(32).toString('hex'), { mode: 0o600 });
    key = Buffer.from(readFileSync(file, 'utf8').trim(), 'hex');
  }
  return {
    seal(text) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      const sealed = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
      return `v1.${Buffer.concat([iv, cipher.getAuthTag(), sealed]).toString('base64url')}`;
    },
    open(sealed) {
      const data = Buffer.from(String(sealed).replace(/^v1\./, ''), 'base64url');
      const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12));
      decipher.setAuthTag(data.subarray(12, 28));
      return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8');
    },
  };
}

const COST = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export const passwords = {
  async hash(password) {
    const salt = randomBytes(16);
    const key = await deriveKey(password.normalize('NFKC'), salt, 32, COST);
    return `scrypt.${salt.toString('base64url')}.${key.toString('base64url')}`;
  },
  async verify(password, saved) {
    const [, salt, key] = saved.split('.');
    const expected = Buffer.from(key, 'base64url');
    const actual = await deriveKey(password.normalize('NFKC'), Buffer.from(salt, 'base64url'), 32, COST);
    return timingSafeEqual(expected, actual);
  },
};
