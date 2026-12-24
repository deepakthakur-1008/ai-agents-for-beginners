import { formatMoney, readPrice } from '../lib/money.js';
import { MINUTE } from '../lib/time.js';
import { clip, fail, isObject, listOf, newCode, newId, oneLine, parseJson, textOf } from '../lib/util.js';

export function cartService({ db, now, emit, settings, contacts, products, jobs, practising }) {
  const money = (amount) => formatMoney(amount, settings.get('store').currency);

  // ---- Coupons

  const couponView = (c) => ({
    code: c.code,
    kind: c.kind,
    value: c.value,
    minTotal: c.min_total,
    maxUses: c.max_uses,
    used: c.used,
    expiresAt: c.expires_at,
    active: Boolean(c.active),
    practice: Boolean(c.demo),
    label: c.kind === 'percent' ? `${c.value}% off` : c.kind === 'amount' ? `${money(c.value)} off` : 'Free delivery',
  });

  function checkCoupon(code, subtotal, practice) {
    const coupon = db.get('SELECT * FROM coupons WHERE code = ?', oneLine(code, 30));
    if (!coupon?.active || (coupon.demo && !practice)) return { problem: 'That code is not valid.' };
    if (coupon.expires_at && coupon.expires_at < now()) return { problem: 'That code has expired.' };
    if (coupon.max_uses && coupon.used >= coupon.max_uses) return { problem: 'That code has been used up.' };
    if (subtotal < coupon.min_total) return { problem: `Spend ${money(coupon.min_total)} or more to use this code.` };
    return { coupon };
  }

  const coupons = {
    list: () => db.all('SELECT * FROM coupons ORDER BY created_at DESC').map(couponView),
    /** What a code someone typed is good for, or undefined when there is no such code. */
    find(code, practice = practising()) {
      const coupon = db.get('SELECT * FROM coupons WHERE code = ?', oneLine(code, 30).toUpperCase());
      if (!coupon || (coupon.demo && !practice)) return undefined;
      return { ...couponView(coupon), minimum: coupon.min_total ? money(coupon.min_total) : null, problem: checkCoupon(coupon.code, Infinity, practice).problem ?? null };
    },
    create(input, { demo = false } = {}) {
      const code = oneLine(input.code, 20).toUpperCase().replace(/[^A-Z0-9]/g, '') || fail('Enter a code using letters and numbers.');
      if (db.get('SELECT 1 FROM coupons WHERE code = ?', code)) fail('You already have that code.');
      const kind = ['percent', 'amount', 'shipping'].includes(input.kind) ? input.kind : fail('Choose what the code does.');
      const value = kind === 'shipping' ? 0 : readPrice(input.value, 'The discount');
      if (kind === 'percent' && !(value >= 1 && value <= 100)) fail('Choose between 1 and 100 percent.');
      if (kind === 'amount' && !value) fail('Enter how much to take off.');
      const maxUses = input.maxUses ? Number(input.maxUses) : null;
      if (maxUses !== null && !(Number.isInteger(maxUses) && maxUses >= 1)) fail('How often the code works must be a whole number, or empty for no limit.');
      const expiresAt = input.expiresAt ? Number(input.expiresAt) : null;
      if (expiresAt !== null && !(expiresAt > now())) fail('Choose a last day that is not over yet.');
      db.run(
        'INSERT INTO coupons (code, kind, value, min_total, max_uses, expires_at, demo, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        code, kind, value, input.minTotal ? readPrice(input.minTotal, 'The minimum') : 0, maxUses, expiresAt, demo, now(),
      );
      emit('coupons.changed', {});
      return couponView(db.get('SELECT * FROM coupons WHERE code = ?', code));
    },
    setActive(code, active) {
      db.run('UPDATE coupons SET active = ? WHERE code = ?', active, code);
      emit('coupons.changed', {});
    },
    remove(code) {
      db.run('DELETE FROM coupons WHERE code = ?', code);
      emit('coupons.changed', {});
    },
  };

  // ---- Prices. Always worked out here, never taken from the browser.

  function quote({ items, coupon, practice = practising() }) {
    const store = settings.get('store');
    const lines = [];
    const problems = [];
    let choose = null;
    const wanted = new Map();
    for (const item of listOf(items).filter(isObject).slice(0, 50)) {
      const product = db.get('SELECT * FROM products WHERE id = ? OR sku = ?', textOf(item.productId), textOf(item.sku));
      if (!products.isForSale(product, practice)) {
        problems.push('Something in your cart is no longer for sale.');
        continue;
      }
      const options = parseJson(product.options);
      const option = options ? options.values.find((v) => v === item.option) : null;
      if (options && !option) {
        choose ??= product.sku;
        problems.push(`Choose a ${options.name.toLowerCase()} for ${product.name}.`);
        continue;
      }
      let quantity = Math.min(99, Math.max(1, Math.round(Number(item.quantity) || 1)));
      const left = product.stock === null ? Infinity : product.stock - (wanted.get(product.id) ?? 0);
      if (left <= 0) {
        problems.push(`${product.name} is sold out.`);
        continue;
      }
      if (quantity > left) {
        problems.push(`Only ${left} of ${product.name} left.`);
        quantity = left;
      }
      wanted.set(product.id, (wanted.get(product.id) ?? 0) + quantity);
      const same = lines.find((l) => l.productId === product.id && l.option === (option ?? null));
      if (same) {
        same.quantity += quantity;
        same.total = same.price * same.quantity;
        continue;
      }
      lines.push({
        productId: product.id,
        sku: product.sku,
        slug: product.slug,
        name: product.name,
        option: option ?? null,
        image: product.image,
        price: product.price,
        quantity,
        total: product.price * quantity,
      });
    }
    const subtotal = lines.reduce((sum, line) => sum + line.total, 0);
    let discount = 0;
    let freeShipping = store.freeShippingOver !== null && subtotal >= store.freeShippingOver;
    let applied = null;
    let couponProblem = null;
    if (coupon && lines.length) {
      const result = checkCoupon(coupon, subtotal, practice);
      if (result.problem) couponProblem = result.problem;
      else {
        applied = couponView(result.coupon);
        if (applied.kind === 'percent') discount = Math.round((subtotal * applied.value) / 100);
        if (applied.kind === 'amount') discount = Math.min(subtotal, applied.value);
        if (applied.kind === 'shipping') freeShipping = true;
      }
    }
    const shipping = lines.length && !freeShipping ? store.shippingFee : 0;
    const tax = Math.round(((subtotal - discount) * store.taxPercent) / 100);
    return {
      lines,
      count: lines.reduce((sum, l) => sum + l.quantity, 0),
      subtotal,
      discount,
      coupon: applied && { code: applied.code, label: applied.label },
      couponProblem,
      shipping,
      tax,
      total: subtotal - discount + shipping + tax,
      currency: store.currency,
      problems: [...new Set(problems)],
      /** The first product that still needs a size, colour or the like. */
      choose,
    };
  }

  /** A few plain lines for a WhatsApp message. */
  function summary(q) {
    const lines = q.lines.slice(0, 12).map((l) => `${l.quantity} × ${clip(l.name, 60)}${l.option ? ` (${l.option})` : ''}  ${money(l.total)}`);
    if (q.lines.length > 12) lines.push(`and ${q.lines.length - 12} more`);
    if (q.discount) lines.push(`Discount ${q.coupon.code}  −${money(q.discount)}`);
    if (q.tax) lines.push(`Tax  ${money(q.tax)}`);
    lines.push(q.shipping ? `Delivery  ${money(q.shipping)}` : 'Delivery  free');
    lines.push(`*Total  ${money(q.total)}*`);
    return lines.join('\n');
  }

  const itemsText = (q) => {
    const [first] = q.lines;
    if (!first) return 'something';
    const others = q.count - 1;
    return others > 0 ? `${clip(first.name, 60)} and ${others} more` : clip(first.name, 80);
  };

  // ---- Saved carts

  const row = (id) => db.get('SELECT * FROM carts WHERE id = ?', id);
  const isPractice = (cart) => practising() || Boolean(cart.contact_id && contacts.row(cart.contact_id).demo);
  const view = (cart) => ({
    id: cart.id,
    code: cart.code,
    contactId: cart.contact_id,
    status: cart.status,
    source: cart.source,
    updatedAt: cart.updated_at,
    remindedAt: cart.reminded_at,
    ...quote({ items: parseJson(cart.items, []), coupon: cart.coupon, practice: isPractice(cart) }),
  });
  const keep = (items) =>
    listOf(items).filter(isObject).slice(0, 50).map((i) => ({
      ...(i.productId && { productId: textOf(i.productId) }),
      ...(i.sku && { sku: textOf(i.sku) }),
      option: i.option ? oneLine(i.option, 24) : null,
      quantity: Math.min(99, Math.max(1, Math.round(Number(i.quantity) || 1))),
    }));

  function planReminder(cart) {
    const { cart: automation } = settings.get('automations');
    if (cart.contact_id) jobs.replace(`cart:${cart.id}`, 'cart_reminder', now() + automation.minutes * MINUTE, { cartId: cart.id });
  }

  return {
    coupons,
    quote,
    summary,
    itemsText,
    money,
    row,
    view,
    isPractice,

    byCode: (code) => db.get('SELECT * FROM carts WHERE code = ?', String(code ?? '').toUpperCase()),
    openFor: (contactId) => db.get("SELECT * FROM carts WHERE contact_id = ? AND status = 'open' ORDER BY updated_at DESC LIMIT 1", contactId),

    /** Creates or updates a cart. A shopper's browser remembers the code. */
    save({ code, items, coupon = null, contactId = null, source }) {
      const existing = code && db.get("SELECT * FROM carts WHERE code = ? AND status = 'open'", String(code).toUpperCase());
      const list = JSON.stringify(keep(items));
      if (existing) {
        db.run(
          'UPDATE carts SET items = ?, coupon = ?, contact_id = coalesce(?, contact_id), updated_at = ? WHERE id = ?',
          list, coupon && oneLine(coupon, 20), contactId, now(), existing.id,
        );
        planReminder(row(existing.id));
        return row(existing.id);
      }
      const id = newId('crt');
      db.run(
        'INSERT INTO carts (id, code, contact_id, items, coupon, source, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        id, newCode(6), contactId, list, coupon && oneLine(coupon, 20), source, now(), now(),
      );
      planReminder(row(id));
      return row(id);
    },

    close(id, status, orderId = null) {
      db.run('UPDATE carts SET status = ?, order_id = ?, updated_at = ? WHERE id = ?', status, orderId, now(), id);
      jobs.cancel(`cart:${id}`);
    },
    /** A code promised in the reminder is in the cart already, so nobody has to type it. */
    markReminded: (id, code) => db.run('UPDATE carts SET reminded_at = ?, coupon = coalesce(?, coupon) WHERE id = ?', now(), code || null, id),
  };
}
