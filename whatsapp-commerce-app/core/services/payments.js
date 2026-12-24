import { currencyDigits, formatMoney, toMajor } from '../lib/money.js';
import { HOUR } from '../lib/time.js';
import { fail, parseJson } from '../lib/util.js';

async function hmac(secret, text) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(text));
  return [...new Uint8Array(signature)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Compares without revealing, through timing, how much matched. */
export function sameText(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}

// Only these are sent to Stripe and Razorpay without decimals. Others get two, even where shops do not write them.
const WHOLE_ONLY = new Set(['BIF', 'CLP', 'DJF', 'GNF', 'JPY', 'KMF', 'KRW', 'MGA', 'PYG', 'RWF', 'VND', 'VUV', 'XAF', 'XOF', 'XPF']);
/** The order's total the way payment companies count it. With three decimals, the last one has to be a zero. */
function amountDue({ total, currency }) {
  if (currencyDigits(currency) === 3) return Math.floor(total / 10) * 10;
  return currencyDigits(currency) === 0 && !WHOLE_ONLY.has(currency) ? total * 100 : total;
}

const LINK_LIFE = 12 * HOUR;

const LABELS = {
  cod: ['Cash on delivery', 'Pay when it arrives'],
  upi: ['UPI', 'Google Pay, PhonePe, Paytm or any UPI app'],
  razorpay: ['Pay online', 'UPI, card, net banking or wallet'],
  stripe: ['Pay by card', 'Card, Apple Pay or Google Pay'],
  practice: ['Practice payment', 'Pay online without real money'],
};

export function paymentService({ db, now, fetch, settings, practising, orders, log }) {
  const config = () => settings.get('payments');

  /** Test keys take pretend cards, so a real order must never be paid through them. */
  const hasTestKeys = {
    razorpay: () => config().razorpay.keyId.startsWith('rzp_test_'),
    stripe: () => /^[sr]k_test_/.test(config().stripe.secretKey),
  };
  /** Whether the shopper goes to the payment company. In practice only with test keys, so nobody pays real money. */
  const goesOnline = (order) => Boolean(hasTestKeys[order.payment_method]) && (!order.demo || hasTestKeys[order.payment_method]());
  const isWaiting = (order) => order.payment_status === 'pending' && order.status !== 'cancelled';

  async function call(url, options, company) {
    let response;
    try {
      response = await fetch(url, { ...options, signal: AbortSignal.timeout(20_000) });
    } catch {
      fail(`Could not reach ${company}. Try again in a moment.`, { status: 502 });
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      log.warn(`${company} refused a request: ${data.error?.description ?? data.error?.message ?? response.status}`);
      fail(response.status === 401 ? `${company} did not accept your keys. Check them in Settings.` : `${company} could not take this payment.`, { status: 502 });
    }
    return data;
  }

  const razorpay = (path, options = {}) => {
    const { keyId, keySecret } = config().razorpay;
    return call(
      `https://api.razorpay.com/v1/${path}`,
      { ...options, headers: { authorization: `Basic ${btoa(`${keyId}:${keySecret}`)}`, 'content-type': 'application/json' } },
      'Razorpay',
    );
  };
  const stripe = (path, form) =>
    call(
      `https://api.stripe.com/v1/${path}`,
      {
        method: form ? 'POST' : 'GET',
        headers: { authorization: `Bearer ${config().stripe.secretKey}` },
        ...(form && { body: new URLSearchParams(form) }),
      },
      'Stripe',
    );

  const saveLink = (order, reference, url) =>
    db.run('UPDATE orders SET payment_ref = ?, payment_url = ?, payment_url_at = ? WHERE id = ?', reference, url, now(), order.id);

  const CREATE = {
    async razorpay(order) {
      const page = orders.pageUrl(order);
      const link = await razorpay('payment_links', {
        method: 'POST',
        body: JSON.stringify({
          amount: amountDue(order),
          currency: order.currency,
          // A reference can only be used once, so a second link for the same order needs a new one.
          reference_id: `${order.id}-${now().toString(36)}`,
          description: `Order #${order.number}`,
          notify: { sms: false, email: false },
          notes: { order_id: order.id },
          ...(page.startsWith('https://') && { callback_url: page, callback_method: 'get' }),
        }),
      });
      saveLink(order, link.id, link.short_url);
      return link.short_url;
    },
    async stripe(order) {
      const page = orders.pageUrl(order);
      const session = await stripe('checkout/sessions', {
        mode: 'payment',
        'line_items[0][quantity]': '1',
        'line_items[0][price_data][currency]': order.currency.toLowerCase(),
        'line_items[0][price_data][unit_amount]': String(amountDue(order)),
        'line_items[0][price_data][product_data][name]': `Order #${order.number}`,
        client_reference_id: order.id,
        'metadata[order_id]': order.id,
        success_url: `${page}?paid=1`,
        cancel_url: page,
      });
      saveLink(order, session.id, session.url);
      return session.url;
    },
  };

  /** Asks the payment company directly, in case its notification has not arrived. */
  const CHECK = {
    async razorpay(order) {
      const link = await razorpay(`payment_links/${encodeURIComponent(order.payment_ref)}`);
      return link.status === 'paid' && link.amount === amountDue(order) ? (link.payments?.[0]?.payment_id ?? link.id) : null;
    },
    async stripe(order) {
      const session = await stripe(`checkout/sessions/${encodeURIComponent(order.payment_ref)}`);
      return session.payment_status === 'paid' && session.amount_total === amountDue(order) ? (session.payment_intent ?? session.id) : null;
    },
  };

  return {
    methods({ practice = practising() } = {}) {
      const { cod, upi, razorpay: rzp, stripe: str } = config();
      const online = [
        rzp.enabled && (practice || !hasTestKeys.razorpay()) && 'razorpay',
        str.enabled && (practice || !hasTestKeys.stripe()) && 'stripe',
        upi.enabled && settings.get('store').currency === 'INR' && 'upi',
      ].filter(Boolean);
      const ids = [...online, practice && !online.length && 'practice', cod && 'cod'];
      return ids.filter(Boolean).map((id) => ({ id, label: LABELS[id][0], hint: LABELS[id][1] }));
    },
    label: (id) => LABELS[id]?.[0] ?? id,
    /** Payment companies that are switched on, but only take pretend money. */
    testKeys: () => Object.keys(hasTestKeys).filter((id) => config()[id].enabled && hasTestKeys[id]()),

    canPay: (order) => isWaiting(order) && goesOnline(order),
    /** Practice orders can be marked as paid by whoever placed them, to see what happens next. */
    canPretend: (order) => isWaiting(order) && Boolean(order.demo) && !goesOnline(order),

    /** Where the shopper goes to pay. Links expire, so an old one is checked and replaced. */
    async link(order) {
      if (!this.canPay(order)) return null;
      const fresh = order.payment_url && now() - order.payment_url_at < LINK_LIFE;
      return fresh ? order.payment_url : CREATE[order.payment_method](order);
    },

    upi(order) {
      const { vpa, name } = config().upi;
      if (order.payment_method !== 'upi' || !vpa || !isWaiting(order)) return null;
      const query = new URLSearchParams({
        pa: vpa,
        pn: name || settings.get('store').name,
        am: toMajor(order.total, 'INR').toFixed(2),
        cu: 'INR',
        tn: `Order ${order.number}`,
      });
      return { vpa, amount: formatMoney(order.total, order.currency), link: `upi://pay?${query.toString().replace(/\+/g, '%20')}` };
    },

    async refresh(order) {
      if (order.payment_status !== 'pending' || !order.payment_ref || !goesOnline(order)) return;
      const reference = await CHECK[order.payment_method](order).catch(() => null);
      if (reference) await orders.markPaid(order.id, { reference });
    },

    /** Notifications from Razorpay and Stripe. Anything without a valid signature is refused. */
    async razorpayWebhook(body, signature) {
      const { webhookSecret } = config().razorpay;
      if (!webhookSecret || !sameText(await hmac(webhookSecret, body), signature)) fail('Bad signature.', { status: 401 });
      const event = parseJson(body, {});
      if (event.event !== 'payment_link.paid') return;
      const link = event.payload?.payment_link?.entity;
      const order = db.get('SELECT * FROM orders WHERE id = ?', link?.notes?.order_id ?? '') ?? db.get('SELECT * FROM orders WHERE payment_ref = ?', link?.id ?? '');
      if (order && link.amount_paid >= amountDue(order) && link.currency === order.currency) {
        await orders.markPaid(order.id, { reference: event.payload.payment?.entity?.id ?? link.id });
      }
    },

    async stripeWebhook(body, header) {
      const { webhookSecret } = config().stripe;
      const parts = Object.groupBy(String(header ?? '').split(',').map((p) => p.split('=')), ([key]) => key.trim());
      const at = parts.t?.[0]?.[1];
      const expected = webhookSecret && at ? await hmac(webhookSecret, `${at}.${body}`) : null;
      const valid = expected && (parts.v1 ?? []).some(([, value]) => sameText(value, expected));
      if (!valid || Math.abs(now() / 1000 - Number(at)) > 300) fail('Bad signature.', { status: 401 });
      const event = parseJson(body, {});
      if (!['checkout.session.completed', 'checkout.session.async_payment_succeeded'].includes(event.type)) return;
      const session = event.data.object;
      const order = db.get('SELECT * FROM orders WHERE id = ?', session.client_reference_id ?? '');
      if (order && session.payment_status === 'paid' && session.amount_total >= amountDue(order) && session.currency.toUpperCase() === order.currency) {
        await orders.markPaid(order.id, { reference: session.payment_intent ?? session.id });
      }
    },

    async practicePay(order) {
      if (!this.canPretend(order)) fail('This order cannot be paid this way.');
      return orders.markPaid(order.id, { reference: 'practice payment' });
    },
  };
}
