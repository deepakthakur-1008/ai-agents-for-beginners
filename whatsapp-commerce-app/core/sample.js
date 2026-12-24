/** A made-up shop to explore in practice mode. Phone numbers are from a range reserved for fiction. */
import { toMinor } from './lib/money.js';
import { DAY, HOUR, MINUTE } from './lib/time.js';
import { newId, newToken, parseJson } from './lib/util.js';

const PRACTICE_PHONE = '447700900123';

// Roughly what one US dollar buys, only used to give sample products believable prices.
const PER_DOLLAR = {
  AED: 3.7, ARS: 1000, AUD: 1.5, BDT: 120, BHD: 0.38, BRL: 5.5, CAD: 1.4, CHF: 0.9, CLP: 900, COP: 4000, EGP: 50, EUR: 0.9, GBP: 0.8,
  GHS: 14, HKD: 8, IDR: 15000, ILS: 3.6, KES: 130, KWD: 0.31, LKR: 300, MXN: 18, MYR: 4.5, NGN: 1500, NPR: 135, NZD: 1.6, OMR: 0.38,
  PEN: 3.7, PHP: 58, PKR: 280, PLN: 4, QAR: 3.6, SAR: 3.75, SGD: 1.3, THB: 35, TRY: 35, TZS: 2500, UGX: 3700, VND: 25000, ZAR: 18,
};

const PRODUCTS = [
  { image: 'vase', name: 'Blue stoneware vase', category: 'Vases and planters', inr: 1299, usd: 24, was: 1.25, stock: 14, description: 'Wheel-thrown stoneware with a deep blue glaze. Holds water, so it works for fresh or dried flowers. 24 cm tall.' },
  { image: 'planter', name: 'Terracotta planter', category: 'Vases and planters', inr: 699, usd: 14, stock: 40, options: { name: 'Size', values: ['Small', 'Medium', 'Large'] }, description: 'Hand-pressed terracotta with a drainage hole and matching saucer. Good for herbs and succulents.' },
  { image: 'lamp', name: 'Brass table lamp', category: 'Lighting', inr: 3499, usd: 64, stock: 6, description: 'Brushed brass base with a warm cotton shade. Takes one E27 bulb, included. 42 cm tall.' },
  { image: 'pendant', name: 'Woven pendant light', category: 'Lighting', inr: 2799, usd: 52, stock: 9, description: 'Cane shade woven by hand, with 1.5 m of cloth cable. Makes a soft pattern on the walls.' },
  { image: 'cushion', name: 'Linen cushion cover', category: 'Textiles', inr: 599, usd: 12, stock: 60, options: { name: 'Colour', values: ['Rust', 'Olive', 'Indigo'] }, description: 'Washed linen with a hidden zip. Fits a 45 × 45 cm cushion. Machine wash cold.' },
  { image: 'runner', name: 'Block-print table runner', category: 'Textiles', inr: 899, usd: 18, stock: 22, description: 'Printed by hand with carved wooden blocks on thick cotton. 35 × 180 cm.' },
  { image: 'throw', name: 'Cotton throw', category: 'Textiles', inr: 1899, usd: 34, was: 1.2, stock: 11, description: 'Soft waffle-weave cotton with a hand-knotted fringe. 130 × 170 cm.' },
  { image: 'mugs', name: 'Ceramic mug pair', category: 'Kitchen', inr: 999, usd: 20, stock: 3, description: 'Two speckled mugs, 300 ml each. Safe in the microwave and dishwasher.' },
  { image: 'board', name: 'Olive wood board', category: 'Kitchen', inr: 1199, usd: 22, stock: 17, description: 'Cut from one piece of olive wood, so every board is different. 38 cm long.' },
  { image: 'jar', name: 'Glass storage jar', category: 'Kitchen', inr: 449, usd: 9, stock: 0, description: 'Thick glass with an airtight acacia lid. Holds 1 litre.' },
  { image: 'mirror', name: 'Round wall mirror', category: 'Decor', inr: 4299, usd: 79, stock: 5, description: 'Slim ash frame, 60 cm wide. Comes with a wall hook and screws.' },
  { image: 'candle', name: 'Marigold soy candle', category: 'Decor', inr: 549, usd: 11, stock: 35, description: 'Soy wax with marigold and cedar. Burns for about 40 hours in a glass you can reuse.' },
];

