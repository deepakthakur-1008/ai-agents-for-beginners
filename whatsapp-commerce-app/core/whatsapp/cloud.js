/** Talks to Meta's WhatsApp Cloud API. */
import { AppError, fail, parseJson } from '../lib/util.js';
import { explainError } from './errors.js';

export class MetaError extends AppError {
  constructor(error, status) {
    const explained = explainError(error);
    super([explained.message, explained.fix].filter(Boolean).join(' '), { status: 502, code: 'meta', detail: explained });
    this.retry = explained.retry || status >= 500;
  }
}

const GRAPH = 'https://graph.facebook.com';
const PROFILE_FIELDS = 'about,address,description,email,profile_picture_url,websites,vertical';
const NUMBER_FIELDS = 'display_phone_number,verified_name,quality_rating,name_status,code_verification_status,status,platform_type';

/** Files take longer than words: a minute, and two seconds more for each megabyte. */
const timeFor = (size) => 60_000 + Math.round((Number(size) || 0) / 500);

export function cloudApi({ fetch, config, timeout = 20_000 }) {
  /** Sends a request and reads the whole answer, or says in plain words why that did not work. */
  async function reach(url, { wait = timeout, as = 'text', ...options }) {
    try {
      const response = await fetch(url, { ...options, signal: AbortSignal.timeout(wait) });
      return { ok: response.ok, status: response.status, body: await response[as]() };
    } catch (error) {
      const slow = error.name === 'TimeoutError';
      throw Object.assign(
        new AppError(slow ? 'WhatsApp took too long to answer.' : 'Could not reach WhatsApp. Check the internet connection.', {
          status: 502,
          code: slow ? 'timeout' : 'offline',
        }),
        // After a timeout the message may have gone out, so sending again could repeat it.
        { retry: !slow },
      );
    }
  }

  async function request(method, path, { query, json, body, token, wait } = {}) {
    const { accessToken, graphVersion } = config();
    const url = new URL(`${GRAPH}/${graphVersion}/${path}`);
    for (const [key, value] of Object.entries(query ?? {})) if (value !== undefined) url.searchParams.set(key, value);
    const answer = await reach(url, {
      method,
      headers: { authorization: `Bearer ${token ?? accessToken}`, ...(json && { 'content-type': 'application/json' }) },
      body: json ? JSON.stringify(json) : body,
      wait,
    });
    const data = parseJson(answer.body) ?? { error: { code: answer.status, message: 'WhatsApp sent an answer this app could not read.' } };
    if (!answer.ok || data.error) throw new MetaError(data.error ?? { code: answer.status }, answer.status);
    return data;
  }

  const number = () => config().phoneNumberId;
  const account = () => config().wabaId;
  const target = ({ waId, bsuid }) => (waId ? { user: waId } : { user_id: bsuid });

  return {
    mode: 'live',

    async send(payload) {
      const data = await request('POST', `${number()}/messages`, { json: payload });
      const contact = data.contacts?.[0] ?? {};
      return {
        wamid: data.messages[0].id,
        held: data.messages[0].message_status === 'held_for_quality_assessment',
        waId: contact.wa_id ?? null,
        bsuid: contact.user_id ?? null,
      };
    },

    markRead: (wamid, { typing = false } = {}) =>
      request('POST', `${number()}/messages`, {
        json: {
          messaging_product: 'whatsapp',
          status: 'read',
          message_id: wamid,
          ...(typing && { typing_indicator: { type: 'text' } }),
        },
      }),

    async upload(bytes, mime, filename) {
      const form = new FormData();
      form.set('messaging_product', 'whatsapp');
      form.set('type', mime);
      form.set('file', new Blob([bytes], { type: mime }), filename);
      return (await request('POST', `${number()}/media`, { body: form, wait: timeFor(bytes.length) })).id;
    },

    async download(metaId) {
      const info = await request('GET', encodeURIComponent(metaId));
      if (!/^https:\/\/[\w.-]+\.(fbsbx|facebook|whatsapp|fbcdn)\.(com|net)\//.test(info.url)) {
        throw new AppError('WhatsApp sent an unexpected file address.', { status: 502 });
      }
      const { ok, body } = await reach(info.url, { headers: { authorization: `Bearer ${config().accessToken}` }, wait: timeFor(info.file_size), as: 'arrayBuffer' });
      if (!ok) throw new AppError('The file could not be downloaded from WhatsApp.', { status: 502 });
      return { bytes: new Uint8Array(body), mime: info.mime_type };
    },

    block: (contact) =>
      request('POST', `${number()}/block_users`, {
        json: { messaging_product: 'whatsapp', block_users: [target(contact)] },
      }),
    unblock: (contact) =>
      request('DELETE', `${number()}/block_users`, {
        json: { messaging_product: 'whatsapp', block_users: [target(contact)] },
      }),

    async profile() {
      const data = await request('GET', `${number()}/whatsapp_business_profile`, { query: { fields: PROFILE_FIELDS } });
      return data.data?.[0] ?? {};
    },
    saveProfile: (fields) =>
      request('POST', `${number()}/whatsapp_business_profile`, { json: { messaging_product: 'whatsapp', ...fields } }),

    async templates() {
      const all = [];
      let after;
      do {
        const page = await request('GET', `${account()}/message_templates`, {
          query: { fields: 'id,name,language,status,category,components,parameter_format,rejected_reason', limit: 100, after },
        });
        all.push(...page.data);
        after = page.paging?.next ? page.paging.cursors?.after : undefined;
      } while (after && all.length < 2000);
      return all;
    },
    createTemplate: (definition) => request('POST', `${account()}/message_templates`, { json: definition }),
    /** With only a name, Meta would delete the template in every language. */
    deleteTemplate: (name, id) => request('DELETE', `${account()}/message_templates`, { query: { name, hsm_id: id } }),

    /** Uploads a sample file, which Meta needs before it approves a template with a picture. */
    async sampleHandle(bytes, mime, filename) {
      const session = await request('POST', `${config().appId}/uploads`, {
        query: { file_name: filename, file_length: bytes.length, file_type: mime },
      });
      const { accessToken, graphVersion } = config();
      const answer = await reach(`${GRAPH}/${graphVersion}/${session.id}`, {
        method: 'POST',
        headers: { authorization: `OAuth ${accessToken}`, file_offset: '0' },
        body: bytes,
        wait: timeFor(bytes.length),
      });
      return parseJson(answer.body)?.h ?? fail('The sample photo could not be uploaded to Meta.', { status: 502 });
    },

    numberInfo: () => request('GET', number(), { query: { fields: NUMBER_FIELDS } }),
    /** How many new people can be messaged per day. Older accounts report it under another name. */
    async limit() {
      for (const field of ['whatsapp_business_manager_messaging_limit', 'messaging_limit_tier']) {
        const data = await request('GET', number(), { query: { fields: field } }).catch(() => ({}));
        if (data[field]) return data[field];
      }
      return '';
    },
    accountInfo: () => request('GET', account(), { query: { fields: 'id,name,currency,account_review_status,business_verification_status' } }),
    tokenInfo: () => {
      const { appId, appSecret, accessToken } = config();
      return request('GET', 'debug_token', { query: { input_token: accessToken }, token: `${appId}|${appSecret}` });
    },
    register: (pin) => request('POST', `${number()}/register`, { json: { messaging_product: 'whatsapp', pin } }),
    subscribeAccount: () => request('POST', `${account()}/subscribed_apps`),

    setWebhook({ url, verifyToken, fields }) {
      const { appId, appSecret } = config();
      return request('POST', `${appId}/subscriptions`, {
        token: `${appId}|${appSecret}`,
        json: { object: 'whatsapp_business_account', callback_url: url, verify_token: verifyToken, fields: fields.join(',') },
      });
    },

    /** The greeting suggestions and slash commands shown when someone opens the chat. */
    setGreeting: ({ prompts, commands }) =>
      request('POST', `${number()}/conversational_automation`, {
        json: {
          enable_welcome_message: false,
          prompts,
          commands: commands.map(({ name, description }) => ({ command_name: name, command_description: description })),
        },
      }),

    setShop: ({ cart, visible }) =>
      request('POST', `${number()}/whatsapp_commerce_settings`, {
        query: { is_cart_enabled: String(cart), is_catalog_visible: String(visible) },
      }),

    call: (action, details) =>
      request('POST', `${number()}/calls`, { json: { messaging_product: 'whatsapp', action, ...details } }),
    /** Whether this customer may be called, and whether they may be asked. Null when there is nobody to ask. */
    callPermission: ({ waId, bsuid }) =>
      request('GET', `${number()}/call_permissions`, { query: waId ? { user_wa_id: waId } : { recipient: bsuid } }),
    saveCalling: (calling) => request('POST', `${number()}/settings`, { json: { calling } }),
  };
}
