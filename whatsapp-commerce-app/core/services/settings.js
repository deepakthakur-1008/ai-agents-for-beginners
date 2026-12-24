import { MODELS } from '../ai/claude.js';
import { COUNTRIES, country, normalizePhone } from '../lib/places.js';
import { currencyDigits, isCurrency } from '../lib/money.js';
import { WEEKDAYS, isTimezone } from '../lib/time.js';
import { clean, fail, oneLine, parseJson } from '../lib/util.js';

const weekday = { open: '09:00', close: '18:00' };
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

const DEFAULTS = {
  store: {
    ready: false,
    status: 'practice', // then 'open', or 'paused' while the shop takes a break
    name: 'My shop',
    tagline: '',
    about: '',
    country: 'IN',
    currency: 'INR',
    timezone: 'Asia/Kolkata',
    phone: '',
    email: '',
    address: '',
    legalName: '',
    grievanceOfficer: '',
    returns: '',
    color: '#b3122e',
    shippingFee: 0,
    freeShippingOver: null,
    taxPercent: 0,
    verifyPhone: false,
  },
  whatsapp: {
    mode: 'demo',
    phoneNumberId: '',
    wabaId: '',
    appId: '',
    accessToken: '',
    appSecret: '',
    pin: '',
    verifyToken: '',
    graphVersion: 'v27.0',
    catalogId: '',
    displayPhone: '',
    verifiedName: '',
    quality: '',
    limit: '',
    connectedAt: null,
    webhookAt: null,
    profilePhoto: '',
    greeting: false,
  },
  payments: {
    cod: true,
    upi: { enabled: false, vpa: '', name: '' },
    razorpay: { enabled: false, keyId: '', keySecret: '', webhookSecret: '' },
    stripe: { enabled: false, secretKey: '', webhookSecret: '' },
  },
  hours: {
    enabled: false,
    days: { mon: weekday, tue: weekday, wed: weekday, thu: weekday, fri: weekday, sat: weekday, sun: null },
  },
  automations: {
    menu: { enabled: true, text: 'Hi {name}, welcome to {store}. What can we do for you?' },
    away: { enabled: true, text: 'Thanks for your message. We are closed right now and will reply when we open at {opens}.' },
    orders: {
      enabled: true,
      placed: true,
      paid: true,
      packed: false,
      shipped: true,
      delivered: true,
      cancelled: true,
    },
    cart: { enabled: true, minutes: 60, coupon: '' },
    review: { enabled: true, hours: 48 },
  },
  calls: {
    enabled: true,
    button: true, // the phone icon customers see at the top of the chat
    hours: 'shop', // 'shop' follows the opening hours, 'always' ignores them
    callback: true, // someone who calls the shop may also be called back
    missed: { enabled: true, text: 'Sorry we missed your call, {name}. Tell us here what you need and we will get back to you.' },
    recording: {
      when: 'never', // or 'button', when the person on the call starts it, or 'always'
      // WhatsApp's own recorder says this out loud. It joins every call once a number is connected.
      reason: 'to give you better service',
      language: 'en_US',
      // When this app records, the customer hears the owner's own words, or two beeps, and gets a message.
      announcement: '',
      text: 'We record this call so that we can help you better.',
      keepDays: 90,
    },
  },
  ai: {
    key: '',
    mode: 'off', // 'suggest' writes replies for the team to send, 'answer' sends them by itself
    when: 'always', // or 'closed', outside opening hours, or 'late', when nobody answered in time
    wait: 10, // minutes
    model: MODELS[0].id,
    introduction: 'I am the automatic assistant of {store}. Write “person” at any time to reach our team.',
    person: '', // what only a person may answer
    style: '',
    history: true, // look up how the team answered other customers
    monthly: 20, // US dollars
  },
  inbox: { readReceipts: true },
  // Prices per message, and for calls per minute.
  costs: { currency: '', marketing: null, utility: null, authentication: null, service: null, calls: null },
};

