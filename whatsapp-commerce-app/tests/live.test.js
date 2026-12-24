import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HOUR } from '../core/lib/time.js';
import { fakeMeta } from './helpers/meta.js';
import { createWorld } from './helpers/world.js';

const DETAILS = { phoneNumberId: '111', wabaId: '222', appId: '333', accessToken: ' EAAtoken\n', appSecret: 'shhh' };

async function liveWorld() {
  const meta = fakeMeta();
  const world = await createWorld({ sample: true, fetch: meta.fetch });
  world.ownProducts();
  await world.api('POST', '/connection', DETAILS);
  const result = await world.api('POST', '/connection/live');
  assert.equal(result.live, true, JSON.stringify(result.steps));
  return { meta, world };
}
const from = (world, digits = '919811122233') => world.core.contacts.byPhone(digits);

test('connecting explains each problem in plain words', async () => {
  const meta = fakeMeta();
  const world = await createWorld({ fetch: meta.fetch });
  const failed = async () => (await world.api('POST', '/connection/live')).steps.find((s) => s.state === 'failed');
  assert.match((await failed()).note, /Still missing: Phone number ID/);
  await world.api('POST', '/connection', { ...DETAILS, appSecret: 'wrong' });
  assert.match((await failed()).note, /did not accept/);
  await world.api('POST', '/connection', DETAILS);
  meta.token.scopes = ['whatsapp_business_messaging'];
  assert.match((await failed()).note, /whatsapp_business_management/);
  meta.token.scopes.push('whatsapp_business_management');
  meta.token.expires_at = world.now() / 1000 + 7200;
  const { live, steps } = await world.api('POST', '/connection/live');
  assert.equal(live, true);
  assert.match(steps.find((s) => s.id === 'token').note, /temporary token/);
  assert.match(steps.find((s) => s.id === 'register').note, /PIN is \d{6}/);
  const hook = meta.requests.find((r) => r.path === '/333/subscriptions').body;
  assert.equal(hook.callback_url, 'https://shop.example/webhooks/whatsapp');
  assert.match(hook.fields, /messages/);
  assert.equal(world.core.settings.get('whatsapp').verifyToken, hook.verify_token);
});

test('without a public https address the app says so and stays in practice mode', async () => {
  const meta = fakeMeta();
  const world = await createWorld({ fetch: meta.fetch, publicUrl: 'http://localhost:3000' });
  await world.api('POST', '/connection', DETAILS);
  const { live, steps } = await world.api('POST', '/connection/live');
  assert.equal(live, false);
  assert.match(steps.find((s) => s.id === 'webhook').note, /public https address/);
  assert.equal(world.core.api().mode, 'demo');
});

test('what was prepared before connecting goes to WhatsApp, and nothing there is overwritten', async () => {
  const meta = fakeMeta();
  meta.profile = { about: 'Since 1990', vertical: 'UNDEFINED' };
  const world = await createWorld({ sample: true, fetch: meta.fetch });
  world.ownProducts();
  const photo = await world.core.media.save(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]), { mime: 'image/jpeg', isPublic: true });
  await world.api('PUT', '/profile', { about: 'Open every day', description: 'Pottery and lamps', address: '4 Temple Road\nPune', email: '', websites: ['https://shop.example/shop'], vertical: 'RETAIL' });
  await world.api('PUT', '/profile', { photo });
  assert.equal((await world.api('GET', '/profile')).description, 'Pottery and lamps', 'a new photo keeps the text');
  await assert.rejects(world.api('PUT', '/profile', { about: 'x', websites: ['shop.example'] }), /https/);
  await world.api('POST', '/profile/greeting');
  await world.api('POST', '/connection', { ...DETAILS, catalogId: '777' });
  assert.equal(meta.requests.length, 0, 'nothing is sent before going live');
  assert.equal((await world.api('POST', '/connection/live')).live, true);
  assert.deepEqual([meta.profile.about, meta.profile.description, meta.profile.address, meta.profile.vertical], ['Since 1990', 'Pottery and lamps', '4 Temple Road\nPune', 'RETAIL']);
  assert.equal(meta.profile.profile_picture_handle, '4:handle');
  assert.equal(meta.requests.find((r) => r.path === '/111/conversational_automation').body.prompts.length, 3);
  assert.equal(meta.requests.find((r) => r.path === '/111/whatsapp_commerce_settings').query.is_catalog_visible, 'true');
  // Emptying a box really empties it, except the status line, which WhatsApp insists on.
  await world.api('PUT', '/profile', { about: 'Since 1990', description: 'Pottery and lamps', address: '', email: '', websites: [], vertical: 'RETAIL' });
  assert.deepEqual([meta.profile.address, meta.profile.websites], ['', []]);
  await assert.rejects(world.api('PUT', '/profile', { about: '', websites: [] }), /status line/);
});

