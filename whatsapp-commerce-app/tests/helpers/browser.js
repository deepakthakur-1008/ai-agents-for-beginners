import { createDecipheriv, createECDH, hkdfSync, randomBytes } from 'node:crypto';

/** A browser that signed up for notifications. It opens what was sealed for it with other tools than the app uses. */
export function createBrowser(endpoint = 'https://fcm.googleapis.com/fcm/send/abc') {
  const own = createECDH('prime256v1');
  const publicKey = own.generateKeys();
  const auth = randomBytes(16);
  const derive = (secret, salt, info, length) => Buffer.from(hkdfSync('sha256', secret, salt, info, length));
  return {
    subscription: { endpoint, keys: { p256dh: publicKey.toString('base64url'), auth: auth.toString('base64url') } },
    open(sealed) {
      const body = Buffer.from(sealed);
      const salt = body.subarray(0, 16);
      const theirs = body.subarray(21, 21 + body[20]);
      const secret = derive(own.computeSecret(theirs), auth, Buffer.concat([Buffer.from('WebPush: info\0'), publicKey, theirs]), 32);
      const lock = createDecipheriv('aes-128-gcm', derive(secret, salt, 'Content-Encoding: aes128gcm\0', 16), derive(secret, salt, 'Content-Encoding: nonce\0', 12));
      lock.setAuthTag(body.subarray(-16));
      const text = Buffer.concat([lock.update(body.subarray(21 + body[20], -16)), lock.final()]);
      if (text.at(-1) !== 2) throw new Error('The end of the notice is not marked.');
      return JSON.parse(text.subarray(0, -1).toString());
    },
  };
}
