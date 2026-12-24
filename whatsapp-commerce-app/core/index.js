/**
 * The whole app, without a web server: give it a database, a place for files, and a way to reach the
 * internet, and it handles requests, webhooks and scheduled work.
 */
import { normalizePhone } from './lib/places.js';
import { createBus, createLanes } from './lib/tasks.js';
import { DAY, HOUR } from './lib/time.js';
import { AppError } from './lib/util.js';
import { createRoutes } from './routes.js';
import { migrate } from './schema.js';
import { aiService } from './services/ai.js';
import { alertService } from './services/alerts.js';
import { automationService } from './services/automations.js';
import { botService } from './services/bot.js';
import { callService } from './services/calls.js';
import { campaignService } from './services/campaigns.js';
import { cartService } from './services/carts.js';
import { codeService } from './services/codes.js';
import { connectionService } from './services/connection.js';
import { contactService } from './services/contacts.js';
import { conversationService } from './services/conversations.js';
import { jobService } from './services/jobs.js';
import { mediaService } from './services/media.js';
import { messageService } from './services/messages.js';
import { noticeService } from './services/notices.js';
import { orderService } from './services/orders.js';
import { paymentService } from './services/payments.js';
import { productService } from './services/products.js';
import { profileService } from './services/profile.js';
import { reportService } from './services/reports.js';
import { settingsService } from './services/settings.js';
import { templateService } from './services/templates.js';
import { userService } from './services/users.js';
import { cloudApi } from './whatsapp/cloud.js';
import { explainError } from './whatsapp/errors.js';
import { simulator } from './whatsapp/simulator.js';
import { readWebhook } from './whatsapp/webhook.js';

/**
 * @param options.db         { all, get, run, exec, tx }
 * @param options.files      { put(id, bytes), get(id), remove(id) }
 * @param options.secrets    { seal(text), open(text) }
 * @param options.passwords  { hash(password), verify(password, hash) }
 * @param options.assets     (name) => bytes of a sample photo
 * @param options.publicUrl  () => the address customers use, without a slash at the end
 */
