import assert from 'node:assert/strict';
import { test } from 'node:test';
import { weeklyHours } from '../core/whatsapp/calling.js';
import { fakeMeta } from './helpers/meta.js';
import { createWorld } from './helpers/world.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const OFFER = { sdp_type: 'offer', sdp: 'v=0 offer' };
const ANSWER = { sdp_type: 'answer', sdp: 'v=0 answer' };

/** A practice shop with shortcuts for what happens on the customer's phone. */
async function phoneWorld(options) {
  const world = await createWorld(options);
  const phone = (body) => world.api('POST', `/practice/call/${world.customer.id}`, body);
  const conversationId = world.core.conversations.ensure(world.customer.id).id;
  return Object.assign(world, {
    conversationId,
    rings: async (extra) => {
      const { callId } = await phone({ action: 'ring', session: OFFER, ...extra });
      const [call] = await world.api('GET', '/calls/now');
      return { ...call, callId };
    },
    picksUp: (callId) => phone({ action: 'pick-up', callId, session: ANSWER }),
    hangsUp: (callId) => phone({ action: 'hang-up', callId }),
    allows: async (allowed = true) => {
      world.core.practice.act(world.customer, { type: 'call_permission', allowed });
      await world.pass();
    },
    calls: async () => {
      const call = await world.api('POST', `/conversations/${conversationId}/call`, { sdp: OFFER.sdp });
      return { ...call, callId: world.core.calls.row(call.id).meta_id };
    },
    chat: () => world.core.conversations.row(conversationId),
    texts: () => world.thread().map((m) => m.content.text),
  });
}

test('calling a customer: permission first, then ringing, talking and hanging up', async () => {
  const world = await phoneWorld();
  await assert.rejects(world.calls(), { code: 'call_permission' });
  await world.says('Hi');
  await world.api('POST', `/conversations/${world.conversationId}/ask-call`, { text: 'May we call you about your order?' });
  assert.equal(world.last().type, 'call_request');
  await world.allows();
  const state = await world.api('GET', `/conversations/${world.conversationId}/calling`);
  assert.equal(state.allowed, true);
  assert.equal(state.problem, null);
  assert.equal(state.phone, ''); // A practice number belongs to nobody, so it is not offered for dialling.
  // A yes is meant for the person who asked. The menu would only get in the way.
  assert.equal(world.last().type, 'call_permission');
  assert.equal(world.chat().needs_human, 1);

  const call = await world.calls();
  assert.equal(call.status, 'ringing');
  assert.equal(call.rings, false);
  await world.pass(1000);
  assert.equal((await world.api('GET', '/calls/now'))[0].rings, true);
  await assert.rejects(world.calls(), /already a call/);
  await world.picksUp(call.callId);
  const [active] = await world.api('GET', '/calls/now');
  assert.equal(active.status, 'active');
  assert.equal(active.session.sdp, ANSWER.sdp);
  await world.pass(65_000);
  assert.equal((await world.api('POST', `/calls/${call.id}/end`)).status, 'ended');
  assert.equal(world.last().content.text, 'Voice call, 1:05');
  assert.deepEqual(await world.api('GET', '/calls/now'), []);
  assert.equal(world.chat().needs_human, 0);

  const { calls } = await world.api('GET', '/reports');
  assert.equal(calls.made, 1);
  assert.equal(calls.reached, 1);
  assert.equal(calls.billedMinutes, 1.1); // 65 seconds count as 11 steps of six.
});

test('the sound can connect before the customer picks up', async () => {
  const world = await phoneWorld();
  await world.allows();
  const call = await world.calls();
  const { practice, webhook } = world.core;
  // WhatsApp sends its half of the connection first, and only later that someone answered.
  const events = [];
  const { simulator } = await import('../core/whatsapp/simulator.js');
  simulator({ ...world.core, deliver: (payload) => events.push(payload), later: () => {} }).pickUp(world.customer, call.callId, ANSWER);
  webhook(events[0]);
  let [now] = await world.api('GET', '/calls/now');
  assert.equal(now.status, 'ringing');
  assert.equal(now.session.sdp, ANSWER.sdp);
  assert.equal(now.connectedAt, null);
  webhook(events[1]);
  [now] = await world.api('GET', '/calls/now');
  assert.equal(now.status, 'active');
  practice.hangUp(world.customer, call.callId);
  assert.equal(world.core.calls.row(call.id).status, 'ended');
});

