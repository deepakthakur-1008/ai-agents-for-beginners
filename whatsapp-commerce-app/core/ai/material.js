/** Collects what the AI may know when it writes a reply: the shop, its policy, this customer, this chat, and answers from all other chats. */
import { formatMoney } from '../lib/money.js';
import { DAY, WEEKDAYS, clockText, isOpenAt, nextOpening, wallClock } from '../lib/time.js';
import { clip, fill, oneLine, parseJson } from '../lib/util.js';
import { STATUS_TEXT } from '../services/orders.js';
import { STARTER_RULES } from '../starters.js';
import { previewText } from '../whatsapp/message.js';
import { toBase64 } from './files.js';

const SMALL_CATALOG = 150;
const CHAT_SIZE = 30_000;
const PHOTO = { max: 3.5 * 1024 * 1024, types: ['image/jpeg', 'image/png', 'image/webp', 'image/gif'] };
/** Answers a person gave, here or in the WhatsApp app on their phone. */
export const BY_TEAM = "m.direction = 'out' AND (m.sent_by LIKE 'usr%' OR m.sent_by = 'phone') AND m.type NOT IN ('template', 'call')";
const SPEAKERS = { bot: 'automatic reply', broadcast: 'offer to many customers', ai: 'AI assistant' };
const COMMON = new Set('the and for you your are was were with that this have has had not but can could will would there what when where which how why who does did from any all our out get got please thanks thank hello hey yes okay'.split(' '));
const WORD = '\\p{L}\\p{M}';

