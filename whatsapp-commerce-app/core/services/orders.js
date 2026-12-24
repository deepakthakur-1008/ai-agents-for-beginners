import { formatMoney } from '../lib/money.js';
import { formatPhone, normalizePhone } from '../lib/places.js';
import { HOUR } from '../lib/time.js';
import { clean, clip, fail, isHttpUrl, isKey, newId, newToken, notFound, oneLine, pageOf, parseJson } from '../lib/util.js';

const STATUSES = ['new', 'confirmed', 'packed', 'shipped', 'delivered', 'cancelled'];

/** How a customer is told where their order is: "Your order is ..." */
export const STATUS_TEXT = {
  new: 'waiting for payment',
  confirmed: 'confirmed, we are packing it',
  packed: 'packed and ready to send',
  shipped: 'on its way',
  delivered: 'delivered',
  cancelled: 'cancelled',
};

const UPDATE_TEXT = {
  placed: ({ order, name, total, method }) =>
    method === 'cod'
      ? `Thank you, ${name}. Your order ${order} is confirmed. Please pay ${total} when it arrives.`
      : `Thank you, ${name}. We saved your order ${order}. Please pay ${total} so we can start packing it.`,
  paid: ({ order, name, total }) => `Hi ${name}, we received your payment of ${total} for order ${order}. Thank you. We will pack it next.`,
  packed: ({ order, name }) => `Hi ${name}, your order ${order} is packed and will be sent soon.`,
  shipped: ({ order, name, delivery }) => `Hi ${name}, your order ${order} is on its way.${delivery ? `\n\n${delivery}` : ''}`,
  delivered: ({ order, name }) => `Hi ${name}, your order ${order} has been delivered. If anything is not right, reply here and we will help.`,
  cancelled: ({ order, name }) => `Hi ${name}, your order ${order} has been cancelled. Reply here if you have any questions.`,
};

const UNPAID_LIFE = 48 * HOUR;

const UPDATE_TEMPLATE = {
  paid: 'payment_received',
  packed: 'order_packed',
  shipped: 'order_shipped',
  delivered: 'order_delivered',
  cancelled: 'order_cancelled',
};