test('a real customer writes, gets the menu, and shops', async () => {
  const { meta, world } = await liveWorld();
  world.core.webhook(meta.incoming({ type: 'text', text: { body: 'Hello' } }));
  await world.pass();
  const customer = from(world);
  assert.equal(customer.demo, 0);
  assert.equal(meta.sent().at(-1).interactive.type, 'button');
  assert.equal(meta.sent().at(-1).to, '919811122233');
  world.core.webhook(meta.incoming({ type: 'interactive', context: { id: 'x' }, interactive: { type: 'list_reply', list_reply: { id: 'cat:Kitchen', title: 'Kitchen' } } }));
  await world.pass();
  const carousel = meta.sent().at(-1).interactive;
  assert.equal(carousel.type, 'carousel');
  assert.match(carousel.action.cards[0].header.image.link, /^https:\/\/shop\.example\/media\/med_/);
});

test('messages for another number on the same Meta app are ignored', async () => {
  const { meta, world } = await liveWorld();
  const payload = meta.incoming({ type: 'text', text: { body: 'Wrong shop' } });
  payload.entry[0].changes[0].value.metadata.phone_number_id = '999';
  world.core.webhook(payload);
  await world.pass();
  assert.equal(from(world), undefined);
});

test('photos from customers are downloaded; photos to customers are uploaded once', async () => {
  const { meta, world } = await liveWorld();
  meta.files.set('file1', Uint8Array.from([0xff, 0xd8, 0xff, 1, 2, 3]));
  world.core.webhook(meta.incoming({ type: 'image', image: { id: 'file1', mime_type: 'image/jpeg', sha256: 'x', caption: 'Is this right?' } }));
  await world.pass();
  const [message] = world.thread(from(world));
  assert.match(message.content.media, /^med_/);
  assert.ok(!('metaId' in message.content));
  assert.equal(world.core.media.row(message.content.media).is_public, 0);

  const { id } = await world.core.media.upload(Uint8Array.from([0xff, 0xd8, 0xff, 9]), { mime: 'image/jpeg', filename: 'a.jpg' });
  const uploads = () => meta.requests.filter((r) => r.path === '/111/media').length;
  for (let i = 0; i < 2; i++) await world.api('POST', `/conversations/${message.conversationId}/messages`, { message: { type: 'image', media: id } });
  assert.equal(uploads(), 1);
  assert.match(meta.sent().at(-1).image.id, /^up/);
});

test('a photo that went out while practising is uploaded again for the real number', async () => {
  const meta = fakeMeta();
  const world = await createWorld({ sample: true, fetch: meta.fetch });
  world.ownProducts();
  const vase = world.core.products.bySlug('blue-stoneware-vase');
  await world.says(`Is this one still there? https://shop.example/shop/p/${vase.slug}`);
  assert.equal(world.last().content.header.media, vase.image);
  await world.api('POST', '/connection', DETAILS);
  await world.api('POST', '/connection/live');
  world.core.webhook(meta.incoming({ type: 'text', text: { body: `Is this one still there? https://shop.example/shop/p/${vase.slug}` } }));
  await world.pass();
  assert.match(meta.sent().at(-1).interactive.header.image.id, /^up/);
});

