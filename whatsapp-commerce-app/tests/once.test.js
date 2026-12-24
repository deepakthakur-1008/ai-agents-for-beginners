import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createWorld } from './helpers/world.js';

const KEY = 'a1b2c3d4e5f6a7b8c9d0e1f2';
const count = (world, table) => world.core.db.get(`SELECT count(*) AS n FROM ${table}`).n;

test('an order that got lost on its way back is not placed twice', async () => {
  const world = await createWorld({ sample: true });
  const before = count(world, 'orders');
  const [product] = (await world.visitor('GET', '/shop/products')).filter((p) => !p.options);
  const order = { name: 'Ravi', phone: '9811122233', address: { line: '1 High Street', city: 'Pune', postal: '411001' }, items: [{ productId: product.id, quantity: 1 }], paymentMethod: 'cod' };

  // Two tries at the same moment, one much later, and one with a changed address.
  const [first, second] = await Promise.all([1, 2].map(() => world.visitor('POST', '/shop/orders', { ...order, attempt: KEY })));
  await world.pass(60 * 60_000);
  const third = await world.visitor('POST', '/shop/orders', { ...order, attempt: KEY });
  const changed = await world.visitor('POST', '/shop/orders', { ...order, address: { ...order.address, line: '2 High Street' }, attempt: KEY });
  assert.deepEqual([second.token, third.token, changed.token], [first.token, first.token, first.token]);
  assert.deepEqual([first.again, second.again, third.again], [undefined, true, true]);
  assert.equal(count(world, 'orders'), before + 1);

  // Another cart is another order, also after the first one was cancelled.
  await world.visitor('POST', '/shop/orders', { ...order, attempt: `${KEY}0` });
  await world.api('POST', `/orders/${world.core.orders.byToken(first.token).id}/status`, { status: 'cancelled' });
  assert.notEqual((await world.visitor('POST', '/shop/orders', { ...order, attempt: KEY })).token, first.token);
  // Something that is no key does not keep anyone from ordering.
  await world.visitor('POST', '/shop/orders', { ...order, attempt: 'x' });
  await world.visitor('POST', '/shop/orders', { ...order, attempt: 'x' });
  assert.equal(count(world, 'orders'), before + 5);
});

test('a broadcast or a message that got lost on its way back is not sent twice', async () => {
  const world = await createWorld({ sample: true });
  await world.says('Hello');
  const template = world.core.db.get("SELECT id FROM templates WHERE category = 'MARKETING' AND components NOT LIKE '%IMAGE%' AND status = 'APPROVED' LIMIT 1").id;
  const chat = world.core.db.get('SELECT id FROM conversations WHERE contact_id = ?', world.customer.id).id;
  const send = (body, key = KEY, user = world.owner) => world.api('POST', '/campaigns', body, user, { key });
  const variables = Object.fromEntries((await world.api('GET', '/templates')).find((t) => t.id === template).variables.map((v) => [v.key, 'x']));
  const wish = { name: 'Diwali', templateId: template, variables, audience: { kind: 'all' } };

  // What was refused can be corrected and sent again.
  await assert.rejects(send({ ...wish, scheduledAt: 1 }), /time in the future/);
  const before = count(world, 'campaigns');
  const [first, second] = await Promise.all([send(wish), send(wish)]);
  assert.equal(second.id, first.id);
  assert.equal(count(world, 'campaigns'), before + 1);
  await assert.rejects(send({ ...wish, name: 'Diwali 2' }), /already gone through/);
  assert.equal(count(world, 'campaigns'), before + 1);

  // A colleague, another key and no key at all are new wishes.
  const colleague = await world.api('POST', '/team', { name: 'Kim', email: 'kim@shop.example', password: 'correct horse' });
  assert.notEqual((await send(wish, KEY, world.core.db.get('SELECT * FROM users WHERE id = ?', colleague.id))).id, first.id);
  assert.notEqual((await send(wish, `${KEY}1`)).id, first.id);
  assert.notEqual((await send(wish, null)).id, first.id);

  const text = { message: { type: 'text', text: 'On its way' } };
  const message = await world.api('POST', `/conversations/${chat}/messages`, text, world.owner, { key: KEY });
  assert.equal((await world.api('POST', `/conversations/${chat}/messages`, text, world.owner, { key: KEY })).id, message.id);
  await world.pass(61 * 60_000);
  assert.notEqual((await world.api('POST', `/conversations/${chat}/messages`, text, world.owner, { key: KEY })).id, message.id);
});