export function orderService({ db, now, emit, settings, api, practising, contacts, conversations, carts, templates, messages, jobs, payments, alerts, notices, publicUrl, log: logger }) {
  const row = (id) => db.get('SELECT * FROM orders WHERE id = ?', id) ?? notFound('That order');
  const label = (order) => `#${order.number}`;
  const pageUrl = (order) => `${publicUrl()}/shop/order/${order.token}`;
  const money = (order, amount = order.total) => formatMoney(amount, order.currency);

  function log(orderId, kind, detail = null, by = null) {
    db.run('INSERT INTO order_events (order_id, kind, detail, by, created_at) VALUES (?, ?, ?, ?, ?)', orderId, kind, detail, by, now());
  }

  function view(order) {
    const contact = contacts.row(order.contact_id);
    return {
      id: order.id,
      number: order.number,
      label: label(order),
      status: order.status,
      paymentMethod: order.payment_method,
      paymentStatus: order.payment_status,
      paymentRef: order.payment_ref,
      items: parseJson(order.items, []),
      subtotal: order.subtotal,
      discount: order.discount,
      coupon: order.coupon,
      shipping: order.shipping,
      tax: order.tax,
      total: order.total,
      currency: order.currency,
      address: parseJson(order.address, {}),
      note: order.note ?? '',
      courier: order.courier ?? '',
      trackingNumber: order.tracking_number ?? '',
      trackingUrl: order.tracking_url ?? '',
      source: order.source,
      rating: order.rating,
      practice: Boolean(order.demo),
      createdAt: order.created_at,
      updatedAt: order.updated_at,
      pageUrl: pageUrl(order),
      contact: { id: contact.id, name: contacts.displayName(contact), phone: formatPhone(contact.wa_id) },
    };
  }

  const firstName = (order) => {
    const contact = contacts.row(order.contact_id);
    return contacts.firstName({ ...contact, name: parseJson(order.address, {}).name || contact.name });
  };
  const deliveryText = (order) => [order.courier, order.tracking_number && `number ${order.tracking_number}`].filter(Boolean).join(', ');

  const updateText = (order, step) =>
    UPDATE_TEXT[step]({ order: label(order), name: firstName(order), total: money(order), method: order.payment_method, delivery: deliveryText(order) });

  /** Until WhatsApp is connected, this opens the owner's own WhatsApp with the update already written. */
  function ownWhatsApp(order) {
    const contact = contacts.row(order.contact_id);
    if (api().mode === 'live' || order.demo || contact.demo || contact.blocked || !contact.wa_id) return null;
    const step = order.status === 'new' ? 'placed' : order.status === 'confirmed' ? (order.payment_status === 'paid' ? 'paid' : 'placed') : order.status;
    const link = order.status === 'shipped' && order.tracking_url ? order.tracking_url : pageUrl(order);
    return `https://wa.me/${contact.wa_id}?text=${encodeURIComponent(`${updateText(order, step)}\n\n${link}`)}`;
  }

  /** The steps this customer gets a message about. */
  function tells(order) {
    const { enabled, ...steps } = settings.get('automations').orders;
    const contact = contacts.row(order.contact_id);
    if (!enabled || !contact.updates_opt_in || contact.blocked || !contacts.canMessage(contact)) return [];
    return Object.keys(steps).filter((step) => steps[step]);
  }

  /** Tells the customer what happened: as a normal message while the chat is open, otherwise with a template. */
  async function notify(order, step, { by = 'bot' } = {}) {
    if (!tells(order).includes(step)) return null;
    const contact = contacts.row(order.contact_id);
    const conversation = conversations.ensure(contact.id);
    const name = firstName(order);
    const mustPay = step === 'placed' && order.payment_method !== 'cod';
    let message;
    if (conversations.isOpen(conversation)) {
      const text = updateText(order, step);
      const details = step === 'placed' ? `\n\n${orderLines(order)}` : '';
      message = {
        type: 'cta',
        text: clip(text + details, 1024),
        label: mustPay ? 'Pay now' : step === 'shipped' && order.tracking_url ? 'Track delivery' : 'View order',
        url: step === 'shipped' && order.tracking_url ? order.tracking_url : pageUrl(order),
      };
    } else {
      const key = step === 'placed' ? (mustPay ? 'payment_request' : 'order_confirmed') : UPDATE_TEMPLATE[step];
      const template = templates.starter(key);
      if (!template) {
        alerts.raise('templates', 'warning', 'An order update was not sent because its message template is not approved yet. Open Marketing, then Templates.');
        return null;
      }
      message = templates.message(template, {
        name,
        order: label(order),
        total: money(order),
        delivery: deliveryText(order) || 'see the link below',
        link: order.token,
      });
    }
    return messages.send(contact.id, message, { by });
  }

  /** What was just saved stays saved, even when the message about it cannot be sent. */
  const tellCustomer = (order, step) =>
    notify(order, step).catch((error) => {
      logger.warn(`Order update not sent: ${error.message}`);
      return null;
    });

  function orderLines(order) {
    const items = parseJson(order.items, []);
    const lines = items.slice(0, 10).map((i) => `${i.quantity} × ${clip(i.name, 60)}${i.option ? ` (${i.option})` : ''}  ${money(order, i.total)}`);
    if (items.length > 10) lines.push(`and ${items.length - 10} more`);
    if (order.discount) lines.push(`Discount  −${money(order, order.discount)}`);
    if (order.tax) lines.push(`Tax  ${money(order, order.tax)}`);
    lines.push(order.shipping ? `Delivery  ${money(order, order.shipping)}` : 'Delivery  free');
    lines.push(`*Total  ${money(order)}*`);
    return lines.join('\n');
  }

  function readAddress(input = {}) {
    const text = clean(input.text, 800);
    const parts = {
      name: oneLine(input.name, 80),
      phone: oneLine(input.phone, 30),
      line: clean(input.line, 300),
      city: oneLine(input.city, 80),
      region: oneLine(input.region, 80),
      postal: oneLine(input.postal, 20),
      ...(input.location && { location: { latitude: Number(input.location.latitude), longitude: Number(input.location.longitude) } }),
    };
    const written = text || [parts.name, parts.line, [parts.city, parts.region, parts.postal].filter(Boolean).join(', ')].filter(Boolean).join('\n');
    if (written.length < 8 && !parts.location) fail('Add the delivery address.');
    return { ...parts, text: written || 'Location shared on the map' };
  }

  /** A practice order never takes from real stock. */
  const countsStock = (practice, productId) => !practice || Boolean(db.get('SELECT demo FROM products WHERE id = ?', productId)?.demo);

  jobs.handle('unpaid_order', async ({ orderId }) => {
    const order = db.get('SELECT * FROM orders WHERE id = ?', orderId);
    if (order?.status !== 'new') return;
    // Ask the payment company one last time, in case its notification never came.
    await payments.refresh(order);
    if (row(orderId).status === 'new') await service.setStatus(orderId, 'cancelled');
  });

  const service = {
    row,
    view,
    label,
    pageUrl,
    orderLines,
    ownWhatsApp,
    tells,
    notify,
    deliveryText,

    byToken: (token) => db.get('SELECT * FROM orders WHERE token = ?', String(token)),
    /** A cart on the website keeps one key, so that trying again after the connection dropped does not order twice. */
    byAttempt: (key) => (isKey(key) ? db.get("SELECT * FROM orders WHERE attempt = ? AND status <> 'cancelled'", key) : undefined),
    latestFor: (contactId, limit = 5, { practice = Boolean(contacts.row(contactId).demo) } = {}) =>
      db.all('SELECT * FROM orders WHERE contact_id = ? AND demo = ? ORDER BY created_at DESC LIMIT ?', contactId, practice, limit),
    history: (id) => db.all('SELECT kind, detail, by, created_at AS at FROM order_events WHERE order_id = ? ORDER BY id', id),

    /** What a shopper sees on their order page. The link itself is the key, so no phone number here. */
    publicView(order) {
      const { id, contact, note, paymentRef, ...rest } = view(order);
      return {
        ...rest,
        address: { text: rest.address.text },
        history: this.history(order.id).filter((e) => STATUSES.includes(e.kind) || e.kind === 'paid').map(({ kind, at }) => ({ kind, at })),
      };
    },

    list({ status = '', q = '', contactId = '', ...rest } = {}) {
      const { limit, offset } = pageOf(rest, 50);
      // Once the shop is open, practice orders move out of the way.
      const shown = status === 'practice' ? 'o.demo = 1' : practising() || contactId ? '1 = 1' : 'o.demo = 0';
      const where = [shown];
      const params = [];
      if (status === 'todo') where.push("o.status IN ('confirmed', 'packed')");
      else if (STATUSES.includes(status)) {
        where.push('o.status = ?');
        params.push(status);
      }
      if (contactId) {
        where.push('o.contact_id = ?');
        params.push(contactId);
      }
      if (q.trim()) {
        const digits = q.replace(/\D/g, '');
        const text = `%${q.trim().replace(/[%_\\]/g, '\\$&')}%`;
        where.push(`(o.address LIKE ? ESCAPE '\\' OR c.name LIKE ? ESCAPE '\\' OR c.profile_name LIKE ? ESCAPE '\\'${digits ? ' OR o.number = ? OR c.wa_id LIKE ?' : ''})`);
        params.push(text, text, text, ...(digits ? [Number(digits.slice(0, 15)), `%${digits}%`] : []));
      }
      const from = `FROM orders o JOIN contacts c ON c.id = o.contact_id WHERE ${where.join(' AND ')}`;
      return {
        total: db.get(`SELECT count(*) AS n ${from}`, ...params).n,
        counts: {
          ...Object.fromEntries(db.all(`SELECT status, count(*) AS n FROM orders o WHERE ${practising() ? '1 = 1' : 'o.demo = 0'} GROUP BY status`).map((r) => [r.status, r.n])),
          practice: practising() ? 0 : db.get('SELECT count(*) AS n FROM orders WHERE demo = 1').n,
        },
        orders: db.all(`SELECT o.* ${from} ORDER BY o.created_at DESC LIMIT ? OFFSET ?`, ...params, limit, offset).map(view),
      };
    },

    /** Places an order. Prices and stock are checked again here, whatever the browser says. `total` is what the customer was shown. */
    async create({ contactId, items, coupon, total, address, note, paymentMethod, source, attempt, cartId, practice = false, by = null }) {
      const demo = practice || Boolean(contacts.row(contactId).demo);
      const quote = carts.quote({ items, coupon, practice: demo });
      if (!quote.lines.length) fail('Your cart is empty.');
      if (quote.problems.length) fail(quote.problems.join(' '), { code: 'cart_changed' });
      if (coupon && quote.couponProblem) fail(quote.couponProblem, { code: 'cart_changed' });
      if (total !== undefined && total !== quote.total) fail(`The total has changed to ${carts.money(quote.total)}. Please check it before you order.`, { code: 'cart_changed' });
      if (!payments.methods({ practice: demo }).some((m) => m.id === paymentMethod)) fail('Choose how you want to pay.');
      const where = readAddress(address);
      const id = newId('ord');
      db.tx(() => {
        for (const line of quote.lines) {
          if (!countsStock(demo, line.productId)) continue;
          const result = db.run('UPDATE products SET stock = stock - ? WHERE id = ? AND (stock IS NULL OR stock >= ?)', line.quantity, line.productId, line.quantity);
          if (!result.changes) fail(`${line.name} has just sold out.`, { code: 'cart_changed' });
        }
        if (quote.coupon && !demo) db.run('UPDATE coupons SET used = used + 1 WHERE code = ?', quote.coupon.code);
        const number = (db.get('SELECT max(number) AS n FROM orders').n ?? 1000) + 1;
        const cod = paymentMethod === 'cod';
        db.run(
          `INSERT INTO orders (id, number, token, contact_id, status, payment_method, payment_status, items, subtotal, discount, coupon, shipping, tax, total,
             currency, address, note, source, attempt, demo, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          id, number, newToken(24), contactId, cod ? 'confirmed' : 'new', paymentMethod, cod ? 'cod' : 'pending', JSON.stringify(quote.lines),
          quote.subtotal, quote.discount, quote.coupon?.code ?? null, quote.shipping, quote.tax, quote.total, quote.currency, JSON.stringify(where),
          clean(note, 500) || null, source, isKey(attempt) ? attempt : null, demo, now(), now(),
        );
        log(id, 'new', null, by);
        if (cod) log(id, 'confirmed', null, by);
        const open = cartId ?? carts.openFor(contactId)?.id;
        if (open) carts.close(open, 'ordered', id);
        const contact = contacts.row(contactId);
        // Practising with a real person's number changes nothing about them.
        if (!demo || contact.demo) {
          db.run(
            'UPDATE contacts SET address = ?, name = coalesce(name, ?), updates_opt_in = 1 WHERE id = ?',
            where.text, contact.profile_name ? null : where.name || null, contactId,
          );
        }
      });
      // Someone who never pays online should not keep a product from others for ever.
      if (['razorpay', 'stripe', 'practice'].includes(paymentMethod) && !by) jobs.replace(`unpaid:${id}`, 'unpaid_order', now() + UNPAID_LIFE, { orderId: id });
      emit('order.new', {});
      emit('products.changed', {});
      if (!by) notices.ordered(view(row(id)));
      return row(id);
    },

    async setStatus(id, status, { courier, trackingNumber, trackingUrl, tell = true, by = null } = {}) {
      const order = row(id);
      if (!STATUSES.includes(status)) fail('Choose a status.');
      if (status === order.status) return view(order);
      if (order.status === 'cancelled') fail('This order was cancelled. Create a new one instead.');
      if (trackingUrl && !isHttpUrl(trackingUrl)) fail('The tracking link must start with https://');
      db.tx(() => {
        db.run(
          `UPDATE orders SET status = ?, courier = coalesce(?, courier), tracking_number = coalesce(?, tracking_number),
             tracking_url = coalesce(?, tracking_url), updated_at = ? WHERE id = ?`,
          status, oneLine(courier, 60) || null, oneLine(trackingNumber, 60) || null, trackingUrl || null, now(), id,
        );
        if (status === 'cancelled') {
          for (const item of parseJson(order.items, [])) {
            if (countsStock(order.demo, item.productId)) db.run('UPDATE products SET stock = stock + ? WHERE id = ? AND stock IS NOT NULL', item.quantity, item.productId);
          }
          if (order.coupon && !order.demo) db.run('UPDATE coupons SET used = max(0, used - 1) WHERE code = ?', order.coupon);
        }
        if (status === 'delivered' && order.payment_status === 'cod') db.run("UPDATE orders SET payment_status = 'paid' WHERE id = ?", id);
        log(id, status, status === 'shipped' ? deliveryText(row(id)) || null : null, by);
      });
      const next = row(id);
      const review = settings.get('automations').review;
      if (status === 'delivered' && review.enabled) jobs.replace(`review:${id}`, 'review_request', now() + review.hours * HOUR, { orderId: id });
      if (status === 'cancelled') jobs.cancel(`review:${id}`);
      if (status !== 'new') jobs.cancel(`unpaid:${id}`);
      emit('order.changed', { id });
      if (status === 'cancelled') emit('products.changed', {});
      const sent = tell && ['packed', 'shipped', 'delivered', 'cancelled'].includes(status) ? await tellCustomer(next, status) : null;
      return { ...view(row(id)), sent };
    },

    /** Money arrived: from a payment company, or because someone pressed "Mark as paid". */
    async markPaid(id, { reference = null, tell = true, by = null } = {}) {
      const order = row(id);
      if (order.payment_status === 'paid') return view(order);
      db.tx(() => {
        db.run(
          "UPDATE orders SET payment_status = 'paid', payment_ref = coalesce(?, payment_ref), status = CASE WHEN status = 'new' THEN 'confirmed' ELSE status END, updated_at = ? WHERE id = ?",
          reference, now(), id,
        );
        log(id, 'paid', reference, by);
        if (order.status === 'new') log(id, 'confirmed', null, by);
      });
      emit('order.changed', { id });
      if (order.status === 'cancelled') {
        alerts.raise(`paid:${id}`, 'warning', `Order ${label(order)} was cancelled, but the customer has now paid ${money(order)}. Please refund them.`);
        return view(row(id));
      }
      jobs.cancel(`unpaid:${id}`);
      if (!by) notices.paid(view(row(id)));
      const sent = tell ? await tellCustomer(row(id), 'paid') : null;
      return { ...view(row(id)), sent };
    },

    markRefunded(id, by) {
      const order = row(id);
      if (order.payment_status !== 'paid') fail('This order has not been paid.');
      db.run("UPDATE orders SET payment_status = 'refunded', updated_at = ? WHERE id = ?", now(), id);
      log(id, 'refunded', null, by);
      emit('order.changed', { id });
      return view(row(id));
    },

    rate(id, rating) {
      db.run('UPDATE orders SET rating = ? WHERE id = ?', rating, id);
      log(id, 'rated', String(rating));
      emit('order.changed', { id });
    },

    setNote(id, note) {
      row(id);
      db.run('UPDATE orders SET note = ? WHERE id = ?', clean(note, 500) || null, id);
      emit('order.changed', { id });
      return view(row(id));
    },

    /** Finds or adds the shopper from the number typed at checkout. */
    shopper({ name, phone, marketing }) {
      if (!normalizePhone(phone, settings.get('store').country)) fail('Enter your WhatsApp number with its country code.');
      const contact = contacts.fromPhone(phone, { name, source: 'website', practice: practising() });
      // Someone's real wishes do not change because their number was typed in a practice shop.
      if (contact.demo || !practising()) {
        contacts.allowUpdates(contact.id);
        if (marketing) contacts.setMarketing(contact.id, true, 'website checkout');
      }
      return contacts.row(contact.id);
    },
  };
  return service;
}
