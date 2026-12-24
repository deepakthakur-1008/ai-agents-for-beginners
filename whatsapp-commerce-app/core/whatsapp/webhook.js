/** Turns Meta's webhook payloads into a flat list of simple events. */
import { parseJson } from '../lib/util.js';

const file = (part) => ({
  metaId: part.id,
  mime: part.mime_type,
  ...(part.caption && { caption: part.caption }),
  ...(part.filename && { filename: part.filename }),
  ...(part.voice && { voice: true }),
  ...(part.animated && { animated: true }),
});

const describeAddress = (values) => {
  const order = [
    ['name'],
    ['house_number', 'floor_number', 'tower_number', 'building_name'],
    ['address'],
    ['landmark_area'],
    ['city', 'state', 'in_pin_code'],
    ['phone_number'],
  ];
  return order
    .map((line) => line.map((key) => values[key]).filter(Boolean).join(', '))
    .filter(Boolean)
    .join('\n');
};

const INTERACTIVE = {
  button_reply: ({ id, title }) => ({ type: 'reply', id, title }),
  list_reply: ({ id, title, description }) => ({ type: 'reply', id, title, ...(description && { description }) }),
  nfm_reply({ name, body, response_json: json }) {
    const response = parseJson(json, {});
    if (name === 'address_message') {
      const values = response.values ?? {};
      return { type: 'address_reply', values, text: describeAddress(values) || body };
    }
    return { type: 'form_reply', title: body, values: response };
  },
  call_permission_reply: ({ response, is_permanent: permanent, expiration_timestamp: until, response_source: source }) => ({
    type: 'call_permission',
    allowed: response === 'accept',
    until: permanent ? null : until ? Number(until) * 1000 : null,
    permanent: Boolean(permanent),
    // WhatsApp gives permission by itself when someone calls the shop, and takes it back after calls nobody answers.
    ...(source === 'automatic' && { automatic: true }),
  }),
};

const CONTENT = {
  text: (m) => ({ type: 'text', text: m.text?.body ?? '' }),
  image: (m) => ({ type: 'image', ...file(m.image) }),
  video: (m) => ({ type: 'video', ...file(m.video) }),
  audio: (m) => ({ type: 'audio', ...file(m.audio) }),
  document: (m) => ({ type: 'document', ...file(m.document) }),
  sticker: (m) => ({ type: 'sticker', ...file(m.sticker) }),
  location: ({ location: { latitude, longitude, name, address } }) => ({
    type: 'location',
    latitude: Number(latitude),
    longitude: Number(longitude),
    name,
    address,
  }),
  contacts: (m) => ({
    type: 'contacts',
    contacts: m.contacts.map((c) => ({
      name: c.name?.formatted_name ?? 'Contact',
      phone: c.phones?.[0]?.wa_id ?? c.phones?.[0]?.phone ?? '',
      email: c.emails?.[0]?.email ?? '',
      company: c.org?.company ?? '',
    })),
  }),
  button: (m) => ({ type: 'reply', id: m.button.payload, title: m.button.text }),
  interactive: (m) => INTERACTIVE[m.interactive.type]?.(m.interactive[m.interactive.type]) ?? { type: 'unsupported' },
  order: (m) => ({
    type: 'order',
    text: m.order.text ?? '',
    items: m.order.product_items.map((item) => ({
      sku: item.product_retailer_id,
      quantity: Number(item.quantity),
      price: Number(item.item_price),
      currency: item.currency,
    })),
  }),
};

/** A kind of message this app does not know, or one that looks different than expected, still shows up in the chat. */
function contentOf(type, message) {
  try {
    return CONTENT[type]?.(message) ?? { type: 'unsupported' };
  } catch {
    return { type: 'unsupported' };
  }
}

/** Meta counts in seconds. A time that cannot be read must not cost us the message. */
const seconds = (value) => Number(value) * 1000 || Date.now();

function person(contact, message) {
  return {
    waId: message?.from ?? contact?.wa_id ?? null,
    bsuid: message?.from_user_id ?? contact?.user_id ?? null,
    username: contact?.profile?.username ?? null,
    profileName: contact?.profile?.name ?? null,
  };
}

