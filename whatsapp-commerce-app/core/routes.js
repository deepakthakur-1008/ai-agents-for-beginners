import { COUNTRIES, formatPhone, normalizePhone } from './lib/places.js';
import { createRouter } from './lib/router.js';
import { clean, fail, isObject, listOf, newId, notFound, oneLine, textOf } from './lib/util.js';
import { sameText } from './services/payments.js';
import { clearPractice, forgetSampleTexts, loadSample, preparePractice, sampleTexts } from './sample.js';
import { STARTER_REPLIES, STARTER_RULES } from './starters.js';

const pick = (object, keys) => Object.fromEntries(keys.map((key) => [key, object[key]]));

export function createRoutes(core) {
  const {
    db, settings, contacts, conversations, messages, templates, products, carts, orders, payments,
    campaigns, bot, ai, automations, codes, calls, reports, users, connection, profile, alerts, notices, practice, practising, chatLink, callLink, api, emit,
  } = core;

  const isPractice = () => api().mode === 'demo';
  /** While the shop is practising every order is a rehearsal, and orders of practice customers always are. */
  const isRehearsal = (contactId) => practising() || Boolean(contactId && contacts.row(contactId).demo);
  const practiceOnly = () => isPractice() || fail('This only works in practice mode.', { status: 409 });
  const practiceContact = (id) => {
    practiceOnly();
    const contact = contacts.row(id);
    return contact.demo ? contact : fail('This is a real customer.', { status: 409 });
  };

  function shopInfo() {
    const store = settings.get('store');
    return {
      name: store.name,
      tagline: store.tagline,
      about: store.about,
      color: store.color,
      country: store.country,
      currency: store.currency,
      phone: formatPhone(normalizePhone(store.phone, store.country)),
      email: store.email,
      address: store.address,
      legalName: store.legalName,
      grievanceOfficer: store.grievanceOfficer,
      returns: store.returns,
      freeShippingOver: store.freeShippingOver,
      shippingFee: store.shippingFee,
      verifyPhone: store.verifyPhone && codes.available(),
      canFindOrders: codes.available(),
      categories: products.categories(),
      payments: payments.methods(),
      recordsCalls: settings.get('calls').enabled && settings.get('calls').recording.when !== 'never' && { days: settings.get('calls').recording.keepDays },
      usesAi: Boolean(settings.get('ai').key) && settings.get('ai').mode !== 'off',
      practice: practising(),
      paused: store.status === 'paused',
      chat: chatLink(),
      call: { ...callLink('website'), closedUntil: calls.closedUntil() },
    };
  }

  const publicProduct = ({ id, sku, slug, name, description, price, compareAt, stock, category, options, image, images }) => ({
    id, sku, slug, name, description, price, compareAt, category, options, image, images,
    soldOut: stock === 0,
    left: stock !== null && stock > 0 && stock <= 5 ? stock : null,
  });

  const publicOrder = async (token) => {
    const order = orders.byToken(token) ?? notFound('That order');
    await payments.refresh(order);
    const fresh = orders.byToken(token);
    return {
      ...orders.publicView(fresh),
      methodLabel: payments.label(fresh.payment_method),
      upi: payments.upi(fresh),
      canPay: payments.canPay(fresh),
      canPretend: payments.canPretend(fresh),
      tellsPaid: orders.tells(fresh).includes('paid'),
      chat: chatLink(`Hi, I have a question about order #${fresh.number}`),
    };
  };

  let wrongCodes = 0;
  /** Only someone who can see where the app was started knows the setup code. Nobody gets to guess it. */
  const checkSetupCode = (given) => {
    if (wrongCodes >= 30) fail('Too many wrong setup codes. Start the app again, and it shows a new one.', { status: 429 });
    if (core.setupCode && sameText(oneLine(given, 60).toUpperCase(), core.setupCode.toUpperCase())) return;
    wrongCodes++;
    fail('That setup code is not right. It is shown where the app was started.', { status: 403 });
  };

  const session = (user, local = false) => ({
    user,
    hasOwner: users.exists(),
    needsSetup: !settings.get('store').ready,
    needsCode: !users.exists() && Boolean(core.setupCode) && !local,
    connection: user ? connection.status() : { mode: settings.get('whatsapp').mode },
    store: pick(settings.get('store'), ['name', 'status', 'currency', 'country', 'timezone', 'color']),
    team: user ? users.names() : [],
  });

  const shop = [
    ['GET', '/shop', 'public', shopInfo],
    ['GET', '/shop/products', 'public', ({ query }) => products.list({ q: query.q, category: query.category }).map(publicProduct)],
    ['GET', '/shop/products/:slug', 'public', ({ params }) => {
      const product = products.bySlug(params.slug);
      if (!products.isForSale(product, practising())) notFound('That product');
      const { category, id } = product;
      return {
        ...publicProduct(products.view(product)),
        chat: chatLink(`Hi, I have a question about ${product.name}: ${core.publicUrl()}/shop/p/${product.slug}`),
        related: products.list({ category: category ?? '' }).filter((p) => p.id !== id && p.stock !== 0).slice(0, 4).map(publicProduct),
      };
    }],
    ['POST', '/shop/quote', 'public', ({ body }) => carts.quote({ items: body.items, coupon: body.coupon }), [240, 5]],
    ['POST', '/shop/cart', 'public', async ({ body }) => {
      // Only a shopper who gives a number and agrees gets reminders.
      const contact = body.phone && body.marketing ? orders.shopper(body) : null;
      const cart = carts.save({ code: body.code, items: body.items, coupon: body.coupon, contactId: contact?.id, source: 'web' });
      const quote = carts.view(cart);
      const text = `Hi, I would like to order (#C-${cart.code}):\n${quote.lines.map((l) => `${l.quantity} × ${l.name}${l.option ? ` (${l.option})` : ''}`).join('\n')}`;
      return { code: cart.code, chat: chatLink(text) };
    }, [60, 5]],
    ['GET', '/shop/cart/:code', 'public', ({ params }) => {
      const cart = carts.byCode(params.code);
      if (!cart || cart.status !== 'open') notFound('That cart');
      const { lines, coupon } = carts.view(cart);
      return { code: cart.code, coupon: coupon?.code ?? null, items: lines.map(({ productId, option, quantity }) => ({ productId, option, quantity })) };
    }, [60, 5]],
    ['POST', '/shop/code', 'public', ({ body }) => codes.send(body.phone), [6, 30]],
    ['POST', '/shop/code/check', 'public', ({ body }) => codes.check(body.phone, body.code), [20, 30]],
    ['POST', '/shop/orders', 'public', async ({ body }) => {
      const placed = orders.byAttempt(body.attempt);
      if (placed) return { token: placed.token, again: true };
      const { status, verifyPhone } = settings.get('store');
      if (status === 'paused') fail('We are taking a short break and cannot take orders right now. Please come back soon.', { status: 409, code: 'paused' });
      const contact = orders.shopper(body);
      if (contact.blocked) fail('We cannot take this order online. Please contact the shop.', { status: 403 });
      if (verifyPhone && codes.available() && codes.readPass(body.pass) !== contact.wa_id) fail('Please confirm your WhatsApp number first.', { code: 'verify_phone' });
      const cart = body.cartCode ? carts.byCode(body.cartCode) : null;
      const order = await orders.create({
        contactId: contact.id,
        items: body.items,
        coupon: body.coupon,
        total: body.total,
        address: { ...body.address, name: body.name, phone: body.phone, text: undefined },
        note: body.note,
        paymentMethod: body.paymentMethod,
        source: 'website',
        attempt: body.attempt,
        cartId: cart?.status === 'open' ? cart.id : undefined,
        practice: practising(),
      });
      orders.notify(order, 'placed').catch((error) => core.log.error(error));
      return { token: order.token };
    }, [20, 30]],
    ['GET', '/shop/orders/:token', 'public', ({ params }) => publicOrder(params.token), [240, 5]],
    ['POST', '/shop/orders/:token/practice-pay', 'public', async ({ params }) => {
      await payments.practicePay(orders.byToken(params.token) ?? notFound('That order'));
      return publicOrder(params.token);
    }],
    ['POST', '/shop/my-orders', 'public', ({ body }) => {
      const phone = codes.readPass(body.pass) ?? fail('Please confirm your number again.', { status: 401, code: 'verify_phone' });
      const contact = contacts.byPhone(phone);
      return { phone: formatPhone(phone), orders: contact ? orders.latestFor(contact.id, 50, { practice: practising() }).map((o) => orders.publicView(o)) : [] };
    }],
  ];

  const account = [
    ['GET', '/session', 'public', ({ user, local }) => session(user, local)],
    // On the computer the app runs on, no code is needed. Anywhere else, only someone who can see its log may claim it.
    ['POST', '/owner', 'public', async ({ body, local }) => {
      if (core.setupCode && !local) checkSetupCode(body.setupCode);
      const owner = await users.createOwner(body);
      return { ...session(owner), start: await users.startSession(owner.id) };
    }, [10, 15]],
    ['POST', '/owner/password', 'public', async ({ body }) => {
      checkSetupCode(body.setupCode);
      const owner = await users.resetOwner(body);
      return { ...session(owner), start: await users.startSession(owner.id) };
    }, [10, 15]],
    ['POST', '/login', 'public', async ({ body }) => {
      const user = await users.signIn(body);
      return { ...session(user), start: await users.startSession(user.id) };
    }, [10, 15]],
    ['POST', '/logout', 'public', async ({ token }) => {
      await users.endSession(token);
      return { signedOut: true };
    }],
    ['POST', '/me/password', 'staff', ({ user, body, token }) => users.changePassword(user.id, body, token)],
    ['GET', '/push', 'staff', async () => ({ key: await notices.key() })],
    ['POST', '/push', 'staff', ({ token, body }) => notices.join(token, body)],
    ['DELETE', '/push', 'staff', ({ token }) => notices.leave(token)],
    ['POST', '/push/test', 'staff', ({ token }) => notices.test(token), [10, 5]],
    ['POST', '/setup', 'owner', async ({ body, user }) => {
      if (settings.get('store').ready) return session(user);
      settings.applyCountry(body.country);
      settings.update('store', { name: body.name });
      templates.addStarters();
      for (const [shortcut, text] of STARTER_REPLIES) automations.quickReplies.save({ shortcut, text });
      for (const rule of STARTER_RULES) automations.addRule(rule);
      preparePractice(core);
      if (body.sample) await loadSample(core);
      settings.save('store', { ready: true });
      emit('mode.changed', {});
      return session(user);
    }],
    ['POST', '/shop/status', 'owner', async ({ body, user }) => {
      const status = ['open', 'paused'].includes(body.status) ? body.status : fail('Choose open or paused.');
      const opening = practising();
      if (status === 'open') {
        if (!products.list({ practice: false }).length) fail('Add a product of your own first. The sample products are only for practice.', { code: 'no_products' });
        if (!payments.methods({ practice: false }).length) fail('Choose how customers pay first. Test keys do not count, because no real money arrives.', { code: 'no_payments' });
      }
      settings.save('store', { status });
      if (opening) forgetSampleTexts(core);
      if (opening && body.clear) await clearPractice(core);
      emit('mode.changed', {});
      return session(user);
    }],
    ['GET', '/countries', 'public', () => COUNTRIES.map(({ code, name, currency, timezone }) => ({ code, name, currency, timezone }))],
    ['GET', '/team', 'staff', () => users.list()],
    ['POST', '/team', 'owner', ({ body }) => users.invite(body)],
    ['PATCH', '/team/:id', 'owner', ({ params, body, user }) => users.update(params.id, body, user)],
  ];

  const chat = [
    ['GET', '/conversations', 'staff', ({ query, user }) => ({ conversations: conversations.list(query, user), counts: conversations.counts(user) })],
    ['POST', '/conversations', 'staff', ({ body }) => {
      const contact = body.contactId ? contacts.row(body.contactId) : contacts.fromPhone(body.phone, { name: body.name, source: 'added by you' });
      return conversations.view(conversations.ensure(contact.id));
    }],
    ['GET', '/conversations/:id', 'staff', ({ params }) => {
      const conversation = conversations.view(conversations.row(params.id));
      return { ...conversation, contact: contacts.details(conversation.contact.id) };
    }],
    ['PATCH', '/conversations/:id', 'staff', ({ params, body }) => conversations.update(params.id, body)],
    ['DELETE', '/conversations/:id', 'staff', ({ params }) => conversations.remove(params.id)],
    ['POST', '/conversations/:id/read', 'staff', ({ params }) => conversations.markRead(params.id)],
    ['POST', '/conversations/:id/typing', 'staff', ({ params }) => {
      ai.hold(params.id);
      return conversations.showTyping(params.id);
    }],
    ['POST', '/conversations/:id/suggest', 'staff', ({ params, body }) => ai.suggest(params.id, body)],
    ['GET', '/conversations/:id/messages', 'staff', ({ params, query }) => messages.list(params.id, query)],
    ['GET', '/conversations/:id/shared', 'staff', ({ params }) => messages.shared(params.id)],
    ['POST', '/conversations/:id/messages', 'staff', ({ params, body, user }) => messages.reply(params.id, compose(body.message), { user, replyTo: body.replyTo })],
    ['POST', '/conversations/:id/template', 'staff', ({ params, body, user }) =>
      messages.reply(params.id, templates.message(templates.row(body.templateId), body.values, { headerMedia: body.headerMedia }), { user })],
    ['POST', '/conversations/:id/products', 'staff', ({ params, body, user }) =>
      messages.reply(params.id, shareProducts(body, isRehearsal(conversations.row(params.id).contact_id)), { user, replyTo: body.replyTo })],
    ['POST', '/conversations/:id/orders', 'staff', async ({ params, body, user }) => {
      const contact = contacts.row(conversations.row(params.id).contact_id);
      const order = await orders.create({ ...body, contactId: contact.id, source: 'created by you', by: user.id, practice: isRehearsal(contact.id) });
      await orders.notify(order, 'placed', { by: user.id });
      return orders.view(orders.row(order.id));
    }],
    ['POST', '/conversations/:id/notes', 'staff', ({ params, body, user }) => messages.note(params.id, body.text, user)],
    ['POST', '/messages/:id/reaction', 'staff', ({ params, body }) => messages.reactTo(params.id, body.emoji)],
    ['POST', '/messages/:id/star', 'staff', ({ params, body }) => messages.star(params.id, Boolean(body.starred))],
    ['POST', '/messages/:id/retry', 'staff', ({ params }) => messages.retry(params.id)],
    ['POST', '/messages/:id/forward', 'staff', ({ params, body, user }) => messages.forward(params.id, body.to ?? [], user)],
    ['POST', '/messages/:id/file', 'staff', async ({ params }) => {
      await messages.fetchFile(params.id);
      return messages.view(messages.row(params.id));
    }],
    ['DELETE', '/messages/:id', 'staff', ({ params }) => messages.hide(params.id)],
    ['GET', '/starred', 'staff', () => messages.starred()],
    ['GET', '/search', 'staff', ({ query, user }) => ({
      conversations: query.q ? conversations.list({ q: query.q, limit: 20 }, user) : [],
      messages: messages.search(query.q ?? ''),
    })],
    ['GET', '/quick-replies', 'staff', () => automations.quickReplies.list()],
    ['POST', '/quick-replies', 'staff', ({ body }) => automations.quickReplies.save(body)],
    ['PUT', '/quick-replies/:id', 'staff', ({ params, body }) => automations.quickReplies.save(body, params.id)],
    ['DELETE', '/quick-replies/:id', 'staff', ({ params }) => automations.quickReplies.remove(params.id)],
    ['GET', '/calls', 'staff', ({ query }) => calls.list(query)],
    ['GET', '/calls/now', 'staff', () => calls.current()],
    ['POST', '/calls/:id/answer', 'staff', ({ params, body, user }) => calls.answer(params.id, body.sdp, user)],
    ['POST', '/calls/:id/end', 'staff', ({ params }) => calls.end(params.id)],
    ['POST', '/calls/:id/done', 'staff', ({ params }) => calls.done(params.id)],
    ['POST', '/calls/:id/record', 'staff', ({ params }) => calls.record(params.id)],
    ['DELETE', '/calls/:id/recording', 'staff', ({ params }) => calls.removeRecording(params.id)],
    ['GET', '/conversations/:id/calling', 'staff', ({ params }) => calls.state(params.id)],
    ['POST', '/conversations/:id/call', 'staff', ({ params, body, user }) => calls.start(params.id, body.sdp, user)],
    ['POST', '/conversations/:id/ask-call', 'staff', ({ params, body, user }) => calls.ask(params.id, body.text, user)],
  ];

  /** Fills in what the browser leaves out, such as the ID behind each button. */
  function compose(message) {
    if (!isObject(message)) fail('Write a message first.');
    const inside = (list) => listOf(list).filter(isObject);
    for (const typed of ['text', 'caption', 'footer', 'button', 'label', 'name', 'address', 'filename']) if (typed in message) message[typed] = textOf(message[typed]);
    if (message.type === 'buttons') return { ...message, buttons: inside(message.buttons).map((b) => ({ id: textOf(b.id) || newId('btn'), title: oneLine(b.title, 60) })) };
    if (message.type === 'list') {
      const row = (r) => ({ id: textOf(r.id) || newId('row'), title: textOf(r.title), ...(r.description && { description: textOf(r.description) }) });
      return { ...message, sections: inside(message.sections).map((s) => ({ ...(s.title && { title: textOf(s.title) }), rows: inside(s.rows).map(row) })) };
    }
    if (message.type === 'contacts') {
      const { country } = settings.get('store');
      const phone = (written) => formatPhone(normalizePhone(written, country) ?? fail('That phone number does not look right. Please check it, and add the country code.'));
      return { ...message, contacts: inside(message.contacts).map((person) => ({ ...person, name: oneLine(person.name, 120), phone: phone(person.phone) })) };
    }
    if (message.type === 'template') fail('Choose the template from the list.');
    return message;
  }

  function shareProducts({ ids = [], native = false, text = '' }, rehearsal) {
    const rows = listOf(ids).slice(0, 10).map((id) => products.row(id));
    if (!rows.length) fail('Choose a product.');
    if (!rows.every((row) => products.isForSale(row, rehearsal))) fail('This customer cannot buy one of these products. It is hidden, or a sample for practising.');
    const list = rows.map((row) => products.view(row));
    if (native) {
      if (list.length === 1) return { type: 'product', sku: list[0].sku };
      return { type: 'products', header: { type: 'text', text: 'Our picks for you' }, text: 'Tap to see details and add to your cart.', sections: [{ title: 'Products', skus: list.map((p) => p.sku) }] };
    }
    const words = clean(text, 5000);
    if (words.length > 800) fail('Next to products, a message can have up to 800 characters.');
    if (words && list.length === 1) return bot.productMessage(list[0], words);
    return bot.productsMessage(list, words || 'Here are some products you may like. Tap “Buy now” to add one to your cart.');
  }

  const people = [
    ['GET', '/contacts', 'staff', ({ query }) => contacts.list(query)],
    ['POST', '/contacts', 'staff', ({ body }) => contacts.add(body)],
    ['POST', '/contacts/import', 'staff', ({ body }) => contacts.importRows(body.rows, { agreed: Boolean(body.agreed) })],
    ['GET', '/contacts/:id', 'staff', ({ params }) => ({ ...contacts.details(params.id), recentOrders: orders.list({ contactId: params.id, limit: 10 }).orders })],
    ['PATCH', '/contacts/:id', 'staff', ({ params, body }) => contacts.update(params.id, body)],
    ['POST', '/contacts/:id/block', 'staff', ({ params, body }) => contacts.setBlocked(params.id, Boolean(body.blocked))],
    ['DELETE', '/contacts/:id', 'owner', ({ params }) => contacts.remove(params.id)],
    ['GET', '/labels', 'staff', () => contacts.labels()],
    ['POST', '/labels', 'staff', ({ body }) => contacts.addLabel(body.name)],
    ['DELETE', '/labels/:id', 'staff', ({ params }) => contacts.removeLabel(params.id)],
  ];

  const selling = [
    ['GET', '/products', 'staff', ({ query }) => products.list({ ...query, all: true })],
    ['GET', '/products/:id', 'staff', ({ params }) => products.view(products.row(params.id))],
    ['POST', '/products', 'staff', ({ body }) => products.create(body, { demo: false })],
    ['PATCH', '/products/:id', 'staff', ({ params, body }) => products.update(params.id, body)],
    ['DELETE', '/products/:id', 'staff', ({ params }) => products.remove(params.id)],
    ['GET', '/orders', 'staff', ({ query }) => orders.list(query)],
    ['GET', '/orders/:id', 'staff', ({ params }) => {
      const names = Object.fromEntries(users.names().map((u) => [u.id, u.name]));
      const order = orders.row(params.id);
      return {
        ...orders.view(order),
        methodLabel: payments.label(order.payment_method),
        history: orders.history(params.id).map((e) => ({ ...e, by: names[e.by] ?? null })),
        conversationId: conversations.ensure(order.contact_id).id,
        ownWhatsApp: orders.ownWhatsApp(order),
        tells: orders.tells(order),
      };
    }],
    ['POST', '/orders/quote', 'staff', ({ body }) => carts.quote({ items: body.items, coupon: body.coupon, practice: isRehearsal(body.contactId) })],
    ['PATCH', '/orders/:id', 'staff', ({ params, body }) => orders.setNote(params.id, body.note)],
    ['POST', '/orders/:id/status', 'staff', ({ params, body, user }) => orders.setStatus(params.id, body.status, { ...body, by: user.id })],
    ['POST', '/orders/:id/paid', 'staff', ({ params, body, user }) => orders.markPaid(params.id, { tell: body.tell !== false, by: user.id })],
    ['POST', '/orders/:id/refunded', 'staff', ({ params, user }) => orders.markRefunded(params.id, user.id)],
    ['POST', '/orders/:id/remind', 'staff', async ({ params, user }) => {
      const order = orders.row(params.id);
      if (order.payment_status !== 'pending' || order.status === 'cancelled') fail('This order is not waiting for payment.');
      return (await orders.notify(order, 'placed', { by: user.id })) ?? fail('This customer cannot be messaged, or order updates are switched off.');
    }],
    ['GET', '/carts', 'staff', () => automations.leftCarts()],
    ['POST', '/carts/:id/remind', 'staff', async ({ params, body }) => {
      const cart = carts.row(params.id) ?? notFound('That cart');
      // The owner sent this one from their own WhatsApp.
      if (body.byHand) return void carts.markReminded(cart.id);
      return (await automations.remindCart({ cartId: cart.id, force: true })) ?? fail('This customer cannot be reminded. WhatsApp only allows an offer to people who agreed to get them.');
    }],
    ['GET', '/coupons', 'staff', () => carts.coupons.list()],
    ['POST', '/coupons', 'staff', ({ body }) => carts.coupons.create(body)],
    ['PATCH', '/coupons/:code', 'staff', ({ params, body }) => carts.coupons.setActive(params.code, Boolean(body.active))],
    ['DELETE', '/coupons/:code', 'staff', ({ params }) => carts.coupons.remove(params.code)],
  ];

  const marketing = [
    ['GET', '/campaigns', 'staff', () => campaigns.list()],
    ['POST', '/campaigns/preview', 'staff', ({ body }) => campaigns.preview(body)],
    ['POST', '/campaigns', 'staff', ({ body, user }) => campaigns.create(body, user)],
    ['GET', '/campaigns/:id', 'staff', ({ params }) => ({ ...campaigns.view(campaigns.row(params.id)), recipients: campaigns.recipients(params.id) })],
    ['POST', '/campaigns/:id/stop', 'staff', ({ params }) => campaigns.stop(params.id)],
    ['GET', '/templates', 'staff', () => templates.list()],
    ['POST', '/templates', 'staff', ({ body }) => templates.create(body)],
    ['POST', '/templates/sync', 'staff', () => templates.sync()],
    ['POST', '/templates/submit', 'owner', () => templates.submitDrafts()],
    ['POST', '/templates/:id/submit', 'staff', ({ params }) => templates.submit(params.id)],
    ['POST', '/templates/preview', 'staff', ({ body }) => templates.message(templates.row(body.templateId), body.values, { headerMedia: body.headerMedia })],
    ['DELETE', '/templates/:id', 'staff', ({ params }) => templates.remove(params.id)],
    ['GET', '/rules', 'staff', () => automations.rules()],
    ['POST', '/rules', 'staff', ({ body }) => automations.addRule(body)],
    ['PATCH', '/rules/:id', 'staff', ({ params, body }) => automations.updateRule(params.id, body)],
    ['DELETE', '/rules/:id', 'staff', ({ params }) => automations.removeRule(params.id)],
    ['POST', '/automations/try', 'staff', ({ body }) => tryAutomation(body.kind)],
    ['GET', '/ai', 'staff', () => ai.overview()],
    ['POST', '/ai/connect', 'owner', ({ body }) => ai.connect(body.key), [20, 15]],
    ['POST', '/ai/check', 'owner', () => ai.check()],
    ['DELETE', '/ai/connect', 'owner', () => ai.disconnect()],
    ['POST', '/ai/policies', 'owner', ({ body }) => ai.policies.save(body)],
    ['PUT', '/ai/policies/:id', 'owner', ({ params, body }) => ai.policies.save(body, params.id)],
    ['DELETE', '/ai/policies/:id', 'owner', ({ params }) => ai.policies.remove(params.id)],
    ['POST', '/ai/answers', 'staff', ({ body, user }) => ai.answers.save(body, user)],
    ['PUT', '/ai/answers/:id', 'owner', ({ params, body, user }) => ai.answers.save(body, user, params.id)],
    ['DELETE', '/ai/answers/:id', 'owner', ({ params }) => ai.answers.remove(params.id)],
    ['POST', '/ai/learn', 'owner', () => ai.learn()],
    ['POST', '/ai/try', 'staff', ({ body }) => ai.tryOut(body.question)],
  ];

  /** Shows an automatic message on the practice phone right away. */
  async function tryAutomation(kind) {
    practiceOnly();
    const contact = preparePractice(core);
    if (kind === 'menu') practice.act(contact, { type: 'text', text: 'Hi' });
    else if (kind === 'cart') {
      const product = products.list({ practice: true }).find((p) => p.stock !== 0) ?? fail('Add a product first.');
      const cart = carts.openFor(contact.id) ?? carts.save({ items: [{ productId: product.id, option: product.options?.values[0], quantity: 1 }], contactId: contact.id, source: 'web' });
      await automations.remindCart({ cartId: cart.id, force: true });
    } else if (kind === 'review') {
      const order = orders.latestFor(contact.id, 20).find((o) => o.status === 'delivered' && !o.rating) ?? fail('Place an order as the practice customer and mark it delivered first.');
      await automations.askReview({ orderId: order.id, force: true });
    } else fail('That cannot be tried.');
    return { contactId: contact.id };
  }

  const SECTIONS = ['store', 'payments', 'hours', 'calls', 'automations', 'ai', 'inbox', 'costs'];
  async function changeSettings(section, input) {
    if (!SECTIONS.includes(section)) notFound('That setting');
    if (section === 'calls') return calls.update(input);
    const { timezone } = settings.get('store');
    const saved = settings.update(section, input);
    if (section === 'hours' || settings.get('store').timezone !== timezone) await calls.follow();
    return saved;
  }
  const admin = [
    ['GET', '/home', 'staff', ({ user }) => ({ ...reports.home(user), alerts: alerts.list(), checklist: checklist(user), startedToday: campaigns.startedToday() })],
    ['DELETE', '/alerts/:id', 'staff', ({ params }) => alerts.dismiss(params.id)],
    ['GET', '/reports', 'staff', ({ query }) => reports.overview(query)],
    ['GET', '/settings', 'staff', () => ({ ...Object.fromEntries([...SECTIONS, 'whatsapp'].map((s) => [s, settings.visible(s)])), publicUrl: core.publicUrl(), chatLink: chatLink(), callLink: callLink().whatsapp, testKeys: payments.testKeys(), sampleTexts: sampleTexts(settings.get('store')).length > 0 })],
    ['PATCH', '/settings/:section', 'owner', ({ params, body }) => changeSettings(params.section, body)],
    ['POST', '/connection', 'owner', async ({ body }) => {
      const saved = connection.save(body);
      // A linked catalogue is of no use while WhatsApp hides it from customers.
      if (body.catalogId) await api().setShop({ cart: true, visible: true });
      return saved;
    }],
    ['POST', '/connection/check', 'owner', async () => ({ steps: await connection.check() })],
    ['POST', '/connection/live', 'owner', async () => {
      const opening = practising();
      const result = await connection.goLive();
      if (opening && !practising()) forgetSampleTexts(core);
      return result;
    }],
    ['POST', '/connection/practice', 'owner', () => connection.backToPractice()],
    ['GET', '/profile', 'staff', () => profile.get()],
    ['PUT', '/profile', 'owner', ({ body }) => (body.photo ? profile.savePhoto(body.photo) : profile.save(body))],
    ['POST', '/profile/greeting', 'owner', () => profile.greet()],
    ['POST', '/practice/clear', 'owner', () => clearPractice(core)],
    ['POST', '/practice/sample', 'owner', () => loadSample(core)],
  ];

  function checklist(user) {
    const real = (sql) => Boolean(db.get(sql));
    const store = settings.get('store');
    return [
      { id: 'try', done: real("SELECT 1 FROM contacts c JOIN conversations v ON v.contact_id = c.id WHERE c.source = 'practice' AND v.last_inbound_at IS NOT NULL") },
      { id: 'product', done: real('SELECT 1 FROM products WHERE demo = 0 LIMIT 1') },
      { id: 'store', done: ['address', 'about', 'returns'].some((key) => store[key] && !sampleTexts(store).includes(key)) },
      { id: 'payments', done: real("SELECT 1 FROM settings WHERE key = 'payments'") },
      { id: 'open', done: !practising() },
      { id: 'phone', done: Boolean(db.get('SELECT 1 FROM devices d JOIN sessions s ON s.token_hash = d.session WHERE s.user_id = ?', user.id)) },
      { id: 'live', done: !isPractice() },
    ];
  }

  // The practice phone. Only for signed-in staff, because it can act as any practice customer.
  const phone = [
    ['GET', '/practice/customers', 'staff', () => {
      practiceOnly();
      preparePractice(core);
      return db
        .all(
          `SELECT c.*, v.last_message_at AS last FROM contacts c LEFT JOIN conversations v ON v.contact_id = c.id
           WHERE c.demo = 1 ORDER BY c.source = 'practice' DESC, last DESC LIMIT 60`,
        )
        .map((c) => ({ id: c.id, name: contacts.displayName(c), phone: formatPhone(c.wa_id), you: c.source === 'practice' }));
    }],
    ['GET', '/practice/thread/:id', 'staff', async ({ params }) => {
      const contact = practiceContact(params.id);
      const conversation = conversations.ensure(contact.id);
      const list = messages.list(conversation.id, { limit: 100 }).messages;
      return {
        contact: { id: contact.id, name: contacts.displayName(contact), blockedByShop: Boolean(contact.blocked) },
        shop: {
          name: settings.get('store').name, color: settings.get('store').color, profile: await profile.get(),
          calls: { ...pick(settings.get('calls'), ['enabled', 'button']), closedUntil: calls.closedUntil() },
        },
        conversationId: conversation.id,
        // Notes and team activity never reach a customer. A message that failed was never delivered.
        messages: list.filter((m) => ['in', 'out'].includes(m.direction) && m.status !== 'failed' && m.status !== 'sending'),
      };
    }],
    ['POST', '/practice/act/:id', 'staff', ({ params, body }) => {
      const contact = practiceContact(params.id);
      const quoted = body.replyTo ? messages.row(body.replyTo).wamid : null;
      const target = body.target ? messages.row(body.target).wamid : null;
      practice.act(contact, { ...body, replyTo: quoted, target });
    }],
    ['POST', '/practice/read/:id', 'staff', ({ params }) => practice.read(practiceContact(params.id))],
    ['POST', '/practice/call/:id', 'staff', ({ params, body }) => {
      const contact = practiceContact(params.id);
      if (body.action === 'pick-up') return practice.pickUp(contact, body.callId, body.session);
      if (body.action === 'hang-up') return practice.hangUp(contact, body.callId);
      if (!settings.get('calls').enabled || contact.blocked) fail('This shop does not take calls.');
      return { callId: practice.ring(contact, { session: body.session, source: body.source }) };
    }],
  ];

  return createRouter([...shop, ...account, ...chat, ...people, ...selling, ...marketing, ...admin, ...phone], core);
}
