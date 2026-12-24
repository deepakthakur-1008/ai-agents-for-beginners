import { normalizePhone } from '../lib/places.js';
import { DAY, MINUTE } from '../lib/time.js';
import { fail, newDigits, newToken, sha256 } from '../lib/util.js';
import { sameText } from './payments.js';

const LIFE = 10 * MINUTE;

/** Checks a shopper's number by sending a one-time code on WhatsApp. */
export function codeService({ db, now, api, settings, secrets, contacts, conversations, templates, messages }) {
  const phoneOf = (input) => normalizePhone(input, settings.get('store').country) ?? fail('Enter your WhatsApp number with its country code.');

  return {
    async send(phone) {
      const waId = phoneOf(phone);
      const previous = db.get('SELECT * FROM otps WHERE phone = ?', waId);
      if (previous && now() - previous.sent_at < 45_000) fail('We just sent a code. Wait a moment before asking for another.', { status: 429 });
      const code = newDigits(6);
      const contact = contacts.fromPhone(`+${waId}`, { source: 'website' });
      const conversation = conversations.ensure(contact.id);
      const template = templates.starter('login_code');
      let message;
      if (template) message = templates.message(template, { code });
      else if (conversations.isOpen(conversation)) message = { type: 'text', text: `${code} is your verification code. It expires in 10 minutes.` };
      else fail('Codes cannot be sent right now. Please contact the shop.', { status: 503 });
      db.run(
        `INSERT INTO otps (phone, code_hash, expires_at, attempts, sent_at) VALUES (?, ?, ?, 0, ?)
         ON CONFLICT(phone) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at, attempts = 0, sent_at = excluded.sent_at`,
        waId, await sha256(`${waId}:${code}`), now() + LIFE, now(),
      );
      const sent = await messages.send(contact.id, message, { by: 'bot' });
      // Codes are for the customer only, so the team's inbox does not keep them.
      if (api().mode === 'live') messages.updateContent(sent.id, { text: 'Verification code sent', buttons: undefined, components: [] });
      if (sent.status === 'failed') fail('The code could not be sent. Check that this number uses WhatsApp.', { status: 502 });
      return { phone: waId };
    },

    async check(phone, code) {
      const waId = phoneOf(phone);
      const saved = db.get('SELECT * FROM otps WHERE phone = ?', waId);
      if (!saved || saved.expires_at < now()) fail('That code has expired. Ask for a new one.');
      if (saved.attempts >= 5) fail('Too many wrong codes. Ask for a new one.', { status: 429 });
      const hash = await sha256(`${waId}:${String(code ?? '').replace(/\D/g, '')}`);
      if (!sameText(hash, saved.code_hash)) {
        db.run('UPDATE otps SET attempts = attempts + 1 WHERE phone = ?', waId);
        fail('That code is not right.');
      }
      db.run('DELETE FROM otps WHERE phone = ?', waId);
      return { phone: waId, pass: secrets.seal(JSON.stringify({ phone: waId, until: now() + 30 * DAY, salt: newToken(8) })) };
    },

    /** Reads the pass a shopper got after entering the right code. Returns their number, or null. */
    readPass(pass) {
      try {
        const { phone, until } = JSON.parse(secrets.open(String(pass)));
        return until > now() ? phone : null;
      } catch {
        return null;
      }
    },
  };
}
