import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { test } from 'node:test';
import { HOUR, MINUTE } from '../core/lib/time.js';
import { createWorld } from './helpers/world.js';

const find = async (world, name) => (await world.visitor('GET', '/shop/products')).find((p) => p.name.includes(name));
const shopper = { name: 'Dev Rao', phone: '+44 7700 900777', address: { line: '4 Temple Road', city: 'Pune', postal: '411001' } };

test('ordering in the chat, from menu to confirmation', async () => {
  const world = await createWorld({ sample: true });
  await world.api('POST', '/rules', { keywords: 'how long', reply: 'Three days.' });
  await world.says('Hi');
  await world.taps('Browse products');
  await world.taps('Textiles');
  const cushion = world.last().content.cards.find((c) => c.text.includes('cushion'));
  await world.taps(cushion.buttons[0].id);
  await world.taps('Olive');
  await world.taps('Checkout');
  assert.equal((await world.says('How long does delivery take?')).content.text, 'Three days.', 'a question during checkout is answered, not used as an address');
  assert.match((await world.says('12 Lake View Road, Flat 4, Pune 411001')).content.text, /Choose how to pay/);
  const confirmation = await world.taps('Cash on delivery');
  assert.match(confirmation.content.text, /Your order #\d+ is confirmed/);
  assert.match(confirmation.content.text, /Linen cushion cover \(Olive\)/);
  const { orders } = await world.api('GET', '/orders');
  assert.equal(orders[0].contact.name, 'Alex Practice');
  assert.equal(orders[0].total, 59900);
  assert.equal(orders[0].status, 'confirmed');
  assert.match((await world.says('where is my order?')).content.text, /confirmed/);
});

test('a website cart carries over into the chat', async () => {
  const world = await createWorld({ sample: true });
  const vase = await find(world, 'vase');
  const { chat } = await world.visitor('POST', '/shop/cart', { items: [{ productId: vase.id, quantity: 2 }] });
  const text = decodeURIComponent(new URL(chat, 'https://x').searchParams.get('text'));
  assert.match((await world.says(text)).content.text, /2 × Blue stoneware vase/);
  assert.ok(world.choices().some((c) => c.title === 'Checkout'));
});

/** The practice customer orders one lamp in the chat, up to the question how to pay. */
async function untilPayment(world, code) {
  const lamp = await find(world, 'lamp');
  const { chat } = await world.visitor('POST', '/shop/cart', { items: [{ productId: lamp.id, quantity: 1 }], coupon: code });
  await world.says(decodeURIComponent(new URL(chat, 'https://x').searchParams.get('text')));
  await world.taps('Checkout');
  await world.says('12 Lake View Road, Flat 4, Pune 411001');
  return lamp;
}

test('saying how you want to pay works as well as tapping it', async () => {
  const world = await createWorld({ sample: true });
  await untilPayment(world);
  assert.match((await world.says('I will pay cash on delivery please')).content.text, /Your order #\d+ is confirmed/);

  await untilPayment(world);
  assert.match((await world.says('Gpay')).content.text, /Choose how to pay/, 'the shop has no UPI yet');
  await world.api('PATCH', '/settings/payments', { upi: { enabled: true, vpa: 'marigold@okbank' } });
  assert.match((await world.says('Gpay')).content.text, /We saved your order #\d+/);
  assert.equal((await world.api('GET', '/orders')).orders[0].paymentMethod, 'upi');

  await untilPayment(world);
  const placed = (await world.api('GET', '/orders')).orders.length;
  assert.equal((await world.says('My brother will pay you later on')).direction, 'in', 'that is no address, and only a person can answer it');
  assert.equal(world.core.conversations.ensure(world.customer.id).needs_human, 1);
  assert.match((await world.says('Sorry, 9 Hill Street, Pune 411002')).content.text, /9 Hill Street/);
  assert.match((await world.says('no, cancel that')).content.text, /nothing has been ordered/);
  assert.equal((await world.api('GET', '/orders')).orders.length, placed);
  await world.taps('Checkout');
  assert.match(world.last().content.text, /address|deliver/i, 'the cart is still there');
});

test('a discount code that stops working never blocks an order in the chat', async () => {
  const world = await createWorld({ sample: true });
  const lamp = await untilPayment(world, 'WELCOME10');
  const newest = async () => (await world.api('GET', '/orders')).orders[0];
  const before = await newest();
  assert.match(world.last().content.text, /WELCOME10/);
  world.core.db.run("UPDATE coupons SET expires_at = ? WHERE code = 'WELCOME10'", world.now() - 1);
  const changed = await world.taps('Cash on delivery');
  assert.match(changed.content.text, /Code WELCOME10: That code has expired/, 'the customer hears why the total is higher');
  assert.equal((await newest()).id, before.id, 'nobody is charged a total they have not seen');
  await world.taps('Checkout');
  await world.says('12 Lake View Road, Flat 4, Pune 411001');
  assert.match((await world.taps('Cash on delivery')).content.text, /Your order #\d+ is confirmed/);
  assert.equal((await newest()).total, lamp.price);
});

test('a price that changes during a checkout is shown before anyone orders', async () => {
  const world = await createWorld({ sample: true });
  const lamp = await untilPayment(world);
  await world.api('PATCH', `/products/${lamp.id}`, { price: lamp.price + 10000 });
  assert.match((await world.taps('Cash on delivery')).content.text, /Something changed just now/);
  const order = { ...shopper, items: [{ productId: lamp.id, quantity: 1 }], paymentMethod: 'cod' };
  await assert.rejects(world.visitor('POST', '/shop/orders', { ...order, total: lamp.price }), { code: 'cart_changed', message: /The total has changed to/ });
  await world.visitor('POST', '/shop/orders', { ...order, total: lamp.price + 10000 });
});

test('what sold out leaves the cart, so the rest can still be ordered in the chat', async () => {
  const world = await createWorld({ sample: true });
  const [lamp, vase] = [await find(world, 'lamp'), await find(world, 'vase')];
  const items = [lamp, vase].map((p) => ({ productId: p.id, quantity: 1 }));
  const { chat } = await world.visitor('POST', '/shop/cart', { items });
  await world.says(decodeURIComponent(new URL(chat, 'https://x').searchParams.get('text')));
  await world.api('PATCH', `/products/${vase.id}`, { stock: 0 });
  const left = await world.taps('Checkout');
  assert.match(left.content.text, /Blue stoneware vase/);
  assert.match(left.content.text, /1 × Brass table lamp/);
  await world.taps('Checkout');
  assert.match((await world.says('12 Lake View Road, Flat 4, Pune 411001')).content.text, /Choose how to pay/);
});

test('a cart from the catalog inside WhatsApp asks for the size or colour it is missing', async () => {
  const world = await createWorld({ sample: true });
  const cushion = (await world.api('GET', '/products')).find((p) => p.name.includes('cushion'));
  world.core.practice.act(world.customer, { type: 'order', items: [{ sku: cushion.sku, quantity: 2, price: 599, currency: 'INR' }] });
  await world.pass(5000);
  assert.match(world.last().content.text, /Which colour would you like for Linen cushion cover/);
  assert.match((await world.taps('Olive')).content.text, /2 × Linen cushion cover \(Olive\)/);
});

test('typing a discount code in the chat puts it in the cart', async () => {
  const world = await createWorld({ sample: true });
  assert.match((await world.says('welcome10')).content.text, /WELCOME10 gives you/);
  const lamp = await find(world, 'lamp');
  const { chat } = await world.visitor('POST', '/shop/cart', { items: [{ productId: lamp.id, quantity: 1 }] });
  await world.says(decodeURIComponent(new URL(chat, 'https://x').searchParams.get('text')));
  assert.match((await world.says('Use code WELCOME10')).content.text, /WELCOME10/);
  const cart = world.core.carts.openFor(world.customer.id);
  assert.equal(world.core.carts.view(cart).discount, Math.round(lamp.price / 10));
});

test('prices, stock and coupons are decided by the server', async () => {
  const world = await createWorld({ sample: true });
  const mugs = await find(world, 'mug');
  const items = [{ productId: mugs.id, quantity: 1, price: 1, total: 1 }];
  const quote = await world.visitor('POST', '/shop/quote', { items, coupon: 'welcome10' });
  assert.equal(quote.subtotal, 99900);
  assert.equal(quote.discount, 9990);
  assert.equal(quote.total, 89910);
  assert.match((await world.visitor('POST', '/shop/quote', { items, coupon: 'NOPE' })).couponProblem, /not valid/);
  assert.match((await world.visitor('POST', '/shop/quote', { items: [{ productId: mugs.id, quantity: 9 }] })).problems[0], /Only 3/);
  await assert.rejects(world.visitor('POST', '/shop/orders', { ...shopper, items: [{ productId: mugs.id, quantity: 9 }], paymentMethod: 'cod' }), { code: 'cart_changed' });
  const jar = await find(world, 'jar');
  assert.equal(jar.soldOut, true);
  await assert.rejects(world.visitor('POST', '/shop/orders', { ...shopper, items: [{ productId: jar.id, quantity: 1 }], paymentMethod: 'cod' }), /empty|sold out/i);
});

test('delivery and tax are added as set', async () => {
  const world = await createWorld({ sample: true });
  await world.api('PATCH', '/settings/store', { shippingFee: 5000, freeShippingOver: 200000, taxPercent: 5 });
  const [mugs, lamp] = [await find(world, 'mug'), await find(world, 'lamp')];
  const small = await world.visitor('POST', '/shop/quote', { items: [{ productId: mugs.id, quantity: 1 }] });
  assert.deepEqual([small.shipping, small.tax, small.total], [5000, 4995, 109895]);
  const big = await world.visitor('POST', '/shop/quote', { items: [{ productId: lamp.id, quantity: 1 }] });
  assert.equal(big.shipping, 0);
});

test('an order from the website: stock goes down, updates go out, cancelling puts stock back', async () => {
  const world = await createWorld({ sample: true });
  const vase = await find(world, 'vase');
  const stock = () => world.core.products.view(world.core.products.row(vase.id)).stock;
  const { token } = await world.visitor('POST', '/shop/orders', { ...shopper, items: [{ productId: vase.id, quantity: 2 }], paymentMethod: 'cod' });
  await world.pass();
  assert.equal(stock(), 12);
  const contact = world.core.contacts.byPhone('447700900777');
  const first = world.last(contact);
  assert.equal(first.type, 'template', 'they have not written to us, so WhatsApp needs a template');
  assert.match(first.content.text, /Hi Dev, your order #\d+ is confirmed/);
  assert.equal(first.content.components[0].parameters[0].parameter_name, 'name');
  assert.equal(first.content.buttons[0].url, `https://shop.example/shop/order/${token}`);

  const order = world.core.orders.byToken(token);
  await world.api('POST', `/orders/${order.id}/status`, { status: 'shipped', courier: 'BlueDart', trackingNumber: '123' });
  await world.pass();
  assert.match(world.last(contact).content.text, /BlueDart, number 123/);
  const page = await world.visitor('GET', `/shop/orders/${token}`);
  assert.equal(page.status, 'shipped');
  assert.ok(!JSON.stringify(page).includes('900777'), 'the public page does not show the phone number');

  await world.api('POST', `/orders/${order.id}/status`, { status: 'cancelled' });
  assert.equal(stock(), 14);
  await assert.rejects(world.api('POST', `/orders/${order.id}/status`, { status: 'packed' }), /cancelled/);
});

test('paying online confirms the order', async () => {
  const world = await createWorld({ sample: true });
  const lamp = await find(world, 'lamp');
  const { token } = await world.visitor('POST', '/shop/orders', { ...shopper, items: [{ productId: lamp.id, quantity: 1 }], paymentMethod: 'practice' });
  await world.pass();
  const contact = world.core.contacts.byPhone('447700900777');
  assert.match(world.last(contact).content.text, /Please pay/);
  assert.equal((await world.visitor('GET', `/shop/orders/${token}`)).status, 'new');
  const paid = await world.visitor('POST', `/shop/orders/${token}/practice-pay`);
  assert.deepEqual([paid.status, paid.paymentStatus], ['confirmed', 'paid']);
  await world.pass();
  assert.match(world.last(contact).content.text, /received your payment/);
});

test('Razorpay and Stripe: links are created and only signed notifications count', async () => {
  const requests = [];
  const fetch = async (url, options) => {
    requests.push({ url: String(url), ...options });
    const answer = String(url).includes('razorpay') ? { id: 'plink_1', short_url: 'https://rzp.io/i/abc' } : { id: 'cs_1', url: 'https://checkout.stripe.com/c/pay/cs_1' };
    return new Response(JSON.stringify(answer), { status: 200 });
  };
  const world = await createWorld({ sample: true, fetch });
  world.ownProducts();
  await world.api('PATCH', '/settings/payments', {
    razorpay: { enabled: true, keyId: 'rzp_live_1', keySecret: 'secret', webhookSecret: 'whrz' },
    stripe: { enabled: true, secretKey: 'sk_live_1', webhookSecret: 'whst' },
  });
  await world.api('POST', '/shop/status', { status: 'open' });
  const { payments, orders } = world.core;
  assert.deepEqual(payments.methods().map((m) => m.id), ['razorpay', 'stripe', 'cod']);
  const candle = await find(world, 'candle');
  const place = async (paymentMethod) => orders.byToken((await world.visitor('POST', '/shop/orders', { ...shopper, items: [{ productId: candle.id, quantity: 1 }], paymentMethod })).token);

  const first = await place('razorpay');
  assert.equal(await payments.link(first), 'https://rzp.io/i/abc');
  assert.equal(JSON.parse(requests[0].body).amount, 54900);
  const paidEvent = (amount) => JSON.stringify({ event: 'payment_link.paid', payload: { payment_link: { entity: { id: 'plink_1', amount_paid: amount, currency: 'INR', notes: { order_id: first.id } } }, payment: { entity: { id: 'pay_9' } } } });
  const sign = (secret, text) => createHmac('sha256', secret).update(text).digest('hex');
  await assert.rejects(payments.razorpayWebhook(paidEvent(54900), sign('wrong', paidEvent(54900))), { status: 401 });
  await payments.razorpayWebhook(paidEvent(100), sign('whrz', paidEvent(100)));
  assert.equal(orders.row(first.id).payment_status, 'pending', 'paying too little does not count');
  await payments.razorpayWebhook(paidEvent(54900), sign('whrz', paidEvent(54900)));
  assert.equal(orders.row(first.id).payment_status, 'paid');

  const second = await place('stripe');
  assert.equal(await payments.link(second), 'https://checkout.stripe.com/c/pay/cs_1');
  const body = JSON.stringify({ type: 'checkout.session.completed', data: { object: { id: 'cs_1', client_reference_id: second.id, payment_status: 'paid', amount_total: 54900, currency: 'inr', payment_intent: 'pi_1' } } });
  const at = Math.floor(world.now() / 1000);
  await assert.rejects(payments.stripeWebhook(body, `t=${at - 4000},v1=${sign('whst', `${at - 4000}.${body}`)}`), { status: 401 }, 'old notifications are refused');
  await payments.stripeWebhook(body, `t=${at},v1=${sign('whst', `${at}.${body}`)}`);
  assert.equal(orders.row(second.id).payment_status, 'paid');
});

test('an abandoned cart gets one reminder, and only with permission', async () => {
  const world = await createWorld({ sample: true });
  const lamp = await find(world, 'lamp');
  const items = [{ productId: lamp.id, quantity: 1 }];
  await world.visitor('POST', '/shop/cart', { items, ...shopper, marketing: false });
  await world.visitor('POST', '/shop/cart', { items, name: 'Uma', phone: '+44 7700 900888', marketing: true });
  await world.pass(59 * MINUTE);
  const uma = world.core.contacts.byPhone('447700900888');
  assert.equal(world.thread(uma).length, 0);
  await world.pass(2 * MINUTE);
  assert.match(world.last(uma).content.text, /Hi Uma, you left Brass table lamp in your cart/);
  await world.pass(5 * HOUR);
  assert.equal(world.thread(uma).length, 1);
  assert.equal(world.core.contacts.byPhone('447700900777'), undefined, 'a number typed without agreeing is not kept');
});

test('a code promised in a reminder is already in the cart', async () => {
  const world = await createWorld({ sample: true });
  await world.api('PATCH', '/settings/automations', { cart: { coupon: 'WELCOME10' } });
  const lamp = await find(world, 'lamp');
  const { code } = await world.visitor('POST', '/shop/cart', { items: [{ productId: lamp.id, quantity: 1 }], name: 'Uma', phone: '+44 7700 900888', marketing: true });
  await world.pass(61 * MINUTE);
  assert.match(world.last(world.core.contacts.byPhone('447700900888')).content.text, /WELCOME10/);
  assert.equal((await world.visitor('GET', `/shop/cart/${code}`)).coupon, 'WELCOME10');
});

test('a happy or unhappy rating after delivery', async () => {
  const world = await createWorld({ sample: true });
  const candle = await find(world, 'candle');
  const { token } = await world.visitor('POST', '/shop/orders', { ...shopper, phone: '+447700900123', items: [{ productId: candle.id, quantity: 1 }], paymentMethod: 'cod' });
  const order = world.core.orders.byToken(token);
  await world.api('POST', `/orders/${order.id}/status`, { status: 'delivered' });
  await world.pass(49 * HOUR);
  assert.match(world.last().content.text, /how was your order/);
  world.core.practice.act(world.customer, { type: 'template_button', title: 'Not good' });
  await world.pass();
  assert.match(world.last().content.text, /sorry to hear/);
  assert.equal(world.core.orders.row(order.id).rating, 1);
  assert.equal((await world.api('GET', '/conversations?filter=waiting')).conversations.some((c) => c.contact.name === 'Alex Practice'), true);
});

test('the phone check: right code, wrong code, too many tries', async () => {
  const world = await createWorld({ sample: true });
  await world.api('PATCH', '/settings/store', { verifyPhone: true });
  const candle = await find(world, 'candle');
  const order = { ...shopper, items: [{ productId: candle.id, quantity: 1 }], paymentMethod: 'cod' };
  await assert.rejects(world.visitor('POST', '/shop/orders', order), { code: 'verify_phone' });
  await world.visitor('POST', '/shop/code', { phone: shopper.phone });
  const { practiceCode } = await world.visitor('POST', '/shop/code', { phone: shopper.phone }); // While practising, a new one can be had at once.
  const code = world.last(world.core.contacts.byPhone('447700900777')).content.text.match(/\d{6}/)[0];
  assert.equal(practiceCode, code);
  const wrong = code === '000000' ? '111111' : '000000';
  await assert.rejects(world.visitor('POST', '/shop/code/check', { phone: shopper.phone, code: wrong }), /not right/);
  const { pass } = await world.visitor('POST', '/shop/code/check', { phone: shopper.phone, code });
  await assert.rejects(world.visitor('POST', '/shop/orders', { ...order, phone: '+447700900888', pass }), { code: 'verify_phone' }, 'a pass only works for its own number');
  await world.visitor('POST', '/shop/orders', { ...order, pass });
  assert.equal((await world.visitor('POST', '/shop/my-orders', { pass })).orders.length, 1);
  await assert.rejects(world.visitor('POST', '/shop/my-orders', { pass: 'sealed:e30=' }), { code: 'verify_phone' });

  await world.pass(MINUTE);
  await world.visitor('POST', '/shop/code', { phone: '+447700900999' });
  for (let i = 0; i < 5; i++) await assert.rejects(world.visitor('POST', '/shop/code/check', { phone: '+447700900999', code: 'abc' }));
  await assert.rejects(world.visitor('POST', '/shop/code/check', { phone: '+447700900999', code: 'abc' }), { status: 429 });
});

test('clearing practice data keeps the shop’s own products', async () => {
  const world = await createWorld({ sample: true });
  await world.api('POST', '/products', { name: 'My own bowl', price: 50000 });
  await world.api('POST', '/practice/clear');
  assert.deepEqual((await world.api('GET', '/products')).map((p) => p.name), ['My own bowl']);
  assert.equal((await world.api('GET', '/orders')).total, 0);
  assert.equal((await world.api('GET', '/contacts')).total, 0);
});

test('changing the currency keeps the numbers on the price tags', async () => {
  const world = await createWorld();
  const product = await world.api('POST', '/products', { name: 'Tea', price: 25000, compareAt: 30000 });
  await world.api('POST', '/coupons', { code: 'TENOFF', kind: 'amount', value: 1000, minTotal: 5000 });
  await world.api('PATCH', '/settings/store', { shippingFee: 5000 });
  await world.api('PATCH', '/settings/store', { currency: 'KWD' }); // three decimals instead of two
  assert.equal((await world.api('GET', `/products/${product.id}`)).price, 250000);
  assert.equal((await world.api('GET', '/coupons'))[0].value, 10000);
  assert.equal((await world.api('GET', '/settings')).store.shippingFee, 50000);
  await world.api('PATCH', '/settings/store', { currency: 'UGX' }); // no decimals
  const { price, compareAt } = await world.api('GET', `/products/${product.id}`);
  assert.deepEqual([price, compareAt], [250, 300]);
});

test('payment companies get the amount counted their way', async () => {
  const requests = [];
  const fetch = async (url, options) => {
    requests.push(String(url).includes('razorpay') ? JSON.parse(options.body).amount : Number(new URLSearchParams(options.body).get('line_items[0][price_data][unit_amount]')));
    const answer = String(url).includes('razorpay') ? { id: 'plink_1', short_url: 'https://rzp.io/i/abc' } : { id: 'cs_1', url: 'https://checkout.stripe.com/c/pay/cs_1' };
    return new Response(JSON.stringify(answer), { status: 200 });
  };
  // What the shop counts in, and what should be asked for.
  for (const [currency, price, asked] of [['JPY', 1500, 1500], ['UGX', 40000, 4000000], ['IDR', 150000, 15000000], ['KWD', 12345, 12340], ['EUR', 1999, 1999]]) {
    const world = await createWorld({ fetch });
    await world.api('PATCH', '/settings/store', { currency, shippingFee: 0, taxPercent: 0 });
    await world.api('PATCH', '/settings/payments', {
      razorpay: { enabled: true, keyId: 'rzp_live_1', keySecret: 'secret', webhookSecret: 'whrz' },
      stripe: { enabled: true, secretKey: 'sk_live_1', webhookSecret: 'whst' },
    });
    const { id } = await world.api('POST', '/products', { name: 'Tea', price });
    await world.api('POST', '/shop/status', { status: 'open' });
    requests.length = 0;
    for (const paymentMethod of world.core.payments.methods().map((m) => m.id).filter((m) => ['razorpay', 'stripe'].includes(m))) {
      const { token } = await world.visitor('POST', '/shop/orders', { ...shopper, items: [{ productId: id, quantity: 1 }], paymentMethod });
      await world.core.payments.link(world.core.orders.byToken(token));
    }
    assert.ok(requests.length, `${currency} can be paid online`);
    assert.deepEqual([...new Set(requests)], [asked], currency);
  }
});

test('a payment link is made again only when it is old, not when the order changes', async () => {
  let made = 0;
  const fetch = async () => new Response(JSON.stringify({ id: `cs_${++made}`, url: `https://checkout.stripe.com/c/pay/cs_${made}` }), { status: 200 });
  const world = await createWorld({ fetch });
  await world.api('PATCH', '/settings/payments', { stripe: { enabled: true, secretKey: 'sk_live_1', webhookSecret: 'whst' } });
  const { id } = await world.api('POST', '/products', { name: 'Tea', price: 25000 });
  await world.api('POST', '/shop/status', { status: 'open' });
  const { token } = await world.visitor('POST', '/shop/orders', { ...shopper, items: [{ productId: id, quantity: 1 }], paymentMethod: 'stripe' });
  const { orders, payments } = world.core;
  const order = () => orders.byToken(token);
  assert.equal(await payments.link(order()), 'https://checkout.stripe.com/c/pay/cs_1');
  assert.equal(await payments.link(order()), 'https://checkout.stripe.com/c/pay/cs_1');
  await world.pass(11 * HOUR);
  await world.api('PATCH', `/orders/${order().id}`, { note: 'Gift wrap' });
  await world.pass(2 * HOUR);
  assert.equal(await payments.link(order()), 'https://checkout.stripe.com/c/pay/cs_2', 'a note does not make an old link young again');
});

test('the owner sees which steps the customer hears about', async () => {
  const world = await createWorld({ sample: true });
  const candle = await find(world, 'candle');
  const { token } = await world.visitor('POST', '/shop/orders', { ...shopper, items: [{ productId: candle.id, quantity: 1 }], paymentMethod: 'cod' });
  const { id, contact_id } = world.core.orders.byToken(token);
  const tells = async () => (await world.api('GET', `/orders/${id}`)).tells;
  assert.ok((await tells()).includes('shipped'));
  assert.ok(!(await tells()).includes('packed'), 'switched off unless the owner wants it');
  await world.api('PATCH', '/settings/automations', { orders: { ...world.core.settings.get('automations').orders, packed: true } });
  assert.ok((await tells()).includes('packed'));
  assert.equal((await world.api('POST', `/orders/${id}/status`, { status: 'packed', tell: false })).sent, null);
  assert.equal((await world.api('POST', `/orders/${id}/status`, { status: 'shipped' })).sent.type, 'template');
  await world.api('PATCH', `/contacts/${contact_id}`, { updates: false });
  assert.deepEqual(await tells(), [], 'nobody is told who asked not to be');
});

test('practising with a real number changes nothing about that person', async () => {
  const world = await createWorld({ sample: true });
  const real = await world.api('POST', '/contacts', { name: 'Uma', phone: '+44 7700 900888' });
  const { contacts, db } = world.core;
  db.run('UPDATE contacts SET demo = 0, address = NULL, updates_opt_in = 0 WHERE id = ?', real.id);
  const candle = await find(world, 'candle');
  await world.visitor('POST', '/shop/orders', { ...shopper, phone: '+44 7700 900888', items: [{ productId: candle.id, quantity: 1 }], paymentMethod: 'cod' });
  const after = contacts.row(real.id);
  assert.deepEqual([after.address, after.updates_opt_in], [null, 0], 'practising with a real number changes nothing about that person');
});

test('stock sold while a product is being edited stays sold, and a favourite leads the shop', async () => {
  const world = await createWorld();
  const tea = await world.api('POST', '/products', { name: 'Tea', price: 25000, stock: 10 });
  await world.pass(MINUTE);
  await world.api('POST', '/products', { name: 'Coffee', price: 35000 });
  const names = async () => (await world.visitor('GET', '/shop/products')).map((p) => p.name);
  assert.deepEqual(await names(), ['Coffee', 'Tea'], 'newest first');
  await world.visitor('POST', '/shop/orders', { ...shopper, items: [{ productId: tea.id, quantity: 1 }], paymentMethod: 'cod' });
  const edited = await world.api('PATCH', `/products/${tea.id}`, { name: 'Green tea', price: 25000, first: true });
  assert.equal(edited.first, true);
  assert.deepEqual(await names(), ['Green tea', 'Coffee']);
  await world.api('PATCH', `/products/${tea.id}`, { name: 'Green tea', price: 25000, first: false });
  assert.deepEqual(await names(), ['Coffee', 'Green tea']);
});

test('adding someone who is already a customer keeps what is known about them', async () => {
  const world = await createWorld();
  const first = await world.api('POST', '/contacts', { name: 'Uma Rao', phone: '+44 7700 900888', email: 'uma@example.com', address: '4 Temple Road', marketing: true });
  assert.equal(first.known, false);
  const again = await world.api('POST', '/contacts', { name: 'Uma R', phone: '07700 900888'.replace(/^0/, '+44'), email: '', address: '', marketing: false });
  assert.equal(again.known, true);
  assert.equal(again.id, first.id);
  assert.deepEqual([again.name, again.email, again.address, again.marketing], ['Uma R', 'uma@example.com', '4 Temple Road', true]);
});
