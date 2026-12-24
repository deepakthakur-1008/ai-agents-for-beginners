import assert from 'node:assert/strict';
import { createPublicKey, verify } from 'node:crypto';
import { test } from 'node:test';
import { fromBase64Url, seal, toBase64Url } from '../core/lib/push.js';
import { createBrowser } from './helpers/browser.js';
import { createWorld } from './helpers/world.js';

/** A practising shop, and a phone that gets its notifications from Google. */
async function shopWithPhone(options = {}) {
  const sent = [];
  const google = { status: 201 };
  const world = await createWorld({
    ...options,
    fetch: async (url, { headers, body }) => {
      sent.push({ url, headers, body });
      return new Response(google.status === 201 ? null : 'no', { status: google.status });
    },
  });
  const phone = createBrowser();
  const { token } = await world.core.users.startSession(world.owner.id);
  await world.api('POST', '/push', phone.subscription, world.owner, { token });
  return { world, sent, google, phone, token, shown: () => sent.splice(0).map(({ body }) => phone.open(body)) };
}

test('a notice is sealed exactly like the example in the standard', async () => {
  const publicKey = 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8';
  const point = fromBase64Url(publicKey);
  const jwk = { kty: 'EC', crv: 'P-256', x: toBase64Url(point.slice(1, 33)), y: toBase64Url(point.slice(33)) };
  const load = (key, usages) => crypto.subtle.importKey('jwk', key, { name: 'ECDH', namedCurve: 'P-256' }, true, usages);
  const sealed = await seal(
    'When I grow up, I want to be a watermelon',
    { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' },
    { pair: { publicKey: await load(jwk, []), privateKey: await load({ ...jwk, d: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw' }, ['deriveBits']) }, salt: fromBase64Url('DGv6ra1nlYgDCS1FRnbzlw') },
  );
  assert.equal(
    toBase64Url(sealed),
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
  );
});

test('a message reaches a phone whose app is closed, signed by this app', async () => {
  const { world, sent, phone, token } = await shopWithPhone();
  const { key } = await world.api('GET', '/push', undefined, world.owner, { token });
  await world.says('Do you have it in blue?');
  assert.equal(sent.length, 1, 'only what the customer wrote, not the automatic reply');
  const [{ url, headers, body }] = sent;
  assert.equal(url, phone.subscription.endpoint);
  assert.equal(headers['Content-Encoding'], 'aes128gcm');
  assert.equal(headers.Urgency, 'high');
  assert.match(headers.Topic, /^[\w-]{1,32}$/);

  const notice = phone.open(body);
  const chat = world.core.conversations.ensure(world.customer.id);
  assert.deepEqual(notice, { kind: 'message', title: world.core.contacts.displayName(world.customer), text: 'Do you have it in blue?', path: `/chats/${chat.id}`, tag: chat.id, quiet: false, unread: 1 });

  const [, proof, usedKey] = headers.Authorization.match(/^vapid t=(.+), k=(.+)$/);
  assert.equal(usedKey, key);
  const [head, claims, signature] = proof.split('.');
  const point = Buffer.from(key, 'base64url');
  const publicKey = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: point.subarray(1, 33).toString('base64url'), y: point.subarray(33).toString('base64url') } });
  assert.ok(verify('sha256', Buffer.from(`${head}.${claims}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url')));
  const { aud, exp, sub } = JSON.parse(Buffer.from(claims, 'base64url'));
  assert.deepEqual([aud, sub], ['https://fcm.googleapis.com', 'https://shop.example']);
  assert.ok(exp * 1000 > world.now() && exp * 1000 <= world.now() + 24 * 3600e3);
});

test('silenced chats, blocked people and orders added by the team stay quiet', async () => {
  const { world, sent, shown } = await shopWithPhone({ sample: true });
  const chat = world.core.conversations.ensure(world.customer.id);
  await world.api('PATCH', `/conversations/${chat.id}`, { muted: true });
  await world.says('Hello?');
  await world.api('PATCH', `/conversations/${chat.id}`, { muted: false });
  await world.api('POST', `/contacts/${world.customer.id}/block`, { blocked: true });
  await world.says('Hello??');
  await world.api('POST', `/contacts/${world.customer.id}/block`, { blocked: false });
  assert.equal(sent.length, 0);

  const product = (await world.visitor('GET', '/shop/products')).find((p) => !p.options);
  const address = { line1: '12 MG Road', city: 'Bengaluru', postcode: '560001' };
  const order = { items: [{ productId: product.id, quantity: 1 }], address, name: 'Kavya Rao', phone: '+91 98450 11223', paymentMethod: 'cod' };
  await world.visitor('POST', '/shop/orders', order);
  await world.pass(1000);
  const [notice, ...rest] = shown();
  assert.equal(rest.length, 0);
  assert.match(notice.title, /^New practice order #\d+$/);
  assert.match(notice.text, /^Kavya Rao, ₹[\d,]+$/);
  assert.match(notice.path, /^\/orders\/ord_/);

  await world.api('POST', `/conversations/${chat.id}/orders`, order);
  await world.pass(1000);
  assert.equal(sent.length, 0, 'whoever added it knows');
});

test('an order paid online says so, one marked as paid by the team does not', async () => {
  const { world, sent, shown } = await shopWithPhone({ sample: true });
  const product = (await world.visitor('GET', '/shop/products')).find((p) => !p.options);
  const place = async () => {
    const { token } = await world.visitor('POST', '/shop/orders', {
      items: [{ productId: product.id, quantity: 1 }],
      address: { line1: '12 MG Road', city: 'Bengaluru', postcode: '560001' }, name: 'Kavya Rao', phone: '+91 98450 11223', paymentMethod: 'practice',
    });
    await world.pass(1000);
    return token;
  };
  const online = await place();
  shown();
  await world.visitor('POST', `/shop/orders/${online}/practice-pay`);
  await world.pass(1000);
  assert.deepEqual(shown().map((n) => n.title), [`Order #${world.core.orders.byToken(online).number} is paid`]);

  const byHand = await place();
  shown();
  await world.api('POST', `/orders/${world.core.orders.byToken(byHand).id}/paid`, {});
  await world.pass(1000);
  assert.equal(sent.length, 0);
});

test('a call rings on the phone, and a newer notice about it takes the place of that', async () => {
  const { world, sent, shown } = await shopWithPhone();
  const told = [];
  world.core.subscribe(({ type, data }) => type === 'notice' && told.push(data));
  const ring = () => world.core.practice.ring(world.customer, { session: { sdp_type: 'offer', sdp: 'v=0' } });
  const callId = ring();
  await world.pass(500);
  assert.equal(sent[0].headers.TTL, '60', 'nobody needs to know about it once it is over');
  const [ringing] = shown();
  assert.deepEqual([ringing.kind, ringing.text, ringing.quiet], ['ringing', 'is calling on WhatsApp', false]);

  world.core.practice.hangUp(world.customer, callId);
  await world.pass(500);
  const missed = shown().find((n) => n.tag === ringing.tag);
  assert.deepEqual([missed.title, missed.quiet], ['Missed call', false]);
  assert.deepEqual(told.filter((n) => n.tag === ringing.tag).map((n) => n.kind), ['ringing', 'missed']);

  // Ticking it off changes the call, but is nothing new to anyone.
  await world.api('POST', `/calls/${missed.tag}/done`);
  await world.pass(500);
  assert.equal(told.filter((n) => n.tag === ringing.tag).length, 2);
  assert.equal(sent.length, 0);

  ring();
  await world.pass(500);
  const [second] = shown();
  await world.api('POST', `/calls/${second.tag}/answer`, { session: { sdp_type: 'answer', sdp: 'v=0' } });
  await world.pass(500);
  const [taken] = shown();
  assert.deepEqual([taken.tag, taken.text, taken.quiet], [second.tag, 'The call was answered', true]);
  assert.equal(told.at(-1).kind, 'ringing', 'open screens see that by themselves');
});

test('a phone hears nothing more once its sign-in has ended or its browser gave up the address', async () => {
  const { world, sent, google, phone, token } = await shopWithPhone();
  const devices = () => world.core.db.get('SELECT count(*) AS n FROM devices').n;
  google.status = 500;
  await world.says('One');
  assert.equal(devices(), 1, 'a passing problem changes nothing');
  google.status = 410;
  await world.says('Two');
  assert.equal(devices(), 0);
  await assert.rejects(world.api('POST', '/push/test', {}, world.owner, { token }), /not signed up/);

  google.status = 201;
  await world.api('POST', '/push', phone.subscription, world.owner, { token });
  sent.length = 0;
  await world.api('POST', '/push/test', {}, world.owner, { token });
  assert.equal(phone.open(sent[0].body).always, true);
  google.status = 403;
  await assert.rejects(world.api('POST', '/push/test', {}, world.owner, { token }), /Google refused it \(403\)/);

  google.status = 201;
  await world.api('POST', '/push', phone.subscription, world.owner, { token });
  // The same browser, with someone else signed in.
  const later = await world.core.users.startSession(world.owner.id);
  await world.api('POST', '/push', phone.subscription, world.owner, { token: later.token });
  assert.equal(devices(), 1);
  await world.api('POST', '/logout', {}, world.owner, { token: later.token });
  assert.equal(devices(), 0);
  sent.length = 0;
  await world.says('Three');
  assert.equal(sent.length, 0);
});

test('a browser can only name its own maker as the place for notices', async () => {
  const { world, token } = await shopWithPhone();
  const join = (endpoint, keys = createBrowser().subscription.keys) => world.api('POST', '/push', { endpoint, keys }, world.owner, { token });
  for (const good of ['https://updates.push.services.mozilla.com/wpush/v2/x', 'https://web.push.apple.com/x', 'https://wns2-pn1p.notify.windows.com/w/?token=x']) await join(good);
  for (const bad of [
    'http://fcm.googleapis.com/fcm/send/x', 'https://fcm.googleapis.com:8443/x', 'https://fcm.googleapis.com.evil.example/x', 'https://evilgoogle.com/x',
    'https://evil.example/#.googleapis.com', 'https://evil.example/?https://fcm.googleapis.com/', 'https://fcm.googleapis.com@evil.example/', 'https://127.0.0.1/x', 'file:///etc/passwd', '', undefined,
  ]) await assert.rejects(join(bad), /service that the app does not know/, String(bad));
  await assert.rejects(join('https://web.push.apple.com/x', { p256dh: 'AAAA', auth: 'BBBB' }), /did not send what notifications need/);
  await assert.rejects(world.visitor('POST', '/push', createBrowser().subscription), { status: 401 });
});
