// Checks our messages against the specification Meta publishes, so a wrong field name is caught here
// and not by a customer.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import Ajv from 'ajv/dist/2019.js';
import { buildPayload, checkMessage } from '../core/whatsapp/message.js';
import { readWebhook } from '../core/whatsapp/webhook.js';
import { createWorld } from './helpers/world.js';

const spec = JSON.parse(readFileSync(new URL('./fixtures/meta-spec.json', import.meta.url), 'utf8'));
const NEWER_THAN_SPEC = { recipient: { type: 'string' }, biz_opaque_callback_data: { type: 'string' } };

/** Also refuses any field the specification does not list. */
function strict(node, { inProperties = false, branch = false } = {}) {
  if (Array.isArray(node)) return node.map((n) => strict(n, { branch }));
  if (!node || typeof node !== 'object') return node;
  const out = {};
  for (const [key, value] of Object.entries(node)) {
    out[key] = strict(value, { inProperties: key === 'properties' && !inProperties, branch: !inProperties && ['oneOf', 'anyOf'].includes(key) && Boolean(node.properties) });
  }
  if (inProperties || !out.properties) return out;
  if (out.properties.messaging_product) Object.assign(out.properties, NEWER_THAN_SPEC);
  if (!branch && out.additionalProperties === undefined) out.unevaluatedProperties = false;
  return out;
}

const outgoingDefinitions = strict(spec.definitions);
// The specification leaves captions and file names out of this one, though its own examples use them.
outgoingDefinitions.MediaObject = spec.definitions.MediaObject;
// It also gives button positions a pattern that its own examples ("0") do not match.
delete outgoingDefinitions.TemplateComponent.properties.index.pattern;
const outgoing = new Ajv({ strict: false, allErrors: true }).addSchema({ $id: 'meta', definitions: outgoingDefinitions });
const incoming = new Ajv({ strict: false, allErrors: true }).addSchema({ $id: 'meta', definitions: spec.definitions });

function matches(ajv, name, value) {
  const valid = ajv.validate(`meta#/definitions/${name}`, value);
  assert.ok(valid, `${name}: ${ajv.errorsText(ajv.errors, { separator: '\n' })}\n${JSON.stringify(value, null, 2)}`);
}

const to = { waId: '447700900123', bsuid: null };
const files = { photo: { id: '1234' } };
const frame = { text: 'Hello', footer: 'Small print' };
const header = { type: 'image', media: 'photo' };

const SAMPLES = {
  TextMessage: [{ type: 'text', text: 'Hello https://shop.example' }],
  ImageMessage: [{ type: 'image', media: 'photo', caption: 'A vase' }, { type: 'image', media: 'photo' }],
  VideoMessage: [{ type: 'video', media: 'photo', caption: 'A film' }],
  AudioMessage: [{ type: 'audio', media: 'photo' }],
  DocumentMessage: [{ type: 'document', media: 'photo', filename: 'bill.pdf', caption: 'Your bill' }],
  StickerMessage: [{ type: 'sticker', media: 'photo' }],
  LocationMessage: [{ type: 'location', latitude: 18.52, longitude: 73.85, name: 'Our shop', address: 'Pune' }],
  ContactsMessage: [{ type: 'contacts', contacts: [{ name: 'Asha Verma', phone: '+44 7700 900101', email: 'asha@shop.example', company: 'Marigold' }] }],
  InteractiveMessage: [
    { type: 'buttons', ...frame, header, buttons: [{ id: 'a', title: 'Yes' }, { id: 'b', title: 'No' }] },
    { type: 'buttons', text: 'Hello', header: { type: 'text', text: 'Heading' }, buttons: [{ id: 'a', title: 'Yes' }] },
    { type: 'list', ...frame, button: 'Choose', sections: [{ title: 'Kitchen', rows: [{ id: '1', title: 'Mugs', description: 'A pair' }, { id: '2', title: 'Jar' }] }] },
    { type: 'call_request', text: 'May we call you?' },
    { type: 'product', sku: 'VASE', text: 'Our favourite', footer: 'In stock' },
    { type: 'products', ...frame, header: { type: 'text', text: 'Picks' }, sections: [{ title: 'Kitchen', skus: ['MUGS', 'JAR'] }] },
  ],
  TemplateMessage: [
    { type: 'template', name: 'hello', language: 'en', components: [] },
    { type: 'template', name: 'offer', language: 'en', header, components: [{ type: 'body', parameters: [{ type: 'text', text: 'Asha' }] }, { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: 'abc' }] }] },
  ],
};

for (const [name, samples] of Object.entries(SAMPLES)) {
  test(`${name} matches Meta's specification`, () => {
    for (const sample of samples) {
      checkMessage(sample);
      matches(outgoing, name, buildPayload(sample, to, { files, catalogId: '99', replyTo: 'wamid.X', tag: 'campaign:1' }));
    }
  });
}

