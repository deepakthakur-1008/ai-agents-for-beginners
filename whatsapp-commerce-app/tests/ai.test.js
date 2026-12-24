// The AI: what it may know, what it may say, and when it leaves an answer to a person.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deflateRawSync } from 'node:zlib';
import { costOf } from '../core/ai/claude.js';
import { readText } from '../core/ai/files.js';
import { hideCards } from '../core/ai/material.js';
import { DAY, HOUR, MINUTE } from '../core/lib/time.js';
import { KEY, fakeClaude, refuse, reply } from './helpers/claude.js';
import { createWorld } from './helpers/world.js';

const RETURNS = 'You can return unused items within 14 days. We pay for the return of anything that is broken.';

/** A practising shop with a written policy and the AI connected. */
async function aiWorld({ settings = { mode: 'answer' }, ...options } = {}) {
  const claude = fakeClaude();
  const world = await createWorld({ sample: true, fetch: claude.fetch, ...options });
  await world.api('POST', '/ai/connect', { key: KEY });
  await world.api('POST', '/ai/policies', { title: 'Returns and refunds', text: RETURNS });
  await world.api('PATCH', '/settings/ai', settings);
  claude.requests.length = 0;
  const chat = () => world.core.conversations.ensure(world.customer.id);
  return {
    claude,
    world,
    chat,
    state: async () => (await world.api('GET', `/conversations/${chat().id}`)),
    settled: (answer) => (claude.answer = (request) => reply(typeof answer === 'function' ? answer(request) : answer)),
    notes: () => world.thread().filter((m) => m.direction === 'note').map((m) => m.content.text),
    /** What the customer got to read. */
    heard: () => world.thread().filter((m) => m.direction === 'out').map((m) => m.content.text),
  };
}
const aboutReturns = (claude) => () => ({ sources: [claude.id('Returns')], reply: 'Yes, within 14 days if it is unused.', introduction: 'I am the assistant.' });

test('connecting: a wrong key is not kept, and the key never leaves the server', async () => {
  const claude = fakeClaude();
  const world = await createWorld({ sample: true, fetch: claude.fetch });
  await assert.rejects(world.api('PATCH', '/settings/ai', { mode: 'answer' }), /Connect the AI first/);
  await assert.rejects(world.api('POST', '/ai/connect', { key: 'hello' }), /starts with sk-ant-/);
  await assert.rejects(world.api('POST', '/ai/connect', { key: 'sk-ant-admin01-x' }), /admin key/);
  await assert.rejects(world.api('POST', '/ai/connect', { key: 'sk-ant-api03-wrong' }), { code: 'ai_key' });
  assert.equal((await world.api('GET', '/ai')).settings.key, false);
  assert.deepEqual((await world.api('GET', '/home')).alerts, []);

  const overview = await world.api('POST', '/ai/connect', { key: ` ${KEY}\n` });
  assert.equal(overview.settings.key, true);
  assert.equal(overview.settings.mode, 'suggest', 'connecting starts with suggestions, which only the team sees');
  assert.ok(overview.month.cost > 0, 'trying the key costs a little, and that is counted');
  await world.api('PATCH', '/settings/ai', { mode: 'suggest', key: 'sk-ant-other' });
  assert.equal(world.core.settings.get('ai').key, KEY, 'the key cannot be changed by typing in Settings');
  const everything = JSON.stringify([await world.api('GET', '/ai'), await world.api('GET', '/settings')]);
  assert.ok(!everything.includes(KEY));
  assert.ok(!world.core.db.get("SELECT value FROM settings WHERE key = 'ai'").value.includes(KEY), 'it is stored sealed');
  assert.equal((await world.api('DELETE', '/ai/connect')).settings.mode, 'off');
  assert.equal(world.core.settings.get('ai').key, '');
});

test('another key changes nothing else, and the shop says when an AI reads along', async () => {
  const { world } = await aiWorld({ settings: { mode: 'answer' } });
  assert.equal((await world.visitor('GET', '/shop')).usesAi, true);
  await world.api('POST', '/ai/connect', { key: KEY });
  assert.equal((await world.api('GET', '/ai')).settings.mode, 'answer');
  await world.api('PATCH', '/settings/ai', { mode: 'off' });
  await world.api('POST', '/ai/connect', { key: KEY });
  assert.equal((await world.api('GET', '/ai')).settings.mode, 'off', 'off stays off');
  assert.equal((await world.visitor('GET', '/shop')).usesAi, false);
});

test('an empty account is saved with a warning, which goes away at the first answer', async () => {
  const claude = fakeClaude();
  const world = await createWorld({ sample: true, fetch: claude.fetch });
  claude.answer = () => refuse(402, 'billing_error', 'Your credit balance is too low to access the Anthropic API.');
  const overview = await world.api('POST', '/ai/connect', { key: KEY });
  assert.equal(overview.settings.key, true);
  assert.match(overview.problem, /no credit left/);
  assert.match((await world.api('GET', '/home')).alerts[0].text, /no credit left/);
  claude.answer = () => 'OK';
  assert.equal((await world.api('POST', '/ai/check')).problem, null);
  assert.deepEqual((await world.api('GET', '/home')).alerts, []);
});