test('a photo WhatsApp could not use is uploaded again on the next try', async () => {
  const { meta, world } = await liveWorld();
  world.core.webhook(meta.incoming({ type: 'text', text: { body: 'I want to talk to a person' } }));
  await world.pass();
  const { conversationId } = world.last(from(world));
  const chat = () => world.core.conversations.view(world.core.conversations.row(conversationId));
  const { id } = await world.core.media.upload(Uint8Array.from([0xff, 0xd8, 0xff, 9]), { mime: 'image/jpeg', filename: 'a.jpg' });
  const message = await world.api('POST', `/conversations/${conversationId}/messages`, { message: { type: 'image', media: id } });
  assert.equal(chat().needsHuman, false);
  const failed = { errors: [{ code: 131053, title: 'Media upload error', message: 'Media upload error' }] };
  world.core.webhook(meta.status(message.wamid, 'failed', failed));
  assert.equal(chat().needsHuman, true, 'the customer never got the answer, so they are waiting again');
  const first = meta.sent().at(-1).image.id;
  const again = await world.api('POST', `/messages/${message.id}/retry`);
  assert.equal(again.status, 'accepted');
  assert.notEqual(meta.sent().at(-1).image.id, first);
  assert.equal(chat().needsHuman, false);
  // News about an old message that somebody has followed up on by now.
  await world.api('POST', `/conversations/${conversationId}/messages`, { message: { type: 'text', text: 'Did the photo arrive?' } });
  world.core.webhook(meta.status(again.wamid, 'failed', failed));
  assert.equal(chat().needsHuman, false);
});

test('an answer that could not be sent leaves the customer waiting', async () => {
  const { meta, world } = await liveWorld();
  world.core.webhook(meta.incoming({ type: 'text', text: { body: 'I want to talk to a person' } }));
  await world.pass();
  const { conversationId } = world.last(from(world));
  const waiting = async () => (await world.api('GET', '/conversations?filter=waiting')).conversations.length;
  meta.refuse = { code: 131000, message: 'Something went wrong' };
  const message = await world.api('POST', `/conversations/${conversationId}/messages`, { message: { type: 'text', text: 'Hello, how can I help?' } });
  assert.equal(message.status, 'failed');
  assert.equal(await waiting(), 1);
  assert.equal((await world.api('POST', `/messages/${message.id}/retry`)).status, 'accepted');
  assert.equal(await waiting(), 0);
});

test('what a customer deletes is really gone', async () => {
  const { meta, world } = await liveWorld();
  meta.files.set('file1', Uint8Array.from([0xff, 0xd8, 0xff, 1, 2, 3]));
  world.core.webhook(meta.incoming({ type: 'image', id: 'wamid.photo', image: { id: 'file1', mime_type: 'image/jpeg', caption: 'My passport' } }));
  await world.pass();
  const [photo] = world.thread(from(world));
  await world.api('POST', `/conversations/${photo.conversationId}/messages`, { message: { type: 'text', text: 'Please delete that.' }, replyTo: photo.id });
  assert.match(world.last(from(world)).replyTo.text, /passport/);
  world.core.webhook(meta.incoming({ type: 'revoke', revoke: { original_message_id: 'wamid.photo' } }));
  await world.pass();
  const thread = world.thread(from(world));
  assert.equal(thread[0].deleted, true);
  assert.equal(thread.at(-1).replyTo.text, 'This message was deleted');
  assert.throws(() => world.core.media.row(photo.content.media), /not found/);
  assert.doesNotMatch(JSON.stringify(world.core.db.all('SELECT * FROM messages')), /passport/);
  // The same when someone deletes a message here.
  await world.api('DELETE', `/messages/${thread.at(-1).id}`);
  assert.doesNotMatch(JSON.stringify(world.core.db.all('SELECT * FROM messages')), /Please delete that/);
  assert.deepEqual(world.problems, []);
});