test('message kinds newer than the specification keep the shape Meta documents', () => {
  const build = (message) => buildPayload(message, to, { files: { photo: { link: 'https://shop.example/a.jpg' } } }).interactive;
  assert.deepEqual(build({ type: 'cta', text: 'Look', label: 'Open', url: 'https://shop.example' }), {
    type: 'cta_url',
    body: { text: 'Look' },
    action: { name: 'cta_url', parameters: { display_text: 'Open', url: 'https://shop.example' } },
  });
  assert.deepEqual(build({ type: 'location_request', text: 'Where are you?' }), {
    type: 'location_request_message',
    body: { text: 'Where are you?' },
    action: { name: 'send_location' },
  });
  assert.deepEqual(build({ type: 'address_request', country: 'IN', text: 'Where to?' }).action, { name: 'address_message', parameters: { country: 'IN' } });
  assert.deepEqual(build({ type: 'carousel', text: 'Picks', cards: [{ media: 'photo', text: 'A', buttons: [{ id: 'buy:A', title: 'Buy now' }] }, { media: 'photo', text: 'B', label: 'Open', url: 'https://shop.example/b' }] }).action.cards, [
    { card_index: 0, type: 'cta_url', header: { type: 'image', image: { link: 'https://shop.example/a.jpg' } }, body: { text: 'A' }, action: { buttons: [{ type: 'quick_reply', quick_reply: { id: 'buy:A', title: 'Buy now' } }] } },
    { card_index: 1, type: 'cta_url', header: { type: 'image', image: { link: 'https://shop.example/a.jpg' } }, body: { text: 'B' }, action: { name: 'cta_url', parameters: { display_text: 'Open', url: 'https://shop.example/b' } } },
  ]);
  assert.equal(buildPayload({ type: 'audio', media: 'photo', voice: true }, to, { files }).audio.voice, true);
  assert.deepEqual(build({ type: 'call_button', text: 'Shall we talk?', label: 'Call us', minutes: 60 }), {
    type: 'voice_call',
    body: { text: 'Shall we talk?' },
    action: { name: 'voice_call', parameters: { display_text: 'Call us', ttl_minutes: 60, payload: 'button' } },
  });
});

test('customers who hide their number are addressed by their WhatsApp ID', () => {
  const payload = buildPayload({ type: 'text', text: 'Hi' }, { waId: null, bsuid: 'IN.123' });
  assert.equal(payload.recipient, 'IN.123');
  assert.ok(!('to' in payload));
});

test('limits are checked before sending', () => {
  const rows = [{ id: 'a', title: 'Bowls' }];
  assert.throws(() => checkMessage({ type: 'list', text: 'Choose', button: 'Open', sections: [{ title: 'Kitchen', rows }, { rows: [{ id: 'b', title: 'Vases' }] }] }), /heading of a group is missing/);
  assert.throws(() => checkMessage({ type: 'list', text: 'Choose', button: 'Open', sections: [{ title: 'Everything for the kitchen', rows }] }), /allows 24/);
  const refuse = (message, pattern) => assert.throws(() => checkMessage(message), pattern);
  refuse({ type: 'text', text: ' ' }, /missing/);
  refuse({ type: 'text', text: 'x'.repeat(4097) }, /4096/);
  refuse({ type: 'buttons', text: 'Hi', buttons: [] }, /one, two or three/);
  refuse({ type: 'buttons', text: 'Hi', buttons: [{ title: 'A label that is far too long' }] }, /20 characters/);
  refuse({ type: 'buttons', text: 'Hi', buttons: [{ title: 'Yes' }, { title: 'Yes' }] }, /different/);
  refuse({ type: 'list', text: 'Hi', sections: [{ rows: Array.from({ length: 11 }, (_, i) => ({ id: `${i}`, title: `${i}` })) }] }, /1 to 10/);
  refuse({ type: 'cta', text: 'Hi', label: 'Go', url: 'javascript:alert(1)' }, /https?/);
  refuse({ type: 'carousel', text: 'Hi', cards: [] }, /2 to 10/);
  refuse({ type: 'call_button', text: 'Hi', label: 'Call our friendly team' }, /20 characters/);
  refuse({ type: 'call_button', text: 'Hi', label: 'Call us', minutes: 50_000 }, /30 days/);
  refuse({ type: 'nonsense' }, /cannot be sent/);
});

test('the practice phone produces the same webhooks as Meta', async () => {
  const { core, customer } = await createWorld();
  const seen = [];
  const actions = [
    { type: 'text', text: 'Hello' },
    { type: 'location', latitude: 18.5, longitude: 73.8, name: 'Home', address: 'Pune' },
    { type: 'button', id: 'x', title: 'Yes', replyTo: 'wamid.X' },
    { type: 'row', id: 'x', title: 'Mugs', description: 'A pair', replyTo: 'wamid.X' },
    { type: 'template_button', title: 'Continue', replyTo: 'wamid.X' },
    { type: 'reaction', target: 'wamid.X', emoji: '👍' },
    { type: 'order', items: [{ sku: 'VASE', quantity: 2, price: 1299, currency: 'INR' }] },
  ];
  const { simulator } = await import('../core/whatsapp/simulator.js');
  const phone = simulator({ ...core, deliver: (payload) => seen.push(payload), later: (work) => work() });
  for (const action of actions) phone.act(customer, action);
  const photo = await core.media.save(Uint8Array.from([0xff, 0xd8, 0xff, 1]), { mime: 'image/jpeg' });
  phone.act(customer, { type: 'file', media: photo, caption: 'Look' });
  await phone.send(buildPayload({ type: 'text', text: 'Hi' }, { waId: customer.wa_id }));
  assert.equal(seen.length, actions.length + 1 + 2);
  for (const payload of seen) {
    matches(incoming, 'WebhookPayload', payload);
    for (const message of payload.entry[0].changes[0].value.messages ?? []) matches(incoming, 'IncomingMessage', message);
    for (const status of payload.entry[0].changes[0].value.statuses ?? []) matches(incoming, 'Statuses', status);
  }
  assert.deepEqual(seen.flatMap(readWebhook).map((e) => e.kind), ['message', 'message', 'message', 'message', 'message', 'reaction', 'message', 'message', 'status', 'status']);
});
