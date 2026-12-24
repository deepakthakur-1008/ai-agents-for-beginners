// The shop takes real orders before a WhatsApp number is connected, and practice never mixes with the real thing.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DAY, HOUR, MINUTE } from '../core/lib/time.js';
import { fakeMeta } from './helpers/meta.js';
import { createWorld } from './helpers/world.js';

const dev = { name: 'Dev Rao', phone: '98200 11223', address: { line: '4 Temple Road', city: 'Pune', postal: '411001' } };

/** An open shop with one product of its own, next to the sample shop it was tried with. */
async function openShop(options) {
  const world = await createWorld({ sample: true, ...options });
  const bowl = await world.api('POST', '/products', { name: 'Clay bowl', price: 45000, stock: 5 });
  await world.api('PATCH', '/settings/store', { phone: '98765 43210' });
  await world.api('POST', '/shop/status', { status: 'open' });
  const buy = async (more = {}) => {
    const { token } = await world.visitor('POST', '/shop/orders', { ...dev, items: [{ productId: bowl.id, quantity: 1 }], paymentMethod: 'cod', ...more });
    return world.api('GET', `/orders/${world.core.orders.byToken(token).id}`);
  };
  return { world, bowl, buy, stock: async () => (await world.api('GET', `/products/${bowl.id}`)).stock };
}

test('opening needs a product of your own and a real way to pay', async () => {
  const world = await createWorld({ sample: true });
  assert.equal((await world.visitor('GET', '/shop')).practice, true);
  await assert.rejects(world.api('POST', '/shop/status', { status: 'open' }), { code: 'no_products' });
  await world.api('POST', '/products', { name: 'Clay bowl', price: 45000 });
  await world.api('PATCH', '/settings/payments', { cod: false, stripe: { enabled: true, secretKey: 'sk_test_1' } });
  await assert.rejects(world.api('POST', '/shop/status', { status: 'open' }), { code: 'no_payments' });
  await world.api('PATCH', '/settings/payments', { cod: true });
  assert.equal((await world.api('POST', '/shop/status', { status: 'open' })).store.status, 'open');
  const shop = await world.visitor('GET', '/shop');
  assert.equal(shop.practice, false);
  assert.deepEqual(shop.payments.map((m) => m.id), ['cod'], 'test cards cannot pay for real goods');
  await world.api('PATCH', '/settings/store', { status: 'practice', name: 'New name' });
  assert.equal((await world.api('GET', '/session')).store.status, 'open', 'typing in Settings cannot close the shop');
});