export function createCore({
  db,
  files,
  secrets,
  passwords,
  assets,
  publicUrl,
  setupCode = null,
  fetch = globalThis.fetch,
  now = Date.now,
  later = (work, ms) => setTimeout(work, ms),
  log = console,
}) {
  migrate(db);
  const bus = createBus();
  const lanes = createLanes((error) => log.error(error));
  // Services find each other here, so they can call one another in any direction.
  const core = { db, files, secrets, passwords, assets, publicUrl, setupCode, fetch, now, log, emit: bus.emit, lanes };

  core.settings = settingsService(core);
  const practice = simulator({ ...core, deliver: webhook, later: (work, ms) => later(() => safely(work), ms) });
  const live = cloudApi({ fetch, config: () => core.settings.get('whatsapp') });
  Object.assign(core, {
    practice,
    live,
    api: () => (core.settings.get('whatsapp').mode === 'live' ? live : practice),
    /**
     * Until the owner opens the shop, everything in it is a rehearsal. The shop can open with or without
     * WhatsApp: chats stay on the practice phone until a number is connected, but orders are real.
     */
    practising: () => core.settings.get('store').status === 'practice',
    /** Where "chat with us" leads: the practice phone, or WhatsApp with the shop's own number. */
    chatLink(text = '') {
      const { mode, displayPhone } = core.settings.get('whatsapp');
      const { phone, country } = core.settings.get('store');
      const query = text ? `?text=${encodeURIComponent(text)}` : '';
      if (core.practising()) return `/phone${query}`;
      const digits = (mode === 'live' && displayPhone.replace(/\D/g, '')) || normalizePhone(phone, country);
      return digits ? `https://wa.me/${digits}${query}` : null;
    },
    /**
     * Where "call us" leads: the practice phone, a free call on WhatsApp once a number is connected, or
     * until then an ordinary phone call. WhatsApp's own link only opens on phones and tablets.
     */
    callLink(from = 'link') {
      const { mode, displayPhone } = core.settings.get('whatsapp');
      const { phone, country } = core.settings.get('store');
      const digits = normalizePhone(phone, country);
      const ordinary = digits ? `tel:+${digits}` : null;
      const own = mode === 'live' && displayPhone.replace(/\D/g, '');
      if (!core.settings.get('calls').enabled) return { whatsapp: null, phone: ordinary };
      if (core.practising()) return { whatsapp: '/phone?call=1', phone: ordinary };
      return { whatsapp: own ? `https://wa.me/call/${own}?biz_payload=${encodeURIComponent(from)}` : null, phone: ordinary };
    },
  });

  const add = (name, service) => {
    core[name] = service(core);
  };
  add('jobs', jobService);
  add('alerts', alertService);
  add('media', mediaService);
  add('contacts', contactService);
  add('conversations', conversationService);
  add('notices', noticeService);
  add('messages', messageService);
  add('templates', templateService);
  add('products', productService);
  add('carts', cartService);
  // Orders and payments need each other.
  core.payments = {};
  core.orders = {};
  Object.assign(core.payments, paymentService(core));
  Object.assign(core.orders, orderService(core));
  add('campaigns', campaignService);
  // And so do the bot and the AI.
  core.bot = {};
  core.ai = {};
  Object.assign(core.bot, botService(core));
  Object.assign(core.ai, aiService(core));
  add('automations', automationService);
  add('codes', codeService);
  add('calls', callService);
  add('reports', reportService);
  add('users', userService);
  add('profile', profileService);
  add('connection', connectionService);

  function safely(work) {
    try {
      Promise.resolve(work()).catch((error) => log.error(error));
    } catch (error) {
      log.error(error);
    }
  }

  /** What happens after a customer's message is saved: fetch the file in it, then answer. */
  function followUp({ message, contact, first }) {
    lanes.add(message.conversationId, async () => {
      if (message.content.metaId) await core.messages.fetchFile(message.id);
      await core.bot.handle({ contact, message, first });
    });
  }

  const HANDLERS = {
    message(event) {
      const permission = event.content.type === 'call_permission' ? event.content : null;
      // WhatsApp changed this by itself. The customer did not write anything.
      if (permission?.automatic) return core.calls.automaticPermission(core.contacts.resolve(event.from), permission);
      const received = core.messages.receive(event);
      if (!received) return undefined;
      if (permission) core.calls.savePermission(received.contact.id, permission);
      core.notices.message(received);
      return followUp(received);
    },
    echo(event) {
      const message = core.messages.echo(event);
      if (message?.content.metaId) lanes.add(message.conversationId, () => core.messages.fetchFile(message.id));
    },
    reaction: (event) => core.messages.react(event),
    edit: (event) => core.messages.edit(event),
    revoke: (event) => core.messages.revoke(event),
    status: (event) => core.messages.applyStatus(event),
    template: (event) => core.templates.applyStatus(event),
    call: (event) => core.calls.receive(event),
    call_status: (event) => core.calls.receive(event),
    identity(event) {
      const contact = core.contacts.changeIdentity(event);
      if (contact) core.messages.system(core.conversations.ensure(contact.id).id, event.text);
    },
    preference(event) {
      const contact = core.contacts.resolve(event.from);
      core.contacts.setMarketing(contact.id, event.marketing, 'WhatsApp settings');
    },
    quality(event) {
      if (event.limit) core.settings.save('whatsapp', { limit: String(event.limit) });
      if (['DOWNGRADE', 'FLAGGED'].includes(event.event)) {
        core.alerts.raise('quality', 'warning', 'WhatsApp lowered the quality rating of your number. Send fewer offers for a while, and only to people who want them.');
      }
    },
    alert(event) {
      const text = event.error ? explainError(event.error).message : (event.text ?? `WhatsApp sent a notice about your account: ${String(event.event).toLowerCase().replaceAll('_', ' ')}.`);
      core.alerts.raise(event.key, 'warning', text);
    },
  };

  /** Takes a webhook payload from Meta, or from the practice phone. */
  function webhook(payload) {
    const { mode, phoneNumberId, webhookAt } = core.settings.get('whatsapp');
    const own = mode === 'live' ? phoneNumberId : 'PRACTICE';
    for (const event of readWebhook(payload)) {
      // One Meta app can serve several numbers. Only listen to ours.
      if (event.phoneNumberId && event.phoneNumberId !== own) continue;
      // Clocks differ, so never let something from the past appear to come from the future.
      if (event.at > now()) event.at = now();
      try {
        HANDLERS[event.kind]?.(event);
      } catch (error) {
        // One event that cannot be read must not hold up the others, or make Meta send all of them again.
        log.error(error);
      }
    }
    if (mode === 'live' && now() - (webhookAt ?? 0) > HOUR / 6) core.settings.save('whatsapp', { webhookAt: now() });
  }

  const answer = createRoutes(core);
  /** Work that must be finished before the app stops. */
  const working = (task) => lanes.add(Symbol('work'), task);
  let lastCleanup = 0;
  let lastSweep = 0;
  let lastSync = now();

  /** Runs whatever is due. */
  async function tick() {
    await Promise.all([core.jobs.runDue(), core.campaigns.work()]).catch((error) => log.error(error));
    core.calls.sweep();
    if (now() - lastCleanup > HOUR) {
      lastCleanup = now();
      await core.calls.forgetOld().catch((error) => log.error(error));
      db.run('DELETE FROM early_statuses WHERE received_at < ?', now() - HOUR);
      db.run('DELETE FROM sessions WHERE expires_at < ?', now());
      db.run('DELETE FROM otps WHERE expires_at < ?', now() - HOUR);
      // Carts of people who never wrote to the shop.
      db.run("DELETE FROM carts WHERE contact_id IS NULL AND status = 'open' AND updated_at < ?", now() - 30 * DAY);
    }
    if (now() - lastSweep > DAY) {
      lastSweep = now();
      await core.media.sweep().catch((error) => log.error(error));
    }
    if (core.api().mode === 'live' && now() - lastSync > 6 * HOUR) {
      lastSync = now();
      await core.templates.sync().catch((error) => {
        if (error.detail?.code === 190) core.alerts.raise('token', 'error', error.message);
        else if (!(error instanceof AppError)) log.error(error);
      });
    }
  }

  return Object.assign(core, {
    webhook,
    handle: (request) => working(() => answer(request)),
    /** Call it about once a second. */
    tick: () => working(tick),
    subscribe: bus.subscribe,

    /** Finishes anything that was interrupted. Run once at start. */
    recover() {
      const interrupted = JSON.stringify({ message: 'The app restarted while this was being sent.', fix: 'Check with the customer before you send it again.' });
      db.run("UPDATE messages SET status = 'failed', error = ? WHERE status = 'sending'", interrupted);
      core.campaigns.recover();
      core.calls.recover();
      core.ai.recover();
    },

    /** Waits until everything that has begun is finished. Used by tests and at shutdown. */
    idle: () => lanes.idle(),
  });
}
