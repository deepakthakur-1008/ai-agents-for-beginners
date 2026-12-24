/**
 * The AI helps with replies in two ways: it suggests one for the team to send, or it answers customers by itself.
 * It only says what it finds in the shop's own texts, products, orders and chats. Everything else is for a person.
 */
import { MODELS, claude } from '../ai/claude.js';
import { readText, tidy, toBase64 } from '../ai/files.js';
import { BY_TEAM, materialService } from '../ai/material.js';
import { LEARNED, LEARN_RULES, READ_RULES, REPLY, REPLY_RULES, TASKS } from '../ai/prompts.js';
import { DAY, HOUR, MINUTE, startOfMonth } from '../lib/time.js';
import { clean, clip, fail, fill, newId, notFound, oneLine, parseJson } from '../lib/util.js';
import { sniff } from './media.js';

const BURST = 4_000; // People often send one thought in several messages.
const HOLD = 2 * MINUTE;
const PER_CHAT = 20; // answers a day
const ANSWERABLE = new Set(['text', 'image', 'reply', 'sticker', 'location', 'contacts']);
const ENTRY = 20_000;
const ALL_ENTRIES = 60_000;
const FILE = 10 * 1024 * 1024;
const LESSON = { rounds: 6, chats: 60_000 };
const LINKS = /(?:https?:\/\/|www\.)[^\s<>"“”]+/gi;
const PRICE = /[%\p{Sc}]|\brs\.?\s?\d/iu;
const number = (value) => value.toLocaleString('en-US');

export function aiService(core) {
  const { db, now, emit, fetch, log, settings, jobs, lanes, alerts, contacts, conversations, messages, bot, practising } = core;
  const ask = claude({ fetch });
  const material = materialService(core);
  const config = () => settings.get('ai');
  const changed = () => emit('ai.changed', {});

  // ---- Costs

  const monthStart = () => startOfMonth(now(), settings.get('store').timezone);
  const spent = () => db.get('SELECT coalesce(sum(cost), 0) AS total FROM ai_use WHERE created_at >= ?', monthStart()).total;

  /** Asks Claude, keeps count of what it costs, and tells the owner when something needs their attention. */
  async function consult(kind, request, { conversationId = null, judge = () => 'done' } = {}) {
    const { key, model, monthly } = config();
    if (!key) fail('The AI is not connected yet. Open Automations, then AI replies.', { code: 'ai_off' });
    if (spent() >= monthly) {
      const text = `The AI has used the $${monthly} you allow per month. You can raise the limit under Automations, AI replies.`;
      alerts.raise('ai', 'warning', text);
      fail(text, { code: 'ai_limit' });
    }
    const bill = {};
    let outcome = 'failed';
    try {
      const answer = await ask({ key, model, ...request }, bill);
      outcome = judge(answer);
      alerts.clear('ai');
      return answer;
    } catch (error) {
      if (error.detail?.lasting) alerts.raise('ai', 'error', `The AI cannot answer. ${error.message}`);
      throw error;
    } finally {
      db.run(
        'INSERT INTO ai_use (id, kind, outcome, conversation_id, model, cost, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        newId('use'), kind, outcome, conversationId, bill.model, bill.cost ?? 0, now(),
      );
      changed();
    }
  }

  // ---- Writing a reply

  /** Looks at what Claude wrote before anyone gets to see it. `doubt` is why it should not go out like this. */
  function examine(answer, { known, facts }) {
    const sources = [...new Set(answer.sources)].filter((id) => known.has(id));
    const products = [...new Set(answer.products)].map((id) => known.get(id)?.product).filter((p) => p && p.stock !== 0).slice(0, 5);
    const reply = clip(tidy(answer.reply), 3500);
    const links = (reply.match(LINKS) ?? []).map((link) => link.replace(/[.,;:!?)\]}*_'’…]+$/, ''));
    const strange = links.find((link) => !facts.includes(link));
    // Small talk with a number or a link in it says something about the shop after all.
    const action = answer.action === 'small_talk' && (/\d/.test(reply) || links.length) ? 'answer' : answer.action;
    let doubt = '';
    if (!reply && action !== 'no_reply') doubt = 'The AI did not know what to write.';
    else if (strange) doubt = `The reply has a link that is not in your texts: ${strange}`;
    else if (action === 'answer' && !sources.length && !products.length) doubt = 'The reply is not based on anything you told the AI.';
    else if (action === 'answer' && sources.length && sources.every((id) => id.startsWith('E')) && PRICE.test(reply)) doubt = 'The price or discount in the reply only comes from an earlier chat.';
    const basis = new Map(sources.map((id) => [known.get(id).title, known.get(id)]));
    return {
      action,
      reply,
      introduction: tidy(answer.introduction),
      note: oneLine(answer.note, 500),
      products,
      basis: [...basis.values()].slice(0, 8).map(({ title, chat }) => ({ title: clip(title, 80), ...(chat && { chat }) })),
      doubt,
    };
  }

  async function write(kind, { conversation = null, question = '', draft = '', ...task }) {
    const found = await material.gather({ conversation, question, draft, notes: kind === 'suggest' });
    // Everything up to a mark is kept at Claude for a while, so the next customer's question costs a fraction.
    const system = [`${REPLY_RULES}\n\n# The material\n\n${found.base}`, found.catalog]
      .filter(Boolean)
      .map((text) => ({ type: 'text', text, cache_control: { type: 'ephemeral' } }));
    const todo = TASKS[kind]({ draft, closed: found.closed, ...task }).filter(Boolean).join('\n');
    const content = [...found.photos, { type: 'text', text: `${found.about}\n\n# What to do now\n${todo}` }];
    let result;
    await consult(kind, { system, content, schema: REPLY, wait: 90_000 }, {
      conversationId: conversation?.id,
      judge(answer) {
        result = examine(answer, found);
        return result.doubt ? 'hand_over' : result.action;
      },
    });
    return result;
  }

  // ---- Answering by itself

  /** Whether the AI answers customers right away, now. */
  function ready() {
    const { mode, key, when } = config();
    return mode === 'answer' && Boolean(key) && (when === 'always' || (when === 'closed' && Boolean(material.closedUntil())));
  }

  const planOf = (id) => parseJson(db.get('SELECT ai_plan FROM conversations WHERE id = ?', id)?.ai_plan);
  function setPlan(id, plan) {
    db.run('UPDATE conversations SET ai_plan = ? WHERE id = ?', plan && JSON.stringify(plan), id);
    if (plan) jobs.replace(`ai:${id}`, 'ai_reply', plan.at, { conversationId: id, plan: plan.id });
    else jobs.cancel(`ai:${id}`);
    conversations.changed(id);
  }
  const leaveToPerson = (id) => {
    db.run('UPDATE conversations SET needs_human = 1 WHERE id = ?', id);
    setPlan(id, null);
  };

  /**
   * Called for each message that nothing else fits. True when the AI takes care of it at once, so that
   * the customer hears nothing else meanwhile.
   */
  function plan({ conversation, message, first }) {
    const { mode, key, when, wait } = config();
    const late = when === 'late';
    const pause = conversation.bot_paused_until > now() ? conversation.bot_paused_until : 0;
    const today = db.get("SELECT count(*) AS n FROM messages WHERE conversation_id = ? AND sent_by = 'ai' AND direction = 'out' AND created_at > ?", conversation.id, now() - DAY).n;
    const before = planOf(conversation.id);
    const possible =
      mode === 'answer' && key && ANSWERABLE.has(message.type) && (late || ready()) && today < PER_CHAT &&
      // Someone asked for a person, or the automatic replies are off here. After a person's own answer the AI only stays away for an hour.
      pause <= (conversation.last_agent_at ?? 0) + HOUR;
    if (!possible) {
      // The AI may still answer what came before, but this one waits for a person.
      if (before) setPlan(conversation.id, { ...before, waited: true });
      return false;
    }
    setPlan(conversation.id, {
      id: newId('pln'),
      at: Math.max(now() + (late ? wait * MINUTE : BURST), pause),
      // Something older may be waiting for a person. An answer to a new question does not settle that.
      waited: before ? before.waited : Boolean(conversation.needs_human),
      first: Boolean(first || before?.first),
      quiet: !late && !pause,
    });
    return !late && !pause;
  }

  jobs.handle('ai_reply', ({ conversationId, plan: id }) => {
    // Not awaited, because other planned work should not wait for it.
    lanes.add(`ai:${conversationId}`, () => answer(conversationId, id));
  });

  async function answer(conversationId, planId) {
    /** The plan, unless a person answered or is typing, or the customer wrote more in the meantime. */
    const mine = () => {
      const found = planOf(conversationId);
      return found?.id === planId ? found : null;
    };
    if (!mine()) return;
    // The customer deleted what they had asked.
    if (!material.unanswered(conversationId).length) return void setPlan(conversationId, null);
    const conversation = conversations.row(conversationId);
    let result = null;
    if (config().mode === 'answer' && !contacts.row(conversation.contact_id).blocked && conversations.isOpen(conversation)) {
      conversations.showTyping(conversationId).catch(() => {});
      const met = db.get("SELECT 1 FROM messages WHERE conversation_id = ? AND sent_by = 'ai' AND json_extract(content, '$.introduction') = 1 AND created_at > ?", conversationId, now() - 7 * DAY);
      const introduction = met ? '' : fill(config().introduction, { store: settings.get('store').name });
      try {
        result = await write('answer', { conversation, introduction });
        if (!introduction) result.introduction = '';
        else if (!result.introduction) result.introduction = introduction;
      } catch (error) {
        log.warn(`The AI could not answer: ${error.message}`);
      }
    }
    const current = mine();
    if (!current) return;
    const { contact_id: contactId } = conversation;
    const send = (message, by = 'ai') => messages.send(contactId, message, { by });
    if (!result) {
      leaveToPerson(conversationId);
      // The bot kept quiet because the AI was going to answer. Now it says what it would have said.
      const fallback = current.quiet && bot.otherwise({ contact: contacts.row(contactId), conversation: conversations.row(conversationId), first: current.first });
      if (fallback) await send(fallback, 'bot');
      return;
    }
    if (result.action === 'hand_over' || result.doubt) {
      messages.note(conversationId, [result.note, result.doubt].filter(Boolean).join(' ') || 'The AI could not answer this.', { id: 'ai' });
      // The customer did not ask for a person. So if nobody comes, later questions may get an answer again.
      const usual = bot.askPerson(conversations.row(conversationId), HOUR);
      const own = !result.doubt && result.reply.length <= 400 && !result.reply.match(LINKS);
      await send(own ? { type: 'text', text: result.reply } : usual, own ? 'ai' : 'bot');
      return;
    }
    db.run('UPDATE conversations SET needs_human = ? WHERE id = ?', current.waited, conversationId);
    setPlan(conversationId, null);
    if (result.action === 'no_reply') return;
    const failed = await deliver(result, send).then((sent) => sent.status === 'failed', () => true);
    if (failed) leaveToPerson(conversationId);
  }

  /** Sends the reply, with the products it is about. */
  async function deliver({ introduction, reply, products, basis }, send) {
    const text = [introduction, reply].filter(Boolean).join('\n\n');
    const extra = { basis, ...(introduction && { introduction: true }) };
    if (!products.length) return send({ type: 'text', text, ...extra });
    if (text.length > 800) {
      const sent = await send({ type: 'text', text, ...extra });
      return sent.status === 'failed' ? sent : send({ ...bot.productsMessage(products, 'Here is what we found.'), basis: [] });
    }
    return send({ ...(products.length === 1 ? bot.productMessage(products[0], text) : bot.productsMessage(products, text)), ...extra });
  }

  // ---- What the owner tells the AI

  const policyView = (p) => ({ id: p.id, title: p.title, text: p.text, state: p.state, updatedAt: p.updated_at });
  const policyRow = (id) => db.get('SELECT * FROM policies WHERE id = ?', id) ?? notFound('That entry');

  function savePolicy(input, id = null) {
    if (id) policyRow(id);
    const title = oneLine(input.title, 80) || fail('Give it a title.');
    const text = tidy(clean(input.text, 1_000_000)) || fail('Write what the AI should know.');
    if (text.length > ENTRY) fail(`This is too long. One entry can have up to ${number(ENTRY)} characters, about eight pages. Split it, or keep what customers ask about.`);
    const others = db.get("SELECT coalesce(sum(length(text)), 0) AS n FROM policies WHERE id != ? AND state = 'ready'", id ?? '').n;
    if (others + text.length > ALL_ENTRIES) fail(`All entries together can have up to ${number(ALL_ENTRIES)} characters. Remove or shorten one first.`);
    const key = id ?? newId('pol');
    db.run(
      `INSERT INTO policies (id, title, text, state, created_at, updated_at) VALUES (?, ?, ?, 'ready', ?, ?)
       ON CONFLICT(id) DO UPDATE SET title = excluded.title, text = excluded.text, state = 'ready', updated_at = excluded.updated_at`,
      key, title, text, now(), now(),
    );
    changed();
    return policyView(policyRow(key));
  }

  /** Reads a PDF or a photo in the background. The owner looks at the result before the AI may use it. */
  async function readFile(id, mime, bytes) {
    let [text, state] = ['', 'failed'];
    try {
      const source = { type: 'base64', media_type: mime, data: toBase64(bytes) };
      const content = [{ type: mime === 'application/pdf' ? 'document' : 'image', source }, { type: 'text', text: 'Type out this document.' }];
      const read = await consult('read', { system: READ_RULES, content, effort: 'low', most: 40_000, wait: 8 * MINUTE });
      text = clip(tidy(read.text), ENTRY);
      if (!text || text === 'EMPTY') fail('There is no text in this file.');
      state = 'check';
    } catch (error) {
      if (!error.status) log.error(error);
      text = error.status ? error.message : 'This file could not be read.';
    }
    db.run('UPDATE policies SET text = ?, state = ?, updated_at = ? WHERE id = ?', text, state, now(), id);
    changed();
  }

  const answerView = (a) => ({ id: a.id, question: a.question, answer: a.answer, status: a.status, practice: Boolean(a.demo) });
  const answerRow = (id) => db.get('SELECT * FROM answers WHERE id = ?', id) ?? notFound('That answer');

  // ---- Learning from chats

  let learning = null;
  // Practice chats only count while the whole shop is a rehearsal.
  const TO_STUDY = `FROM messages m JOIN conversations v ON v.id = m.conversation_id JOIN contacts c ON c.id = v.contact_id
    WHERE ${BY_TEAM} AND m.studied = 0 AND m.hidden = 0 AND m.revoked = 0 AND (c.demo = 0 OR ?)`;
  const unread = () => db.get(`SELECT count(*) AS n ${TO_STUDY}`, practising()).n;

  /** Reads what the team answered in the chats, newest first, and proposes answers worth keeping. */
  async function study() {
    try {
      for (; learning.round < LESSON.rounds; learning.round++) {
        const chats = new Map();
        const seen = new Set();
        let size = 0;
        for (const m of db.all(`SELECT m.* ${TO_STUDY} ORDER BY m.created_at DESC LIMIT 1000`, practising())) {
          if (seen.has(m.id)) continue;
          seen.add(m.id);
          const pair = material.exchange(m);
          if (!pair) continue;
          for (const id of pair.ids) seen.add(id);
          chats.set(`C${chats.size + 1}`, pair);
          size += pair.customer.length + pair.team.length + 40;
          if (size > LESSON.chats) break;
        }
        const done = () => db.run('UPDATE messages SET studied = 1 WHERE id IN (SELECT value FROM json_each(?))', JSON.stringify([...seen]));
        if (!chats.size) {
          done();
          break;
        }
        const known = [
          ...material.readyAnswers(true),
          ...db.all("SELECT question, answer FROM answers WHERE status != 'approved' ORDER BY created_at DESC LIMIT 300"),
        ];
        const policy = db.all("SELECT title, text FROM policies WHERE state = 'ready' ORDER BY created_at").map((p) => `${p.title}\n${p.text}`);
        const { returns, about } = settings.get('store');
        const content = [
          `<what_the_shop_knows>\n${[...policy, returns, about, ...known.map((k) => JSON.stringify(k))].filter(Boolean).join('\n')}\n</what_the_shop_knows>`,
          `<chats>\n${[...chats].map(([id, c]) => `[${id}] ${JSON.stringify({ date: new Date(c.at).toISOString().slice(0, 10), customer: c.customer, team: c.team })}`).join('\n')}\n</chats>`,
          'Find the questions and answers worth writing down in these chats.',
        ].join('\n\n');
        const { answers } = await consult('learn', { system: LEARN_RULES, content, schema: LEARNED, wait: 5 * MINUTE });
        for (const found of answers) {
          const question = oneLine(found.question, 300);
          const answer = clean(found.answer, 2000);
          if (!question || !answer || db.get('SELECT 1 FROM answers WHERE lower(question) = lower(?)', question)) continue;
          const sources = found.sources.map((id) => chats.get(id)).filter(Boolean);
          const demo = sources.length ? sources.every((c) => c.practice) : [...chats.values()].some((c) => c.practice);
          db.run("INSERT INTO answers (id, question, answer, status, demo, created_at, updated_at) VALUES (?, ?, ?, 'new', ?, ?, ?)", newId('ans'), question, answer, demo, now(), now());
          learning.found++;
        }
        done();
        changed();
      }
      learning = { ...learning, running: false };
    } catch (error) {
      if (!error.status) log.error(error);
      learning = { ...learning, running: false, problem: error.status ? error.message : 'Something went wrong. Please try again.' };
    }
    changed();
  }

  // ---- Suggestions for the team

  const writing = new Map();

  const service = {
    ready,
    plan,

    /** A person is writing in this chat, so the AI waits. If they stop without sending, it goes on a little later. */
    hold(id) {
      const current = planOf(id);
      if (current) setPlan(id, { ...current, id: newId('pln'), at: Math.max(current.at, now() + HOLD) });
    },

    /**
     * Writes a reply for the team to send. What someone typed already is used as notes for it.
     * Kept until the chat goes on, so looking at the same chat again costs nothing.
     */
    async suggest(id, { draft = '', again = false } = {}) {
      const conversation = conversations.row(id);
      const typed = clean(draft, 2000);
      const last = db.get("SELECT id, edited FROM messages WHERE conversation_id = ? AND hidden = 0 AND direction IN ('in', 'out') ORDER BY created_at DESC, seq DESC LIMIT 1", id);
      const after = last ? `${last.id}${last.edited ? ' edited' : ''}` : '';
      const saved = parseJson(conversation.suggestion);
      const same = saved?.after === after && saved.draft === typed;
      if (same && !again) return saved;
      const key = JSON.stringify([id, after, typed]);
      if (!writing.has(key)) {
        const work = async () => {
          const { products, doubt, note, introduction, ...rest } = await write('suggest', { conversation, draft: typed, before: same ? saved.reply : '' });
          const suggestion = {
            after, draft: typed, ...rest,
            // A reply that repeats what someone typed needs no other source.
            note: [note, !typed && doubt].filter(Boolean).join(' '),
            products: products.map(({ id: product, name, image }) => ({ id: product, name, image })),
          };
          db.run('UPDATE conversations SET suggestion = ? WHERE id = ?', JSON.stringify(suggestion), id);
          return suggestion;
        };
        writing.set(key, work().finally(() => writing.delete(key)));
      }
      return writing.get(key);
    },

    /** Shows the owner what the AI would answer. */
    async tryOut(question) {
      const asked = clean(question, 1000) || fail('Type a question first.');
      const { products, ...rest } = await write('try', { question: asked });
      return { ...rest, products: products.map(({ id, name }) => ({ id, name })) };
    },

    // ---- Connection

    /**
     * Saves the key once Claude accepts it. Other problems, such as an empty account, can be solved afterwards.
     * The first time, the AI starts with suggestions, because nothing goes out without a person.
     */
    async connect(input) {
      const key = oneLine(input, 300);
      if (/^sk-ant-admin/.test(key)) fail('This is an admin key, which cannot be used here. Create an ordinary API key.');
      if (!/^sk-ant-/.test(key)) fail('That does not look like a Claude key. It starts with sk-ant-.');
      const before = config().key;
      settings.save('ai', { key });
      try {
        await this.check();
      } catch (error) {
        if (error.code === 'ai_key') {
          settings.save('ai', { key: before });
          if (!before) alerts.clear('ai');
          fail(error.message, { code: 'ai_key' });
        }
        // Not a lasting problem, such as no internet for a moment, is worth telling as well.
        if (!error.detail?.lasting) alerts.raise('ai', 'warning', `Your key is saved, but it could not be tried yet. ${error.message}`);
      }
      if (!before && config().mode === 'off') settings.save('ai', { mode: 'suggest' });
      return this.overview();
    },
    async check() {
      await consult('test', { system: 'You check a connection.', content: 'Answer with the word OK.', effort: 'low', most: 2000, wait: MINUTE });
      return this.overview();
    },
    disconnect() {
      settings.save('ai', { key: '', mode: 'off' });
      alerts.clear('ai');
      changed();
      return this.overview();
    },

    // ---- Everything the page shows

    overview() {
      const month = db.get(
        `SELECT coalesce(sum(cost), 0) AS cost,
           coalesce(sum(kind = 'answer' AND outcome IN ('answer', 'small_talk')), 0) AS answered,
           coalesce(sum(kind = 'answer' AND outcome = 'hand_over'), 0) AS handedOver,
           coalesce(sum(kind = 'suggest' AND outcome != 'failed'), 0) AS suggested
         FROM ai_use WHERE created_at >= ?`,
        monthStart(),
      );
      const recent = db.all(
        `SELECT m.id, m.conversation_id, m.direction, m.text, m.created_at, v.contact_id FROM messages m JOIN conversations v ON v.id = m.conversation_id JOIN contacts c ON c.id = v.contact_id
         WHERE m.sent_by = 'ai' AND m.hidden = 0 AND (m.direction = 'note' OR json_extract(m.content, '$.basis') IS NOT NULL) AND ${conversations.visible()}
         ORDER BY m.created_at DESC, m.seq DESC LIMIT 12`,
      );
      return {
        settings: settings.visible('ai'),
        problem: db.get("SELECT text FROM alerts WHERE key = 'ai'")?.text ?? null,
        models: MODELS.map(({ id, name, about }) => ({ id, name, about })),
        policies: db.all('SELECT * FROM policies ORDER BY created_at').map(policyView),
        answers: db.all("SELECT * FROM answers WHERE status != 'dismissed' ORDER BY status = 'new' DESC, updated_at DESC LIMIT 400").map(answerView),
        month,
        unread: unread(),
        learning,
        recent: recent.map((m) => ({
          id: m.id, conversationId: m.conversation_id, at: m.created_at, text: clip(m.text, 200), handedOver: m.direction === 'note',
          customer: contacts.displayName(contacts.row(m.contact_id)),
        })),
      };
    },

    policies: {
      save: savePolicy,
      remove(id) {
        policyRow(id);
        db.run('DELETE FROM policies WHERE id = ?', id);
        changed();
      },
      async addFile(bytes, { mime, filename }) {
        const type = sniff(bytes, mime);
        const title = oneLine(filename, 200).replace(/\.\w{1,5}$/, '').replace(/[_-]+/g, ' ').trim().slice(0, 80) || 'Policy';
        const text = await readText(bytes, { mime: type, filename });
        if (text !== null) return savePolicy({ title, text: text || fail('There is no text in this file.') });
        if (!config().key) fail('The AI reads PDFs and photos, so connect it first. Or copy the text and paste it.');
        if (bytes.length > FILE) fail(`That file is too big. A PDF or photo can be up to ${FILE / 1024 / 1024} MB.`);
        const id = newId('pol');
        db.run("INSERT INTO policies (id, title, text, state, created_at, updated_at) VALUES (?, ?, '', 'reading', ?, ?)", id, title, now(), now());
        lanes.add(`ai:${id}`, () => readFile(id, type, bytes));
        changed();
        return policyView(policyRow(id));
      },
    },

    answers: {
      /** What the owner writes counts at once. A colleague's answer waits for the owner's yes. */
      save(input, user, id = null) {
        const current = id && answerRow(id);
        const question = oneLine(input.question ?? current?.question, 300) || fail('Write the question.');
        const answer = clean(input.answer ?? current?.answer, 2000) || fail('Write the answer.');
        const status = user.role === 'owner' ? 'approved' : 'new';
        const key = id ?? newId('ans');
        db.run(
          `INSERT INTO answers (id, question, answer, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET question = excluded.question, answer = excluded.answer, status = excluded.status, updated_at = excluded.updated_at`,
          key, question, answer, status, now(), now(),
        );
        changed();
        return answerView(answerRow(key));
      },
      /** Something the AI proposed is only put aside, so that it does not come back the next time it reads the chats. */
      remove(id) {
        const { status } = answerRow(id);
        db.run(status === 'new' ? "UPDATE answers SET status = 'dismissed' WHERE id = ?" : 'DELETE FROM answers WHERE id = ?', id);
        changed();
      },
    },

    learn() {
      if (learning?.running) return this.overview();
      if (!config().key) fail('Connect the AI first.');
      if (!unread()) fail('The AI has read all answers in your chats.');
      learning = { running: true, round: 0, found: 0, problem: null };
      lanes.add('ai:learn', study);
      changed();
      return this.overview();
    },

    /** After a restart: what was going on starts again. After a longer break a person should look first. */
    recover() {
      db.run("UPDATE policies SET state = 'failed', text = 'The app restarted while it was reading this file. Please add it again.' WHERE state = 'reading'");
      for (const { id } of db.all('SELECT id FROM conversations WHERE ai_plan IS NOT NULL')) {
        const current = planOf(id);
        if (current.at > now() - 10 * MINUTE) setPlan(id, current);
        else leaveToPerson(id);
      }
    },
  };
  return service;
}
