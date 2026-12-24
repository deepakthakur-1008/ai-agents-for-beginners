import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DAY, HOUR } from '../core/lib/time.js';
import { createWorld } from './helpers/world.js';

test('a new customer gets one welcome message with a menu', async () => {
  const world = await createWorld({ sample: true });
  const answer = await world.says('Hello there');
  assert.match(answer.content.text, /Hi Alex, welcome to Marigold Home/);
  assert.deepEqual(world.choices().map((c) => c.title), ['Browse products', 'Track my order', 'Talk to a person']);
  assert.equal(world.thread().length, 2);
  assert.equal(answer.status, 'delivered');
});

test('the same webhook delivered twice is saved once', async () => {
  const world = await createWorld();
  const payloads = [];
  const { webhook } = world.core;
  const { simulator } = await import('../core/whatsapp/simulator.js');
  const phone = simulator({ ...world.core, deliver: (p) => payloads.push(p), later: () => {} });
  phone.act(world.customer, { type: 'text', text: 'Is anyone there?' });
  webhook(payloads[0]);
  webhook(payloads[0]);
  await world.pass();
  assert.equal(world.thread().filter((m) => m.direction === 'in').length, 1);
});

test('asking for a person flags the chat, and general replies stay quiet after that', async () => {
  const world = await createWorld();
  await world.says('Hi');
  const answer = await world.taps('Talk to a person');
  assert.match(answer.content.text, /will reply here soon/);
  const [chat] = (await world.api('GET', '/conversations?filter=waiting')).conversations;
  assert.equal(chat.contact.name, 'Alex Practice');
  await world.says('It is about my last order');
  assert.equal(world.last().direction, 'in');
  await world.api('POST', `/conversations/${chat.id}/messages`, { message: { type: 'text', text: 'Hello Alex, how can I help?' } });
  assert.equal((await world.api('GET', '/conversations?filter=waiting')).conversations.length, 0);
});

test('once a person has joined a checkout, what the customer types is for them', async () => {
  const world = await createWorld({ sample: true });
  const [vase] = await world.visitor('GET', '/shop/products?q=vase');
  await world.says(`/shop/p/${vase.slug}`);
  await world.taps('Buy now');
  assert.match((await world.taps('Checkout')).content.text, /Where should we deliver/);
  const { conversationId } = world.last();
  await world.api('POST', `/conversations/${conversationId}/messages`, { message: { type: 'text', text: 'We also have it in green.' } });
  const answer = await world.says('Oh nice, then I would like the green one please');
  assert.equal(answer.direction, 'in', 'this is not an address');
  assert.ok((await world.api('GET', '/conversations?filter=waiting')).conversations.some((c) => c.id === conversationId));
  await world.pass(2 * HOUR);
  assert.match((await world.says('12 Lake View Road, Flat 4, Pune 411001')).content.text, /Choose how to pay/, 'the order can still be finished afterwards');
});

test('a message the customer deleted cannot be sent on to others', async () => {
  const world = await createWorld();
  await world.says('My card number is 1234');
  const { id, wamid, conversationId } = world.thread().find((m) => m.direction === 'in');
  world.core.messages.revoke({ target: wamid });
  await assert.rejects(world.api('POST', `/messages/${id}/forward`, { to: [conversationId] }), /deleted this message/);
});

test('files WhatsApp does not take are explained before they are sent', async () => {
  const { core, customer, api, says, last } = await createWorld();
  const file = (text, mime, filename) => core.media.upload(new TextEncoder().encode(text), { mime, filename });
  await assert.rejects(file('PK\u0003\u0004', 'application/zip', 'photos.zip'), /does not take this kind of file/);
  await assert.rejects(file('\0\0\0 ftypheic', 'image/heic', 'photo.heic'), /does not take this kind of file/);
  assert.equal((await file('name,phone', 'text/csv', 'list.csv')).kind, 'document');
  // Without Office installed, a browser does not know what a Word file is.
  assert.equal((await file('PK\u0003\u0004', '', 'Offer.docx')).kind, 'document');
  // A customer may send anything. Passing it on is where it stops.
  await says('Hi');
  const id = core.messages.seed({ conversation: core.conversations.ensure(customer.id), direction: 'in', message: { type: 'document', media: await core.media.save(new Uint8Array([80, 75, 3, 4]), { mime: 'application/zip', filename: 'a.zip' }), filename: 'a.zip' }, at: core.db.get('SELECT max(created_at) AS at FROM messages').at });
  const [sent] = await api('POST', `/messages/${id}/forward`, { to: [last().conversationId] });
  assert.equal(sent.status, 'failed');
  assert.match(sent.error.message, /does not take this kind of file/);
});