test('a customer calls: answering, and only one person can pick up', async () => {
  const world = await phoneWorld();
  const call = await world.rings();
  assert.equal(call.status, 'ringing');
  assert.equal(call.session.sdp, OFFER.sdp);
  await world.api('POST', `/calls/${call.id}/answer`, { sdp: ANSWER.sdp });
  await assert.rejects(world.api('POST', `/calls/${call.id}/answer`, { sdp: ANSWER.sdp }), { status: 409 });
  await world.pass(30_000);
  await world.hangsUp(call.callId);
  assert.ok(world.texts().includes('Voice call, 0:30'));
  // They called, so they can also be written to and called back.
  await world.pass(1000);
  assert.ok(world.core.conversations.isOpen(world.chat()));
  const state = await world.api('GET', `/conversations/${world.conversationId}/calling`);
  assert.equal(state.allowed, true);
  assert.match(world.last().content.text, /you may call them back/);
  assert.equal(world.last().direction, 'system');
  assert.equal(world.chat().unread, 0);
});

test('a missed call waits for someone, gets one apology, and can be ticked off', async () => {
  const world = await phoneWorld();
  const call = await world.rings({ source: 'website' });
  await world.hangsUp(call.callId);
  await world.pass();
  assert.ok(world.texts().includes('Missed call'));
  const apologies = () => world.texts().filter((t) => /Sorry we missed your call, Alex/.test(t)).length;
  assert.equal(apologies(), 1);
  const again = await world.rings();
  await world.hangsUp(again.callId);
  await world.pass();
  assert.equal(apologies(), 1);

  const list = await world.api('GET', '/calls?filter=missed');
  assert.equal(list.calls.length, 2);
  assert.equal(list.missed, 1); // one customer
  assert.equal(list.calls[1].source, 'From your website');
  assert.ok(list.calls[0].open);
  assert.equal((await world.api('GET', '/home')).missedCalls, 1);
  assert.equal(world.chat().needs_human, 1);
  assert.equal(world.chat().unread, 2);

  await world.api('POST', `/calls/${list.calls[0].id}/done`);
  assert.equal((await world.api('GET', '/calls')).missed, 0);
  assert.equal(world.chat().needs_human, 0);
  assert.equal(world.chat().unread, 0);
});

test('ticking off a missed call leaves a question that came with it waiting', async () => {
  const world = await phoneWorld();
  const call = await world.rings();
  await world.hangsUp(call.callId);
  await world.pass();
  await world.says('Is the lamp back in stock on Friday?');
  await world.api('POST', `/calls/${call.id}/done`);
  assert.equal(world.chat().needs_human, 1);
  assert.equal(world.chat().unread, 1);
});

test('writing back also deals with a missed call', async () => {
  const world = await phoneWorld();
  const call = await world.rings();
  await world.hangsUp(call.callId);
  await world.pass();
  assert.equal(world.core.calls.missed(), 1);
  await world.api('POST', `/conversations/${world.conversationId}/messages`, { message: { type: 'text', text: 'Hi Alex, how can we help?' } });
  assert.equal(world.core.calls.missed(), 0);
});

test('nobody answers: the call ends by itself, and after four WhatsApp takes the permission back', async () => {
  const world = await phoneWorld();
  await world.allows();
  for (let i = 0; i < 4; i++) {
    const call = await world.calls();
    await world.pass(50_000);
    assert.equal(world.core.calls.row(call.id).status, 'missed');
  }
  await assert.rejects(world.calls(), { code: 'call_permission' });
  assert.match(world.last().content.text, /no longer lets you call/);
  // Asking again and getting a new yes starts a new count.
  await world.allows();
  const call = await world.calls();
  await world.hangsUp(call.callId);
  assert.equal(world.core.calls.row(call.id).status, 'declined');
  assert.equal((await world.api('GET', `/conversations/${world.conversationId}/calling`)).allowed, true);
});

