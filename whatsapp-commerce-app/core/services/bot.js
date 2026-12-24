/** Automatic replies. At most one answer to each customer message, because every message costs money. */
import { isOpenAt, nextOpening, HOUR, MINUTE } from '../lib/time.js';
import { clip, fill, oneLine, parseJson } from '../lib/util.js';
import { STATUS_TEXT } from './orders.js';

const STOP_WORDS = /^(stop|stop all|stop offers|stop promotions|unsubscribe|opt out|optout|no more offers)$/i;
const START_WORDS = /^(start|start offers|subscribe|opt in|optin|unstop)$/i;
const MENU_WORDS = /^\/?(hi+|hello+|hey+|hlo|menu|help|options|start again|good (morning|afternoon|evening)|namaste|namaskar|hola|salam|assalamu? alaikum|ol[aá]|bonjour)( there| all| everyone| team| sir| madam| ma'?am| dear| ji)*[\s!.,]*$/i;
const PERSON_WORDS = /\b(human|agent|real person|talk to (a |some)?(person|one|someone)|customer (care|service|support)|call me)\b/i;
// "My order arrived broken" is not a question about where it is.
const TRACK_WORDS = new RegExp(
  [
    '\\btrack (my|the|this|an?|our)\\b', '^track(ing)?[\\s?.!]*$', '\\btracking( number| id| link| details| info)?[\\s?.!]*$',
    "\\bwhere('?s| is| are)? (my|the|our) (order|parcel|package|delivery)\\b", '\\b(order|parcel|delivery) status\\b',
    '\\bstatus of (my|the|our) (order|parcel|delivery)\\b', '\\bwhen will (my|the|our) (order|parcel|package|delivery)\\b', '^my orders?[\\s?.!]*$',
  ].join('|'),
  'i',
);
const THANKS_WORDS = /^(ok(ay)?|perfect|great|super|wonderful|lovely|good|cool|nice|got it|no problem|alright)?[\s,.!]*(many )?(thanks?( you)?|thank u|thx|dhanyavaad|gracias|merci|obrigad[oa])( so much| very much| a lot)?[\s,.!\p{Extended_Pictographic}\u{fe0f}]*$/iu;
const SHOP_WORDS = /^(shop|buy|products?|catalog(ue)?|browse|price list|prices|show me products)[\s?.!]*$/i;
const CANCEL_WORDS = /^(no,? )?(cancel( (it|this|that|my order|the order|order))?|never ?mind|forget it|no,? thanks?( you)?|not now|(maybe )?later|i('ve| have)? changed my mind)[\s.!]*$/i;
// What people type when they are asked how to pay, instead of tapping a button.
const pays = (words) => new RegExp(`^(i('ll| will| want to| would like to|'d like to)? )?(pay )?(by |with |in |via |using )?(${words})( please| pls| thanks| thank you)?[\\s.!]*$`, 'i');
const PAY_WORDS = {
  cod: pays('cod|cash|cash on delivery|on delivery|when it (arrives|comes)'),
  upi: pays('upi|gpay|google pay|phone ?pe|paytm|bhim'),
  razorpay: pays('online|card|credit card|debit card|net ?banking|wallet'),
  stripe: pays('online|card|credit card|debit card|apple pay|google pay'),
  practice: pays('online|card|practice payment'),
};
const FLOW_LIFE = 3 * HOUR;

export const MENU = { products: 'Browse products', orders: 'Track my order', person: 'Talk to a person' };

/** What decide() gives back when only a person can answer. */
const PERSON = Symbol('person');

export function botService({ db, now, api, settings, contacts, conversations, messages, products, carts, orders, payments, ai, publicUrl, log }) {
  const store = () => settings.get('store');
  // Whoever writes on the practice phone may buy the sample products. Real customers may not.
  const practice = () => api().mode === 'demo';
  const listed = (query) => products.list({ ...query, practice: practice() });
  const categories = () => products.categories({ practice: practice() });
  const buttons = (text, list, extra = {}) => ({
    type: 'buttons',
    text: clip(text, 1024),
    buttons: list.slice(0, 3).map(([id, title]) => ({ id, title: clip(title, 20) })),
    ...extra,
  });
  const words = (contact) => ({ name: contacts.firstName(contact, ''), store: store().name });

  // ---- Menu

  function menuMessage(contact, note = '') {
    const { text } = settings.get('automations').menu;
    const body = [fill(text, words(contact)), note].filter(Boolean).join('\n\n');
    const choices = [];
    if (listed({ limit: 1 }).length) choices.push(['menu:products', MENU.products]);
    choices.push(['menu:orders', MENU.orders]);
    const extras = db
      .all('SELECT id, menu_label FROM rules WHERE enabled = 1 AND menu_label IS NOT NULL ORDER BY created_at LIMIT 7')
      .map((rule) => [`rule:${rule.id}`, rule.menu_label]);
    choices.push(...extras, ['menu:person', MENU.person]);
    if (choices.length <= 3) return buttons(body, choices);
    return {
      type: 'list',
      text: clip(body, 1024),
      button: 'See choices',
      sections: [{ rows: choices.slice(0, 10).map(([id, title]) => ({ id, title: clip(title, 24) })) }],
    };
  }

  /** From here on a person answers, and the bot stays out of the way. */
  function leaveToPerson(conversation, time = 12 * HOUR) {
    db.run('UPDATE conversations SET needs_human = 1, bot_paused_until = ?, flow = NULL, ai_plan = NULL WHERE id = ?', now() + time, conversation.id);
    conversations.changed(conversation.id);
  }

  function askPerson(conversation, time) {
    leaveToPerson(conversation, time);
    const { timezone } = store();
    const hours = settings.get('hours');
    return {
      type: 'text',
      text: isOpenAt(hours, now(), timezone)
        ? 'Someone from our team will reply here soon.'
        : `We are closed right now. Someone from our team will reply when we open at ${nextOpening(hours, now(), timezone)}.`,
    };
  }

  // ---- Shopping

  const canUseLinks = () => practice() || publicUrl().startsWith('https://');
  const price = (p) => (p.compareAt ? `${carts.money(p.price)} (was ${carts.money(p.compareAt)})` : carts.money(p.price));

  /** One product: its photo with buttons. When something is said about it first, that takes the place of the description. */
  function productMessage(p, lead = '') {
    const text = [lead && `${lead}\n`, `*${p.name}*`, price(p), !lead && clip(p.description, 500)].filter(Boolean).join('\n');
    const choices = p.stock === 0 ? [['menu:products', 'See other products']] : [[`buy:${p.sku}`, 'Buy now'], ['menu:products', 'See more']];
    return buttons(p.stock === 0 ? `${text}\n\nSold out right now.` : text, [...choices, [`ask:${p.sku}`, 'Ask a question']], p.image && { header: { type: 'image', media: p.image } });
  }

  /** Several products: a row of cards to swipe through, or a plain list when photos cannot be used. */
  function productsMessage(list, text) {
    const shown = list.slice(0, 10);
    if (shown.length === 1) return productMessage(shown[0]);
    if (canUseLinks() && shown.every((p) => p.image)) {
      return {
        type: 'carousel',
        text,
        cards: shown.map((p) => ({
          media: p.image,
          text: `*${clip(p.name, 90)}*\n${price(p)}`,
          buttons: [{ id: `buy:${p.sku}`, title: 'Buy now' }],
        })),
      };
    }
    return {
      type: 'list',
      text,
      button: 'See products',
      sections: [{ rows: shown.map((p) => ({ id: `buy:${p.sku}`, title: clip(p.name, 24), description: clip(price(p), 72) })) }],
    };
  }

  function browse(category = null) {
    const inStock = (list) => list.filter((p) => p.stock !== 0);
    const link = `${publicUrl()}/shop`;
    const groups = categories();
    if (!category && groups.length > 1) {
      return {
        type: 'list',
        text: 'What are you looking for?',
        button: 'See categories',
        sections: [
          {
            rows: [
              ...groups.slice(0, 9).map((c) => ({ id: `cat:${c.name}`, title: clip(c.name, 24), description: `${c.count} ${c.count === 1 ? 'product' : 'products'}` })),
              { id: 'cat:*', title: 'Everything' },
            ],
          },
        ],
      };
    }
    const all = inStock(listed({ category: category && category !== '*' ? category : '' }));
    if (!all.length) return buttons('There is nothing here right now. Please check again soon.', [['menu:person', MENU.person]]);
    const more = all.length > 10 ? ` Showing 10 of ${all.length}. See them all at ${link}` : '';
    return productsMessage(all, `${category && category !== '*' ? category : 'Our products'}. Tap “Buy now” to add one to your cart.${more}`);
  }

  const askOption = (product) => ({
    type: 'list',
    text: `Which ${product.options.name.toLowerCase()} would you like for ${product.name}?`,
    button: clip(`Choose ${product.options.name}`, 20),
    sections: [{ rows: product.options.values.map((value) => ({ id: `opt:${product.sku}|${value}`, title: value })) }],
  });

  /** The cart, with buttons to go on. What can no longer be bought is named once and taken out, so that the rest can still be ordered. */
  function cartMessage(cart, lead) {
    const quote = carts.view(cart);
    // Carts from the catalog inside WhatsApp do not say which size or colour.
    if (quote.choose) return askOption(products.view(products.bySku(quote.choose)));
    const notes = [...quote.problems, quote.couponProblem && `Code ${cart.coupon}: ${quote.couponProblem}`].filter(Boolean).join('\n');
    if (quote.problems.length) carts.save({ code: cart.code, items: quote.lines, coupon: cart.coupon, source: cart.source });
    if (!quote.lines.length) return buttons([notes, 'Your cart is empty.'].filter(Boolean).join('\n'), [['menu:products', MENU.products], ['menu:person', MENU.person]]);
    return buttons([lead, carts.summary(quote), notes].filter(Boolean).join('\n\n'), [['cart:checkout', 'Checkout'], ['cart:more', 'Keep shopping'], ['cart:clear', 'Empty cart']]);
  }

  /** A customer typed a discount code. */
  function useCode(contact, { code, label, minimum, problem }) {
    if (problem) return { type: 'text', text: problem };
    const open = carts.openFor(contact.id);
    const cart = carts.save({ code: open?.code, items: parseJson(open?.items, []), coupon: code, contactId: contact.id, source: open?.source ?? 'chat' });
    const lead = `${code} gives you ${label.toLowerCase()}${minimum ? ` when you spend ${minimum} or more` : ''}.`;
    return parseJson(cart.items, []).length ? cartMessage(cart, `${lead} Your cart:`) : buttons(`${lead} It comes off when you order.`, [['menu:products', MENU.products]]);
  }

  function addToCart(contact, sku, option) {
    const found = products.bySku(sku);
    if (!products.isForSale(found, practice())) return buttons('Sorry, that is no longer for sale.', [['menu:products', MENU.products]]);
    const product = products.view(found);
    if (product.stock === 0) return buttons(`Sorry, ${product.name} is sold out.`, [['menu:products', 'See other products']]);
    if (product.options && !product.options.values.includes(option)) return askOption(product);
    const open = carts.openFor(contact.id);
    const items = open ? parseJson(open.items, []) : [];
    const mine = items.filter((i) => i.sku === sku || i.productId === product.id);
    const undecided = product.options && mine.find((i) => !product.options.values.includes(i.option));
    const same = mine.find((i) => (i.option ?? null) === (option ?? null));
    if (undecided) undecided.option = option;
    else if (same) same.quantity += 1;
    else items.push({ sku, option: option ?? null, quantity: 1 });
    const cart = carts.save({ code: open?.code, items, coupon: open?.coupon, contactId: contact.id, source: open?.source ?? 'chat' });
    return cartMessage(cart, `Added ${product.name}${option ? ` (${option})` : ''}. Your cart:`);
  }

  // ---- Checkout inside the chat: address, then payment, then done

  function askAddress(contact) {
    const place = store().country;
    const text = 'Where should we deliver?';
    if (place === 'IN' && contact.wa_id?.startsWith('91')) {
      return { type: 'address_request', country: 'IN', text: `${text} Tap below to fill in your address.`, values: { name: words(contact).name, phone_number: contact.wa_id } };
    }
    return { type: 'text', text: `${text} Please send your name and full address in one message, including the postcode.` };
  }

  const PAUSED = 'We are taking a short break and cannot take orders right now. Please come back soon.';

  function checkout(contact, conversation, cart) {
    if (store().status === 'paused') return buttons(PAUSED, [['menu:orders', MENU.orders], ['menu:person', MENU.person]]);
    if (!cart) return browse();
    const quote = carts.view(cart);
    if (!quote.lines.length || quote.problems.length) return cartMessage(cart, 'Something in your cart has changed. This is what is left:');
    conversations.setFlow(conversation.id, { step: 'address', cartId: cart.id });
    if (contact.address) {
      return buttons(`Deliver to this address?\n\n${clip(contact.address, 600)}`, [['address:same', 'Yes, send it here'], ['address:new', 'Use another']]);
    }
    return askAddress(contact);
  }

  function askPayment(conversation, flow, address) {
    const quote = carts.view(carts.row(flow.cartId));
    const methods = payments.methods({ practice: practice() });
    conversations.setFlow(conversation.id, { ...flow, step: 'payment', address, total: quote.total });
    const text = `${carts.summary(quote)}\n\nDeliver to:\n${clip(address.text, 300)}\n\nChoose how to pay, and we will place your order. To change the address, type the new one.`;
    if (methods.length <= 3) return buttons(text, methods.map((m) => [`pay:${m.id}`, m.label]));
    return {
      type: 'list',
      text: clip(text, 1024),
      button: 'Choose payment',
      sections: [{ rows: methods.map((m) => ({ id: `pay:${m.id}`, title: clip(m.label, 24), description: clip(m.hint, 72) })) }],
    };
  }

  async function placeOrder(contact, conversation, flow, method) {
    const cart = carts.row(flow.cartId);
    conversations.setFlow(conversation.id, null);
    if (!cart || cart.status !== 'open') return buttons('That cart was already used.', [['menu:orders', MENU.orders], ['menu:products', MENU.products]]);
    if (store().status === 'paused') return { type: 'text', text: PAUSED };
    let order;
    try {
      order = await orders.create({
        contactId: contact.id,
        items: parseJson(cart.items, []),
        // A code that stopped working is left out. The total tells whether the customer has seen that.
        coupon: carts.view(cart).coupon?.code,
        total: flow.total,
        address: flow.address,
        paymentMethod: method,
        source: cart.source === 'web' ? 'website and chat' : 'chat',
        cartId: cart.id,
      });
    } catch (error) {
      if (!error.code) throw error;
      return cartMessage(cart, error.code === 'cart_changed' ? 'Something changed just now. Please check your cart:' : error.message);
    }
    const sent = await orders.notify(order, 'placed');
    return sent ? null : { type: 'cta', text: `Thank you. Your order ${orders.label(order)} is placed.`, label: 'View order', url: orders.pageUrl(order) };
  }

  function continueCheckout(contact, conversation, message, id) {
    const flow = conversations.flow(conversation.id);
    if (!flow || flow.at < now() - FLOW_LIFE) return undefined;
    const typed = message.type === 'text' ? message.content.text.trim() : '';
    if (MENU_WORDS.test(typed) || PERSON_WORDS.test(typed)) {
      conversations.setFlow(conversation.id, null);
      return undefined;
    }
    // A question in the middle of checkout is not an address. And once a person has joined the chat, the customer writes to them.
    if (typed.includes('?') || (typed && conversation.bot_paused_until > now())) return undefined;
    if (CANCEL_WORDS.test(typed)) {
      conversations.setFlow(conversation.id, null);
      return buttons('No problem, nothing has been ordered. Your cart is still here if you change your mind.', [['cart:checkout', 'Checkout'], ['cart:more', 'Keep shopping'], ['cart:clear', 'Empty cart']]);
    }
    if (typed && flow.step === 'payment') {
      const named = Object.keys(PAY_WORDS).filter((way) => PAY_WORDS[way].test(typed));
      const meant = payments.methods({ practice: practice() }).filter((m) => named.includes(m.id) || m.label.toLowerCase() === typed.toLowerCase());
      if (meant.length === 1) return placeOrder(contact, conversation, flow, meant[0].id);
      // More than one way fits, or one that this shop does not have.
      if (meant.length || named.length) return askPayment(conversation, flow, flow.address);
      // A new address. "I will pay you later" is none.
      if (typed.length >= 12 && /[\d,\n]/.test(typed)) return askPayment(conversation, flow, { text: typed });
    }
    if (flow.step === 'address') {
      if (id === 'address:same') return askPayment(conversation, flow, { text: contact.address });
      if (id === 'address:new') return askAddress(contact);
      if (message.type === 'address_reply') {
        const v = message.content.values;
        return askPayment(conversation, flow, {
          text: message.content.text,
          name: v.name,
          phone: v.phone_number,
          line: [v.house_number, v.building_name, v.address, v.landmark_area].filter(Boolean).join(', '),
          city: v.city,
          region: v.state,
          postal: v.in_pin_code,
        });
      }
      if (message.type === 'location') {
        const { latitude, longitude, name, address } = message.content;
        const text = [name, address].filter(Boolean).join(', ') || `Map location ${latitude}, ${longitude}`;
        return askPayment(conversation, flow, { text, location: { latitude, longitude } });
      }
      if (typed && typed.length < 12) {
        return { type: 'text', text: 'That looks too short for an address. Please send the house, street, city and postcode in one message.' };
      }
      if (typed) return askPayment(conversation, flow, { text: typed });
    }
    if (flow.step === 'payment' && id?.startsWith('pay:')) return placeOrder(contact, conversation, flow, id.slice(4));
    return undefined;
  }

  function trackOrders(contact) {
    const list = orders.latestFor(contact.id, 3);
    if (!list.length) return buttons('We could not find an order for this number yet.', [['menu:products', MENU.products], ['menu:person', MENU.person]]);
    const lines = list.map((o) => {
      const courier = o.status === 'shipped' ? orders.deliveryText(o) : '';
      return `*${orders.label(o)}* is ${STATUS_TEXT[o.status]}${courier ? ` with ${courier}` : ''}.`;
    });
    return { type: 'cta', text: lines.join('\n'), label: list[0].status === 'new' ? 'Pay now' : 'View latest order', url: orders.pageUrl(list[0]) };
  }

  function rate(contact, conversation, orderId, stars) {
    const order = orders.latestFor(contact.id, 20).find((o) => (orderId ? o.id === orderId : o.status === 'delivered' && !o.rating));
    if (!order) return undefined;
    orders.rate(order.id, stars);
    if (stars >= 4) return { type: 'text', text: 'Thank you, we are so glad you liked it.' };
    db.run('UPDATE conversations SET needs_human = 1 WHERE id = ?', conversation.id);
    conversations.changed(conversation.id);
    return { type: 'text', text: stars === 3 ? 'Thank you. What could we do better?' : 'We are sorry to hear that. Please tell us what went wrong, and someone will help you.' };
  }

  // ---- Taps on buttons and menus we sent

  function tapped(contact, conversation, id) {
    const [kind, ...rest] = id.split(':');
    const value = rest.join(':');
    switch (kind) {
      case 'menu':
        if (value === 'products') return browse();
        if (value === 'orders') return trackOrders(contact);
        if (value === 'person') return askPerson(conversation);
        return menuMessage(contact);
      case 'cat':
        return browse(value);
      case 'buy':
        return addToCart(contact, value);
      case 'ask': {
        const product = products.bySku(value);
        return product && ai.ready() ? { type: 'text', text: `What would you like to know about ${product.name}?` } : askPerson(conversation);
      }
      case 'opt': {
        const at = value.lastIndexOf('|');
        return addToCart(contact, value.slice(0, at), value.slice(at + 1));
      }
      case 'cart': {
        const cart = carts.openFor(contact.id);
        if (value === 'checkout') return checkout(contact, conversation, cart);
        if (value === 'more') return browse();
        if (value === 'clear') {
          if (cart) carts.close(cart.id, 'emptied');
          return buttons('Your cart is empty now.', [['menu:products', MENU.products], ['menu:person', MENU.person]]);
        }
        return undefined;
      }
      case 'rate': {
        const [orderId, stars] = value.split(':');
        return rate(contact, conversation, orderId, Number(stars));
      }
      case 'rule': {
        const rule = db.get('SELECT * FROM rules WHERE id = ? AND enabled = 1', value);
        return rule && ruleReply(contact, conversation, rule);
      }
      default:
        return undefined;
    }
  }

  /** Buttons on templates send back their label, not an ID. */
  function tappedTemplate(contact, conversation, title) {
    const stars = { Great: 5, Okay: 3, 'Not good': 1 }[title];
    if (stars) return rate(contact, conversation, null, stars);
    if (title === 'Continue') {
      db.run('UPDATE conversations SET needs_human = 1 WHERE id = ?', conversation.id);
      conversations.changed(conversation.id);
      return null;
    }
    return undefined;
  }

  // ---- Keyword replies

  const plain = (text) => ` ${text.toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim()} `;

  function ruleReply(contact, conversation, rule) {
    db.run('UPDATE rules SET used = used + 1 WHERE id = ?', rule.id);
    if (rule.person) leaveToPerson(conversation);
    return { type: 'text', text: clip(fill(rule.reply, words(contact)), 4096) };
  }

  /**
   * The AI knows these answers too, and understands more than single words. So when it is on, only a message
   * that is nothing but a keyword gets the ready text.
   */
  function matchRule(contact, conversation, text) {
    const spoken = plain(text);
    const fits = ai.ready() ? (word) => spoken === word : (word) => spoken.includes(word);
    for (const rule of db.all('SELECT * FROM rules WHERE enabled = 1 ORDER BY created_at')) {
      if (parseJson(rule.keywords, []).some((word) => plain(word).trim() && fits(plain(word)))) return ruleReply(contact, conversation, rule);
    }
    return undefined;
  }

  function away(conversation) {
    const automation = settings.get('automations').away;
    const hours = settings.get('hours');
    const { timezone } = store();
    if (!automation.enabled || isOpenAt(hours, now(), timezone)) return undefined;
    if (conversation.away_sent_at > now() - 6 * HOUR) return undefined;
    db.run('UPDATE conversations SET away_sent_at = ? WHERE id = ?', now(), conversation.id);
    return fill(automation.text, { opens: nextOpening(hours, now(), timezone), store: store().name });
  }

  /** Said when nothing fits: the menu to someone new, and at night that the shop is closed. */
  function otherwise({ contact, conversation, first }) {
    if (conversation.bot_paused_until > now()) return undefined;
    const closed = away(conversation);
    if (first && settings.get('automations').menu.enabled) return menuMessage(contact, closed);
    return closed ? { type: 'text', text: closed } : undefined;
  }

  /**
   * Chooses the answer. Returns a message, null when there is nothing to say, PERSON when only a person can
   * answer, or undefined when nothing fits.
   */
  async function decide({ contact, conversation, message, first }) {
    const { content } = message;
    // "You may call me" is an answer to a person, not to the bot. A no needs no reply at all.
    if (message.type === 'call_permission') return content.allowed ? PERSON : null;
    const id = message.type === 'reply' ? content.id : null;
    const text = message.type === 'text' ? content.text.trim() : message.type === 'reply' ? content.title.trim() : '';

    if (STOP_WORDS.test(text)) {
      contacts.setMarketing(contact.id, false);
      return { type: 'text', text: 'Done. We will not send you any more offers. You will still get updates about your orders. Send START if you change your mind.' };
    }
    if (START_WORDS.test(text)) {
      contacts.setMarketing(contact.id, true, 'asked on WhatsApp');
      return { type: 'text', text: 'Thank you. We will send you our offers now and then. Send STOP at any time to end them.' };
    }

    // Suggested questions and slash commands in WhatsApp arrive as plain text.
    const command = text.toLowerCase().replace(/^\//, '');
    const choice = Object.keys(MENU).find((key) => key === command.replace('shop', 'products') || MENU[key].toLowerCase() === command);

    const typedCode = message.type === 'text' && conversation.bot_paused_until <= now() && text.match(/^(?:(?:use|code|coupon)[\s:]+)*([a-z0-9]{2,20})[.!]?$/i)?.[1];
    const discount = typedCode && carts.coupons.find(typedCode, practice());
    if (discount) return useCode(contact, discount);

    const step = choice ? undefined : await continueCheckout(contact, conversation, message, id);
    if (step !== undefined) return step;

    if (choice && message.type === 'text') return tapped(contact, conversation, `menu:${choice}`);
    if (id) {
      const answer = tapped(contact, conversation, id) ?? tappedTemplate(contact, conversation, text);
      if (answer !== undefined) return answer;
    }

    if (message.type === 'order') {
      const cart = carts.save({ items: content.items, contactId: contact.id, source: 'catalog' });
      return cartMessage(cart, 'Thank you. Here is your cart:');
    }

    const code = text.match(/#C-([A-Z2-9]{6})\b/i)?.[1];
    const shared = code && carts.byCode(code);
    if (shared?.status === 'open' && (!shared.contact_id || shared.contact_id === contact.id)) {
      const cart = carts.save({ code: shared.code, items: parseJson(shared.items, []), coupon: shared.coupon, contactId: contact.id, source: 'web' });
      return cartMessage(cart, 'Thank you. Here is your cart from our website:');
    }

    const slug = text.match(/\/shop\/p\/([\p{L}\p{N}-]+)/u)?.[1];
    const asked = slug ? products.bySlug(slug) : content.about ? products.bySku(content.about) : null;
    if (products.isForSale(asked, practice()) && conversation.bot_paused_until <= now()) return productMessage(products.view(asked));

    // "OK, thanks" needs no answer. If the customer was waiting for one, they still are.
    if (!first && message.type === 'text' && THANKS_WORDS.test(text)) return null;
    // From here on the replies are general, so they stay out of the way once a person has joined the chat.
    if (conversation.bot_paused_until > now()) return undefined;
    if (settings.get('automations').menu.enabled && MENU_WORDS.test(text)) return menuMessage(contact, away(conversation));
    if (text && message.type === 'text') {
      const answer = matchRule(contact, conversation, text);
      if (answer) return answer;
      if (PERSON_WORDS.test(text)) return askPerson(conversation);
      if (TRACK_WORDS.test(text)) return trackOrders(contact);
      if (SHOP_WORDS.test(text)) return browse();
      if (/^\S.{2,40}$/.test(text) && text.split(/\s+/).length <= 4) {
        const found = listed({ q: text.replace(/[?!.]+$/, '') }).filter((p) => p.name.toLowerCase().includes(text.toLowerCase().replace(/[?!.]+$/, '')));
        if (found.length) return productsMessage(found, 'Here is what we found.');
      }
    }
    return undefined;
  }

  return {
    menuMessage,
    productMessage,
    productsMessage,
    browse,
    askPerson,
    otherwise,

    async handle({ contact, message, first }) {
      if (contact.blocked) return;
      const conversation = conversations.row(message.conversationId);
      const chat = { contact: contacts.row(contact.id), conversation, message, first };
      // Two robots talking to each other would never stop.
      const recent = db.get("SELECT count(*) AS n FROM messages WHERE conversation_id = ? AND sent_by IN ('bot', 'ai') AND created_at > ?", conversation.id, now() - 5 * MINUTE).n;
      let answer = PERSON;
      try {
        if (recent <= 25) answer = await decide(chat);
      } catch (error) {
        log.error(error);
      }
      if (answer === undefined || answer === PERSON) {
        if (answer !== PERSON && ai.plan(chat)) return;
        // A menu or a note that the shop is closed does not answer the question, so the chat keeps waiting for a person.
        db.run('UPDATE conversations SET needs_human = 1 WHERE id = ?', conversation.id);
        conversations.changed(conversation.id);
        answer = answer === PERSON ? null : otherwise(chat);
      }
      if (answer) await messages.send(contact.id, answer, { by: 'bot' });
    },

    rules: {
      list: () => db.all('SELECT * FROM rules ORDER BY created_at').map((r) => ({ id: r.id, keywords: parseJson(r.keywords, []), reply: r.reply, menuLabel: r.menu_label ?? '', person: Boolean(r.person), enabled: Boolean(r.enabled), used: r.used })),
    },
    cleanKeywords: (input) => [...new Set((Array.isArray(input) ? input : String(input ?? '').split(',')).map((k) => oneLine(k, 60).toLowerCase()).filter(Boolean))].slice(0, 30),
  };
}