test('what a customer writes right after our answer comes below it', async () => {
  const { meta, world } = await liveWorld();
  const says = (body, at) => world.core.webhook(meta.incoming({ type: 'text', text: { body }, timestamp: String(Math.floor(at / 1000)) }));
  const thread = () => world.thread(from(world)).filter((m) => m.type === 'text').map((m) => m.content.text);
  says('Hello', world.now());
  await world.pass(10_400);
  const { conversationId } = world.last(from(world));
  const answer = (text) => world.api('POST', `/conversations/${conversationId}/messages`, { message: { type: 'text', text } });
  await answer('Hi, how can I help?');
  says('Do you have mugs?', world.now());
  assert.deepEqual(thread().slice(-2), ['Hi, how can I help?', 'Do you have mugs?'], 'WhatsApp only tells the second');
  assert.equal((await world.api('GET', '/conversations')).conversations[0].last.text, 'Do you have mugs?');
  await answer('We do, in blue and white.');
  says('Blue please', world.now() - 4000);
  assert.deepEqual(thread().slice(-2), ['We do, in blue and white.', 'Blue please'], 'it takes a moment to get here');
  says('Two of them', world.now() - 5000);
  assert.equal(thread().at(-1), 'Two of them');
  world.core.webhook(meta.aboutCall({ calls: [{ id: 'wacid.X', from: '919811122233', to: '919876543210', event: 'connect', timestamp: String(Math.floor(world.now() / 1000) - 1), direction: 'USER_INITIATED', session: { sdp_type: 'offer', sdp: 'v=0' } }] }));
  assert.equal(world.last(from(world)).type, 'call');
  await world.pass(HOUR);
  await answer('Shall I put them aside?');
  says('How much are they?', world.now() - 40 * 60_000);
  assert.equal(thread().at(-1), 'Shall I put them aside?', 'what was held up for long goes where it belongs in time');
  assert.ok(thread().includes('How much are they?'));
  says('Yes please', world.now() + 90_000);
  assert.equal(world.last(from(world)).at, world.now(), 'nothing comes from the future');
  assert.deepEqual(world.problems, []);
});

test('news about a message may arrive before the message', async () => {
  const { meta, world } = await liveWorld();
  const send = (message) => world.core.webhook(meta.incoming(message));
  const written = (id, body) => send({ id, type: 'text', text: { body } });
  send({ type: 'revoke', revoke: { original_message_id: 'wamid.gone' } });
  send({ type: 'edit', edit: { original_message_id: 'wamid.typo', message: { type: 'text', text: { body: 'Two mugs please' } } } });
  send({ type: 'reaction', reaction: { message_id: 'wamid.typo', emoji: '👍' } });
  await world.pass();
  const before = meta.sent().length;
  written('wamid.gone', 'My password is 1234');
  await world.pass();
  assert.equal(meta.sent().length, before, 'nobody answers what was taken back');
  assert.equal(world.last(from(world)).deleted, true);
  assert.doesNotMatch(JSON.stringify(world.core.db.all('SELECT * FROM messages')), /1234/);
  written('wamid.typo', 'Tow mugs please');
  const message = world.last(from(world));
  assert.deepEqual([message.content.text, message.edited, message.reactions.customer], ['Two mugs please', true, '👍']);
  await world.pass();
  assert.deepEqual(world.problems, []);
});

test('one odd event does not hold up the others', async () => {
  const { meta, world } = await liveWorld();
  const payload = meta.incoming({ type: 'text', text: { body: 'Hello' }, timestamp: 'soon' });
  const { value } = payload.entry[0].changes[0];
  value.messages.unshift({ from: '919811122233', id: 'wamid.odd1', timestamp: '1798093800', type: 'reaction' }, null, { from: '919811122233', id: 'wamid.odd2', timestamp: '1798093800', type: 'system' });
  value.statuses = [null];
  payload.entry.unshift({ id: '222', changes: [null, { field: 'calls', value: { calls: 'none' } }] });
  world.core.webhook(payload);
  await world.pass();
  assert.equal(world.thread(from(world))[0].content.text, 'Hello');
  assert.deepEqual(world.problems, []);
});

