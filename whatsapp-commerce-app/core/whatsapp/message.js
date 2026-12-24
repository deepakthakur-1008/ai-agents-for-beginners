/**
 * Messages inside the app are plain objects such as { type: 'buttons', text, buttons }.
 * This file checks them, describes them in one line, and turns them into what Meta expects.
 */
import { fail, isHttpUrl, lookUp, textOf } from '../lib/util.js';
import { LIMITS } from './limits.js';

const length = (value) => [...String(value ?? '')].length;

function limit(value, max, what) {
  if (length(value) > max) fail(`${what} is too long. WhatsApp allows ${max} characters.`);
}

function required(value, what) {
  if (!textOf(value).trim()) fail(`${what} is missing.`);
}

function checkFrame({ header, text, footer }) {
  required(text, 'The message text');
  limit(text, LIMITS.body, 'The message');
  limit(footer, LIMITS.footer, 'The small print');
  if (header?.type === 'text') limit(header.text, LIMITS.header, 'The heading');
}

const unique = (values) => new Set(values).size === values.length;

const CHECKS = {
  text({ text }) {
    required(text, 'The message text');
    limit(text, LIMITS.text, 'The message');
  },
  image: ({ media, caption }) => (required(media, 'The photo'), limit(caption, LIMITS.caption, 'The caption')),
  video: ({ media, caption }) => (required(media, 'The video'), limit(caption, LIMITS.caption, 'The caption')),
  document: ({ media, caption }) => (required(media, 'The file'), limit(caption, LIMITS.caption, 'The caption')),
  audio: ({ media }) => required(media, 'The recording'),
  sticker: ({ media }) => required(media, 'The sticker'),
  location({ latitude, longitude }) {
    if (!(Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180)) fail('That location is not valid.');
  },
  contacts({ contacts }) {
    if (!contacts?.length) fail('Choose a contact to share.');
    if (contacts.length > 5) fail('Share up to 5 contacts at a time.');
  },
  buttons(message) {
    checkFrame(message);
    const { buttons } = message;
    if (!buttons?.length || buttons.length > LIMITS.buttons) fail('Add one, two or three buttons.');
    for (const { title } of buttons) {
      required(title, 'A button label');
      limit(title, LIMITS.button, `The button “${title}”`);
    }
    if (!unique(buttons.map((b) => b.title))) fail('Each button needs a different label.');
  },
  list(message) {
    checkFrame(message);
    limit(message.button, LIMITS.listButton, 'The menu button');
    const sections = message.sections ?? [];
    for (const { title } of sections) {
      if (sections.length > 1) required(title, 'The heading of a group');
      limit(title, LIMITS.group, 'The heading of a group');
    }
    const rows = sections.flatMap((s) => s.rows);
    if (!rows.length || rows.length > LIMITS.rows) fail('A menu can have 1 to 10 choices.');
    for (const row of rows) {
      required(row.title, 'A choice');
      limit(row.id, LIMITS.rowId, 'The code of a choice');
      limit(row.title, LIMITS.rowTitle, `The choice “${row.title}”`);
      limit(row.description, LIMITS.rowDescription, `The description of “${row.title}”`);
    }
    if (!unique(rows.map((r) => r.id))) fail('Each choice must be different.');
  },
  cta(message) {
    checkFrame(message);
    required(message.label, 'The button label');
    limit(message.label, LIMITS.button, 'The button label');
    if (!isHttpUrl(message.url)) fail('The link must start with http:// or https://');
  },
  carousel(message) {
    checkFrame(message);
    const { cards } = message;
    if (!(cards?.length >= 2 && cards.length <= LIMITS.cards)) fail('Choose 2 to 10 products.');
    for (const card of cards) {
      required(card.media, 'A photo');
      limit(card.text, LIMITS.cardText, 'The text on a card');
    }
  },
  location_request: checkFrame,
  address_request: checkFrame,
  call_request: checkFrame,
  call_button({ text, label, minutes }) {
    checkFrame({ text });
    required(label, 'The button label');
    limit(label, LIMITS.button, 'The button label');
    if (minutes !== undefined && !(Number.isInteger(minutes) && minutes >= 1 && minutes <= LIMITS.callMinutes)) fail('A call button can work for up to 30 days.');
  },
  product: ({ sku }) => required(sku, 'The product'),
  products: checkFrame,
  template: ({ name }) => required(name, 'The template'),
};