function readMessage(message, contacts) {
  const contact =
    contacts.find((c) => (c.wa_id && c.wa_id === message.from) || (c.user_id && c.user_id === message.from_user_id)) ??
    contacts[0];
  const base = { from: person(contact, message), wamid: message.id, at: seconds(message.timestamp) };
  // Groups are limited to a few very large businesses, so this app leaves them alone.
  if (message.group_id) return null;
  switch (message.type) {
    case 'reaction':
      return { kind: 'reaction', ...base, target: message.reaction.message_id, emoji: message.reaction.emoji ?? '' };
    case 'system':
      return {
        kind: 'identity',
        ...base,
        waId: message.system.wa_id ?? message.system.new_wa_id ?? null,
        bsuid: message.system.user_id ?? null,
        previousBsuid: message.system.previous_user_id ?? null,
        text: message.system.body ?? 'This customer changed their number.',
      };
    case 'edit':
      return {
        kind: 'edit',
        ...base,
        target: message.edit?.original_message_id,
        content: message.edit?.message ? contentOf(message.edit.message.type, message.edit.message) : null,
      };
    case 'revoke':
      return { kind: 'revoke', ...base, target: message.revoke?.original_message_id };
    default:
      return {
        kind: 'message',
        ...base,
        content: contentOf(message.type, message),
        replyTo: message.context?.id ?? null,
        forwarded: Boolean(message.context?.forwarded || message.context?.frequently_forwarded),
        product: message.context?.referred_product?.product_retailer_id ?? null,
        referral: message.referral ?? null,
      };
  }
}

/** Reads one piece after the other. One that looks different than expected must not hold up the rest. */
const each = (list, read) =>
  (Array.isArray(list) ? list : []).flatMap((item) => {
    try {
      return read(item) ?? [];
    } catch {
      return [];
    }
  });

const READERS = {
  messages: (value) => [
    ...each(value.messages, (message) => readMessage(message, value.contacts ?? [])),
    ...each(value.statuses, (status) => ({
      kind: 'status',
      wamid: status.id,
      status: status.status === 'played' ? 'read' : status.status,
      at: seconds(status.timestamp),
      pricing: status.pricing ?? null,
      error: status.errors?.[0] ?? null,
      bsuid: status.recipient_user_id ?? value.contacts?.[0]?.user_id ?? null,
    })),
    ...each(value.errors, (error) => ({ kind: 'alert', key: `error:${error.code}`, error })),
  ],
  // Messages the owner typed in the WhatsApp Business app on their phone, when both are used together.
  smb_message_echoes: (value) =>
    each(value.message_echoes, (message) => ({
      kind: 'echo',
      to: { waId: message.to ?? null, bsuid: message.to_user_id ?? null, username: null, profileName: null },
      wamid: message.id,
      at: seconds(message.timestamp),
      content: contentOf(message.type, message),
    })),
  user_preferences: (value) =>
    each(value.user_preferences, (item) => ({
      kind: 'preference',
      from: person({ ...value.contacts?.[0], wa_id: item.wa_id, user_id: item.user_id }),
      marketing: item.value === 'resume',
    })),
  message_template_status_update: (value) => [
    {
      kind: 'template',
      metaId: String(value.message_template_id ?? ''),
      name: value.message_template_name,
      language: value.message_template_language,
      status: value.event,
      reason: value.reason && value.reason !== 'NONE' ? value.reason : null,
    },
  ],
  template_category_update: (value) => [
    {
      kind: 'template',
      metaId: String(value.message_template_id ?? ''),
      name: value.message_template_name,
      language: value.message_template_language,
      category: value.new_category,
    },
  ],
  calls: (value) => [
    ...each(value.calls, (call) => ({
      kind: 'call',
      event: call.event,
      callId: call.id,
      from: person(value.contacts?.[0], { from: call.direction === 'BUSINESS_INITIATED' ? call.to : call.from }),
      direction: call.direction === 'BUSINESS_INITIATED' ? 'out' : 'in',
      at: seconds(call.timestamp),
      session: call.session ?? null,
      status: call.status ?? null,
      startedAt: call.start_time ? seconds(call.start_time) : null,
      endedAt: call.end_time ? seconds(call.end_time) : null,
      source: call.cta_payload ?? call.deeplink_payload ?? null,
      recording: call.call_recording?.audio ? file(call.call_recording.audio) : null,
      error: call.errors?.[0] ?? value.errors?.[0] ?? null,
    })),
    ...each(value.statuses, (status) => ({ kind: 'call_status', callId: status.id, status: status.status, at: seconds(status.timestamp) })),
  ],
  phone_number_quality_update: (value) => [
    { kind: 'quality', event: value.event, limit: value.current_limit ?? value.max_daily_conversations_per_business ?? null },
  ],
  account_update: (value) => [{ kind: 'alert', key: `account:${value.event}`, event: value.event }],
  account_alerts: (value) => [
    { kind: 'alert', key: `alert:${value.alert_type}`, event: value.alert_type, text: value.alert_description },
  ],
};

export function readWebhook(payload) {
  return each(payload?.entry, (entry) =>
    each(entry.changes, ({ field, value }) => {
      const phoneNumberId = value?.metadata?.phone_number_id ?? null;
      return (READERS[field]?.(value ?? {}) ?? []).map((event) => ({ ...event, phoneNumberId }));
    }),
  );
}