test('asking for permission follows WhatsApp’s limits', async () => {
  const world = await phoneWorld();
  const ask = () => world.api('POST', `/conversations/${world.conversationId}/ask-call`, {});
  const state = () => world.api('GET', `/conversations/${world.conversationId}/calling`);
  assert.equal((await state()).how, 'template'); // They never wrote, so only a template may start the chat.
  await ask();
  assert.equal(world.last().type, 'template');
  assert.equal(world.last().content.callRequest, true);
  await assert.rejects(ask(), { code: 'asked' });
  await world.pass(DAY);
  await world.says('Hello');
  assert.equal((await state()).how, 'question');
  await ask();
  await world.pass(2 * DAY);
  const now = await state();
  assert.equal(now.canAsk, false);
  assert.equal(now.askAgainAt, world.thread().find((m) => m.type === 'template').at + 7 * DAY);
  await world.pass(5 * DAY);
  assert.equal((await state()).canAsk, true);
});

test('calls can be switched off, and follow the opening hours', async () => {
  const world = await phoneWorld();
  await world.allows();
  await world.api('PATCH', '/settings/hours', { enabled: true });
  assert.equal((await world.visitor('GET', '/shop')).call.closedUntil, null);
  await world.pass(9 * HOUR); // 9 in the evening
  assert.match((await world.visitor('GET', '/shop')).call.closedUntil, /9 am tomorrow/);
  await world.api('PATCH', '/settings/calls', { hours: 'always' });
  assert.equal((await world.visitor('GET', '/shop')).call.closedUntil, null);
  assert.equal((await world.visitor('GET', '/shop')).call.whatsapp, '/phone?call=1');
  await world.api('PATCH', '/settings/calls', { enabled: false });
  assert.equal((await world.visitor('GET', '/shop')).call.whatsapp, null);
  await assert.rejects(world.rings(), /does not take calls/);
  await assert.rejects(world.calls(), { code: 'calls_off' });
  await assert.rejects(world.api('PATCH', '/settings/hours', { days: { mon: { open: '09:00', close: '29:99' } } }), /opening and closing time/);
});

test('clearing a chat also clears its calls, but not while someone is talking', async () => {
  const world = await phoneWorld();
  const call = await world.rings();
  await world.api('POST', `/calls/${call.id}/answer`, { sdp: ANSWER.sdp });
  await assert.rejects(world.api('DELETE', `/conversations/${world.conversationId}`), /call going on/);
  await world.hangsUp(call.callId);
  await world.api('DELETE', `/conversations/${world.conversationId}`);
  assert.equal((await world.api('GET', '/calls')).calls.length, 0);
});

test('a restart closes calls that were ringing and leaves conversations alone', async () => {
  const world = await phoneWorld();
  const talking = await world.rings();
  await world.api('POST', `/calls/${talking.id}/answer`, { sdp: ANSWER.sdp });
  world.core.calls.recover();
  assert.equal(world.core.calls.row(talking.id).status, 'active');
  await world.pass(5 * HOUR); // Nobody ever told us it ended.
  assert.equal(world.core.calls.row(talking.id).status, 'ended');
  const ringing = await world.rings();
  world.core.calls.recover();
  assert.equal(world.core.calls.row(ringing.id).status, 'missed');
});