export function checkMessage(message) {
  const check = lookUp(CHECKS, message?.type);
  if (!check) fail('That kind of message cannot be sent.');
  check(message);
  return message;
}

const withCaption = (label) => (m) => (m.caption ? `${label}: ${m.caption}` : label);

const PREVIEWS = {
  text: (m) => m.text,
  image: withCaption('Photo'),
  video: withCaption('Video'),
  audio: (m) => (m.voice ? 'Voice message' : 'Audio'),
  document: (m) => m.filename || 'File',
  sticker: () => 'Sticker',
  location: (m) => (m.name ? `Location: ${m.name}` : 'Location'),
  contacts: (m) => `Contact: ${m.contacts.map((c) => c.name).join(', ')}`,
  order: (m) => `Cart: ${m.items.reduce((n, i) => n + i.quantity, 0)} item(s)`,
  reply: (m) => m.title,
  form_reply: (m) => m.title || 'Form filled in',
  address_reply: (m) => `Address: ${m.text}`,
  call: (m) => m.text,
  call_permission: (m) => (m.allowed ? 'Allowed you to call' : 'Did not allow calls'),
  call_request: () => 'Asked for permission to call',
  note: (m) => m.text,
  system: (m) => m.text,
  unsupported: () => 'A message this app cannot show. Open WhatsApp on a phone to see it.',
};

/** WhatsApp marks bold, italic and struck text with *, _ and ~. In a one-line preview those marks are only noise. */
const plain = (text) => {
  const once = (t) => t.replace(/(?<![\p{L}\p{N}])([*_~])(?=\S)([^\n]*?\S)\1(?![\p{L}\p{N}])/gu, '$2');
  return once(once(text.replaceAll('`', '')));
};
export const previewText = (message) => plain((PREVIEWS[message.type] ?? ((m) => m.text ?? ''))(message) ?? '');

/** IDs of saved files that must be uploaded to Meta before this message can be sent. */
export const filesToUpload = (message) => [message.media, message.header?.media].filter(Boolean);

function frame({ header, text, footer }, files) {
  const out = {};
  if (header?.type === 'text') out.header = { type: 'text', text: header.text };
  else if (header?.media) out.header = { type: header.type, [header.type]: files[header.media] };
  out.body = { text };
  if (footer) out.footer = { text: footer };
  return out;
}

const quickReply = ({ id, title }) => ({ type: 'reply', reply: { id, title } });