test('a contact card always carries a complete phone number', async () => {
  const world = await createWorld();
  await world.says('Hello');
  const { id } = world.core.conversations.ensure(world.customer.id);
  const share = (phone) => world.api('POST', `/conversations/${id}/messages`, { message: { type: 'contacts', contacts: [{ name: 'Ravi Courier', phone }] } });
  await share('98200 11223');
  assert.equal(world.last().content.contacts[0].phone, '+91 98200 11223');
  await assert.rejects(share('12'), /does not look right/);
});

test('free-form replies are refused after 24 hours, templates are not', async () => {
  const world = await createWorld();
  await world.says('Hi');
  const { conversationId } = world.last();
  await world.pass(DAY);
  await assert.rejects(world.api('POST', `/conversations/${conversationId}/messages`, { message: { type: 'text', text: 'Still there?' } }), { code: 'window_closed' });
  const template = (await world.api('GET', '/templates')).find((t) => t.name === 'continue_chat');
  const sent = await world.api('POST', `/conversations/${conversationId}/template`, { templateId: template.id, values: { name: 'Alex', store: 'Marigold Home' } });
  assert.match(sent.content.text, /Hi Alex, this is Marigold Home/);
  assert.notEqual(sent.status, 'failed');
});

test('keyword replies match whole words and can appear in the menu', async () => {
  const world = await createWorld();
  await world.api('POST', '/rules', { keywords: 'price, cost', reply: 'Hi {name}, prices are on our website.', menuLabel: 'Prices' });
  await world.says('Hi');
  assert.ok(world.choices().some((c) => c.title === 'Prices'));
  assert.equal((await world.says('What does it cost?')).content.text, 'Hi Alex, prices are on our website.');
  await world.says('I love your costume jewellery');
  assert.equal(world.last().direction, 'in');
});

test('a keyword reply can be the start of what a person goes on with', async () => {
  const world = await createWorld();
  const chat = () => world.api('GET', `/conversations/${world.core.conversations.ensure(world.customer.id).id}`);
  await world.says('Hi');
  assert.match((await world.says('I want to return a mug')).content.text, /send us your order number and a photo/);
  assert.equal((await chat()).needsHuman, true, 'the team sees that someone is waiting');
  await world.says('Where is my order?');
  assert.equal(world.last().direction, 'in', 'nothing automatic comes in between');

  const [rule] = await world.api('GET', '/rules');
  await world.api('PATCH', `/rules/${rule.id}`, { ...rule, person: false });
  await world.api('POST', `/conversations/${world.last().conversationId}/messages`, { message: { type: 'text', text: 'All done!' } });
  await world.pass(2 * HOUR);
  assert.equal((await chat()).needsHuman, false);
  assert.match((await world.says('A refund, please')).content.text, /send us your order number/);
  assert.equal((await chat()).needsHuman, false);
});

test('outside opening hours the customer hears when the shop opens, once', async () => {
  const world = await createWorld();
  await world.api('PATCH', '/settings/hours', { enabled: true });
  await world.api('PATCH', '/settings/automations', { menu: { enabled: false } });
  await world.pass(8 * HOUR); // Thursday 8 pm in India
  assert.match((await world.says('Do you ship to Goa')).content.text, /reply when we open at 9 am tomorrow/);
  await world.says('Hello?');
  assert.equal(world.last().direction, 'in');
});

test('reactions, stars, notes and hidden messages', async () => {
  const world = await createWorld();
  await world.says('Hi');
  const [mine, reply] = world.thread();
  await world.api('POST', `/messages/${mine.id}/reaction`, { emoji: '👍' });
  world.core.practice.act(world.customer, { type: 'reaction', target: reply.wamid, emoji: '❤️' });
  await world.api('POST', `/messages/${mine.id}/star`, { starred: true });
  await world.api('POST', `/conversations/${mine.conversationId}/notes`, { text: 'Met at the market' });
  const [first, second] = world.thread();
  assert.equal(first.reactions.ours, '👍');
  assert.equal(second.reactions.customer, '❤️');
  assert.equal((await world.api('GET', '/starred')).length, 1);
  const phone = await world.api('GET', `/practice/thread/${world.customer.id}`);
  assert.ok(!JSON.stringify(phone).includes('Met at the market'), 'notes never reach the customer');
  await world.api('DELETE', `/messages/${second.id}`);
  assert.equal(world.thread().length, 2);
});