const SECRETS = {
  whatsapp: ['accessToken', 'appSecret', 'pin', 'verifyToken'],
  payments: ['razorpay.keySecret', 'razorpay.webhookSecret', 'stripe.secretKey', 'stripe.webhookSecret'],
  ai: ['key'],
};

// List prices per message for customers in that country. Shown as estimates and editable in Settings.
const RATES = {
  IN: { currency: 'INR', marketing: 0.8631, utility: 0.115, authentication: 0.115, service: 0.115 },
  US: { currency: 'USD', marketing: 0.025, utility: 0.0034, authentication: 0.0034, service: 0.0034 },
};
const COST_KEYS = ['marketing', 'utility', 'authentication', 'service', 'calls'];

/** Languages WhatsApp can announce a recording in. */
const RECORDING_LANGUAGES = ['en_US', 'hi', 'es', 'pt_BR', 'fr', 'de', 'it', 'nl', 'vi', 'te', 'kn'];

export const FREE_REPLIES = 1000;

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function merge(base, patch) {
  const out = { ...base };
  for (const [key, value] of Object.entries(patch ?? {})) {
    if (!(key in base)) continue;
    out[key] = isObject(base[key]) && isObject(value) ? merge(base[key], value) : value;
  }
  return out;
}

const read = (object, path) => path.split('.').reduce((at, key) => at?.[key], object);
function write(object, path, value) {
  const keys = path.split('.');
  const last = keys.pop();
  keys.reduce((at, key) => at[key], object)[last] = value;
}

const NAMES = { whatsapp: 'for WhatsApp', payments: 'of your payment company', ai: 'for the AI' };