test('only the owner decides about the AI, and colleagues can use it', async () => {
  const { world, claude, settled } = await aiWorld({ settings: { mode: 'suggest' } });
  await world.api('POST', '/team', { name: 'Tara', email: 'tara@shop.example', password: 'battery staple' });
  const tara = world.core.db.get("SELECT * FROM users WHERE name = 'Tara'");
  for (const [method, path, body] of [['POST', '/ai/connect', { key: KEY }], ['PATCH', '/settings/ai', { mode: 'off' }], ['POST', '/ai/policies', { title: 'x', text: 'y' }], ['POST', '/ai/learn'], ['DELETE', '/ai/connect']]) {
    await assert.rejects(world.api(method, path, body, tara), { status: 403 }, path);
  }
  const mine = await world.api('POST', '/ai/answers', { question: 'Do you gift-wrap?', answer: 'Yes, for ₹50.' }, tara);
  assert.equal(mine.status, 'new', 'a colleague proposes, the owner decides');
  settled(aboutReturns(claude));
  await world.api('POST', '/ai/try', { question: 'Can I return it?' }, tara);
  assert.ok(!claude.read().includes('gift-wrap'), 'the AI does not use it yet');
  assert.equal((await world.api('PUT', `/ai/answers/${mine.id}`, {})).status, 'approved');
  await world.api('POST', '/ai/try', { question: 'Can I return it?' }, tara);
  assert.ok(claude.read().includes('gift-wrap'));
});