test('read receipts move ticks forward and never back', async () => {
  const world = await createWorld();
  await world.says('Hi');
  const { id, wamid } = world.last();
  await world.api('POST', `/practice/read/${world.customer.id}`);
  assert.equal(world.last().status, 'read');
  world.core.messages.applyStatus({ wamid, status: 'delivered', at: world.now() });
  assert.equal(world.core.messages.row(id).status, 'read');
});

test('a receipt that arrives before the message is saved is not lost', async () => {
  const world = await createWorld();
  await world.says('Hi');
  const { conversationId } = world.last();
  const { practice, messages } = world.core;
  const send = practice.send;
  practice.send = async (payload) => {
    const sent = await send(payload);
    messages.applyStatus({ kind: 'status', wamid: sent.wamid, status: 'delivered', at: world.now() });
    return sent;
  };
  const message = await world.api('POST', `/conversations/${conversationId}/messages`, { message: { type: 'text', text: 'Quick one' } });
  assert.equal(message.status, 'delivered');
});

test('two records for one person are joined when WhatsApp shows they are the same', async () => {
  const { core, api } = await createWorld();
  const byPhone = core.contacts.fromPhone('+447700900555', { name: 'Ravi', source: 'website' });
  const byId = core.contacts.resolve({ waId: null, bsuid: 'GB.999', username: 'ravi', profileName: 'Ravi K' });
  const write = (contact, text, at) => core.messages.seed({ conversation: core.conversations.ensure(contact.id), direction: 'in', message: { type: 'text', text }, at });
  write(byPhone, 'Hi there', core.now() - 3000);
  write(byId, 'Hello', core.now() - 2000);
  await api('DELETE', `/messages/${write(byId, 'Sorry, wrong shop', core.now() - 1000)}`);
  const joined = core.contacts.resolve({ waId: '447700900555', bsuid: 'GB.999', username: 'ravi', profileName: 'Ravi K' });
  assert.equal(joined.id, byPhone.id);
  assert.equal(joined.username, 'ravi');
  const { contacts } = await api('GET', '/contacts?q=ravi');
  assert.equal(contacts.length, 1);
  assert.deepEqual(core.messages.list(contacts[0].conversationId).messages.map((m) => m.content.text), ['Hi there', 'Hello']);
  assert.equal((await api('GET', '/conversations')).conversations.find((c) => c.contact.id === byPhone.id).last.text, 'Hello', 'not the one that was deleted');
});

test('two robots cannot keep each other talking', async () => {
  const world = await createWorld();
  for (let i = 0; i < 60; i++) {
    world.core.practice.act(world.customer, { type: 'text', text: 'Hello' });
    await world.pass(1000);
  }
  assert.ok(world.thread().filter((m) => m.sentBy === 'bot').length <= 30);
});

test('nobody can use the admin without signing in, and staff cannot change settings', async () => {
  const world = await createWorld({ sample: true });
  for (const [method, path] of [['GET', '/conversations'], ['GET', '/contacts'], ['GET', '/orders'], ['GET', '/settings'], ['GET', '/practice/customers'], ['POST', '/campaigns'], ['PATCH', '/settings/store']]) {
    await assert.rejects(world.visitor(method, path), { status: 401 }, path);
  }
  const helper = await world.api('POST', '/team', { name: 'Hari Helper', email: 'hari@shop.example', password: 'another horse' });
  await world.api('GET', '/orders', undefined, helper);
  for (const [method, path] of [['PATCH', '/settings/store'], ['POST', '/connection'], ['POST', '/team'], ['POST', '/practice/clear']]) {
    await assert.rejects(world.api(method, path, {}, helper), { status: 403 }, path);
  }
  await assert.rejects(world.visitor('POST', '/owner', { name: 'Eve', email: 'eve@evil.example', password: 'let me in please' }), { status: 409 });
});

test('secrets are stored encrypted and never sent to the browser', async () => {
  const world = await createWorld();
  await world.api('POST', '/connection', { phoneNumberId: '111', wabaId: '222', appId: '333', accessToken: 'EAAtoken', appSecret: 'shhh' });
  const settings = await world.api('GET', '/settings');
  assert.equal(settings.whatsapp.accessToken, true);
  assert.ok(!JSON.stringify(settings).includes('EAAtoken'));
  assert.ok(!world.core.db.get("SELECT value FROM settings WHERE key = 'whatsapp'").value.includes('EAAtoken'));
  await world.api('POST', '/connection', { phoneNumberId: '112', accessToken: '' });
  assert.equal(world.core.settings.get('whatsapp').accessToken, 'EAAtoken');
  assert.equal(world.core.settings.get('whatsapp').phoneNumberId, '112');
});