test('a call button in a chat and in a template says where the call came from', async () => {
  const world = await phoneWorld();
  await world.says('Can you explain the sizes?');
  await world.api('POST', `/conversations/${world.conversationId}/messages`, { message: { type: 'call_button', text: 'It is easier to explain in person.', label: 'Call us' } });
  assert.equal(world.last().type, 'call_button');
  const template = await world.api('POST', '/templates', { name: 'Talk to us', category: 'MARKETING', text: 'Hi {{name}}, questions about our lamps? We are happy to talk.', buttons: [{ type: 'VOICE_CALL', title: 'Call us' }, { type: 'PHONE_NUMBER', title: 'Shop phone', phone: '98765 43210' }] });
  assert.deepEqual(template.buttons.map((b) => [b.type, b.title, b.phone]), [['VOICE_CALL', 'Call us', undefined], ['PHONE_NUMBER', 'Shop phone', '+919876543210']]);
  const { components } = await world.api('POST', '/templates/preview', { templateId: template.id, values: { name: 'Asha' } });
  assert.deepEqual(components.at(-1), { type: 'button', sub_type: 'voice_call', index: '0', parameters: [{ type: 'payload', payload: 'template:talk_to_us' }] });
  await world.rings({ source: 'template:talk_to_us' });
  assert.equal((await world.api('GET', '/calls')).calls[0].source, 'From the message “talk to us”');
  await assert.rejects(world.api('POST', '/templates', { name: 'Two', text: 'Hello there', buttons: [{ type: 'VOICE_CALL', title: 'A' }, { type: 'VOICE_CALL', title: 'B' }] }), /one call button/);
});

test('the app says why someone cannot be called, and offers the ordinary phone instead', async () => {
  const world = await createWorld({ sample: true });
  const state = async (contactId) => world.api('GET', `/conversations/${(await world.api('POST', '/conversations', { contactId })).id}/calling`);
  await world.api('POST', `/contacts/${world.customer.id}/block`, { blocked: true });
  assert.equal((await state(world.customer.id)).problem, 'blocked');
  await world.api('POST', `/contacts/${world.customer.id}/block`, { blocked: false });
  assert.equal((await state(world.customer.id)).problem, null);
  // An open shop without WhatsApp: customers can only be reached by phone.
  await world.api('POST', '/products', { name: 'Clay bowl', price: 45000 });
  await world.api('POST', '/shop/status', { status: 'open' });
  const { id } = await world.api('POST', '/contacts', { name: 'Dev Rao', phone: '98200 11223' });
  const { problem, how, allowed, phone } = await state(id);
  assert.deepEqual([problem, how, allowed], ['offline', null, false]);
  assert.equal(phone.replace(/\s/g, ''), '+919820011223');
});

test('opening hours become the hours WhatsApp expects', () => {
  const day = (open, close) => ({ open, close });
  assert.deepEqual(weeklyHours({ mon: day('09:00', '18:30'), fri: day('18:00', '02:00'), sat: day('01:00', '12:00'), sun: day('20:00', '00:00') }), [
    { day_of_week: 'MONDAY', open_time: '0900', close_time: '1830' },
    { day_of_week: 'FRIDAY', open_time: '1800', close_time: '2359' },
    { day_of_week: 'SATURDAY', open_time: '0000', close_time: '1200' }, // the end of Friday night and the start of Saturday run together
    { day_of_week: 'SUNDAY', open_time: '2000', close_time: '2359' },
  ]);
});

// ---- With a real number

const DETAILS = { phoneNumberId: '111', wabaId: '222', appId: '333', accessToken: 'EAAtoken', appSecret: 'shhh' };
const at = (world) => String(Math.floor(world.now() / 1000));

async function liveWorld({ refuseCall } = {}) {
  const meta = fakeMeta();
  if (refuseCall) meta.refuseCall = refuseCall;
  const world = await createWorld({ fetch: meta.fetch });
  await world.api('POST', '/connection', DETAILS);
  assert.equal((await world.api('POST', '/connection/live')).live, true);
  world.core.webhook(meta.incoming({ type: 'text', text: { body: 'Is anyone there who can help me with a large order?' } }));
  await world.pass();
  const contact = world.core.contacts.byPhone('919811122233');
  const conversationId = world.core.conversations.ensure(contact.id).id;
  const about = (value) => world.core.webhook(meta.aboutCall(value));
  return {
    meta, world, contact, conversationId, about,
    rings: (id, extra) => about({ calls: [{ id, from: '919811122233', to: '919876543210', event: 'connect', timestamp: at(world), direction: 'USER_INITIATED', session: OFFER, ...extra }] }),
    allow: () => world.core.webhook(meta.incoming({ type: 'interactive', interactive: { type: 'call_permission_reply', call_permission_reply: { response: 'accept', is_permanent: true, response_source: 'user_action' } } })),
  };
}