const INTERACTIVE = {
  buttons: (m) => ({ type: 'button', action: { buttons: m.buttons.map(quickReply) } }),
  list: (m) => ({
    type: 'list',
    action: {
      button: m.button || 'Choose',
      sections: m.sections.map((section) => ({
        ...(section.title && { title: section.title }),
        rows: section.rows.map((row) => ({
          id: row.id,
          title: row.title,
          ...(row.description && { description: row.description }),
        })),
      })),
    },
  }),
  cta: (m) => ({ type: 'cta_url', action: { name: 'cta_url', parameters: { display_text: m.label, url: m.url } } }),
  location_request: () => ({ type: 'location_request_message', action: { name: 'send_location' } }),
  address_request: (m) => ({
    type: 'address_message',
    action: { name: 'address_message', parameters: { country: m.country, ...(m.values && { values: m.values }) } },
  }),
  call_request: () => ({ type: 'call_permission_request', action: { name: 'call_permission_request' } }),
  call_button: (m) => ({
    type: 'voice_call',
    action: { name: 'voice_call', parameters: { display_text: m.label, ...(m.minutes && { ttl_minutes: m.minutes }), payload: 'button' } },
  }),
  product: (m, { catalogId }) => ({
    type: 'product',
    action: { catalog_id: catalogId, product_retailer_id: m.sku },
  }),
  products: (m, { catalogId }) => ({
    type: 'product_list',
    action: {
      catalog_id: catalogId,
      sections: m.sections.map((s) => ({
        title: s.title,
        product_items: s.skus.map((sku) => ({ product_retailer_id: sku })),
      })),
    },
  }),
  carousel: (m, { files }) => ({
    type: 'carousel',
    action: {
      cards: m.cards.map((card, index) => ({
        card_index: index,
        type: 'cta_url',
        header: { type: 'image', image: files[card.media] },
        body: { text: card.text },
        action: card.url
          ? { name: 'cta_url', parameters: { display_text: card.label, url: card.url } }
          : {
              buttons: card.buttons.map(({ id, title }) => ({ type: 'quick_reply', quick_reply: { id, title } })),
            },
      })),
    },
  }),
};

function contactCard({ name, phone, email, company }) {
  const digits = String(phone ?? '').replace(/\D/g, '');
  return {
    name: { formatted_name: name, first_name: name },
    ...(digits && { phones: [{ phone: `+${digits}`, wa_id: digits }] }),
    ...(email && { emails: [{ email }] }),
    ...(company && { org: { company } }),
  };
}

const BODIES = {
  text: (m) => ({ body: m.text, preview_url: /https?:\/\//.test(m.text) }),
  image: (m, { files }) => ({ ...files[m.media], ...(m.caption && { caption: m.caption }) }),
  video: (m, { files }) => ({ ...files[m.media], ...(m.caption && { caption: m.caption }) }),
  audio: (m, { files }) => ({ ...files[m.media], ...(m.voice && { voice: true }) }),
  sticker: (m, { files }) => ({ ...files[m.media] }),
  document: (m, { files }) => ({
    ...files[m.media],
    ...(m.caption && { caption: m.caption }),
    ...(m.filename && { filename: m.filename }),
  }),
  location: ({ latitude, longitude, name, address }) => ({
    latitude: String(latitude),
    longitude: String(longitude),
    ...(name && { name }),
    ...(address && { address }),
  }),
  contacts: (m) => m.contacts.map(contactCard),
};

/**
 * @param message  the app's own message object
 * @param to       { waId, bsuid }
 * @param options  replyTo: Meta ID being answered, files: { fileId: { id } or { link } }, catalogId, tag
 */
export function buildPayload(message, to, { replyTo, files = {}, catalogId, tag } = {}) {
  const payload = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    ...(to.waId ? { to: to.waId } : { recipient: to.bsuid }),
    ...(replyTo && { context: { message_id: replyTo } }),
    ...(tag && { biz_opaque_callback_data: tag }),
  };
  const { type } = message;
  if (type === 'template') {
    const components = message.components ?? [];
    payload.type = 'template';
    payload.template = {
      name: message.name,
      language: { code: message.language, policy: 'deterministic' },
      ...(components.length && { components: withHeaderFile(components, message, files) }),
    };
  } else if (INTERACTIVE[type]) {
    payload.type = 'interactive';
    const { type: kind, action } = INTERACTIVE[type](message, { files, catalogId });
    payload.interactive = { type: kind, ...(type === 'product' && !message.text ? {} : frame(message, files)), action };
  } else {
    payload.type = type;
    payload[type] = BODIES[type](message, { files });
  }
  return payload;
}

function withHeaderFile(components, { header }, files) {
  if (!header?.media) return components;
  const parameter = { type: header.type, [header.type]: files[header.media] };
  return [{ type: 'header', parameters: [parameter] }, ...components.filter((c) => c.type !== 'header')];
}