test('a real order without WhatsApp: nothing is lost, nothing pretends to be sent', async () => {
  const { world, buy, stock } = await openShop();
  assert.deepEqual((await world.visitor('GET', '/shop/products')).map((p) => p.name), ['Clay bowl'], 'sample products are gone');
  assert.match((await world.visitor('POST', '/shop/quote', { items: [], coupon: 'WELCOME10' })).total.toString(), /^0$/);
  const order = await buy();
  await world.pass();
  assert.equal(order.practice, false);
  assert.equal(await stock(), 4);
  const contact = world.core.contacts.byPhone('919820011223');
  assert.equal(contact.demo, 0);
  assert.equal(world.thread(contact).length, 0);
  assert.deepEqual((await world.api('GET', '/home')).alerts, []);
  await assert.rejects(world.api('POST', `/conversations/${order.conversationId}/messages`, { message: { type: 'text', text: 'Hi' } }), { code: 'not_connected' });

  const link = new URL(order.ownWhatsApp);
  assert.equal(link.origin + link.pathname, 'https://wa.me/919820011223');
  assert.match(link.searchParams.get('text'), /^Thank you, Dev\. Your order #\d+ is confirmed\. Please pay ₹450 when it arrives\.\n\nhttps:\/\/shop\.example\/shop\/order\//);
  await world.api('POST', `/orders/${order.id}/status`, { status: 'shipped', courier: 'BlueDart', trackingNumber: '77' });
  const { ownWhatsApp } = await world.api('GET', `/orders/${order.id}`);
  assert.match(new URL(ownWhatsApp).searchParams.get('text'), /on its way\.\n\nBlueDart, number 77/);
});

test('sample coupons and products are refused in an open shop', async () => {
  const { world, bowl } = await openShop();
  const vase = (await world.api('GET', '/products')).find((p) => p.name.includes('vase'));
  const quote = await world.visitor('POST', '/shop/quote', { items: [{ productId: bowl.id, quantity: 1 }, { productId: vase.id, quantity: 1 }], coupon: 'WELCOME10' });
  assert.equal(quote.lines.length, 1);
  assert.match(quote.problems[0], /no longer for sale/);
  assert.match(quote.couponProblem, /not valid/);
  await assert.rejects(world.visitor('GET', `/shop/products/${vase.slug}`), { status: 404 });
  const chatWith = async (contactId) => (await world.api('POST', '/conversations', { contactId })).id;
  const { id: real } = world.core.contacts.fromPhone('+91 98200 11223', { name: 'Dev' });
  await assert.rejects(world.api('POST', `/conversations/${await chatWith(real)}/products`, { ids: [bowl.id, vase.id] }), /sample for practising/);
  await world.says('Hi');
  assert.equal((await world.api('POST', `/conversations/${await chatWith(world.customer.id)}/products`, { ids: [bowl.id, vase.id] })).type, 'list', 'a practice customer may see both');
  await world.api('PATCH', `/products/${vase.id}`, { name: 'Vase from our studio', price: 90000 });
  assert.equal((await world.visitor('GET', '/shop/products')).length, 2, 'a sample product someone edits becomes their own');
});

test('chat links go to the shop’s own number, written so that they work from anywhere', async () => {
  const { world, bowl } = await openShop();
  assert.equal((await world.visitor('GET', '/shop')).chat, 'https://wa.me/919876543210');
  assert.match((await world.visitor('POST', '/shop/cart', { items: [{ productId: bowl.id, quantity: 1 }] })).chat, /^https:\/\/wa\.me\/919876543210\?text=Hi%2C%20I%20would%20like/);
  await world.api('PATCH', '/settings/store', { phone: '' });
  assert.equal((await world.visitor('GET', '/shop')).chat, null);
  await assert.rejects(world.api('PATCH', '/settings/store', { phone: '12' }), /does not look right/);
});

test('number checks wait until WhatsApp is connected', async () => {
  const { world, buy } = await openShop();
  await world.api('PATCH', '/settings/store', { verifyPhone: true });
  const shop = await world.visitor('GET', '/shop');
  assert.deepEqual([shop.verifyPhone, shop.canFindOrders], [false, false]);
  await assert.rejects(world.visitor('POST', '/shop/code', { phone: dev.phone }), { status: 503 });
  assert.equal((await buy()).status, 'confirmed', 'the shop still takes orders');
});

test('a code from the practice shop opens nothing in the real one', async () => {
  const world = await createWorld({ sample: true });
  const { practiceCode } = await world.visitor('POST', '/shop/code', { phone: dev.phone });
  const { pass } = await world.visitor('POST', '/shop/code/check', { phone: dev.phone, code: practiceCode });
  assert.equal((await world.visitor('POST', '/shop/my-orders', { pass })).orders.length, 0);
  await world.api('POST', '/products', { name: 'Clay bowl', price: 45000 });
  await world.api('POST', '/shop/status', { status: 'open' });
  await assert.rejects(world.visitor('POST', '/shop/my-orders', { pass }), { code: 'verify_phone' });
});

test('practising uses up no real stock and no real coupons', async () => {
  const world = await createWorld({ sample: true });
  const bowl = await world.api('POST', '/products', { name: 'Clay bowl', price: 45000, stock: 1 });
  await world.api('POST', '/coupons', { code: 'ONCE', kind: 'percent', value: 10, maxUses: 1 });
  const place = () => world.visitor('POST', '/shop/orders', { ...dev, items: [{ productId: bowl.id, quantity: 1 }], coupon: 'ONCE', paymentMethod: 'cod' });
  const { token } = await place();
  await place();
  const order = world.core.orders.byToken(token);
  assert.equal(order.demo, 1);
  assert.equal((await world.api('GET', `/products/${bowl.id}`)).stock, 1);
  await world.api('POST', `/orders/${order.id}/status`, { status: 'cancelled' });
  assert.equal((await world.api('GET', `/products/${bowl.id}`)).stock, 1);
  assert.equal((await world.api('GET', '/coupons')).find((c) => c.code === 'ONCE').used, 0);
});

test('the owner tries the shop with their own number, then buys for real', async () => {
  const world = await createWorld({ sample: true });
  const bowl = await world.api('POST', '/products', { name: 'Clay bowl', price: 45000 });
  const order = { ...dev, items: [{ productId: bowl.id, quantity: 1 }], paymentMethod: 'cod' };
  await world.visitor('POST', '/shop/orders', order);
  await world.pass();
  const before = world.core.contacts.byPhone('919820011223');
  assert.equal(before.demo, 1);
  assert.equal(world.thread(before).length, 1, 'the practice phone shows the confirmation');
  await world.api('POST', '/shop/status', { status: 'open' });
  await world.visitor('POST', '/shop/orders', order);
  const after = await world.api('GET', `/contacts/${before.id}`);
  assert.deepEqual([after.practice, after.orders, after.spent], [false, 1, 45000]);
  assert.deepEqual(after.recentOrders.map((o) => o.practice), [false, true]);
  assert.equal(world.thread(before).length, 0, 'messages that were never sent are gone');
  await world.api('POST', '/practice/clear');
  assert.equal((await world.api('GET', `/contacts/${before.id}`)).recentOrders.length, 1);
});

test('lists and reports show the real shop once it is open', async () => {
  const { world, buy } = await openShop();
  assert.equal((await world.api('GET', '/orders')).total, 0);
  const order = await buy();
  await world.says('Hi');
  const list = await world.api('GET', '/orders');
  assert.deepEqual(list.orders.map((o) => o.id), [order.id]);
  assert.ok(list.counts.practice > 10);
  assert.equal((await world.api('GET', '/orders?status=practice')).total, list.counts.practice);
  const people = await world.api('GET', '/contacts');
  assert.deepEqual(people.contacts.map((c) => c.name), ['Dev Rao']);
  assert.ok((await world.api('GET', '/contacts?filter=practice')).contacts.every((c) => c.practice));
  const { now, daily, chats } = await world.api('GET', '/reports');
  assert.deepEqual([now.orders, now.revenue, chats, daily.at(-1).orders], [1, 45000, 0, 1]);
  const home = await world.api('GET', '/home');
  assert.deepEqual([home.today.orders, home.toPack], [1, 1]);
  assert.ok(home.unread + home.waiting > 0, 'practice chats stay in the inbox while there is no other kind');
});

test('opening can clear the practice data in one go', async () => {
  const world = await createWorld({ sample: true });
  await world.api('POST', '/products', { name: 'Clay bowl', price: 45000 });
  await world.api('POST', '/shop/status', { status: 'open', clear: true });
  assert.deepEqual((await world.api('GET', '/products')).map((p) => p.name), ['Clay bowl']);
  assert.deepEqual(await world.api('GET', '/coupons'), []);
  assert.equal((await world.api('GET', '/orders')).counts.practice, 0);
  assert.equal((await world.api('GET', '/practice/customers')).length, 1, 'the practice phone still works');
});

test('the made-up words about the sample shop never reach real customers', async () => {
  const world = await createWorld({ sample: true });
  const checked = async () => (await world.api('GET', '/home')).checklist.find((step) => step.id === 'store').done;
  assert.match((await world.visitor('GET', '/shop')).returns, /within 7 days/);
  assert.equal((await world.api('GET', '/settings')).sampleTexts, true);
  assert.equal(await checked(), false, 'sample text does not count as done');
  await world.api('PATCH', '/settings/store', { about: 'We fire every bowl ourselves.' });
  assert.equal(await checked(), true);
  await world.api('POST', '/products', { name: 'Clay bowl', price: 45000 });
  await world.api('POST', '/shop/status', { status: 'open' });
  const shop = await world.visitor('GET', '/shop');
  assert.deepEqual([shop.returns, shop.tagline, shop.about], ['', '', 'We fire every bowl ourselves.']);
  assert.equal((await world.api('GET', '/settings')).sampleTexts, false);
});

test('a paused shop shows its products and takes no orders', async () => {
  const { world, buy } = await openShop();
  await world.api('POST', '/shop/status', { status: 'paused' });
  assert.equal((await world.visitor('GET', '/shop')).paused, true);
  assert.equal((await world.visitor('GET', '/shop/products')).length, 1);
  await assert.rejects(buy(), { code: 'paused' });
  await world.api('POST', '/shop/status', { status: 'open' });
  assert.equal((await buy()).status, 'confirmed');
});

test('practice payments never reach a payment company with real keys', async () => {
  const requests = [];
  const world = await createWorld({ sample: true, fetch: async (url) => (requests.push(String(url)), new Response(JSON.stringify({ id: 'cs_1', url: 'https://checkout.stripe.com/x' }))) });
  const candle = (await world.visitor('GET', '/shop/products')).find((p) => p.name.includes('candle'));
  const place = async () => (await world.visitor('POST', '/shop/orders', { ...dev, items: [{ productId: candle.id, quantity: 1 }], paymentMethod: 'stripe' })).token;
  await world.api('PATCH', '/settings/payments', { stripe: { enabled: true, secretKey: 'sk_live_1' } });
  const token = await place();
  const page = await world.visitor('GET', `/shop/orders/${token}`);
  assert.deepEqual([page.canPay, page.canPretend], [false, true]);
  assert.equal(await world.core.payments.link(world.core.orders.byToken(token)), null);
  assert.equal((await world.visitor('POST', `/shop/orders/${token}/practice-pay`)).paymentStatus, 'paid');
  assert.deepEqual(requests, []);
  await world.api('PATCH', '/settings/payments', { stripe: { enabled: true, secretKey: 'sk_test_1' } });
  assert.equal(await world.core.payments.link(world.core.orders.byToken(await place())), 'https://checkout.stripe.com/x', 'test keys can be tried out');
});

test('an order nobody pays is cancelled after two days, and the product is for sale again', async () => {
  const fetch = async (url) => new Response(JSON.stringify(String(url).endsWith('payment_links') ? { id: 'plink_1', short_url: 'https://rzp.io/i/abc' } : { id: 'plink_1', status: 'created' }));
  const { world, buy, stock } = await openShop({ fetch });
  await world.api('PATCH', '/settings/payments', { razorpay: { enabled: true, keyId: 'rzp_live_1', keySecret: 'secret' } });
  const unpaid = await buy({ paymentMethod: 'razorpay' });
  await world.core.payments.link(world.core.orders.row(unpaid.id));
  const cash = await buy();
  assert.equal(await stock(), 3);
  await world.pass(47 * HOUR);
  assert.equal(world.core.orders.row(unpaid.id).status, 'new');
  await world.pass(2 * HOUR);
  assert.equal(world.core.orders.row(unpaid.id).status, 'cancelled');
  assert.equal(world.core.orders.row(cash.id).status, 'confirmed');
  assert.equal(await stock(), 4);
});

test('carts left behind can be followed up by hand', async () => {
  const { world, bowl } = await openShop();
  await world.visitor('POST', '/shop/cart', { items: [{ productId: bowl.id, quantity: 2 }], ...dev, marketing: true });
  assert.deepEqual(await world.api('GET', '/carts'), [], 'not while they may still be shopping');
  await world.pass(2 * HOUR);
  const [cart] = await world.api('GET', '/carts');
  assert.deepEqual([cart.contact.name, cart.total, cart.remindedAt], ['Dev Rao', 90000, null], 'the automatic reminder did not pretend to be sent');
  assert.match(decodeURIComponent(cart.ownWhatsApp), /^https:\/\/wa\.me\/919820011223\?text=Hi Dev, you left Clay bowl and 1 more in your cart\..*\n\nhttps:\/\/shop\.example\/shop\/cart\//s);
  await assert.rejects(world.api('POST', `/carts/${cart.id}/remind`), /cannot be reminded/);
  await world.api('POST', `/carts/${cart.id}/remind`, { byHand: true });
  assert.ok((await world.api('GET', '/carts'))[0].remindedAt);
});

test('a broadcast in practice tells how many real people it could reach later', async () => {
  const { world } = await openShop();
  await world.api('POST', '/contacts/import', { rows: [{ name: 'Uma', phone: '98200 55555' }, { name: 'Ravi', phone: '98200 66666' }], agreed: true });
  const offer = (await world.api('GET', '/templates')).find((t) => t.starter === 'offer');
  const { count, later } = await world.api('POST', '/campaigns/preview', { templateId: offer.id, audience: { type: 'everyone' } });
  assert.ok(count > 5);
  assert.equal(later, 2);
});

test('connecting WhatsApp later: customers and orders stay, and the owner gets answers on their own phone', async () => {
  const meta = fakeMeta();
  const { world, buy } = await openShop({ fetch: meta.fetch });
  const order = await buy();
  await world.visitor('POST', '/shop/orders', { ...dev, phone: '+44 7700 900123', items: order.items, paymentMethod: 'cod' });
  world.core.db.run("INSERT INTO contacts (id, wa_id, name, source, demo, created_at) VALUES ('con_tried', '919811122233', 'Olive', 'website', 1, 0)");
  await world.api('POST', '/connection', { phoneNumberId: '111', wabaId: '222', appId: '333', accessToken: 'EAAtoken', appSecret: 'shhh' });
  assert.equal((await world.api('POST', '/connection/live')).live, true);
  assert.deepEqual((await world.api('GET', '/orders')).orders.map((o) => o.id), [order.id]);
  world.core.webhook(meta.incoming({ type: 'text', text: { body: 'Hello' } }));
  await world.pass();
  assert.equal(world.core.contacts.byPhone('919811122233').demo, 0);
  assert.equal(meta.sent().at(-1).to, '919811122233');
  const chats = (await world.api('GET', '/conversations')).conversations;
  assert.deepEqual(chats.map((c) => c.contact.name), ['Olive'], 'practice chats are out of the way');
  assert.equal((await world.api('GET', `/orders/${order.id}`)).ownWhatsApp, null, 'updates go out by themselves now');
});

test('going live opens a shop that was still practising', async () => {
  const meta = fakeMeta();
  const world = await createWorld({ sample: true, fetch: meta.fetch });
  await world.api('POST', '/connection', { phoneNumberId: '111', wabaId: '222', appId: '333', accessToken: 'EAAtoken', appSecret: 'shhh' });
  await world.api('POST', '/connection/live');
  const shop = await world.visitor('GET', '/shop');
  assert.deepEqual([shop.practice, shop.chat], [false, 'https://wa.me/919876543210']);
  assert.deepEqual(await world.visitor('GET', '/shop/products'), []);
});

test('planned broadcasts stop when the app changes between practice and real customers', async () => {
  const meta = fakeMeta();
  const world = await createWorld({ sample: true, fetch: meta.fetch });
  const offer = (await world.api('GET', '/templates')).find((t) => t.starter === 'offer');
  const variables = { 'body.name': '{name}', 'body.store': '{store}', 'body.offer': '10% off', 'body.code': 'WELCOME10' };
  const plan = await world.api('POST', '/campaigns', { name: 'Later', templateId: offer.id, variables, audience: { type: 'everyone' }, scheduledAt: world.now() + DAY });
  await world.api('POST', '/connection', { phoneNumberId: '111', wabaId: '222', appId: '333', accessToken: 'EAAtoken', appSecret: 'shhh' });
  await world.api('POST', '/connection/live');
  await world.pass(DAY + MINUTE);
  assert.equal((await world.api('GET', `/campaigns/${plan.id}`)).status, 'stopped');
  assert.equal(meta.sent().length, 0);
});