test('live: the choices in Settings go to WhatsApp, and are taken back when it refuses', async () => {
  const { meta, world } = await liveWorld();
  assert.deepEqual(meta.calling, { status: 'ENABLED', call_icon_visibility: 'DEFAULT', callback_permission_status: 'ENABLED', call_hours: { status: 'DISABLED' } });
  await world.api('PATCH', '/settings/hours', { enabled: true, days: { tue: null } });
  assert.equal(meta.calling.call_hours.status, 'ENABLED');
  assert.equal(meta.calling.call_hours.timezone_id, 'Asia/Kolkata');
  assert.deepEqual(meta.calling.call_hours.weekly_operating_hours[0], { day_of_week: 'MONDAY', open_time: '0900', close_time: '1800' });
  assert.ok(!meta.calling.call_hours.weekly_operating_hours.some((d) => d.day_of_week === 'TUESDAY'));
  await world.api('PATCH', '/settings/calls', { button: false, callback: false });
  assert.equal(meta.calling.call_icon_visibility, 'DISABLE_ALL');
  meta.refuseCall = () => ({ code: 138018, message: 'Requirements not met' });
  await assert.rejects(world.api('PATCH', '/settings/calls', { button: true }), /requirements for calls/);
  assert.equal((await world.api('GET', '/settings')).calls.button, false);
  await world.api('PATCH', '/settings/hours', { days: { tue: { open: '10:00', close: '12:00' } } });
  assert.match((await world.api('GET', '/home')).alerts[0].text, /did not take your new hours/);
  meta.refuseCall = () => null;
  await world.api('POST', '/connection/practice');
  assert.deepEqual(meta.calling, { status: 'DISABLED' });
});

test('live: a number that may not take calls yet still goes live', async () => {
  const { world } = await liveWorld({ refuseCall: () => ({ code: 138015, message: 'Calling cannot be enabled' }) });
  assert.equal((await world.api('GET', '/settings')).calls.enabled, false);
  assert.match((await world.api('GET', '/home')).alerts[0].text, /at least 2,000 customers a day/);
  assert.equal((await world.visitor('GET', '/shop')).call.whatsapp, null);
});

test('live: answering a call, with the times WhatsApp reports', async () => {
  const { meta, world, about, rings } = await liveWorld();
  rings('wacid.A', { cta_payload: 'button' });
  const [call] = await world.api('GET', '/calls/now');
  assert.equal(call.contact.name, 'Real Customer');
  assert.equal(call.source, 'From a call button');
  await world.api('POST', `/calls/${call.id}/answer`, { sdp: ANSWER.sdp });
  assert.deepEqual(meta.calls(), [
    { messaging_product: 'whatsapp', action: 'pre_accept', call_id: 'wacid.A', session: ANSWER },
    { messaging_product: 'whatsapp', action: 'accept', call_id: 'wacid.A', session: ANSWER },
  ]);
  const start = Number(at(world));
  await world.pass(100_000);
  about({ calls: [{ id: 'wacid.A', event: 'terminate', direction: 'USER_INITIATED', status: 'COMPLETED', timestamp: at(world), start_time: String(start), end_time: String(start + 90), duration: 90 }] });
  assert.equal(world.core.calls.view(world.core.calls.row(call.id)).text, 'Voice call, 1:30');
  assert.deepEqual(world.problems, []);
});

test('live: a call still works when it cannot be prepared, and is closed when it cannot be answered', async () => {
  const { meta, world, rings } = await liveWorld();
  meta.refuseCall = ({ action }) => action === 'pre_accept' && { code: 138004, message: 'Connection error' };
  rings('wacid.A');
  let [call] = await world.api('GET', '/calls/now');
  assert.equal((await world.api('POST', `/calls/${call.id}/answer`, { sdp: ANSWER.sdp })).status, 'active');
  await world.api('POST', `/calls/${call.id}/end`);
  assert.equal(meta.calls().at(-1).action, 'terminate');
  meta.refuseCall = ({ action }) => action === 'accept' && { code: 138007, message: 'Timeout' };
  rings('wacid.B');
  [call] = await world.api('GET', '/calls/now');
  await assert.rejects(world.api('POST', `/calls/${call.id}/answer`, { sdp: ANSWER.sdp }), /took too long/);
  assert.equal(world.core.calls.row(call.id).status, 'failed');
});

