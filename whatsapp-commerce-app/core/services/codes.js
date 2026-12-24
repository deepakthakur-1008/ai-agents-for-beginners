import { normalizePhone } from '../lib/places.js';
import { DAY, HOUR, MINUTE } from '../lib/time.js';
import { fail, newDigits, newToken, sha256 } from '../lib/util.js';
import { sameText } from './payments.js';

const LIFE = 10 * MINUTE;
// Every code costs the shop money. So many that nobody enters can only be someone playing with the form.
const UNUSED_PER_HOUR = 100;

/** Checks a shopper's number by sending a one-time code on WhatsApp. */
export function codeService({ db, now, api, settings, secrets, practising, contacts, conversations, templates, messages, alerts }) {
  const phoneOf = (input) => normalizePhone(input, settings.get('store').country) ?? fail('Enter your WhatsApp number with its country code.');

  return {
    /** Codes travel by WhatsApp, so an open shop needs a connected number. A practice shop just shows them. */
    available: () => practising() || api().mode === 'live',

    async send(phone) {
      if (!this.available()) fail('Codes cannot be sent right now. Please contact the shop.', { status: 503 });
      const waId = phoneOf(phone);
      const previous = db.get('SELECT * FROM otps WHERE phone = ?', waId);
      if (previous && !practising() && now() - previous.sent_at < 45_000) fail('We just sent a code. Wait a moment before asking for another.', { status: 429, code: 'code_sent' });
      if (!practising() && db.get('SELECT count(*) AS n FROM otps WHERE sent_at > ?', now() - HOUR).n >= UNUSED_PER_HOUR) {
        alerts.raise('codes', 'warning', `More than ${UNUSED_PER_HOUR} login codes were asked for within an hour and never entered. Someone may be misusing your website, so no more are sent for a while.`);
        fail('Codes cannot be sent right now. Please try again in an hour, or contact the shop.', { status: 503 });
      }
      const code = newDigits(6);
      const contact = contacts.fromPhone(`+${waId}`, { source: 'website', practice: practising() });
      if (contact.blocked) fail('Codes cannot be sent to this number. Please contact the shop.', { status: 403 });
      const template = templates.starter('login_code');
      const message = template
        ? templates.message(template, { code })
        : { type: 'text', text: `${code} is your verification code. It expires in 10 minutes.` };
      if (!template && !conversations.isOpen(conversations.ensure(contact.id)) && !practising()) fail('Codes cannot be sent right now. Please contact the shop.', { status: 503 });
      db.run(
        `INSERT INTO otps (phone, code_hash, expires_at, attempts, sent_at) VALUES (?, ?, ?, 0, ?)
         ON CONFLICT(phone) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at, attempts = 0, sent_at = excluded.sent_at`,
        waId, await sha256(`${waId}:${code}`), now() + LIFE, now(),
      );
      if (practising()) {
        if (template && contacts.canMessage(contact)) await messages.send(contact.id, message, { by: 'bot' });
        return { phone: waId, practiceCode: code };
      }
      const sent = await messages.send(contact.id, message, { by: 'bot' });
      // Codes are for the customer only, so the team's inbox does not keep them.
      messages.updateContent(sent.id, { text: 'Verification code sent', buttons: undefined, components: [] });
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
      return { phone: waId, pass: secrets.seal(JSON.stringify({ phone: waId, until: now() + 30 * DAY, practice: practising(), salt: newToken(8) })) };
    },

    /** Reads the pass a shopper got after entering the right code. Returns their number, or null. */
    readPass(pass) {
      try {
        const { phone, until, practice } = JSON.parse(secrets.open(String(pass)));
        // Anyone can get a code in a practice shop, so what it opens is worth nothing in a real one.
        return until > now() && practice === practising() ? phone : null;
      } catch {
        return null;
      }
    },
  };
}
