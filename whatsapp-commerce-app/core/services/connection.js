import { MetaError } from '../whatsapp/cloud.js';
import { formatPhone } from '../lib/places.js';
import { fail, newDigits, newToken, oneLine } from '../lib/util.js';

export const WEBHOOK_FIELDS = [
  'messages',
  'message_template_status_update',
  'template_category_update',
  'user_preferences',
  'calls',
  'smb_message_echoes',
  'phone_number_quality_update',
  'account_update',
  'account_alerts',
];

const NEEDED = ['whatsapp_business_messaging', 'whatsapp_business_management'];

/** Connects the app to a real WhatsApp number and checks every step, in words anyone can follow. */
export function connectionService({ db, now, emit, settings, live, templates, campaigns, calls, profile, alerts, publicUrl, log }) {
  const config = () => settings.get('whatsapp');

  async function check() {
    const { accessToken, appId, appSecret, phoneNumberId, wabaId } = config();
    const steps = [];
    const step = async (id, title, work) => {
      const blocked = steps.some((s) => s.state === 'failed' && s.stops);
      if (blocked) return steps.push({ id, title, state: 'waiting' });
      try {
        const note = await work();
        return steps.push({ id, title, state: note?.warning ? 'warning' : 'done', note: note?.warning ?? note?.text ?? '' });
      } catch (error) {
        const stops = !['webhook', 'subscribe', 'templates', 'register'].includes(id);
        return steps.push({ id, title, state: 'failed', note: error.message, technical: error.detail?.original ?? '', stops });
      }
    };

    await step('details', 'Your details are filled in', async () => {
      const missing = [
        [phoneNumberId, 'Phone number ID'],
        [wabaId, 'Messaging account ID'],
        [accessToken, 'Access token'],
        [appId, 'App ID'],
        [appSecret, 'App secret'],
      ].filter(([value]) => !value);
      if (missing.length) fail(`Still missing: ${missing.map(([, name]) => name).join(', ')}.`);
    });

    await step('token', 'The access token works', async () => {
      const { data } = await live.tokenInfo().catch((error) => {
        if (error instanceof MetaError) fail('Meta did not accept the App ID, App secret or access token. Copy each of them again.');
        throw error;
      });
      if (!data?.is_valid) fail('Meta says this access token is no longer valid. Create a permanent one.');
      if (String(data.app_id) !== String(appId)) fail('This token belongs to a different app. Create it for the app whose ID you entered.');
      const missing = NEEDED.filter((scope) => !(data.scopes ?? []).includes(scope));
      if (missing.length) fail(`The token is missing: ${missing.join(' and ')}. Create it again with both boxes ticked.`);
      if (data.expires_at) {
        const hours = Math.round((data.expires_at * 1000 - now()) / 3_600_000);
        return { warning: `This is a temporary token. It stops working in about ${hours} hours, so create a permanent one before you go live.` };
      }
      return { text: 'It does not expire.' };
    });

    await step('number', 'Your WhatsApp number is found', async () => {
      const info = await live.numberInfo();
      const limit = await live.limit();
      settings.save('whatsapp', {
        displayPhone: info.display_phone_number ?? '',
        verifiedName: info.verified_name ?? '',
        quality: info.quality_rating ?? '',
        limit,
      });
      return { text: `${info.verified_name ?? 'Your business'}, ${info.display_phone_number}` };
    });

    await step('register', 'The number is ready to send', async () => {
      const info = await live.numberInfo();
      if (info.status === 'CONNECTED' || !info.status) return null;
      // WhatsApp asks for this PIN again if the number is ever registered elsewhere, so keep it and show it.
      const pin = config().pin || newDigits(6);
      await live.register(pin);
      settings.save('whatsapp', { pin });
      return { text: `Your two-step PIN is ${pin}. Write it down.` };
    });

    await step('account', 'Your Messaging account is found', async () => {
      const info = await live.accountInfo();
      if (info.account_review_status === 'REJECTED') return { warning: 'Meta rejected this account in review. Open WhatsApp Manager to see why.' };
      return { text: info.name };
    });

    await step('subscribe', 'New messages are sent to this app', () => live.subscribeAccount());

    await step('webhook', 'Meta can reach this app', async () => {
      const base = publicUrl();
      if (!base.startsWith('https://')) {
        fail('This app is not on a public https address yet, so customers’ messages cannot reach it. Put it online first, then check again.');
      }
      if (!config().verifyToken) settings.save('whatsapp', { verifyToken: newToken(32) });
      await live.setWebhook({ url: `${base}/webhooks/whatsapp`, verifyToken: config().verifyToken, fields: WEBHOOK_FIELDS });
      return { text: `${base}/webhooks/whatsapp` };
    });

    await step('templates', 'Message templates are loaded', async () => {
      const { count } = await templates.sync();
      return { text: `${count} on your account` };
    });
    return steps.map(({ stops, ...s }) => s);
  }

  return {
    check,

    /** Saves the details from Meta. A blank secret keeps the one already saved. */
    save(input) {
      const next = {};
      for (const key of ['phoneNumberId', 'wabaId', 'appId']) if (key in input) next[key] = oneLine(input[key], 40).replace(/\D/g, '');
      if ('catalogId' in input) next.catalogId = oneLine(input.catalogId, 40).replace(/\D/g, '');
      for (const key of ['accessToken', 'appSecret']) {
        if (typeof input[key] === 'string' && input[key].trim()) next[key] = input[key].replace(/\s/g, '');
      }
      settings.save('whatsapp', next);
      return settings.visible('whatsapp');
    },

    /** Switches from practice to real customers. */
    async goLive() {
      if (config().mode === 'live') return { steps: await check() };
      const steps = await check();
      const failed = steps.filter((s) => s.state !== 'done' && s.state !== 'warning');
      if (failed.length) return { steps, live: false };
      templates.resetToDrafts();
      campaigns.stopAll();
      settings.save('whatsapp', { mode: 'live', connectedAt: now() });
      // Real customers now get links to the shop, so it cannot stay a practice shop.
      if (settings.get('store').status === 'practice') settings.save('store', { status: 'open' });
      if (!settings.get('store').phone) settings.save('store', { phone: config().displayPhone });
      await templates.sync().catch((error) => log.warn(error.message));
      await profile.bring().catch((error) => log.warn(error.message));
      alerts.clear('token');
      // Calls ask more of a number than messages do. Without them everything else still works.
      if (settings.get('calls').enabled) {
        await calls.push().catch((error) => {
          settings.save('calls', { enabled: false });
          alerts.raise('calling', 'warning', `Calls are off for now, everything else works. ${error.message}`);
        });
      }
      emit('mode.changed', { mode: 'live' });
      return { steps, live: true };
    },

    async backToPractice() {
      campaigns.stopAll();
      // Nobody would hear the phone ring here any more.
      if (config().mode === 'live') await live.saveCalling({ status: 'DISABLED' }).catch((error) => log.warn(`Calls not switched off at WhatsApp: ${error.message}`));
      settings.save('whatsapp', { mode: 'demo' });
      db.run("UPDATE templates SET status = 'APPROVED' WHERE starter IS NOT NULL");
      emit('mode.changed', { mode: 'demo' });
    },

    status() {
      const { mode, displayPhone, verifiedName, quality, limit, webhookAt, connectedAt } = config();
      return { mode, phone: displayPhone || formatPhone(settings.get('store').phone.replace(/\D/g, '')), verifiedName, quality, limit, webhookAt, connectedAt };
    },
  };
}