const PEOPLE = [
  { key: 'asha', name: 'Asha Verma', phone: '447700900101', offers: true, labels: ['Regular'] },
  { key: 'daniel', name: 'Daniel Brooks', phone: '447700900102', offers: true, labels: [] },
  { key: 'fatima', name: 'Fatima Khan', phone: '447700900103', offers: true, labels: ['Regular', 'Wholesale'] },
  { key: 'mei', name: 'Mei Lin', phone: '447700900104', offers: false, labels: [] },
  { key: 'carlos', name: 'Carlos Mendes', phone: '447700900105', offers: true, labels: ['Gift buyer'] },
  { key: 'neha', name: 'Neha Joshi', phone: '447700900106', offers: true, labels: ['Regular'] },
  { key: 'tom', name: 'Tom Becker', phone: '447700900107', offers: false, stopped: true, labels: [] },
  { key: 'sara', name: 'Sara Haddad', phone: '447700900108', offers: true, labels: ['Gift buyer'] },
  { key: 'arjun', name: 'Arjun Patel', phone: '447700900109', offers: true, labels: [] },
  { key: 'olivia', name: 'Olivia Hart', phone: '447700900110', offers: true, labels: ['Wholesale'] },
  { key: 'priya', name: 'Priya', username: 'priya.makes', offers: false, labels: [] },
];

const TEXTS = {
  tagline: 'Handmade things for a warmer home',
  about: 'We work with small workshops to bring you pottery, lamps and textiles that are made to last.',
  returns: 'Send anything back within 7 days if it is not right for you.',
};
/** Which words about the shop are still the made-up ones. */
export const sampleTexts = (store) => Object.keys(TEXTS).filter((key) => store[key] === TEXTS[key]);
/** Real customers must never read them, least of all the promise about returns. */
export const forgetSampleTexts = ({ settings }) => settings.save('store', Object.fromEntries(sampleTexts(settings.get('store')).map((key) => [key, ''])));

const ADDRESSES = ['12 Lake View Road, Flat 4', '7 Garden Street', '88 Hill Road, 2nd floor', '3 Station Lane', '41 Park Avenue', '19 Market Square'];

/** The customer you play on the practice phone. */
export function preparePractice(core) {
  const { db, contacts, conversations, now } = core;
  const existing = db.get("SELECT * FROM contacts WHERE source = 'practice'");
  if (existing) return existing;
  const contact = contacts.resolve({ waId: PRACTICE_PHONE, bsuid: 'IN.PRACTICE000001', username: null, profileName: 'Alex Practice' }, 'practice');
  db.run(
    "UPDATE contacts SET source = 'practice', demo = 1, updates_opt_in = 1, marketing_opt_in = 1, opt_in_source = 'practice', opt_in_at = ? WHERE id = ?",
    now(), contact.id,
  );
  conversations.ensure(contact.id);
  return contacts.row(contact.id);
}