test('live: news about our call can arrive before we know its number', async () => {
  const { meta, world, about, allow, conversationId } = await liveWorld();
  allow();
  meta.refuseCall = () => {
    const id = `wacid.${meta.requests.length}`;
    about({ calls: [{ id, event: 'connect', direction: 'BUSINESS_INITIATED', from: '919876543210', to: '919811122233', timestamp: at(world), session: ANSWER }] });
    about({ statuses: [{ id, type: 'call', status: 'RINGING', timestamp: at(world), recipient_id: '919811122233' }] });
    return null;
  };
  const call = await world.api('POST', `/conversations/${conversationId}/call`, { sdp: OFFER.sdp });
  assert.deepEqual(meta.calls()[0], { messaging_product: 'whatsapp', action: 'connect', to: '919811122233', session: OFFER });
  assert.equal(call.direction, 'out');
  assert.equal(call.session.sdp, ANSWER.sdp);
  assert.equal(call.rings, true);
  assert.equal((await world.api('GET', '/calls')).calls.length, 1);
  assert.equal(call.status, 'ringing');
});

test('live: WhatsApp is asked whether a customer may be called', async () => {
  const { meta, world, allow, conversationId } = await liveWorld();
  allow();
  const state = () => world.api('GET', `/conversations/${conversationId}/calling`);
  const later = Number(at(world)) + 3600;
  // They took it back in their own WhatsApp, which nobody tells us about.
  meta.permission = { permission: { status: 'no_permission' }, actions: [{ action_name: 'send_call_permission_request', can_perform_action: false, limits: [{ time_period: 'PT24H', max_allowed: 1, current_usage: 1, limit_expiration_time: later }] }, { action_name: 'start_call', can_perform_action: false, limits: null }] };
  let now = await state();
  assert.equal(now.allowed, false);
  assert.equal(now.canAsk, false);
  assert.equal(now.askAgainAt, later * 1000);
  meta.permission = { permission: { status: 'temporary', expiration_time: later }, actions: [] };
  now = await state();
  assert.equal(now.allowed, true);
  assert.equal(now.until, later * 1000);
  assert.deepEqual(meta.requests.filter((r) => r.path === '/111/call_permissions').at(-1).query, { user_wa_id: '919811122233' });
  // The permission ran out at WhatsApp without us knowing.
  meta.refuseCall = () => ({ code: 138006, message: 'No permission' });
  await assert.rejects(world.api('POST', `/conversations/${conversationId}/call`, { sdp: OFFER.sdp }), /not allowed you to call/);
  assert.equal(world.core.calls.canCall(world.core.contacts.byPhone('919811122233')), false);
});

test('live: customers who hide their number can call and be called', async () => {
  const { meta, world } = await liveWorld();
  const payload = meta.aboutCall({ calls: [{ id: 'wacid.H', from_user_id: 'IN.777', event: 'connect', timestamp: at(world), direction: 'USER_INITIATED', session: OFFER }] });
  payload.entry[0].changes[0].value.contacts = [{ profile: { name: 'Hidden', username: 'hidden.one' }, user_id: 'IN.777' }];
  world.core.webhook(payload);
  const [call] = await world.api('GET', '/calls/now');
  assert.equal(call.contact.name, 'Hidden');
  await world.api('POST', `/calls/${call.id}/end`);
  world.core.calls.savePermission(call.contact.id, { allowed: true, permanent: true });
  await world.api('POST', `/conversations/${call.conversationId}/call`, { sdp: OFFER.sdp });
  assert.equal(meta.calls().at(-1).recipient, 'IN.777');
  assert.ok(!('to' in meta.calls().at(-1)));
});

