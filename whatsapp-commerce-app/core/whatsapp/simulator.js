/**
 * Practice mode. Stands in for Meta: accepts the same requests as cloud.js and answers with the same
 * webhook payloads, so everything else in the app runs exactly as it will with real customers.
 */
import { AppError, fail, newToken, parseJson } from '../lib/util.js';
import { baseMime, fileKind } from './limits.js';

const NUMBER = 'PRACTICE';
const stamp = (at) => String(Math.floor(at / 1000));
const newWamid = () => `wamid.PRACTICE${newToken(24).toUpperCase()}`;

// The same message always gets the same outcome, about seven in ten broadcasts are read.
const luck = (text) => [...text].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) % 997, 7) / 997;

export function simulator({ db, now, later, deliver, emit, settings }) {
  const envelope = (field, value) => ({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: NUMBER,
        changes: [
          {
            field,
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: settings.get('store').phone.replace(/\D/g, ''), phone_number_id: NUMBER },
              ...value,
            },
          },
        ],
      },
    ],
  });

  const contactCard = (contact) => ({
    profile: { name: contact.profile_name ?? 'Customer', ...(contact.username && { username: contact.username }) },
    ...(contact.wa_id && { wa_id: contact.wa_id }),
    ...(contact.bsuid && { user_id: contact.bsuid }),
  });

  const sender = (contact) => ({
    ...(contact.wa_id && { from: contact.wa_id }),
    ...(contact.bsuid && { from_user_id: contact.bsuid }),
  });

  function status(wamid, name, contact, category) {
    deliver(
      envelope('messages', {
        contacts: [contactCard(contact)],
        statuses: [
          {
            id: wamid,
            status: name,
            timestamp: stamp(now()),
            ...(contact.wa_id && { recipient_id: contact.wa_id }),
            ...(contact.bsuid && { recipient_user_id: contact.bsuid }),
            ...(name !== 'read' && {
              pricing: {
                billable: category !== 'service',
                pricing_model: 'PMP',
                category,
                type: category === 'service' ? 'free_customer_service' : 'regular',
              },
            }),
          },
        ],
      }),
    );
  }

  const find = (payload) =>
    db.get('SELECT * FROM contacts WHERE wa_id = ? OR bsuid = ?', payload.to ?? null, payload.recipient ?? null);

  const templateCategory = (name) =>
    db.get('SELECT category FROM templates WHERE name = ? LIMIT 1', name)?.category.toLowerCase() ?? 'utility';

  /** Turns something the practice customer did into the webhook payload Meta would send. */
  function incoming(contact, action) {
    const message = {
      ...sender(contact),
      id: newWamid(),
      timestamp: stamp(now()),
      ...(action.replyTo && { context: { from: NUMBER, id: action.replyTo } }),
      ...(action.referral && { referral: action.referral }),
    };
    const body = ACTIONS[action.type]?.(action);
    if (!body) fail('That action is not supported on the practice phone.');
    return envelope('messages', { contacts: [contactCard(contact)], messages: [{ ...message, ...body }] });
  }

  const ACTIONS = {
    text: ({ text }) => ({ type: 'text', text: { body: String(text ?? '').slice(0, 4096) } }),
    file({ media, caption, voice }) {
      const saved = db.get('SELECT * FROM media WHERE id = ?', media) ?? fail('That file was not found.');
      const type = fileKind(saved.mime);
      return {
        type,
        [type]: {
          id: `practice:${saved.id}`,
          mime_type: baseMime(saved.mime),
          sha256: 'practice',
          ...(caption && { caption }),
          ...(type === 'document' && { filename: saved.filename ?? 'file' }),
          ...(type === 'audio' && { voice: Boolean(voice) }),
        },
      };
    },
    location: ({ latitude, longitude, name, address }) => ({
      type: 'location',
      location: { latitude, longitude, ...(name && { name }), ...(address && { address }) },
    }),
    button: ({ id, title }) => ({ type: 'interactive', interactive: { type: 'button_reply', button_reply: { id, title } } }),
    row: ({ id, title, description }) => ({
      type: 'interactive',
      interactive: { type: 'list_reply', list_reply: { id, title, ...(description && { description }) } },
    }),
    template_button: ({ id, title }) => ({ type: 'button', button: { payload: id || title, text: title } }),
    address: ({ values }) => ({
      type: 'interactive',
      interactive: {
        type: 'nfm_reply',
        nfm_reply: { name: 'address_message', body: 'Address', response_json: JSON.stringify({ saved_address_id: '', values }) },
      },
    }),
    call_permission: ({ allowed }) => ({
      type: 'interactive',
      interactive: {
        type: 'call_permission_reply',
        call_permission_reply: {
          response: allowed ? 'accept' : 'reject',
          response_source: 'user_action',
          ...(allowed && { expiration_timestamp: stamp(now() + 7 * 24 * 60 * 60 * 1000) }),
        },
      },
    }),
    reaction: ({ target, emoji }) => ({ type: 'reaction', reaction: { message_id: target, ...(emoji && { emoji }) } }),
    order: ({ items, text }) => ({
      type: 'order',
      order: {
        catalog_id: 'PRACTICE',
        text: text ?? '',
        product_items: items.map((item) => ({
          product_retailer_id: item.sku,
          quantity: item.quantity,
          item_price: item.price,
          currency: item.currency,
        })),
      },
    }),
  };

  const profileKey = 'practice.profile';

  return {
    mode: 'demo',

    async send(payload) {
      const contact = find(payload);
      if (!contact) throw new AppError('This person is not a practice customer.', { code: 'practice_only' });
      const wamid = newWamid();
      const category = payload.type === 'template' ? templateCategory(payload.template.name) : 'service';
      if (payload.type !== 'reaction') {
        later(() => status(wamid, 'sent', contact, category), 150);
        later(() => status(wamid, 'delivered', contact, category), 600);
        if (payload.biz_opaque_callback_data?.startsWith('campaign:') && luck(wamid) < 0.7) {
          later(() => status(wamid, 'read', contact, category), 1500 + luck(wamid) * 6000);
        }
      }
      return { wamid, held: false, waId: contact.wa_id, bsuid: contact.bsuid };
    },

    async markRead(wamid, { typing = false } = {}) {
      const row = db.get(
        'SELECT c.contact_id AS id FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE m.wamid = ?',
        wamid,
      );
      if (row) emit('practice.read', { contactId: row.id, wamid, typing });
    },

    upload: async () => `practice:${newToken(12)}`,
    download: async (metaId) => ({ mediaId: metaId.replace(/^practice:/, '') }),
    block: async () => {},
    unblock: async () => {},

    profile: async () => parseJson(db.get('SELECT value FROM settings WHERE key = ?', profileKey)?.value, {}),
    async saveProfile(fields) {
      db.run(
        'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
        profileKey,
        JSON.stringify(fields),
      );
    },

    templates: async () => null,
    async createTemplate({ name, language, category }) {
      const id = `practice_${newToken(10)}`;
      later(
        () =>
          deliver(
            envelope('message_template_status_update', {
              event: 'APPROVED',
              message_template_id: id,
              message_template_name: name,
              message_template_language: language,
              reason: 'NONE',
            }),
          ),
        1500,
      );
      return { id, status: 'PENDING', category };
    },
    deleteTemplate: async () => {},
    sampleHandle: async () => 'practice',

    setGreeting: async () => {},
    setShop: async () => {},
    canBeCalled: async () => true,
    setCalling: async () => {},
    async call(action, details) {
      const id = details.call_id ?? `wacid.PRACTICE${newToken(16)}`;
      const contact = details.to && db.get('SELECT id FROM contacts WHERE wa_id = ?', details.to);
      emit('practice.call', { action, callId: id, contactId: contact?.id ?? null, session: details.session ?? null });
      return { calls: [{ id }] };
    },

    // What the practice phone can do.
    act(contact, action) {
      deliver(incoming(contact, action));
    },
    read(contact) {
      const unread = db.all(
        `SELECT m.wamid, m.category FROM messages m JOIN conversations c ON c.id = m.conversation_id
         WHERE c.contact_id = ? AND m.direction = 'out' AND m.wamid IS NOT NULL AND m.status IN ('accepted', 'sent', 'delivered')`,
        contact.id,
      );
      for (const { wamid, category } of unread) status(wamid, 'read', contact, category ?? 'service');
    },
    callEvent(contact, call) {
      deliver(
        envelope('calls', {
          contacts: [contactCard(contact)],
          calls: [
            {
              id: call.id,
              event: call.event,
              timestamp: stamp(now()),
              direction: call.direction,
              ...(call.direction === 'BUSINESS_INITIATED' ? { from: NUMBER, to: contact.wa_id } : { from: contact.wa_id, to: NUMBER }),
              ...(contact.bsuid && { from_user_id: contact.bsuid }),
              ...(call.session && { session: call.session }),
              ...(call.status && { status: call.status }),
              ...(call.duration !== undefined && { duration: call.duration }),
            },
          ],
        }),
      );
    },
  };
}