test('login codes stop when somebody asks for a great many', async () => {
  const { meta, world } = await liveWorld();
  await world.api('POST', '/templates/submit');
  for (const template of meta.templates) template.status = 'APPROVED';
  await world.api('POST', '/templates/sync');
  await world.api('PATCH', '/settings/store', { verifyPhone: true });
  const ask = (phone) => world.visitor('POST', '/shop/code', { phone });
  await ask('9811122233');
  assert.equal(meta.sent().at(-1).template.name, 'login_code');
  await assert.rejects(ask('9811122233'), { status: 429, code: 'code_sent' }, 'one at a time, and the page knows that the first one still counts');
  for (let i = 0; i < 100; i++) world.core.db.run("INSERT INTO otps (phone, code_hash, expires_at, sent_at) VALUES (?, 'x', ?, ?)", `91990000${1000 + i}`, world.now() + HOUR, world.now());
  await assert.rejects(ask('9811122244'), { status: 503 });
  assert.match((await world.api('GET', '/home')).alerts.map((a) => a.text).join(), /codes/i);
});

test('an answer typed in the WhatsApp Business app counts as an answer', async () => {
  const { meta, world } = await liveWorld();
  world.core.webhook(meta.incoming({ type: 'text', text: { body: 'I want to talk to a person' } }));
  await world.pass();
  const waiting = async () => (await world.api('GET', '/conversations?filter=waiting')).conversations.length;
  assert.equal(await waiting(), 1);
  const echo = { from: '919876543210', to: '919811122233', id: 'wamid.phone1', timestamp: String(Math.floor(world.now() / 1000)), type: 'text', text: { body: 'Hello, this is Olive' } };
  world.core.webhook({ object: 'whatsapp_business_account', entry: [{ id: '222', changes: [{ field: 'smb_message_echoes', value: { messaging_product: 'whatsapp', metadata: { phone_number_id: '111' }, message_echoes: [echo] } }] }] });
  await world.pass();
  assert.equal(await waiting(), 0);
  assert.equal((await world.api('GET', '/reports')).replyTime, 10_000);
  assert.equal(world.last(from(world)).sentBy, 'phone');
  const before = meta.sent().length;
  world.core.webhook(meta.incoming({ type: 'text', text: { body: 'Do you deliver on Sunday?' } }));
  await world.pass();
  assert.equal(meta.sent().length, before, 'the automatic replies stay quiet');
});

