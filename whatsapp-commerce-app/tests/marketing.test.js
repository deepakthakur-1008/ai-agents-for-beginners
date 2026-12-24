import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DAY, HOUR, MINUTE } from '../core/lib/time.js';
import { createWorld } from './helpers/world.js';

const offer = async (world) => (await world.api('GET', '/templates')).find((t) => t.name === 'special_offer');

test('a broadcast reaches only people who agreed, with their own name filled in', async () => {
  const world = await createWorld({ sample: true });
  const template = await offer(world);
  const values = Object.fromEntries(template.variables.map((v) => [v.key, v.name === 'name' ? '{name}' : v.example]));
  const preview = await world.api('POST', '/campaigns/preview', { templateId: template.id, audience: { type: 'everyone' } });
  const agreed = world.core.db.get('SELECT count(*) AS n FROM contacts WHERE marketing_opt_in = 1 AND blocked = 0').n;
  const all = world.core.db.get('SELECT count(*) AS n FROM contacts').n;
  assert.equal(preview.count, agreed);
  assert.ok(agreed < all, 'the sample has people who did not agree');
  assert.equal(preview.currency, 'INR');
  const campaign = await world.api('POST', '/campaigns', { name: 'Holiday', templateId: template.id, variables: values, audience: { type: 'everyone' } });
  await world.pass(20_000);
  const done = await world.api('GET', `/campaigns/${campaign.id}`);
  assert.equal(done.status, 'done');
  assert.equal(done.results.delivered, agreed);
  assert.equal(done.recipients.length, agreed);
  const { contacts } = await world.api('GET', '/contacts?filter=marketing');
  const someone = world.core.contacts.row(contacts[0].id);
  // Which practice customers look at it is left to chance, so this one opens the chat.
  world.core.practice.read(someone);
  await world.pass(1000);
  const seen = world.core.db.get("SELECT count(*) AS n FROM messages WHERE campaign_id = ? AND status = 'read'", campaign.id).n;
  assert.ok(seen > 0);
  assert.equal((await world.api('GET', `/campaigns/${campaign.id}`)).results.read, seen);
  assert.match(world.last(someone).content.text, new RegExp(`Hi ${contacts[0].name.split(' ')[0]}`));
});

test('people who stop offers are left out, even from a broadcast that is already waiting', async () => {
  const world = await createWorld({ sample: true });
  await world.api('PATCH', `/contacts/${world.customer.id}`, { marketing: true });
  const template = await offer(world);
  const later = world.now() + 2 * HOUR;
  const campaign = await world.api('POST', '/campaigns', { templateId: template.id, audience: { type: 'chosen', contacts: [world.customer.id] }, scheduledAt: later, variables: { name: '{name}' } });
  assert.equal(campaign.status, 'scheduled');
  assert.match((await world.says('stop')).content.text, /will not send you any more offers/);
  await world.pass(3 * HOUR);
  const done = await world.api('GET', `/campaigns/${campaign.id}`);
  assert.deepEqual([done.status, done.results.sent, done.results.skipped], ['done', 0, 1]);
  assert.match((await world.says('START')).content.text, /offers/i);
  assert.equal(world.core.contacts.row(world.customer.id).marketing_opt_in, 1);
});

test('importing a list never brings back someone who opted out', async () => {
  const world = await createWorld();
  await world.says('STOP');
  const result = await world.api('POST', '/contacts/import', {
    agreed: true,
    rows: [
      { name: 'Alex', phone: '+447700900123' },
      { name: 'New Person', phone: '07700 900 456', labels: 'VIP, Market' },
      { name: 'India', phone: '98765 43210' },
      { name: 'Broken', phone: 'hello' },
    ],
  });
  assert.deepEqual([result.added, result.updated, result.skipped.length], [2, 1, 1]);
  assert.equal(world.core.contacts.row(world.customer.id).marketing_opt_in, 0);
  const india = world.core.contacts.byPhone('919876543210');
  assert.equal(india.marketing_opt_in, 1);
  assert.equal(world.core.contacts.labels().length >= 2, true);
});

test('a new template is checked, sent for approval and approved', async () => {
  const world = await createWorld();
  const create = (text, extra) => world.api('POST', '/templates', { name: 'Diwali Sale', category: 'MARKETING', text, ...extra });
  await assert.rejects(create('{{name}}, hello'), /start or end/);
  await assert.rejects(create('Hi {{1}}, hello.'), /name/);
  const template = await create('Hi {{name}}, our Diwali sale has started.', { buttons: [{ type: 'URL', title: 'Shop now', url: 'https://shop.example/shop' }, { type: 'QUICK_REPLY', title: 'Stop offers' }] });
  assert.deepEqual([template.name, template.status], ['diwali_sale', 'PENDING']);
  await world.pass();
  const listed = (await world.api('GET', '/templates')).find((t) => t.id === template.id);
  assert.equal(listed.status, 'APPROVED');
  await assert.rejects(create('Hi {{name}}, again.'), /already have/);
});