export function settingsService(core) {
  const { db, secrets, emit } = core;
  const cache = new Map();
  // Secrets that this computer's key does not open, which happens when a backup is put back without its key.
  const locked = {};

  function open(section, path, sealed) {
    try {
      return secrets.open(sealed);
    } catch {
      (locked[section] ??= {})[path] = sealed;
      core.alerts?.raise(`secrets-${section}`, 'error', `The saved keys ${NAMES[section]} cannot be opened on this computer. Put back the file “secret.key” that belongs to this data and restart the app, or enter the keys again in Settings.`);
      return '';
    }
  }

  function get(section) {
    if (!(section in DEFAULTS)) fail('Unknown setting.');
    if (!cache.has(section)) {
      const saved = parseJson(db.get('SELECT value FROM settings WHERE key = ?', section)?.value, {});
      const value = merge(structuredClone(DEFAULTS[section]), saved);
      for (const path of SECRETS[section] ?? []) {
        const stored = read(value, path);
        if (stored) write(value, path, open(section, path, stored));
      }
      cache.set(section, value);
    }
    return cache.get(section);
  }

  function save(section, patch) {
    const next = merge(structuredClone(get(section)), patch);
    const stored = structuredClone(next);
    for (const path of SECRETS[section] ?? []) {
      if (read(patch, path) !== undefined) delete locked[section]?.[path];
      const value = read(stored, path);
      write(stored, path, value ? secrets.seal(value) : (locked[section]?.[path] ?? ''));
    }
    if (locked[section] && !Object.keys(locked[section]).length) {
      delete locked[section];
      core.alerts.clear(`secrets-${section}`);
    }
    db.run(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      section,
      JSON.stringify(stored),
    );
    cache.set(section, next);
    emit('settings.changed', { section });
    return next;
  }

  /** What the browser may see: secrets become true or false. */
  function visible(section) {
    const value = structuredClone(get(section));
    for (const path of SECRETS[section] ?? []) write(value, path, Boolean(read(value, path)));
    return value;
  }

  const validators = {
    store(input) {
      const next = { ...input };
      // These two change when the owner finishes setting up and opens the shop, not by typing.
      delete next.ready;
      delete next.status;
      if ('name' in next) {
        next.name = oneLine(next.name, 60);
        if (!next.name) fail('Give your shop a name.');
      }
      for (const key of ['tagline', 'phone', 'email', 'legalName', 'grievanceOfficer']) {
        if (key in next) next[key] = oneLine(next[key], 160);
      }
      for (const key of ['about', 'address', 'returns']) if (key in next) next[key] = clean(next[key], 1000);
      if (next.phone && !normalizePhone(next.phone, next.country ?? get('store').country)) fail('That phone number does not look right. Include the country code, for example +91 98765 43210.');
      if ('country' in next && !country(next.country)) fail('Choose a country from the list.');
      if ('currency' in next && !isCurrency(next.currency)) fail('That currency is not recognised.');
      if ('timezone' in next && !isTimezone(next.timezone)) fail('That time zone is not recognised.');
      if ('color' in next && !/^#[0-9a-f]{6}$/i.test(next.color)) fail('Choose a colour.');
      if ('shippingFee' in next) next.shippingFee = Math.max(0, Math.round(Number(next.shippingFee) || 0));
      if ('freeShippingOver' in next) {
        next.freeShippingOver = next.freeShippingOver ? Math.max(0, Math.round(Number(next.freeShippingOver))) : null;
      }
      if ('taxPercent' in next) {
        next.taxPercent = Number(next.taxPercent) || 0;
        if (next.taxPercent < 0 || next.taxPercent > 60) fail('Tax must be between 0 and 60 percent.');
      }
      return next;
    },
    hours(input) {
      const next = merge(structuredClone(get('hours')), input);
      for (const day of WEEKDAYS) {
        const value = next.days[day];
        if (value && !(CLOCK.test(value.open) && CLOCK.test(value.close))) fail('Enter an opening and closing time for each open day.');
      }
      if (next.enabled && !WEEKDAYS.some((day) => next.days[day])) fail('Choose at least one open day, or switch opening hours off.');
      return next;
    },
    calls(input) {
      const next = merge(structuredClone(get('calls')), input);
      for (const key of ['enabled', 'button', 'callback']) next[key] = Boolean(next[key]);
      if (!['shop', 'always'].includes(next.hours)) fail('Choose when customers can call.');
      next.missed = { enabled: Boolean(next.missed.enabled), text: clean(next.missed.text, 900) };
      if (next.missed.enabled && !next.missed.text) fail('Write the message, or switch it off.');
      const recording = { ...next.recording, reason: oneLine(next.recording.reason, 250), text: clean(next.recording.text, 600), keepDays: Number(next.recording.keepDays) };
      if (!['never', 'button', 'always'].includes(recording.when)) fail('Choose when calls are recorded.');
      if (recording.when === 'always' && !recording.reason) fail('Say why calls are recorded. WhatsApp reads it out at the start of each call.');
      if (recording.when !== 'never' && !recording.text) fail('Write what customers get in the chat when a call is recorded.');
      if (!RECORDING_LANGUAGES.includes(recording.language)) fail('Choose a language from the list.');
      if (!(recording.keepDays >= 1 && recording.keepDays <= 3650)) fail('Choose how long recordings are kept.');
      next.recording = recording;
      return next;
    },
    payments(input) {
      const next = merge(structuredClone(get('payments')), dropUnchangedSecrets('payments', input));
      if (next.upi.enabled && !/^[\w.-]{2,}@[a-z][\w.-]+$/i.test(next.upi.vpa)) fail('Enter your UPI ID, for example shop@okbank.');
      if (next.razorpay.enabled && !(next.razorpay.keyId && next.razorpay.keySecret)) fail('Enter your Razorpay key ID and key secret.');
      if (next.stripe.enabled && !next.stripe.secretKey) fail('Enter your Stripe secret key.');
      if (!next.cod && !next.upi.enabled && !next.razorpay.enabled && !next.stripe.enabled) {
        fail('Keep at least one way to pay switched on.');
      }
      return next;
    },
    automations(input) {
      if (input.menu && 'text' in input.menu) input.menu.text = clean(input.menu.text, 900);
      if (input.away && 'text' in input.away) input.away.text = clean(input.away.text, 900);
      if (input.menu?.text === '' || input.away?.text === '') fail('Write a message, or switch this off.');
      if (input.cart && 'minutes' in input.cart) input.cart.minutes = Math.min(1380, Math.max(15, Math.round(Number(input.cart.minutes) || 60)));
      if (input.review && 'hours' in input.review) input.review.hours = Math.min(720, Math.max(1, Math.round(Number(input.review.hours) || 48)));
      return input;
    },
    ai({ key, ...input }) {
      // The key is not typed here. Connecting saves it, after trying it.
      const next = merge(structuredClone(get('ai')), input);
      if (!['off', 'suggest', 'answer'].includes(next.mode)) fail('Choose what the AI does.');
      if (!['always', 'closed', 'late'].includes(next.when)) fail('Choose when the AI answers.');
      if (!MODELS.some((model) => model.id === next.model)) fail('Choose a model from the list.');
      if (next.mode !== 'off' && !next.key) fail('Connect the AI first.');
      Object.assign(next, {
        wait: Math.round(Number(next.wait)),
        monthly: Math.round(Number(next.monthly) * 100) / 100,
        introduction: oneLine(next.introduction, 300),
        person: clean(next.person, 2000),
        style: clean(next.style, 600),
        history: Boolean(next.history),
      });
      if (!(next.wait >= 1 && next.wait <= 720)) fail('Choose a time between 1 minute and 12 hours.');
      if (!(next.monthly >= 1 && next.monthly <= 100_000)) fail('Set a limit of at least $1 per month.');
      if (next.mode === 'answer' && !next.introduction) fail('Write how the AI introduces itself. Customers should know that they are not talking to a person.');
      return next;
    },
    inbox: (input) => input,
    costs(input) {
      const next = {};
      for (const key of COST_KEYS) {
        if (key in input) {
          const rate = input[key] === '' || input[key] === null ? null : Number(input[key]);
          if (rate !== null && !(rate >= 0 && rate < 1000)) fail('Prices must be zero or more.');
          next[key] = rate;
        }
      }
      if (input.currency) {
        if (!isCurrency(input.currency)) fail('That currency is not recognised.');
        next.currency = input.currency;
      }
      return next;
    },
  };

  // The browser sends true for "a secret is saved, leave it alone".
  function dropUnchangedSecrets(section, input) {
    const next = structuredClone(input ?? {});
    for (const path of SECRETS[section] ?? []) {
      const keys = path.split('.');
      const last = keys.pop();
      const parent = keys.reduce((at, key) => at?.[key], next);
      if (parent && typeof parent[last] === 'boolean') delete parent[last];
      else if (parent && typeof parent[last] === 'string') parent[last] = parent[last].trim();
    }
    return next;
  }

  /** Amounts are kept in the smallest unit, and that is a hundredth in some currencies, a thousandth or a whole one in others. */
  function convertAmounts(from, to) {
    const factor = 10 ** (currencyDigits(to) - currencyDigits(from));
    if (factor === 1) return;
    db.run('UPDATE products SET price = round(price * ?), compare_at = round(compare_at * ?)', factor, factor);
    db.run("UPDATE coupons SET min_total = round(min_total * ?), value = CASE kind WHEN 'amount' THEN round(value * ?) ELSE value END", factor, factor);
    const { shippingFee, freeShippingOver } = get('store');
    save('store', { shippingFee: Math.round(shippingFee * factor), freeShippingOver: freeShippingOver && Math.round(freeShippingOver * factor) });
    emit('products.changed', {});
    emit('coupons.changed', {});
  }

  return {
    get,
    save,
    visible,
    /** Saves what a person typed in Settings, after checking it. */
    update(section, input) {
      const check = validators[section];
      if (!check || !isObject(input)) fail('Unknown setting.');
      const next = check(structuredClone(input));
      const before = section === 'store' && get('store').currency;
      save(section, next);
      if (before && next.currency && next.currency !== before) convertAmounts(before, next.currency);
      return visible(section);
    },
    /** First-run choices based on the country. */
    applyCountry(code) {
      const place = country(code) ?? COUNTRIES[0];
      save('store', { country: place.code, currency: place.currency, timezone: place.timezone });
      save('costs', { ...Object.fromEntries(COST_KEYS.map((key) => [key, null])), currency: '', ...RATES[place.code] });
    },
  };
}