test('lists saved as CSV go out as plain text, and Word files by their name', async () => {
  const { meta, world } = await liveWorld();
  world.core.webhook(meta.incoming({ type: 'text', text: { body: 'Hello' } }));
  await world.pass();
  const { conversationId } = world.last(from(world));
  const send = async (mime, filename) => {
    const { id } = await world.core.media.upload(new Uint8Array([80, 75, 3, 4]), { mime, filename });
    await world.api('POST', `/conversations/${conversationId}/messages`, { message: { type: 'document', media: id, filename } });
    return meta.requests.findLast((r) => r.path === '/111/media').body.get('type');
  };
  assert.equal(await send('text/csv', 'prices.csv'), 'text/plain');
  assert.equal(await send('', 'Offer.docx'), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  assert.equal(meta.sent().at(-1).document.filename, 'Offer.docx');
});

test('a refused message says why, and can be sent again', async () => {
  const { meta, world } = await liveWorld();
  world.core.webhook(meta.incoming({ type: 'text', text: { body: 'Hello' } }));
  await world.pass();
  const { conversationId } = world.last(from(world));
  meta.refuse = { code: 130429, message: '(#130429) Rate limit hit' };
  const failed = await world.api('POST', `/conversations/${conversationId}/messages`, { message: { type: 'text', text: 'One moment' } });
  assert.equal(failed.status, 'failed');
  assert.equal(failed.error.retry, true);
  assert.ok(failed.error.message && !failed.error.message.includes('#130429'));
  const waited = async () => (await world.api('GET', '/reports')).replyTime;
  assert.equal(await waited(), null, 'what did not go out is no answer');
  const again = await world.api('POST', `/messages/${failed.id}/retry`);
  assert.equal(again.status, 'accepted');
  world.core.webhook(meta.status(again.wamid, 'failed', { errors: [{ code: 131026, title: 'Message undeliverable' }] }));
  assert.equal(world.last(from(world)).status, 'failed');
  assert.equal(await waited(), null);
});

test('practice customers never receive real messages', async () => {
  const { meta, world } = await liveWorld();
  const before = meta.sent().length;
  const chat = world.core.conversations.ensure(world.customer.id);
  await assert.rejects(world.api('POST', `/conversations/${chat.id}/messages`, { message: { type: 'text', text: 'Hi' } }), { code: 'practice_only' });
  await assert.rejects(world.api('GET', '/practice/customers'), { status: 409 });
  assert.equal(meta.sent().length, before);
});

test('starter templates are sent for approval and used once Meta approves them', async () => {
  const { meta, world } = await liveWorld();
  assert.ok((await world.api('GET', '/templates')).every((t) => t.status === 'draft'));
  const result = await world.api('POST', '/templates/submit');
  assert.deepEqual(result.failed, []);
  assert.equal(result.sent, 15);
  const confirmed = meta.templates.find((t) => t.name === 'order_confirmed');
  assert.equal(confirmed.parameter_format, 'NAMED');
  assert.match(confirmed.components.find((c) => c.type === 'BUTTONS').buttons[0].url, /^https:\/\/shop\.example\/shop\/order\/\{\{1\}\}$/);
  assert.ok(!JSON.stringify(meta.templates).includes('{base}'));
  world.core.webhook({ object: 'whatsapp_business_account', entry: [{ id: '222', changes: [{ field: 'message_template_status_update', value: { event: 'REJECTED', message_template_id: confirmed.id, message_template_name: 'order_confirmed', message_template_language: 'en', reason: 'INVALID_FORMAT' } }] }] });
  const listed = (await world.api('GET', '/templates')).find((t) => t.name === 'order_confirmed');
  assert.deepEqual([listed.status, listed.reason], ['REJECTED', 'INVALID_FORMAT']);
  meta.templates.forEach((t) => (t.status = 'APPROVED'));
  await world.api('POST', '/templates/sync');
  assert.ok((await world.api('GET', '/templates')).every((t) => t.status === 'APPROVED'));
});

test('a broadcast slows down when WhatsApp asks, and stops on a serious problem', async () => {
  const { meta, world } = await liveWorld();
  await world.api('POST', '/templates/submit');
  meta.templates.forEach((t) => (t.status = 'APPROVED'));
  await world.api('POST', '/templates/sync');
  await world.api('POST', '/contacts/import', { agreed: true, rows: [{ name: 'Asha', phone: '9811100001' }, { name: 'Ben', phone: '9811100002' }, { name: 'US person', phone: '+1 212 555 0123' }] });
  const template = (await world.api('GET', '/templates')).find((t) => t.name === 'special_offer');
  const start = () => world.api('POST', '/campaigns', { templateId: template.id, audience: { type: 'everyone' }, variables: { name: '{name}', offer: '10% off', code: 'WELCOME10' } });
  const first = await start();
  assert.equal(first.results.total, 2, 'WhatsApp does not deliver offers to US numbers');
  meta.refuse = { code: 130429, message: 'Rate limit hit' };
  await world.core.tick();
  const waits = async () => {
    const { results, pausedUntil } = await world.api('GET', `/campaigns/${first.id}`);
    return [results.waiting, pausedUntil && pausedUntil - world.now()];
  };
  assert.deepEqual(await waits(), [1, 10_000]);
  await world.pass(9000);
  assert.deepEqual(await waits(), [1, 1000], 'nothing goes out during the break');
  meta.refuse = { code: 80007, message: 'Rate limit issues' };
  await world.pass(1000);
  assert.deepEqual(await waits(), [1, 20_000], 'the next break is longer');
  await world.pass(20_000);
  assert.deepEqual(await waits(), [0, null]);
  assert.equal((await world.api('GET', `/campaigns/${first.id}`)).results.sent, 2);
  const templateMessage = meta.sent().at(-1).template;
  assert.equal(templateMessage.components.find((c) => c.type === 'body').parameters[0].parameter_name, 'name');

  const second = await start();
  meta.refuse = { code: 131042, message: 'Business eligibility payment issue' };
  await world.core.tick();
  const stopped = await world.api('GET', `/campaigns/${second.id}`);
  assert.equal(stopped.status, 'stopped');
  assert.match(stopped.recipients.map((r) => r.reason).join(' '), /payment/i);
});

test('blocking works on WhatsApp too, and a blocked person’s messages do not arrive', async () => {
  const { meta, world } = await liveWorld();
  world.core.webhook(meta.incoming({ type: 'text', text: { body: 'Hello' } }));
  await world.pass();
  await world.api('POST', `/contacts/${from(world).id}/block`, { blocked: true });
  const request = meta.requests.find((r) => r.path === '/111/block_users');
  assert.deepEqual(request.body.block_users, [{ user: '919811122233' }]);
  const before = [meta.sent().length, world.thread(from(world)).length];
  world.core.webhook(meta.incoming({ type: 'text', text: { body: 'Let me in' } }));
  await world.pass();
  assert.deepEqual([meta.sent().length, world.thread(from(world)).length], before);
});

test('someone who has not written today can be blocked too', async () => {
  const { meta, world } = await liveWorld();
  world.core.webhook(meta.incoming({ type: 'text', text: { body: 'Hello' } }));
  await world.pass(48 * HOUR);
  meta.refuseBlock = { code: 139100, message: 'Failed to block some users' };
  const { blocked } = await world.api('POST', `/contacts/${from(world).id}/block`, { blocked: true });
  assert.equal(blocked, true, 'the app keeps them out by itself');
  meta.refuseBlock = null;
  const tries = () => meta.requests.filter((r) => r.path === '/111/block_users' && r.method === 'POST').length;
  assert.equal(tries(), 1);
  world.core.webhook(meta.incoming({ type: 'text', text: { body: 'Hello again' } }));
  await world.pass();
  assert.equal(tries(), 2, 'WhatsApp is asked again once it can be done');
  assert.equal(world.thread(from(world)).filter((m) => m.direction === 'in').length, 1);
});

test('login codes are not shown in the inbox', async () => {
  const { meta, world } = await liveWorld();
  await world.api('POST', '/templates/submit');
  meta.templates.forEach((t) => (t.status = 'APPROVED'));
  await world.api('POST', '/templates/sync');
  await world.api('PATCH', '/settings/store', { verifyPhone: true });
  await world.visitor('POST', '/shop/code', { phone: '+91 98111 22233' });
  const code = meta.sent().at(-1).template.components[0].parameters[0].text;
  assert.match(code, /^\d{6}$/);
  assert.ok(!JSON.stringify(world.thread(from(world))).includes(code));
});

test('offers switched off inside WhatsApp are respected', async () => {
  const { meta, world } = await liveWorld();
  world.core.webhook(meta.incoming({ type: 'text', text: { body: 'START' } }));
  await world.pass();
  assert.equal(from(world).marketing_opt_in, 1);
  world.core.webhook({
    object: 'whatsapp_business_account',
    entry: [{ id: '222', changes: [{ field: 'user_preferences', value: { messaging_product: 'whatsapp', metadata: { phone_number_id: '111' }, contacts: [{ profile: { name: 'Real Customer' }, wa_id: '919811122233' }], user_preferences: [{ wa_id: '919811122233', detail: 'User requested to stop marketing messages', category: 'marketing_messages', value: 'stop', timestamp: 1798093800 }] } }] }],
  });
  assert.equal(from(world).marketing_opt_in, 0);
});