test('saved replies, labels, search and coupons', async () => {
  const world = await createWorld({ sample: true });
  const { api } = world;
  const saved = await api('POST', '/quick-replies', { shortcut: 'Size Guide', text: 'Here is our size guide.' });
  assert.ok(saved.some((r) => r.shortcut === 'sizeguide'));
  await assert.rejects(api('POST', '/quick-replies', { shortcut: 'sizeguide', text: 'x' }), /already have/);
  const label = await api('POST', '/labels', { name: 'Neighbours' });
  await api('PATCH', `/contacts/${world.customer.id}`, { labels: [label.id] });
  await world.says('Do you sell zebra print rugs?');
  assert.equal((await api('GET', `/conversations?label=${label.id}`)).conversations.length, 1);
  const found = await api('GET', '/search?q=zebra');
  assert.equal(found.messages.length, 1);
  assert.equal(found.messages[0].contact, 'Alex Practice');
  await api('POST', '/coupons', { code: 'save 50', kind: 'amount', value: 5000 });
  assert.ok((await api('GET', '/coupons')).some((c) => c.code === 'SAVE50' && c.label.includes('50')));
  await assert.rejects(api('POST', '/coupons', { code: 'BIG', kind: 'percent', value: 120 }), /1 and 100/);
});

test('files nobody uses any more are cleared away, and nothing else', async () => {
  const world = await createWorld({ sample: true });
  const { core } = world;
  const photo = async (purpose) => (await core.media.upload(Uint8Array.from([0xff, 0xd8, 0xff, 1]), { mime: 'image/jpeg', filename: 'a.jpg', purpose })).id;
  const [picked, sent, shown, replaced] = [await photo(), await photo(), await photo('product'), await photo('product')];
  await world.says('Hello');
  await world.api('POST', `/conversations/${world.last().conversationId}/messages`, { message: { type: 'image', media: sent } });
  const { id } = await world.api('POST', '/products', { name: 'Clay bowl', price: 45000, images: [replaced] });
  await world.api('PATCH', `/products/${id}`, { images: [shown] });
  const before = core.db.get('SELECT count(*) AS n FROM media').n;
  await world.pass(3 * DAY);
  assert.equal(core.db.get('SELECT count(*) AS n FROM media').n, before - 2);
  for (const gone of [picked, replaced]) assert.throws(() => core.media.row(gone), /not found/);
  for (const kept of [sent, shown]) assert.equal(core.media.row(kept).id, kept);
  assert.deepEqual(world.problems, []);
});

test('reports add up', async () => {
  const world = await createWorld({ sample: true });
  const report = await world.api('GET', '/reports?days=30');
  const { orders } = await world.api('GET', '/orders?limit=200');
  const counted = orders.filter((o) => o.status !== 'cancelled' && o.createdAt > world.now() - 29 * DAY);
  assert.ok(report.now.orders >= counted.length);
  assert.equal(report.daily.length, 30);
  assert.equal(report.daily.reduce((sum, d) => sum + d.revenue, 0), report.now.revenue);
  assert.equal(report.sources.reduce((sum, s) => sum + s.revenue, 0), report.now.revenue);
  assert.ok(report.products.length > 3);
});

test('the report tells how long customers waited for a person', async () => {
  const world = await createWorld();
  const minutes = () => world.core.db.all('SELECT waited FROM messages WHERE waited IS NOT NULL ORDER BY created_at').map((m) => Math.round(m.waited / MINUTE));
  const reply = async (after) => {
    await world.pass(after);
    await world.api('POST', `/conversations/${world.last().conversationId}/messages`, { message: { type: 'text', text: 'Here is your answer' } });
  };
  await world.says('Hi');
  assert.equal((await world.api('GET', '/reports')).replyTime, null);
  await reply(3 * HOUR);
  assert.deepEqual(minutes(), [], 'the menu had already answered');
  await world.says('Do you also make rugs?');
  await world.says('In blue would be great');
  await reply(10 * MINUTE);
  await world.says('Thank you');
  await world.pass(6 * HOUR);
  await world.says('Can I pick it up myself?');
  await reply(20 * MINUTE);
  assert.deepEqual(minutes(), [10, 20], 'from the first question to the answer, and a thank you is no question');
  await world.api('PATCH', `/conversations/${world.last().conversationId}`, { needsHuman: true });
  await reply(5 * HOUR);
  assert.deepEqual(minutes(), [10, 20], 'marking a chat by hand is a reminder');
  await world.says('One more question about my rug');
  await reply(30 * MINUTE);
  assert.equal(Math.round((await world.api('GET', '/reports')).replyTime / MINUTE), 20, 'the middle one');
  assert.deepEqual(world.problems, []);
});

test('one very long chat does not slow the reports down', async () => {
  const world = await createWorld();
  const { conversationId } = await world.says('Hello');
  const { db } = world.core;
  db.tx(() => {
    for (let i = 0; i < 20_000; i++) {
      db.run(
        "INSERT INTO messages (id, conversation_id, direction, type, content, text, status, sent_by, created_at) VALUES (?, ?, ?, 'text', '{\"text\":\"x\"}', 'x', 'read', ?, ?)",
        `msg_long${i}`, conversationId, i % 3 ? 'in' : 'out', i % 3 ? null : world.owner.id, world.now() - (20_000 - i) * 3 * MINUTE,
      );
    }
  });
  const started = performance.now();
  const report = await world.api('GET', '/reports?days=90');
  assert.ok(performance.now() - started < 2000);
  assert.ok(report.daily.reduce((sum, d) => sum + d.received + d.sent, 0) > 20_000);
  assert.equal(report.chats, 1);
});
