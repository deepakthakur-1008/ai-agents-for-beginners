import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DAY, HOUR } from '../core/lib/time.js';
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
  assert.ok(done.results.read > 0 && done.results.read < agreed);
  assert.equal(done.recipients.length, agreed);
  const { contacts } = await world.api('GET', '/contacts?filter=marketing');
  const someone = world.core.contacts.row(contacts[0].id);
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

test('voice calls: permission, answering, missing and hanging up', async () => {
  const world = await createWorld();
  await world.says('Hi');
  const { conversationId } = world.last();
  await assert.rejects(world.api('POST', `/conversations/${conversationId}/call`, { sdp: 'v=0' }), { code: 'call_permission' });
  await world.api('POST', `/conversations/${conversationId}/messages`, { message: { type: 'call_request', text: 'May we call you?' } });
  world.core.practice.act(world.customer, { type: 'call_permission', allowed: true });
  await world.pass();
  assert.equal((await world.api('GET', `/conversations/${conversationId}`)).contact.canCall, true);
  const outgoing = await world.api('POST', `/conversations/${conversationId}/call`, { sdp: 'v=0 offer' });
  const metaId = world.core.calls.row(outgoing.id).meta_id;
  await world.api('POST', `/practice/call/${world.customer.id}`, { callId: metaId, event: 'connect', direction: 'BUSINESS_INITIATED', session: { sdp_type: 'answer', sdp: 'v=0 answer' } });
  assert.equal(world.core.calls.ringing()[0].status, 'active');
  await world.pass(65_000);
  assert.equal((await world.api('POST', `/calls/${outgoing.id}/end`)).status, 'ended');
  assert.match(world.last().content.text, /Voice call, 1:\d\d/);

  const { callId } = await world.api('POST', `/practice/call/${world.customer.id}`, { event: 'connect', session: { sdp_type: 'offer', sdp: 'v=0 offer' } });
  const [ringing] = await world.api('GET', '/calls');
  assert.equal(ringing.session.sdp, 'v=0 offer');
  await world.api('POST', `/calls/${ringing.id}/answer`, { sdp: 'v=0 answer' });
  await world.api('POST', `/practice/call/${world.customer.id}`, { callId, event: 'terminate', status: 'COMPLETED' });
  assert.equal((await world.api('GET', '/calls')).length, 0);

  const missed = await world.api('POST', `/practice/call/${world.customer.id}`, { event: 'connect', session: { sdp_type: 'offer', sdp: 'v=0' } });
  await world.api('POST', `/practice/call/${world.customer.id}`, { callId: missed.callId, event: 'terminate', status: 'FAILED' });
  assert.equal(world.last().content.text, 'Missed call');
  assert.equal((await world.api('GET', '/conversations?filter=waiting')).conversations.length, 1);
});
