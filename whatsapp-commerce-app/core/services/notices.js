import { formatMoney } from '../lib/money.js';
import { authorization, newSigningKeys, seal } from '../lib/push.js';
import { DAY, HOUR, MINUTE } from '../lib/time.js';
import { clip, fail, isHttpUrl, parseJson, sha256 } from '../lib/util.js';

// A browser says where its notices go. It has to be the maker of a browser, so nobody can make this app write to other places.
const MAKERS = { 'googleapis.com': 'Google', 'google.com': 'Google', 'mozilla.com': 'Mozilla', 'windows.com': 'Microsoft', 'apple.com': 'Apple' };
const makerOf = (host) => Object.entries(MAKERS).find(([name]) => host === name || host.endsWith(`.${name}`))?.[1];

/**
 * Decides what is worth telling the team: a customer writes, orders, pays or calls. It goes to every open
 * screen, and to each device where someone switched notifications on, even while the app is closed there.
 */
export function noticeService({ db, now, emit, fetch, secrets, publicUrl, lanes, log, contacts, conversations }) {
  let own;
  /** Made when the first device signs up. A backup that is put back without its key cannot open them, so every device signs up again. */
  async function makeKeys() {
    const saved = parseJson(db.get("SELECT value FROM settings WHERE key = 'push'")?.value);
    if (saved) {
      try {
        return { publicKey: saved.publicKey, privateKey: secrets.open(saved.privateKey) };
      } catch {
        db.run('DELETE FROM devices');
      }
    }
    const keys = await newSigningKeys();
    db.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('push', ?)", JSON.stringify({ ...keys, privateKey: secrets.seal(keys.privateKey) }));
    return keys;
  }
  const keys = () => (own ??= makeKeys());

  /** Sends to one device. Answers with the reason if that did not work. */
  async function send(session, { lasts, ...notice }) {
    const device = db.get('SELECT * FROM devices WHERE session = ?', session);
    if (!device) return 'This device is not signed up for notifications.';
    const maker = makerOf(new URL(device.endpoint).hostname);
    try {
      const response = await fetch(device.endpoint, {
        method: 'POST',
        redirect: 'error',
        headers: {
          // Makers of browsers want to know whom to ask when something is wrong with what they pass on.
          Authorization: await authorization(device.endpoint, await keys(), { subject: publicUrl().startsWith('https:') ? publicUrl() : 'mailto:owner@example.com', expires: now() + 12 * HOUR }),
          'Content-Type': 'application/octet-stream',
          'Content-Encoding': 'aes128gcm',
          TTL: String(Math.round(lasts / 1000)),
          Urgency: notice.quiet ? 'normal' : 'high',
          // While a device is out of reach, only the newest notice about the same thing waits for it.
          Topic: notice.tag,
        },
        body: await seal(JSON.stringify(notice), device),
        signal: AbortSignal.timeout(10_000),
      });
      const answer = await response.text();
      if (response.ok) return null;
      // The browser gave up this address or belongs to other keys. It signs up again the next time the app opens there.
      if ([403, 404, 410].includes(response.status)) db.run('DELETE FROM devices WHERE endpoint = ?', device.endpoint);
      log.warn(`A notification did not go out: ${maker} answered ${response.status} ${clip(answer, 200)}`);
      return `The notification did not go out. ${maker} refused it (${response.status}).`;
    } catch (error) {
      log.warn(`A notification did not go out: ${error.message}`);
      return `The notification did not go out, because ${maker} could not be reached. Try again later.`;
    }
  }

  /** `tag` says what a notice is about: a newer one takes the place of an older one. A quiet one only does that. */
  function tell({ quiet = false, lasts = DAY, ...notice }) {
    if (!quiet) emit('notice', notice);
    const unread = conversations.unread();
    for (const { session } of db.all('SELECT session FROM devices')) lanes.add(`device:${session}`, () => send(session, { ...notice, quiet, lasts, unread }));
  }

  const aboutOrder = (order, title) =>
    tell({ kind: 'order', title, text: `${order.contact.name}, ${formatMoney(order.total, order.currency)}`, path: `/orders/${order.id}`, tag: order.id });

  return {
    message({ contact, conversation }) {
      if (conversation.muted) return;
      const { last } = conversations.view(conversation);
      tell({ kind: 'message', title: contacts.displayName(contact), text: last?.text || 'New message', path: `/chats/${conversation.id}`, tag: conversation.id });
    },
    ordered: (order) => aboutOrder(order, `New ${order.practice ? 'practice order' : 'order'} ${order.label}`),
    paid: (order) => aboutOrder(order, `Order ${order.label} is paid`),
    /** A call that rings, and what became of it. */
    call({ id, direction, status, contact, conversationId }) {
      if (direction !== 'in') return;
      const about = { path: `/chats/${conversationId}`, tag: id };
      if (status === 'ringing') tell({ ...about, kind: 'ringing', title: contact.name, text: 'is calling on WhatsApp', lasts: MINUTE });
      if (status === 'missed') tell({ ...about, kind: 'missed', title: 'Missed call', text: contact.name });
      // Phones that still show it as ringing get to know that a colleague took it.
      if (status === 'active' || status === 'declined') tell({ ...about, kind: 'taken', title: contact.name, text: status === 'active' ? 'The call was answered' : 'The call was declined', quiet: true, lasts: MINUTE });
    },

    // ---- Devices. Each belongs to a sign-in, so it hears nothing more once that has ended.

    key: async () => (await keys()).publicKey,

    async join(token, { endpoint, keys: given } = {}) {
      const address = isHttpUrl(endpoint) ? new URL(endpoint) : null;
      if (address?.protocol !== 'https:' || address.port || address.href.length > 2000 || !makerOf(address.hostname)) {
        fail('This browser gets its notifications from a service that the app does not know.');
      }
      const device = { p256dh: String(given?.p256dh ?? ''), auth: String(given?.auth ?? '') };
      await seal('', device).catch(() => fail('This browser did not send what notifications need. Try again.'));
      db.run('INSERT OR REPLACE INTO devices (session, endpoint, p256dh, auth) VALUES (?, ?, ?, ?)', await sha256(token), address.href, device.p256dh, device.auth);
    },
    async leave(token) {
      db.run('DELETE FROM devices WHERE session = ?', await sha256(token));
    },
    /** Shows on the device even when someone is looking at the app there. */
    async test(token) {
      const problem = await send(await sha256(token), {
        kind: 'test', title: 'It works', text: 'This is how you hear from your customers.', path: '/settings/notifications', tag: 'test', always: true, quiet: false, lasts: MINUTE,
      });
      if (problem) fail(problem);
    },
  };
}