test('it answers a question from the policy, and says once that it is not a person', async () => {
  const { world, claude, settled, state } = await aiWorld();
  settled(aboutReturns(claude));
  const answer = await world.says('Can I send things back if I do not like them?');
  assert.equal(answer.content.text, 'I am the assistant.\n\nYes, within 14 days if it is unused.');
  assert.equal(answer.sentBy, 'ai');
  assert.deepEqual(answer.content.basis, [{ title: 'Returns and refunds' }]);
  assert.equal((await state()).needsHuman, false);
  assert.equal(claude.requests.length, 1, 'no menu first, and one question to Claude');

  const [request] = claude.requests;
  assert.equal(request.model, 'claude-opus-5-6');
  assert.equal(request.stream, true);
  assert.equal(request.output_config.format.type, 'json_schema');
  assert.ok(!('temperature' in request) && !('thinking' in request) && !('tool_choice' in request));
  const material = claude.read(request);
  assert.ok(material.includes(RETURNS));
  assert.ok(material.includes('Ways to pay: '), 'the shop itself');
  assert.match(material, /\[P\d+\] Terracotta/, 'its products');
  assert.match(material, /"from":"customer","text":"Can I send things back/, 'this chat');
  assert.ok(material.includes('Write “person” at any time to reach our team.'), 'the introduction to give');

  settled(aboutReturns(claude));
  assert.equal((await world.says('And who pays for that?')).content.text, 'Yes, within 14 days if it is unused.', 'no second introduction');
  assert.ok(!claude.read().includes('at any time to reach our team'));
});

test('what is the same for every customer is sent in a way that Claude can keep', async () => {
  const { world, claude, settled } = await aiWorld();
  settled(aboutReturns(claude));
  await world.says('Can I return a lamp?');
  await world.pass(3 * HOUR);
  world.customer = world.core.contacts.fromPhone('+91 98111 22233', { name: 'Second Customer', source: 'practice' });
  world.core.db.run("UPDATE contacts SET demo = 1 WHERE id = ?", world.customer.id);
  await world.says('Can I return a cushion?');
  const [first, second] = claude.requests;
  assert.deepEqual(first.system, second.system);
  assert.ok(first.system.every((block) => block.cache_control?.type === 'ephemeral'));
  assert.ok(!JSON.stringify(first.system).includes('Alex'), 'nothing about one customer in there');
});

test('several messages in a row get one answer', async () => {
  const { world, claude, settled, heard } = await aiWorld();
  settled(aboutReturns(claude));
  const act = (text) => world.core.practice.act(world.customer, { type: 'text', text });
  act('Hello, I have a question');
  await world.pass(2000);
  act('Can I return a lamp');
  await world.pass(2000);
  act('if it does not fit?');
  await world.pass(6000);
  assert.equal(claude.requests.length, 1);
  assert.match(claude.read(), /I have a question[\s\S]+Can I return a lamp[\s\S]+if it does not fit/);
  assert.equal(heard().length, 1);
});

test('what it does not know goes to a person, with a note for the team', async () => {
  const { world, claude, settled, state, notes, heard } = await aiWorld();
  settled({ action: 'hand_over', note: 'Wants to know if the lamp works in the US.', reply: 'I will let someone from the team answer that here soon.' });
  const answer = await world.says('Does the lamp work with 110 volts?');
  assert.equal(answer.content.text, 'I will let someone from the team answer that here soon.');
  assert.deepEqual(notes(), ['Wants to know if the lamp works in the US.']);
  assert.equal((await state()).needsHuman, true);
  settled(aboutReturns(claude));
  await world.says('Hello? Anyone?');
  assert.equal(heard().length, 1, 'the AI stays out of it for a while');
  await world.pass(HOUR);
  await world.says('In the meantime, can I return a cushion?');
  assert.match(heard().at(-1), /within 14 days/, 'nobody came, so another question gets its answer');
  assert.equal((await state()).needsHuman, true, 'and the first one still waits');

  await world.says('I want to talk to a person');
  await world.pass(2 * HOUR);
  await world.says('Can I return a lamp too?');
  assert.equal(world.last().direction, 'in', 'who asked for a person waits for one');
});

test('what it made up is never sent', async () => {
  const { world, claude, settled, notes, heard, state } = await aiWorld({ settings: { mode: 'answer', introduction: 'I am the assistant.' } });
  const usual = 'Someone from our team will reply here soon.';
  const again = async (answer, question = 'Is there anything new?') => {
    world.core.db.run('UPDATE conversations SET bot_paused_until = NULL, needs_human = 0');
    settled(answer);
    await world.says(question);
    assert.equal(heard().at(-1), usual);
    assert.equal((await state()).needsHuman, true);
    return notes().at(-1);
  };
  assert.match(await again({ reply: 'We also deliver to the moon.' }), /not based on anything/);
  assert.match(await again({ sources: ['K99'], reply: 'Our policy says so.' }), /not based on anything/);
  assert.match(await again(() => ({ sources: ['S'], reply: 'Pay here: https://pay.example/abc.' })), /link that is not in your texts: https:\/\/pay\.example\/abc$/);
  assert.match(await again({ action: 'small_talk', reply: 'You get 20% off!' }), /not based on anything/, 'a promise is no small talk');
  assert.match(await again({ sources: ['S'], reply: '' }), /did not know what to write/);
  const special = await again(() => ({ sources: [claude.id('gets 15% off')], reply: 'You get 15% off for ten or more.' }), 'Is it cheaper if I take ten stools?');
  assert.match(special, /only comes from an earlier chat/);
});

test('small talk is answered, and a thank you is left alone', async () => {
  const { world, claude, settled, state } = await aiWorld();
  settled({ action: 'small_talk', reply: 'How nice!' });
  assert.match((await world.says('I just moved into my first own flat')).content.text, /How nice!$/);
  settled({ action: 'no_reply' });
  const before = world.thread().length;
  await world.says('Such a good feeling');
  assert.equal(world.thread().length, before + 1);
  assert.equal((await state()).needsHuman, false);
  const asked = claude.requests.length;
  await world.says('ok thank you so much 🙏');
  assert.equal(claude.requests.length, asked, 'the bot knows that one itself');
  assert.equal((await state()).needsHuman, false);
});

test('products come with a photo and a button, and sold out ones are left out', async () => {
  const { world, claude, settled } = await aiWorld();
  settled(() => ({ reply: 'This one is lovely for a small table.', products: [claude.id('vase')] }));
  const one = await world.says('I need something for flowers on a small table, any idea?');
  assert.equal(one.type, 'buttons');
  assert.match(one.content.text, /lovely for a small table\.\n\n\*Blue stoneware vase\*\n₹/);
  assert.equal(one.content.header.type, 'image');
  await world.taps('Buy now');
  assert.match(world.last().content.text, /Your cart/);

  world.core.db.run("UPDATE products SET stock = 0 WHERE name LIKE '%vase%'");
  settled(() => ({ reply: 'Have a look at these.', products: [claude.id('vase'), claude.id('cushion'), claude.id('candle')], sources: ['S'] }));
  const more = await world.says('And something soft for the sofa, like a blanket maybe?');
  assert.equal(more.type, 'carousel');
  assert.equal(more.content.cards.length, 2);
  assert.ok(!JSON.stringify(more.content.cards).includes('vase'));
});

test('a person who answers, or starts to type, goes first', async () => {
  const { world, claude, settled, chat, state, heard } = await aiWorld();
  settled(aboutReturns(claude));
  const act = (text) => world.core.practice.act(world.customer, { type: 'text', text });
  act('Can I return a lamp?');
  await world.pass(1000);
  assert.ok((await state()).aiAt > world.now(), 'the team sees that the AI is about to answer');
  await world.api('POST', `/conversations/${chat().id}/typing`);
  await world.pass(30_000);
  assert.deepEqual(heard(), [], 'someone is typing');
  await world.api('POST', `/conversations/${chat().id}/messages`, { message: { type: 'text', text: 'Yes, no problem.' } });
  await world.pass(10 * MINUTE);
  assert.deepEqual(heard(), ['Yes, no problem.']);
  assert.equal(claude.requests.length, 0);

  // Someone who stops typing without sending anything does not leave the customer waiting.
  await world.pass(2 * HOUR);
  act('And a cushion?');
  await world.pass(1000);
  await world.api('POST', `/conversations/${chat().id}/typing`);
  await world.pass(3 * MINUTE);
  assert.match(heard().at(-1), /within 14 days/);
});

test('an answer that comes too late is not sent', async () => {
  const { world, claude, chat, heard } = await aiWorld();
  claude.answer = async () => {
    // While Claude is thinking, someone from the team replies.
    if (claude.requests.length === 1) await world.api('POST', `/conversations/${chat().id}/messages`, { message: { type: 'text', text: 'Yes, you can.' } });
    return reply(aboutReturns(claude)());
  };
  await world.says('Can I return a lamp?');
  assert.deepEqual(heard(), ['Yes, you can.']);
});

test('after a person joined, the AI only helps out when nobody answers for an hour', async () => {
  const { world, claude, settled, chat, heard, state } = await aiWorld();
  settled(aboutReturns(claude));
  await world.says('I want to talk to a person');
  await world.api('POST', `/conversations/${chat().id}/messages`, { message: { type: 'text', text: 'Hi, Olive here.' } });
  await world.pass(5 * MINUTE);
  await world.says('Can I return a lamp?');
  assert.equal(heard().at(-1), 'Hi, Olive here.');
  assert.equal((await state()).needsHuman, true);
  await world.pass(HOUR);
  assert.match(heard().at(-1), /within 14 days/);
  assert.equal((await state()).needsHuman, false);
});

test('switched off in one chat means off', async () => {
  const { world, claude, chat, state } = await aiWorld();
  await world.api('PATCH', `/conversations/${chat().id}`, { botPaused: true });
  await world.says('Can I return a lamp?');
  await world.pass(3 * HOUR);
  assert.equal(claude.requests.length, 0);
  assert.equal((await state()).needsHuman, true);
});

test('it can wait and see whether a person answers in time', async () => {
  const { world, claude, settled, state, heard } = await aiWorld({ settings: { mode: 'answer', when: 'late', wait: 15 } });
  settled(aboutReturns(claude));
  await world.says('Can I send a lamp back?');
  assert.match(heard()[0], /Marigold Home/, 'a new customer gets the menu meanwhile');
  assert.equal((await state()).needsHuman, true);
  assert.equal((await state()).aiAt, world.now() - 5000 + 15 * MINUTE);
  await world.pass(14 * MINUTE);
  assert.equal(claude.requests.length, 0);
  await world.pass(2 * MINUTE);
  assert.match(heard().at(-1), /within 14 days/);
  assert.equal((await state()).needsHuman, false);
});

test('it can answer only while the shop is closed', async () => {
  const { world, claude, settled, heard, state } = await aiWorld({ settings: { mode: 'answer', when: 'closed' } });
  await world.api('PATCH', '/settings/hours', { enabled: true });
  settled(aboutReturns(claude));
  await world.says('Can I send a lamp back?');
  assert.equal(claude.requests.length, 0);
  assert.equal((await state()).needsHuman, true);
  await world.pass(12 * HOUR);
  await world.says('Hello? Can I send a lamp back or not?');
  assert.equal(claude.requests.length, 1);
  assert.match(claude.read(), /The shop is closed and opens at/);
  assert.match(heard().at(-1), /within 14 days/);
  assert.equal((await state()).needsHuman, true, 'the first question was for the team, and still is');
});

test('when Claude cannot be reached, customers get the usual replies and the chat waits for a person', async () => {
  const { world, claude, state, heard } = await aiWorld();
  claude.answer = () => refuse(529, 'overloaded_error', 'Overloaded');
  await world.says('Can I return a lamp?');
  assert.match(heard()[0], /Marigold Home/, 'the menu, as if there were no AI');
  assert.equal((await state()).needsHuman, true);
  assert.equal((await state()).aiAt, null);
  assert.deepEqual((await world.api('GET', '/home')).alerts, [], 'nothing the owner has to do');
  claude.answer = () => refuse(401, 'authentication_error', 'invalid x-api-key');
  await world.says('Hello?');
  assert.match((await world.api('GET', '/home')).alerts[0].text, /does not accept your key/);
  assert.equal(heard().length, 1);
});

test('an answer in the wrong shape is asked for once more', async () => {
  const { world, claude, heard } = await aiWorld();
  claude.answer = () => (claude.requests.length === 1 ? { raw: { text: '{"sources": [', stop: 'schema_enforcement_failed' } } : reply(aboutReturns(claude)()));
  await world.says('Can I return a lamp?');
  assert.equal(claude.requests.length, 2);
  assert.match(heard()[0], /within 14 days/);
});

test('the monthly limit holds', async () => {
  const { world, claude, settled, state, heard } = await aiWorld({ settings: { mode: 'answer', monthly: 1 } });
  claude.usage = { input_tokens: 200_000, output_tokens: 20_000, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
  settled(aboutReturns(claude));
  await world.says('Can I return a lamp?');
  const { month, settings } = await world.api('GET', '/ai');
  assert.equal(settings.monthly, 1);
  assert.ok(month.cost > 1.1 && month.cost < 1.3, String(month.cost));
  await world.says('And a cushion?');
  assert.equal(claude.requests.length, 1);
  assert.equal(heard().length, 1);
  assert.equal((await state()).needsHuman, true);
  assert.match((await world.api('GET', '/home')).alerts[0].text, /used the \$1 you allow/);
  await assert.rejects(world.api('POST', `/conversations/${world.core.conversations.ensure(world.customer.id).id}/suggest`, {}), { code: 'ai_limit' });
  await world.pass(9 * DAY); // January
  await world.says('Can I return a lamp?');
  assert.equal(claude.requests.length, 2);
});

test('suggestions are for the team to send', async () => {
  const { world, claude, settled, chat, heard, state } = await aiWorld({ settings: { mode: 'suggest' } });
  settled(() => ({ sources: [claude.id('Returns')], reply: 'Sure, you have 14 days.', products: [claude.id('vase')] }));
  await world.says('Can I send things back if I do not like them?');
  assert.equal(claude.requests.length, 0, 'nothing is asked until someone wants a suggestion');
  assert.equal(heard().length, 1);
  assert.equal((await state()).needsHuman, true);
  const path = `/conversations/${chat().id}/suggest`;
  const [first] = await Promise.all([world.api('POST', path, {}), world.api('POST', path, {})]);
  assert.equal(first.reply, 'Sure, you have 14 days.');
  assert.deepEqual(first.basis, [{ title: 'Returns and refunds' }]);
  assert.match(first.products[0].name, /vase/);
  assert.equal(first.note, '');
  await world.api('POST', path, {});
  assert.equal(claude.requests.length, 1, 'the same question is only paid for once');

  settled({ reply: 'Of course, 14 days.', sources: ['S'] });
  assert.equal((await world.api('POST', path, { again: true })).reply, 'Of course, 14 days.');
  assert.match(claude.read(), /they asked for another one: "Sure, you have 14 days\."/);

  settled({ reply: 'Yes, and we even collect it from your door.' });
  const typed = await world.api('POST', path, { draft: 'yes, we collect it' });
  assert.match(claude.read(), /typed this: "yes, we collect it"/);
  assert.equal(typed.note, '', 'what a person typed needs no source');
  assert.match((await world.api('POST', path, { again: true })).note, /not based on anything/);
  assert.equal(heard().length, 1, 'and nothing of this went to the customer');

  await world.says('Hello?');
  settled({ reply: 'Yes, 14 days.', sources: ['S'] });
  assert.equal((await world.api('POST', path, {})).reply, 'Yes, 14 days.', 'the chat went on, so the old suggestion is gone');
  const sent = await world.api('POST', `/conversations/${chat().id}/products`, { ids: [first.products[0].id], text: 'Yes, 14 days.' });
  assert.match(sent.content.text, /^Yes, 14 days\.\n\n\*/);
});

test('it finds how the team answered other customers, without saying who', async () => {
  const { world, claude, settled } = await aiWorld();
  const { id: other } = world.core.contacts.fromPhone('+91 98200 11223', { name: 'Meera Kulkarni' });
  world.core.db.run("UPDATE contacts SET demo = 1, address = '4 Temple Road, Pune 411001' WHERE id = ?", other);
  const thread = world.core.conversations.ensure(other);
  const add = (direction, by, text, minutes) =>
    world.core.db.run(
      "INSERT INTO messages (id, conversation_id, direction, type, content, text, sent_by, status, created_at) VALUES (?, ?, ?, 'text', ?, ?, ?, 'read', ?)",
      `m${minutes}`, thread.id, direction, JSON.stringify({ text }), text, by, world.now() - DAY + minutes * MINUTE,
    );
  add('in', null, 'Hi, Meera here (meera@mail.example, 98200 11223). Is the raffia lampshade washable?', 1);
  add('out', 'bot', 'Someone from our team will reply here soon.', 2);
  add('out', world.owner.id, 'Hello Meera, please only dust the raffia, water makes it bend. Your order #10023 goes to 4 Temple Road.', 3);

  settled(() => ({ sources: ['E1'], reply: 'No, a dry cloth is best.' }));
  const answer = await world.says('Can I wash the raffia shade with water?');
  const sent = claude.read();
  assert.match(sent, /\[E1\] .*Is the raffia lampshade washable\?.*please only dust the raffia/);
  for (const secret of ['Meera', 'Kulkarni', 'mail.example', '98200', '10023', 'Temple Road']) assert.ok(!sent.includes(secret), `${secret} is nobody else's business`);
  assert.ok(!sent.includes('"team":"Someone from our team'), 'an automatic reply is no answer');
  assert.equal(answer.content.basis[0].chat, thread.id, 'the team can look up where it comes from');

  await world.api('PATCH', '/settings/ai', { history: false });
  settled({ action: 'hand_over', reply: 'Someone will answer soon.' });
  await world.says('And the raffia basket, can I wash that one?');
  assert.ok(!claude.read().includes('only dust'));
});

test('this customer’s own orders are part of it, another customer’s are not', async () => {
  const { world, claude, settled } = await aiWorld();
  const { orders } = await world.api('GET', '/orders');
  const other = orders.find((o) => o.contact.id !== world.customer.id);
  const mine = world.core.orders.latestFor(world.customer.id, 1)[0];
  settled({ sources: ['O1'], reply: 'It is on its way.' });
  await world.says('Could you tell me if my things were posted already, please?');
  const sent = claude.read();
  if (mine) assert.ok(sent.includes(`"order":"${world.core.orders.label(mine)}"`));
  assert.ok(!sent.includes(`"order":"${other.number ?? other.label}"`));
  assert.match(sent, /<orders_of_this_customer>/);
});

test('photos from the customer are shown to Claude, card numbers are not', async () => {
  const { world, claude, settled } = await aiWorld();
  settled({ action: 'hand_over', note: 'Broken on arrival.', reply: 'I am sorry. Someone will help you here soon.' });
  const photo = await world.core.media.save(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 1, 2]), { mime: 'image/jpeg' });
  world.core.practice.act(world.customer, { type: 'file', media: photo, caption: 'It arrived like this' });
  await world.pass(6000);
  const { content } = claude.requests[0].messages[0];
  assert.equal(content[1].type, 'image');
  assert.equal(content[1].source.media_type, 'image/jpeg');
  assert.match(claude.read(), /\(photo 1\) It arrived like this/);
  assert.equal(hideCards('My card is 4242 4242 4242 4242, order 1234567890123'), 'My card is (card number), order 1234567890123');
});