export async function loadSample(core) {
  const { db, assets, media, products, contacts, conversations, messages, calls, settings, carts, templates, now, emit } = core;
  if (db.get('SELECT 1 FROM products WHERE demo = 1')) return;
  const { currency } = settings.get('store');
  const priceOf = (item) => {
    if (currency === 'INR') return toMinor(item.inr, currency);
    const amount = item.usd * (PER_DOLLAR[currency] ?? 1);
    const step = 10 ** Math.max(0, Math.floor(Math.log10(amount)) - 1);
    return toMinor(Math.round(amount / step) * step, currency);
  };

  const byImage = {};
  for (const [index, item] of PRODUCTS.entries()) {
    const photo = await media.save(await assets(`${item.image}.jpg`), { mime: 'image/jpeg', filename: `${item.image}.jpg`, isPublic: true });
    const price = priceOf(item);
    byImage[item.image] = products.create(
      {
        name: item.name,
        description: item.description,
        category: item.category,
        price,
        compareAt: item.was ? Math.round((price * item.was) / 100) * 100 : null,
        stock: item.stock,
        options: item.options,
        images: [photo],
      },
      { demo: true, sort: index },
    );
  }

  const labels = {};
  for (const name of ['Regular', 'Wholesale', 'Gift buyer']) labels[name] = contacts.addLabel(name).id;

  const people = {};
  const teamMember = db.get('SELECT id FROM users ORDER BY created_at LIMIT 1')?.id ?? null;
  for (const [index, person] of PEOPLE.entries()) {
    const contact = contacts.resolve(
      { waId: person.phone ?? null, bsuid: `GB.PRACTICE${String(index + 100).padStart(6, '0')}`, username: person.username ?? null, profileName: person.name },
      'sample',
    );
    const joined = now() - (40 - index) * DAY;
    db.run(
      'UPDATE contacts SET demo = 1, updates_opt_in = 1, marketing_opt_in = ?, opt_in_source = ?, opt_in_at = ?, opted_out_at = ?, created_at = ? WHERE id = ?',
      person.offers, person.offers ? 'website checkout' : null, person.offers ? joined : null, person.stopped ? now() - 6 * DAY : null, joined, contact.id,
    );
    contacts.update(contact.id, { labels: person.labels.map((name) => labels[name]) });
    people[person.key] = contacts.row(contact.id);
  }

  // ---- Orders over the last month
  let number = db.get('SELECT max(number) AS n FROM orders').n ?? 1000;
  function addOrder(person, lines, { daysAgo, status, method = 'cod', rating = null, source = 'website' }) {
    const at = now() - daysAgo * DAY - (1 + ((number * 5) % 8)) * (daysAgo ? HOUR : 9 * MINUTE);
    const items = lines.map(([image, quantity = 1, option = null]) => {
      const p = byImage[image];
      return { productId: p.id, sku: p.sku, slug: p.slug, name: p.name, option, image: p.image, price: p.price, quantity, total: p.price * quantity };
    });
    const subtotal = items.reduce((sum, i) => sum + i.total, 0);
    const id = newId('ord');
    const paid = status !== 'new' && status !== 'cancelled' && (method !== 'cod' || status === 'delivered');
    const address = { name: people[person].profile_name, line: ADDRESSES[number % ADDRESSES.length], city: 'Sample City', postal: '100001' };
    number += 1;
    db.run(
      `INSERT INTO orders (id, number, token, contact_id, status, payment_method, payment_status, items, subtotal, total, currency, address, courier, tracking_number,
         source, rating, demo, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      id, number, newToken(24), people[person].id, status, method, paid ? 'paid' : method === 'cod' ? 'cod' : 'pending', JSON.stringify(items), subtotal, subtotal, currency,
      JSON.stringify({ ...address, text: `${address.name}\n${address.line}\n${address.city} ${address.postal}` }),
      ['shipped', 'delivered'].includes(status) ? 'City Express' : null, ['shipped', 'delivered'].includes(status) ? `CE${48210 + number}` : null, source, rating, at, at,
    );
    const steps = { new: ['new'], confirmed: ['new', 'confirmed'], packed: ['new', 'confirmed', 'packed'], shipped: ['new', 'confirmed', 'packed', 'shipped'], delivered: ['new', 'confirmed', 'packed', 'shipped', 'delivered'], cancelled: ['new', 'cancelled'] }[status];
    steps.forEach((kind, index) => db.run('INSERT INTO order_events (order_id, kind, created_at) VALUES (?, ?, ?)', id, kind, at + index * 5 * HOUR * (daysAgo ? 1 : 0.05)));
    db.run('UPDATE contacts SET address = coalesce(address, ?) WHERE id = ?', `${address.name}\n${address.line}\n${address.city} ${address.postal}`, people[person].id);
    return { id, number, label: `#${number}` };
  }
  const done = 'delivered';
  addOrder('fatima', [['vase', 4], ['candle', 6]], { daysAgo: 29, status: done, rating: 5 });
  addOrder('asha', [['lamp']], { daysAgo: 27, status: done, rating: 5 });
  addOrder('carlos', [['candle', 2], ['mugs']], { daysAgo: 25, status: done, method: 'practice' });
  addOrder('olivia', [['cushion', 8, 'Olive']], { daysAgo: 24, status: done, source: 'chat', rating: 4 });
  addOrder('daniel', [['board']], { daysAgo: 22, status: done });
  addOrder('neha', [['runner'], ['candle']], { daysAgo: 20, status: done, method: 'practice', rating: 5 });
  addOrder('sara', [['mirror']], { daysAgo: 18, status: done, rating: 3 });
  addOrder('arjun', [['planter', 3, 'Medium']], { daysAgo: 17, status: 'cancelled' });
  addOrder('asha', [['throw'], ['cushion', 2, 'Rust']], { daysAgo: 15, status: done, source: 'chat', rating: 5 });
  addOrder('fatima', [['pendant', 2]], { daysAgo: 13, status: done, method: 'practice' });
  addOrder('mei', [['mugs'], ['jar', 2]], { daysAgo: 11, status: done, source: 'website and chat' });
  addOrder('carlos', [['vase'], ['candle', 2]], { daysAgo: 10, status: done, method: 'practice', rating: 5 });
  addOrder('neha', [['lamp'], ['runner']], { daysAgo: 8, status: done, source: 'chat' });
  addOrder('olivia', [['planter', 10, 'Large']], { daysAgo: 6, status: done, method: 'practice' });
  addOrder('daniel', [['mirror']], { daysAgo: 5, status: 'shipped' });
  addOrder('sara', [['candle', 3], ['board']], { daysAgo: 4, status: 'shipped', method: 'practice', source: 'website and chat' });
  const ashaOrder = addOrder('asha', [['vase'], ['candle']], { daysAgo: 2, status: 'shipped', source: 'chat' });
  addOrder('arjun', [['cushion', 2, 'Indigo'], ['throw']], { daysAgo: 1, status: 'packed', method: 'practice' });
  addOrder('fatima', [['pendant'], ['lamp']], { daysAgo: 1, status: 'confirmed' });
  const neha = addOrder('neha', [['mirror']], { daysAgo: 0, status: 'confirmed', method: 'practice' });
  const carlos = addOrder('carlos', [['throw'], ['mugs']], { daysAgo: 0, status: 'new', method: 'practice' });

  // ---- Chats
  function chat(person, lines, extra = {}) {
    const conversation = conversations.ensure(people[person].id);
    let asked = null;
    for (const [who, ago, content] of lines) {
      const message = typeof content === 'string' ? { type: 'text', text: content } : content;
      const at = now() - ago;
      const direction = who === 'in' ? 'in' : who === 'note' ? 'note' : 'out';
      const id = messages.seed({
        conversation, direction, at, by: who === 'me' || who === 'note' ? teamMember : who === 'bot' ? 'bot' : null,
        message: who === 'note' ? { type: 'note', text: content } : message, status: direction === 'out' ? 'read' : null,
      });
      if (who === 'in') asked ??= at;
      if (who !== 'me' || !asked) continue;
      db.run('UPDATE messages SET waited = ? WHERE id = ?', at - asked, id);
      asked = null;
    }
    const { unread = 0, pinned = false, needsHuman = false } = extra;
    db.run('UPDATE conversations SET unread = ?, pinned = ?, needs_human = ?, last_agent_at = ? WHERE id = ?', unread, pinned, needsHuman, lines.some(([w]) => w === 'me') ? now() - DAY : null, conversation.id);
    return conversation;
  }
  const url = core.publicUrl();
  chat('tom', [
    ['in', 6 * DAY + 2 * MINUTE, 'STOP'],
    ['bot', 6 * DAY, 'Done. We will not send you any more offers. You will still get updates about your orders. Send START if you change your mind.'],
  ]);
  chat('olivia', [
    ['in', 2 * DAY + 3 * HOUR, 'Do you do trade prices? I have a small cafe.'],
    ['me', 2 * DAY + 2 * HOUR, 'Yes, 10 or more of one item gets 15% off. Tell me what you have in mind and I will put a list together.'],
    ['in', 2 * DAY + 90 * MINUTE, 'Great. I will need about 20 planters, will confirm this week.'],
    ['note', 2 * DAY + 80 * MINUTE, 'Cafe owner. Wants 20 large planters. Offer 15% off.'],
  ]);
  chat('sara', [
    ['in', 26 * HOUR, 'Hello, the mirror arrived but the hook was missing.'],
    ['me', 25 * HOUR, 'So sorry about that, Sara. I am posting a new hook to you today, no charge.'],
    ['in', 24 * HOUR + 30 * MINUTE, 'Thank you so much! That was quick.'],
  ]);
  chat('daniel', [
    ['bot', 5 * HOUR, { type: 'cta', text: 'Hi Daniel, your order is on its way.\n\nCity Express, number CE49225', label: 'View order', url: `${url}/shop` }],
    ['in', 4 * HOUR, 'Perfect, thanks'],
  ]);
  chat('neha', [
    ['in', 3 * HOUR, `Is the mirror frame real wood? Order ${neha.label}`],
    ['me', 170 * MINUTE, 'Yes, solid ash with a clear oil finish.'],
    ['in', 160 * MINUTE, 'Lovely. Could you gift wrap it?'],
    ['me', 155 * MINUTE, 'Of course. I will add a small card too. What should it say?'],
    ['in', 40 * MINUTE, 'Happy new home, love Neha'],
  ], { unread: 1 });
  chat('priya', [
    ['in', 75 * MINUTE, 'Hi! I make candles and would love to stock yours next to mine. Who do I talk to?'],
  ], { unread: 1, needsHuman: true });
  chat('carlos', [
    ['in', 52 * MINUTE, 'Hi'],
    ['bot', 52 * MINUTE - 2000, { type: 'buttons', text: `Hi Carlos, welcome to ${settings.get('store').name}. What can we do for you?`, buttons: [{ id: 'menu:products', title: 'Browse products' }, { id: 'menu:orders', title: 'Track my order' }, { id: 'menu:person', title: 'Talk to a person' }] }],
    ['in', 50 * MINUTE, { type: 'reply', id: 'menu:orders', title: 'Track my order' }],
    ['bot', 50 * MINUTE - 2000, { type: 'cta', text: `*${carlos.label}* is waiting for payment.`, label: 'Pay now', url: `${url}/shop` }],
  ]);
  chat('asha', [
    ['in', 30 * MINUTE, `Hello, has ${ashaOrder.label} left yet? I need it by Saturday for a party.`],
    ['me', 24 * MINUTE, 'Hi Asha, it left yesterday with City Express. It should reach you on Friday.'],
    ['in', 9 * MINUTE, 'Wonderful, thank you'],
    ['in', 8 * MINUTE, 'Do you have more of the marigold candles? I would like four as gifts.'],
  ], { unread: 2, pinned: true });

  // ---- Calls
  const phoneCalls = [
    ['neha', 'in', 3 * DAY + 2 * HOUR, 154, null],
    ['fatima', 'out', 2 * DAY + 5 * HOUR, 312, null],
    ['asha', 'in', DAY + 4 * HOUR, 95, 'website'],
    ['olivia', 'out', DAY + 3 * HOUR, 0, null],
    ['sara', 'in', 5 * HOUR, 0, 'button'],
  ];
  for (const [person, direction, ago, seconds, source] of phoneCalls) {
    calls.seed({ conversation: conversations.ensure(people[person].id), direction, at: now() - ago, seconds, source, by: teamMember });
  }

  // ---- Marketing
  if (!carts.coupons.list().some((c) => c.code === 'WELCOME10')) carts.coupons.create({ code: 'WELCOME10', kind: 'percent', value: 10 }, { demo: true });
  const offer = db.get("SELECT * FROM templates WHERE starter = 'offer'");
  if (offer) {
    const id = newId('cmp');
    const at = now() - 9 * DAY;
    const variables = { 'body.name': '{name}', 'body.store': '{store}', 'body.offer': '10% off everything this week', 'body.code': 'WELCOME10' };
    db.run(
      "INSERT INTO campaigns (id, name, template_id, variables, audience, status, started_at, finished_at, created_by, created_at) VALUES (?, 'Festive week, 10% off', ?, ?, ?, 'done', ?, ?, ?, ?)",
      id, offer.id, JSON.stringify(variables), JSON.stringify({ type: 'everyone' }), at, at + 20_000, teamMember, at,
    );
    PEOPLE.filter((p) => p.offers).forEach((person, index) => {
      const conversation = conversations.ensure(people[person.key].id);
      const first = person.name.split(' ')[0];
      const before = db.get('SELECT last_message_id, last_message_at FROM conversations WHERE id = ?', conversation.id);
      const messageId = messages.seed({
        conversation, direction: 'out', at, by: 'broadcast', status: index % 4 === 3 ? 'delivered' : 'read',
        message: templates.message(offer, { ...variables, 'body.name': first, 'body.store': settings.get('store').name }),
      });
      db.run("UPDATE messages SET campaign_id = ?, category = 'marketing', billable = 1 WHERE id = ?", id, messageId);
      if (before.last_message_id) db.run('UPDATE conversations SET last_message_id = ?, last_message_at = ? WHERE id = ?', before.last_message_id, before.last_message_at, conversation.id);
      db.run("INSERT INTO campaign_recipients (campaign_id, contact_id, status, message_id) VALUES (?, ?, 'sent', ?)", id, people[person.key].id, messageId);
    });
  }

  // A cart someone left behind, already reminded and then ordered.
  const left = carts.save({ items: [{ productId: byImage.lamp.id, quantity: 1 }], contactId: people.neha.id, source: 'web' });
  const later = db.get('SELECT id, created_at FROM orders WHERE contact_id = ? ORDER BY created_at LIMIT 1 OFFSET 1', people.neha.id);
  db.run("UPDATE carts SET status = 'ordered', order_id = ?, reminded_at = ? WHERE id = ?", later.id, later.created_at - HOUR, left.id);
  // And one that is still waiting for a reminder.
  const waiting = carts.save({ items: [{ productId: byImage.throw.id, quantity: 1 }, { productId: byImage.candle.id, quantity: 2 }], contactId: people.sara.id, source: 'web' });
  db.run('UPDATE carts SET created_at = ?, updated_at = ? WHERE id = ?', now() - 3 * HOUR, now() - 3 * HOUR, waiting.id);
  for (const cart of [left, waiting]) core.jobs.cancel(`cart:${cart.id}`);

  settings.save('store', Object.fromEntries(Object.entries(TEXTS).filter(([key]) => !settings.get('store')[key])));
  emit('products.changed', {});
  emit('conversation.changed', {});
  emit('mode.changed', {});
}

/** Removes practice customers with their chats and orders, and sample products and codes. Real ones stay. */
export async function clearPractice(core) {
  const { db, media, conversations, emit } = core;
  const photos = db.all('SELECT images FROM products WHERE demo = 1').flatMap((p) => parseJson(p.images, []));
  const files = conversations.filesIn('c.demo = 1');
  db.tx(() => {
    for (const table of ['orders', 'contacts', 'products', 'coupons', 'answers']) db.run(`DELETE FROM ${table} WHERE demo = 1`);
    db.run('DELETE FROM campaigns WHERE NOT EXISTS (SELECT 1 FROM campaign_recipients r WHERE r.campaign_id = campaigns.id)');
  });
  for (const id of new Set(photos)) await media.remove(id);
  await media.removeUnused(files);
  emit('mode.changed', {});
}