test('live: a blocked caller is turned away without a trace', async () => {
  const { meta, world, contact, rings } = await liveWorld();
  await world.api('POST', `/contacts/${contact.id}/block`, { blocked: true });
  rings('wacid.X');
  await world.pass();
  assert.deepEqual(meta.calls(), [{ messaging_product: 'whatsapp', action: 'reject', call_id: 'wacid.X' }]);
  assert.equal((await world.api('GET', '/calls')).calls.length, 0);
});

test('live: WhatsApp records every call when switched on, and the recording is kept for 90 days', async () => {
  const { meta, world, about, rings } = await liveWorld();
  await assert.rejects(world.api('PATCH', '/settings/calls', { recording: { when: 'always', reason: '' } }), /Say why/);
  await world.api('PATCH', '/settings/calls', { recording: { when: 'always', reason: 'to train our team', language: 'hi' } });
  rings('wacid.R');
  let [call] = await world.api('GET', '/calls/now');
  assert.equal((await world.api('POST', `/calls/${call.id}/answer`, { sdp: ANSWER.sdp })).records, 'whatsapp');
  assert.ok(!('recording' in meta.calls()[0]));
  assert.deepEqual(meta.calls()[1].recording, { status: 'ENABLED', purpose: 'to train our team', announcement_language: 'hi' });
  await world.api('POST', `/calls/${call.id}/end`);
  meta.files.set('filerec', Uint8Array.from([0x4f, 0x67, 0x67, 0x53, 1, 2]));
  about({ calls: [{ id: 'wacid.R', event: 'call_recording_available', timestamp: at(world), call_recording: { type: 'audio', audio: { id: 'filerec', mime_type: 'audio/ogg; codecs=opus', sha256: 'x' } } }] });
  await world.pass();
  const [{ recording }] = (await world.api('GET', '/calls')).calls;
  assert.equal(world.core.media.row(recording).is_public, 0);
  assert.equal((await world.core.media.read(recording)).mime, 'audio/ogg');
  assert.match(world.core.media.row(recording).filename, /^Call with .+ 2026-12-24 12\.00\.ogg$/);
  await world.pass(91 * DAY);
  await world.pass(HOUR);
  assert.equal((await world.api('GET', '/calls')).calls[0].recording, null);
  await assert.rejects(world.core.media.read(recording), /not found/);

  // A country or number where WhatsApp cannot record: the customer still gets an answer, and the app records.
  meta.refuseCall = (body) => body.recording && { code: 100, message: 'Recording is not available' };
  rings('wacid.S', { timestamp: at(world) });
  [call] = await world.api('GET', '/calls/now');
  const answered = await world.api('POST', `/calls/${call.id}/answer`, { sdp: ANSWER.sdp });
  assert.equal(answered.status, 'active');
  assert.equal(answered.records, 'auto');
  assert.match((await world.api('GET', '/home')).alerts[0].text, /this app recorded it instead/);
});