test('policies: typed, from a file, and only used once the owner has looked at what was read', async () => {
  const { world, claude, settled } = await aiWorld();
  await assert.rejects(world.api('POST', '/ai/policies', { title: 'Long', text: 'x'.repeat(20_001) }), /up to 20,000 characters/);
  await assert.rejects(world.api('POST', '/ai/policies', { title: '', text: 'x' }), /title/);
  const { policies } = world.core.ai;
  const typed = await policies.addFile(new TextEncoder().encode('We gift-wrap for free.\r\n\r\n\r\n\r\nJust ask.'), { mime: 'text/plain', filename: 'gift_wrapping.txt' });
  assert.deepEqual([typed.title, typed.text, typed.state], ['gift wrapping', 'We gift-wrap for free.\n\nJust ask.', 'ready']);

  claude.answer = () => 'Warranty\nTwo years on lamps.';
  const pdf = new TextEncoder().encode('%PDF-1.7 …');
  const file = await policies.addFile(pdf, { mime: 'application/pdf', filename: 'Warranty.pdf' });
  assert.equal(file.state, 'reading');
  await world.pass(0);
  assert.equal(claude.requests.at(-1).messages[0].content[0].type, 'document');
  const read = (await world.api('GET', '/ai')).policies.at(-1);
  assert.deepEqual([read.state, read.text], ['check', 'Warranty\nTwo years on lamps.']);
  settled({ sources: ['S'], reply: 'Hello.' });
  await world.api('POST', '/ai/try', { question: 'Is there a warranty?' });
  assert.ok(!claude.read().includes('Two years'));
  await world.api('PUT', `/ai/policies/${read.id}`, { title: 'Warranty', text: read.text });
  await world.api('POST', '/ai/try', { question: 'Is there a warranty?' });
  assert.ok(claude.read().includes('Two years on lamps.'));

  claude.answer = () => 'EMPTY';
  await policies.addFile(pdf, { mime: 'application/pdf', filename: 'Blank.pdf' });
  await world.pass(0);
  const blank = (await world.api('GET', '/ai')).policies.at(-1);
  assert.deepEqual([blank.state, blank.text], ['failed', 'There is no text in this file.']);
  await world.api('DELETE', `/ai/policies/${blank.id}`);
  await assert.rejects(policies.addFile(Uint8Array.from([1, 2, 3]), { mime: 'application/zip', filename: 'x.zip' }), /Use a PDF, a Word document/);
  assert.equal((await world.api('GET', '/ai')).policies.length, 3);
});