export function materialService({ db, now, settings, contacts, orders, payments, products, media, publicUrl, practising }) {
  const store = () => settings.get('store');
  const money = (amount, currency = store().currency) => formatMoney(amount, currency);

  const clocks = new Map();
  function when(at, clock = true) {
    const { timezone } = store();
    const key = `${timezone} ${clock}`;
    if (!clocks.has(key)) {
      const time = clock && { weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
      clocks.set(key, new Intl.DateTimeFormat('en-GB', { timeZone: timezone, day: 'numeric', month: 'short', year: 'numeric', ...time }));
    }
    return clocks.get(key).format(at);
  }

  // ---- The shop

  function openingHours() {
    const hours = settings.get('hours');
    if (!hours.enabled) return null;
    return WEEKDAYS.map((day) => {
      const times = hours.days[day];
      return `${day[0].toUpperCase()}${day.slice(1)} ${times ? `${clockText(times.open)} to ${clockText(times.close)}` : 'closed'}`;
    }).join(', ');
  }

  /** When the shop opens again, or null while it is open. */
  function closedUntil() {
    const hours = settings.get('hours');
    const { timezone } = store();
    return isOpenAt(hours, now(), timezone) ? null : nextOpening(hours, now(), timezone);
  }

  function shopFacts(practice) {
    const s = store();
    const { orders: updates } = settings.get('automations');
    const calls = settings.get('calls');
    const facts = {
      Name: s.name,
      About: [s.tagline, s.about].filter(Boolean).join('\n'),
      Address: s.address,
      Phone: s.phone,
      'E-mail': s.email,
      Website: `${publicUrl()}/shop`,
      'Opening hours': openingHours(),
      'Ways to pay': payments.methods({ practice }).map((m) => m.label).join(', '),
      'Delivery costs': s.shippingFee ? `${money(s.shippingFee)}${s.freeShippingOver === null ? '' : `, free from ${money(s.freeShippingOver)}`}` : 'free',
      Tax: s.taxPercent ? `${s.taxPercent}% is added to the prices at checkout` : 'nothing is added to the prices',
      Returns: s.returns,
      'How to order': 'on the website, or right here in the chat by tapping “Buy now” on a product',
      'Order updates': updates.enabled && 'customers get a message here when their order moves on, and can follow it on the page of their order',
      Calls: calls.enabled && calls.button && 'customers can call the shop with the phone icon at the top of this chat',
      'Taking orders': s.status === 'paused' && 'no, the shop is taking a short break',
    };
    return Object.entries(facts).filter(([, value]) => value).map(([name, value]) => `${name}: ${value}`).join('\n');
  }

  function productLine(id, p) {
    const stock = p.stock === 0 ? 'sold out' : p.stock !== null && p.stock <= 5 ? `only ${p.stock} left` : 'in stock';
    const parts = [
      p.name,
      p.compareAt ? `${money(p.price)}, was ${money(p.compareAt)}` : money(p.price),
      stock,
      p.options && `${p.options.name}: ${p.options.values.join(', ')}`,
      p.category,
      oneLine(clip(p.description, 400), 400),
      `${publicUrl()}/shop/p/${p.slug}`,
    ];
    return `[${id}] ${parts.filter(Boolean).join(' | ')}`;
  }

  // ---- What is said in chats

  /** A message as one piece of text. `photos` gives the number of each photo that goes along. */
  function said(m, photos) {
    if (m.revoked || m.hidden) return '(deleted)';
    const content = parseJson(m.content, {});
    const base = previewText({ type: m.type, ...content });
    const choices = [...(content.buttons ?? []), ...(content.sections ?? []).flatMap((s) => s.rows ?? [])].map((c) => c.title);
    const kinds = {
      image: `(photo${photos?.has(m.id) ? ` ${photos.get(m.id)}` : ''}) ${content.caption ?? ''}`,
      video: `(video) ${content.caption ?? ''}`,
      audio: '(voice message)',
      sticker: '(sticker)',
      document: `(file ${content.filename ?? ''}) ${content.caption ?? ''}`,
      location: `(location) ${[content.name, content.address].filter(Boolean).join(', ')}`,
      reply: `(tapped) ${base}`,
      call: `(call) ${base}`,
      carousel: `${base} (products: ${(content.cards ?? []).map((c) => c.text?.split('\n')[0].replaceAll('*', '')).join(', ')})`,
      order: `(cart) ${(content.items ?? []).map((i) => `${i.quantity} × ${products.bySku(i.sku)?.name ?? i.sku}`).join(', ')}`,
    };
    return hideCards(clip(`${kinds[m.type] ?? base}${choices.length ? ` (choices: ${choices.join(', ')})` : ''}`.trim(), 2000));
  }

  /** The whole chat, one line for each message. Only the start of a very long one is left out. */
  function chat(conversationId, { notes, photos }) {
    const rows = db.all(
      `SELECT * FROM messages WHERE conversation_id = ? AND hidden = 0 AND direction IN ('in', 'out'${notes ? ", 'note'" : ''}) AND coalesce(status, '') != 'failed'
       ORDER BY created_at DESC, seq DESC LIMIT 500`,
      conversationId,
    );
    const lines = [];
    let size = 0;
    for (const m of rows) {
      const { about } = parseJson(m.content, {});
      const quoted = m.reply_to && db.get('SELECT * FROM messages WHERE wamid = ?', m.reply_to);
      const line = JSON.stringify({
        at: when(m.created_at),
        from: m.direction === 'in' ? 'customer' : m.direction === 'note' ? 'note between team members' : (SPEAKERS[m.sent_by] ?? 'team'),
        ...(quoted && { answers: clip(said(quoted), 200) }),
        ...(about && { product: products.bySku(about)?.name }),
        text: said(m, photos),
      });
      size += line.length;
      if (size > CHAT_SIZE) break;
      lines.unshift(line);
    }
    return { lines, whole: lines.length === rows.length };
  }

  /** The customer's messages that nobody has answered yet, oldest first. A menu that came by itself is no answer. */
  function unanswered(conversationId) {
    const since = (answers) =>
      db.all(
        `SELECT * FROM messages WHERE conversation_id = ? AND hidden = 0 AND revoked = 0 AND direction = 'in' AND type != 'call'
           AND seq > coalesce((SELECT max(seq) FROM messages WHERE conversation_id = ? AND direction = 'out' AND hidden = 0 AND type != 'call' AND coalesce(status, '') != 'failed' AND ${answers}), 0)
         ORDER BY created_at DESC, seq DESC LIMIT 30`,
        conversationId, conversationId,
      ).reverse();
    const latest = since('1 = 1');
    return latest.length ? latest : since("coalesce(sent_by, '') NOT IN ('bot', 'broadcast')");
  }

  /** The newest photos from the customer, so that the AI can look at them. */
  async function recentPhotos(conversationId) {
    const rows = db.all(
      `SELECT id, content FROM messages WHERE conversation_id = ? AND direction = 'in' AND type = 'image' AND hidden = 0 AND revoked = 0 AND created_at > ?
       ORDER BY created_at DESC LIMIT 3`,
      conversationId, now() - 2 * DAY,
    );
    const found = [];
    for (const m of rows.reverse()) {
      const { media: id } = parseJson(m.content, {});
      const file = id && (await media.read(id).catch(() => null));
      if (file && PHOTO.types.includes(file.mime) && file.bytes.length <= PHOTO.max) found.push({ message: m.id, mime: file.mime, data: toBase64(file.bytes) });
    }
    return found;
  }

  // ---- Answers from other chats

  /** Takes out who it was about, so that nothing about one customer can end up with another. */
  function anonymous(text, contact) {
    const names = [contact.name, contact.profile_name, contact.username].flatMap((name) => String(name ?? '').split(new RegExp(`[^${WORD}]+`, 'u')));
    const address = String(contact.address ?? '').split(/[\n,]/).map((part) => part.trim()).filter((part) => part.length > 5);
    let out = text
      .replace(/https?:\/\/\S+|www\.\S+/gi, '(link)')
      .replace(/[^\s@]+@[^\s@]+\.\w+/g, '(e-mail)')
      .replace(/#\s?\d{3,}/g, '(order)')
      .replace(/\+?\d(?:[\s().-]?\d){6,}/g, '(number)')
      .replace(/\d{5,}/g, '(number)');
    for (const part of address) out = out.replaceAll(part, '(address)');
    for (const name of new Set(names)) if (name.length > 2) out = out.replace(new RegExp(`(?<![${WORD}])${name}(?![${WORD}])`, 'giu'), '(name)');
    return out;
  }

  /**
   * The question and answer that a message belongs to: what the customer wrote before the team answered,
   * and everything the team wrote then. Null when nobody from the team answered.
   */
  function exchange(m) {
    const around = db.all(
      `SELECT m.*, (${BY_TEAM}) AS team FROM messages m WHERE m.conversation_id = ? AND m.created_at BETWEEN ? AND ? AND m.hidden = 0 AND m.revoked = 0
         AND m.direction IN ('in', 'out') AND m.type != 'call' ORDER BY m.created_at, m.seq LIMIT 120`,
      m.conversation_id, m.created_at - 2 * DAY, m.created_at + 3 * DAY,
    );
    const at = around.findIndex((other) => other.id === m.id);
    let first = around.findIndex((other, index) => index >= at && other.team);
    if (at < 0 || first < 0) return null;
    while (around[first - 1]?.team) first--;
    const answers = [];
    for (let i = first; around[i]?.team && answers.length < 5; i++) answers.push(around[i]);
    const questions = [];
    for (let i = first - 1; i >= 0 && !around[i].team && questions.length < 5; i--) if (around[i].direction === 'in') questions.unshift(around[i]);
    if (!questions.length) return null;
    const contact = db.get('SELECT c.* FROM contacts c JOIN conversations v ON v.contact_id = c.id WHERE v.id = ?', m.conversation_id);
    const words = (list) => anonymous(clip(list.map((one) => said(one)).join('\n'), 1200), contact);
    return { key: answers[0].id, chat: m.conversation_id, practice: Boolean(contact.demo), at: answers[0].created_at, ids: answers.map((a) => a.id), customer: words(questions), team: words(answers) };
  }

  const wordsIn = (text) =>
    [...new Set(text.toLowerCase().match(/[\p{L}\p{N}\p{M}]{2,}/gu) ?? [])].filter((word) => (word.length > 2 || /[^\w]/.test(word)) && !COMMON.has(word)).slice(0, 24);

  /**
   * How the team answered questions like this one, in all other chats. Customers do not always use the same words,
   * so what is left of the ten places goes to the newest answers. In a small shop, that is all of them.
   */
  function earlier(text, { besides = '', practice, limit = 10 }) {
    const words = wordsIn(text);
    if (!words.length) return [];
    const others = 'm.conversation_id != ? AND m.hidden = 0 AND m.revoked = 0 AND (c.demo = 0 OR ?)';
    const chats = 'JOIN conversations v ON v.id = m.conversation_id JOIN contacts c ON c.id = v.contact_id';
    const alike = db.all(
      `SELECT m.* FROM message_words w JOIN messages m ON m.seq = w.rowid ${chats}
       WHERE message_words MATCH ? AND ${others} AND ((m.direction = 'in' AND m.type != 'call') OR ${BY_TEAM}) ORDER BY bm25(message_words) LIMIT 80`,
      words.map((word) => `"${word}"${word.length > 3 ? '*' : ''}`).join(' OR '), besides, practice,
    );
    const found = new Map();
    const collect = (rows) => {
      for (const row of rows) {
        if (found.size === limit) return;
        const pair = exchange(row);
        if (pair && !found.has(pair.key)) found.set(pair.key, pair);
      }
    };
    collect(alike);
    if (found.size < limit) collect(db.all(`SELECT m.* FROM messages m ${chats} WHERE ${others} AND ${BY_TEAM} ORDER BY m.created_at DESC LIMIT 60`, besides, practice));
    return [...found.values()];
  }

  // ---- All together

  /** Questions the shop has a ready answer to: the keyword replies it wrote itself, and answers the owner approved. */
  function readyAnswers(practice) {
    const examples = new Set(STARTER_RULES.map((rule) => rule.reply));
    const own = db
      .all('SELECT * FROM rules WHERE enabled = 1 ORDER BY created_at')
      .filter((rule) => !examples.has(rule.reply))
      .map((rule) => ({ question: rule.menu_label || parseJson(rule.keywords, []).join(', '), answer: fill(rule.reply, { name: '', store: store().name }) }));
    return [...own, ...db.all("SELECT question, answer FROM answers WHERE status = 'approved' AND (demo = 0 OR ?) ORDER BY created_at LIMIT 400", practice)];
  }

  /**
   * Gives every piece an ID, so that the AI can say what its reply rests on.
   * @returns base and catalog: the same for every customer. about and photos: this customer.
   *          known: what each ID stands for. facts: everything a link in the reply may come from.
   */
  async function gather({ conversation = null, question = '', draft = '', notes = false }) {
    const contact = conversation && contacts.row(conversation.contact_id);
    const practice = practising() || Boolean(contact?.demo);
    const { history, person, style } = settings.get('ai');
    const known = new Map([['S', { title: 'Shop details' }]]);
    const counts = {};
    const add = (letter, entry) => {
      const id = `${letter}${(counts[letter] = (counts[letter] ?? 0) + 1)}`;
      known.set(id, entry);
      return id;
    };
    const block = (name, body) => `<${name}>\n${body || 'nothing yet'}\n</${name}>`;

    const policy = db.all("SELECT * FROM policies WHERE state = 'ready' ORDER BY created_at").map((p) => `[${add('K', { title: p.title })}] ${p.title}\n${p.text}`);
    const answers = readyAnswers(practice).map(({ question: q, answer }) => `[${add('A', { title: q })}] ${JSON.stringify({ question: q, answer })}`);
    const base = [
      block('shop', `[S] ${shopFacts(practice)}`),
      block('policy', policy.join('\n\n')),
      block('approved_answers', answers.join('\n')),
      block('things_for_a_person', person),
      style && block('how_the_shop_wants_to_sound', style),
    ].filter(Boolean).join('\n\n');

    const waiting = conversation ? unanswered(conversation.id) : [];
    const asked = [question, draft, ...waiting.map((m) => said(m))].filter(Boolean).join('\n');

    // A big catalog would cost too much to send along each time, so then only products that seem to fit.
    const all = products.list({ practice });
    const small = all.length <= SMALL_CATALOG;
    const words = wordsIn(asked);
    const fits = (p) => words.filter((word) => `${p.name} ${p.category} ${p.description}`.toLowerCase().includes(word)).length;
    const shown = small ? all : all.map((p) => [fits(p), p]).filter(([n]) => n).sort((a, b) => b[0] - a[0]).slice(0, 25).map(([, p]) => p);
    const catalog = shown.map((p) => productLine(add('P', { title: p.name, product: p }), p)).join('\n');

    const theirOrders = (contact ? orders.latestFor(contact.id, 6) : []).map((o) => {
      const delivery = orders.deliveryText(o);
      return `[${add('O', { title: `Order ${orders.label(o)}` })}] ${JSON.stringify({
        order: orders.label(o),
        placed: when(o.created_at, false),
        status: STATUS_TEXT[o.status],
        items: parseJson(o.items, []).map((i) => `${i.quantity} × ${i.name}${i.option ? ` (${i.option})` : ''}`),
        total: money(o.total, o.currency),
        payment: `${payments.label(o.payment_method)}, ${{ cod: 'to be paid on delivery', pending: 'not paid yet' }[o.payment_status] ?? o.payment_status}`,
        ...(delivery && { delivery }),
        ...(o.tracking_url && { track: o.tracking_url }),
        page: orders.pageUrl(o),
      })}`;
    });

    const before = (history ? earlier(asked, { besides: conversation?.id, practice }) : []).map((e) => {
      const date = when(e.at, false);
      return `[${add('E', { title: `Earlier chat, ${date}`, chat: e.chat })}] ${JSON.stringify({ date, customer: e.customer, team: e.team })}`;
    });

    const photos = conversation ? await recentPhotos(conversation.id) : [];
    const thread = conversation && chat(conversation.id, { notes, photos: new Map(photos.map((p, index) => [p.message, index + 1])) });
    const closed = closedUntil();
    const hours = settings.get('hours');
    const today = hours.days[wallClock(now(), store().timezone).weekday];
    const about = [
      `It is ${when(now())} at the shop. The shop is ${closed ? `closed and opens at ${closed}` : `open${hours.enabled && today ? ` until ${clockText(today.close)}` : ''}`}.`,
      !small && `The shop has ${all.length} products in these groups: ${products.categories({ practice }).map((c) => c.name).join(', ')}. The ones that seem to fit:\n${block('products', catalog)}`,
      contact && block('customer', JSON.stringify({ first_name: contacts.firstName(contact, ''), labels: contacts.view(contact).labels.map((l) => l.name) })),
      contact && block('orders_of_this_customer', theirOrders.join('\n')),
      history && block('earlier_chats_with_other_customers', before.join('\n')),
      thread && `${thread.whole ? '' : 'The start of this chat is left out, because it is very long.\n'}${block('this_chat', thread.lines.join('\n'))}`,
      question && block('question', JSON.stringify(question)),
    ].filter(Boolean).join('\n\n');

    const team = conversation ? db.all(`SELECT m.text FROM messages m WHERE m.conversation_id = ? AND ${BY_TEAM}`, conversation.id).map((m) => m.text) : [];
    return {
      known,
      closed,
      base,
      catalog: small && catalog ? block('products', catalog) : null,
      about,
      photos: photos.flatMap((p, index) => [
        { type: 'text', text: `Photo ${index + 1} from the customer:` },
        { type: 'image', source: { type: 'base64', media_type: p.mime, data: p.data } },
      ]),
      facts: [base, catalog, ...theirOrders, draft, ...team].join('\n'),
    };
  }

  return { gather, exchange, unanswered, closedUntil, readyAnswers };
}

/** Whole card numbers are nobody's business, least of all another company's. */
export function hideCards(text) {
  return text.replace(/\d(?:[ -]?\d){12,18}/g, (match) => {
    const digits = [...match.replace(/\D/g, '')].reverse().map(Number);
    const sum = digits.reduce((total, digit, index) => total + (index % 2 ? (digit * 2 > 9 ? digit * 2 - 9 : digit * 2) : digit), 0);
    return sum % 10 === 0 ? '(card number)' : match;
  });
}