test('the app records a call itself: the customer is told once, and the sound is kept with the call', async () => {
  const world = await phoneWorld();
  const told = () => world.texts().filter((text) => text?.startsWith('We record this call')).length;
  const sound = Uint8Array.from([0x4f, 0x67, 0x67, 0x53, 1, 2]);
  const files = () => world.core.db.get('SELECT count(*) AS n FROM media').n;
  await world.says('Hi');
  await world.allows();

  let call = await world.calls();
  assert.equal(call.records, null);
  await world.picksUp(call.callId);
  await assert.rejects(world.api('POST', `/calls/${call.id}/record`), { code: 'recording_off' });
  await world.hangsUp(call.callId);

  await world.api('PATCH', '/settings/calls', { recording: { when: 'button' } });
  call = await world.calls();
  assert.equal(call.records, 'button');
  await assert.rejects(world.core.calls.keepRecording(call.id, sound, 'audio/ogg'), /Nobody was on that call/);
  await world.picksUp(call.callId);
  assert.equal(told(), 0);
  assert.equal((await world.api('POST', `/calls/${call.id}/record`)).records, 'button');
  await world.api('POST', `/calls/${call.id}/record`); // stopped and started again
  assert.equal(told(), 1);
  await world.hangsUp(call.callId);
  await assert.rejects(world.api('POST', `/calls/${call.id}/record`), /has ended/);

  const before = files();
  await assert.rejects(world.core.calls.keepRecording(call.id, Uint8Array.from([1, 2, 3, 4]), 'audio/ogg'), /not a recording/);
  const { recording, records } = await world.core.calls.keepRecording(call.id, sound, 'audio/ogg');
  assert.equal(records, null);
  // The same recording again, because the browser did not hear that it had arrived.
  assert.equal((await world.core.calls.keepRecording(call.id, sound, 'audio/ogg')).recording, recording);
  assert.equal(files(), before + 1);
  assert.equal(world.thread().find((m) => m.content.recording)?.content.recording, recording);

  // Every call: while practising there is no WhatsApp recorder, so the app does it.
  await world.api('PATCH', '/settings/calls', { recording: { when: 'always', keepDays: 30 } });
  const { id } = await world.rings();
  assert.equal((await world.api('POST', `/calls/${id}/answer`, { sdp: ANSWER.sdp })).records, 'auto');
  await world.pass(29 * DAY);
  await world.pass(2 * HOUR);
  assert.ok(world.core.calls.row(call.id).recording);
  await world.pass(DAY);
  await world.pass(HOUR);
  assert.equal(world.core.calls.row(call.id).recording, null);
  assert.equal(files(), before);
});

test('the announcement for recorded calls is checked, and the old one is deleted', async () => {
  const world = await phoneWorld();
  const save = (announcement) => world.api('PATCH', '/settings/calls', { recording: { when: 'button', announcement } });
  const clip = async (bytes) => (await world.core.media.upload(Uint8Array.from(bytes), { mime: 'audio/ogg', filename: 'a.ogg', purpose: 'voice' })).id;
  const first = await clip([0x4f, 0x67, 0x67, 0x53, 1]);
  assert.equal((await save(first)).recording.announcement, first);
  const photo = await world.core.media.save(Uint8Array.from([0xff, 0xd8, 0xff, 1]), { mime: 'image/jpeg' });
  await assert.rejects(save(photo), /Record your announcement again/);
  const second = await clip([0x4f, 0x67, 0x67, 0x53, 2]);
  await save(second);
  assert.throws(() => world.core.media.row(first), /not found/);
  await save('');
  assert.throws(() => world.core.media.row(second), /not found/);
  await assert.rejects(world.api('PATCH', '/settings/calls', { recording: { text: '' } }), /Write what customers get/);
  await assert.rejects(world.api('PATCH', '/settings/calls', { recording: { when: 'sometimes' } }), /Choose when/);
  await assert.rejects(world.api('PATCH', '/settings/calls', { recording: { keepDays: 0 } }), /how long/);
});

test('live: a missed call that is reported late does not ring', async () => {
  const { world, about, rings } = await liveWorld();
  const then = at(world);
  await world.pass(HOUR);
  rings('wacid.L', { timestamp: then });
  assert.deepEqual(await world.api('GET', '/calls/now'), []);
  assert.equal(world.core.calls.missed(), 1);
  about({ calls: [{ id: 'wacid.L', event: 'terminate', direction: 'USER_INITIATED', status: 'FAILED', timestamp: then }] });
  assert.equal((await world.api('GET', '/calls')).calls[0].status, 'missed');
});

test('live: one event that cannot be handled does not stop the others', async () => {
  const { meta, world } = await liveWorld();
  const payload = meta.incoming({ type: 'text', text: { body: 'I am still here' } });
  const { value } = payload.entry[0].changes[0];
  delete value.contacts;
  value.messages.unshift({ id: 'wamid.broken', timestamp: at(world), type: 'text', text: { body: 'No sender' } });
  world.core.webhook(payload);
  await world.pass();
  assert.equal(world.problems.length, 1);
  assert.ok(world.thread(world.core.contacts.byPhone('919811122233')).some((m) => m.content.text === 'I am still here'));
});