test('it learns from what the team answered, and the owner decides what to keep', async () => {
  const { world, claude } = await aiWorld({ settings: { mode: 'suggest' } });
  const { unread } = await world.api('GET', '/ai');
  assert.ok(unread > 0, 'the sample chats have answers by the team');
  claude.answer = () => ({ answers: [
    { question: 'Is the stool solid wood?', answer: 'Yes, solid ash.', sources: ['C1'] },
    { question: 'is the stool SOLID wood?', answer: 'Twice.', sources: ['C1'] },
    { question: 'Is there a discount for many?', answer: 'Yes, 15% from ten.', sources: ['C2'] },
  ] });
  assert.equal((await world.api('POST', '/ai/learn')).learning.running, true);
  await world.pass(0);
  const after = await world.api('GET', '/ai');
  assert.deepEqual([after.learning.running, after.learning.found, after.unread], [false, 2, 0]);
  assert.deepEqual(after.answers.map((a) => [a.status, a.practice]), [['new', true], ['new', true]]);
  assert.match(claude.read(), /"team":"/);
  await assert.rejects(world.api('POST', '/ai/learn'), /has read all answers/);

  const [stool, discount] = ['stool', 'discount'].map((word) => after.answers.find((a) => a.question.includes(word)));
  await world.api('PUT', `/ai/answers/${stool.id}`, { answer: 'Yes, solid ash with an oil finish.' });
  await world.api('DELETE', `/ai/answers/${discount.id}`);
  claude.answer = () => reply({ sources: ['S'], reply: 'Hi.' });
  await world.api('POST', '/ai/try', { question: 'Is it wood?' });
  assert.ok(claude.read().includes('solid ash with an oil finish'));
  assert.deepEqual((await world.api('GET', '/ai')).answers.map((a) => a.status), ['approved']);

  // Dismissed ones are not proposed again, and practice answers go with the practice shop.
  world.core.db.run('UPDATE messages SET studied = 0');
  claude.answer = () => ({ answers: [{ question: 'Is there a discount for many?', answer: 'Yes.', sources: ['C1'] }] });
  await world.api('POST', '/ai/learn');
  await world.pass(0);
  assert.equal((await world.api('GET', '/ai')).answers.length, 1);
  await world.api('POST', '/ai/answers', { question: 'Where are you?', answer: 'In Jaipur.' });
  await world.api('POST', '/practice/clear');
  assert.deepEqual((await world.api('GET', '/ai')).answers.map((a) => a.question), ['Where are you?']);
});

test('a real shop never answers from practice chats', async () => {
  const { world, claude, settled } = await aiWorld({ settings: { mode: 'suggest' } });
  await world.api('POST', '/products', { name: 'Clay bowl', price: 45000 });
  await world.api('POST', '/ai/answers', { question: 'Do you gift-wrap?', answer: 'Yes, always.' });
  await world.api('POST', '/shop/status', { status: 'open' });
  const { id } = world.core.contacts.fromPhone('+91 98200 11223', { name: 'Dev' });
  const thread = world.core.conversations.ensure(id);
  settled({ sources: ['S'], reply: 'Hi.' });
  await world.api('POST', '/ai/try', { question: 'Is the stool made of solid wood, and is there a discount for ten?' });
  await world.api('POST', `/conversations/${thread.id}/suggest`, { draft: 'is the stool solid wood, discount for ten' });
  for (const request of claude.requests) {
    const sent = claude.read(request);
    assert.ok(sent.includes('Clay bowl') && sent.includes('gift-wrap'));
    assert.ok(!sent.includes('solid ash') && !sent.includes('Terracotta') && !/15% off/.test(sent));
  }
  assert.equal((await world.api('GET', '/ai')).unread, 0);
});

test('after a restart nothing stays open', async () => {
  const { world, claude, settled, state, chat, heard } = await aiWorld();
  settled(aboutReturns(claude));
  world.core.practice.act(world.customer, { type: 'text', text: 'Can I return a lamp?' });
  await world.pass(1000);
  world.core.db.run('DELETE FROM jobs');
  world.core.recover();
  await world.pass(5000);
  assert.match(heard()[0], /within 14 days/);

  world.core.practice.act(world.customer, { type: 'text', text: 'And a cushion?' });
  await world.pass(1000);
  const plan = JSON.parse(world.core.db.get('SELECT ai_plan FROM conversations WHERE id = ?', chat().id).ai_plan);
  world.core.db.run('DELETE FROM jobs');
  world.core.db.run('UPDATE conversations SET ai_plan = ?', JSON.stringify({ ...plan, at: world.now() - HOUR }));
  world.core.db.run("INSERT INTO policies (id, title, text, state, created_at, updated_at) VALUES ('p', 'Old', '', 'reading', 1, 1)");
  world.core.recover();
  await world.pass(5000);
  assert.equal(heard().length, 1);
  assert.equal((await state()).needsHuman, true);
  assert.equal((await world.api('GET', '/ai')).policies[0].state, 'failed');
});

test('a voice message in between still reaches a person', async () => {
  const { world, claude, settled, state } = await aiWorld();
  settled(aboutReturns(claude));
  world.core.practice.act(world.customer, { type: 'text', text: 'Can I return a lamp?' });
  await world.pass(1000);
  const voice = await world.core.media.save(Uint8Array.from([0x4f, 0x67, 0x67, 0x53, 0, 2]), { mime: 'audio/ogg' });
  world.core.practice.act(world.customer, { type: 'file', media: voice, voice: true });
  await world.pass(6000);
  assert.equal(claude.requests.length, 1);
  assert.equal((await state()).needsHuman, true);
});

test('keyword replies step back while the AI answers', async () => {
  const { world, claude, settled, heard } = await aiWorld();
  await world.api('POST', '/rules', { keywords: ['parking'], reply: 'You can park behind the shop.' });
  settled(() => ({ sources: [claude.id('parking')], reply: 'Yes, behind the shop.' }));
  await world.says('My mother is in a wheelchair, is there parking near the door?');
  assert.match(heard().at(-1), /Yes, behind the shop\.$/, 'the AI knows the reply and uses it');
  await world.says('Parking?');
  assert.equal(heard().at(-1), 'You can park behind the shop.');
  assert.equal(claude.requests.length, 1);
  await world.api('PATCH', '/settings/ai', { mode: 'off' });
  await world.says('My father drives, is there parking near the door?');
  assert.equal(heard().at(-1), 'You can park behind the shop.');
});

test('costs are counted per attempt, with the price of the model that did the work', () => {
  const usage = { input_tokens: 1_000_000, output_tokens: 100_000, cache_read_input_tokens: 1_000_000, cache_creation_input_tokens: 0 };
  assert.equal(costOf({ model: 'claude-opus-5-6', usage }).toFixed(2), '6.20');
  assert.equal(costOf({ model: 'claude-haiku-5-5', usage: { ...usage, input_tokens: 10_000, cache_read_input_tokens: 0 } }).toFixed(4), '0.0510');
  assert.equal(costOf({ model: 'claude-haiku-5-5', usage: { ...usage, input_tokens: 200_000, cache_read_input_tokens: 0 } }).toFixed(4), '0.3500');
  const attempt = (model) => ({ type: 'message', model, input_tokens: 1_000_000, output_tokens: 0 });
  assert.equal(costOf({ model: 'claude-opus-4-8', usage: { ...usage, iterations: [attempt('claude-opus-5-6'), attempt('claude-opus-4-8')] } }).toFixed(2), '9.00');
});

test('text files in all shapes', async () => {
  const text = async (bytes, options) => readText(Uint8Array.from(bytes), options);
  assert.equal(await text([0xff, 0xfe, 0x48, 0, 0x69, 0], { mime: 'text/plain' }), 'Hi');
  assert.equal(await text([0x63, 0x61, 0x66, 0xe9], { mime: 'text/plain' }), 'café');
  assert.equal(await text([0xff, 0xd8, 0xff], { mime: 'image/jpeg' }), null);
});

/** A zip file with one packed file in it, as in a Word document. */
function zip(name, content) {
  const [title, packed] = [Buffer.from(name), deflateRawSync(Buffer.from(content))];
  const start = Buffer.alloc(30);
  start.writeUInt32LE(0x04034b50, 0);
  start.writeUInt16LE(8, 8);
  start.writeUInt32LE(packed.length, 18);
  start.writeUInt16LE(title.length, 26);
  const list = Buffer.alloc(46);
  list.writeUInt32LE(0x02014b50, 0);
  list.writeUInt16LE(8, 10);
  list.writeUInt32LE(packed.length, 20);
  list.writeUInt16LE(title.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(30 + title.length + packed.length, 16);
  return Uint8Array.from(Buffer.concat([start, title, packed, list, title, end]));
}

test('a Word document becomes plain text, with its tables', async () => {
  const cell = (words) => `<w:tc><w:tcPr/><w:p><w:r><w:t>${words}</w:t></w:r></w:p></w:tc>`;
  const xml = `<w:document><w:body><w:p><w:r><w:t>Returns &amp; refunds</w:t></w:r></w:p><w:p/><w:tbl><w:tr>${cell('Mugs')}${cell('14 days')}</w:tr><w:tr>${cell('Sale')}${cell('never')}</w:tr></w:tbl></w:body></w:document>`;
  const options = { mime: 'application/octet-stream', filename: 'returns.docx' };
  assert.equal(await readText(zip('word/document.xml', xml), options), 'Returns & refunds\nMugs | 14 days\nSale | never');
  await assert.rejects(readText(zip('xl/workbook.xml', '<a/>'), options), /Use a PDF, a Word document/);
  await assert.rejects(readText(Uint8Array.from([0x50, 0x4b, 3, 4, 1, 2]), options), /Use a PDF, a Word document/);
});
