import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createWorld } from './helpers/world.js';

const source = readFileSync(new URL('../core/routes.js', import.meta.url), 'utf8');
const ROUTES = [...source.matchAll(/\['(GET|POST|PATCH|PUT|DELETE)', '([^']+)', '(\w+)'/g)].map(([, method, path, who]) => ({ method, path, who }));
const FIELDS = `active address after agreed amount answer assignedTo audience before body buttons campaignId caption cards category code contactId contacts
  conversationId conversationIds country coupon currency days description email enabled examples expiresAt filter footer header hours id ids images items keywords kind label labels
  language latitude limit longitude maxUses media menuLabel message messageId method minTotal mode name needsHuman note offset option options orderId password payments person phone photo
  price productId q quantity question reply rows scheduledAt sections setupCode sku slug status stock subscription tags templateId text title token total tracking type unread url value
  variables vertical websites`.split(/\s+/);
const TYPES = ['text', 'image', 'location', 'contacts', 'buttons', 'list', 'cta', 'carousel', 'template', 'call_request', 'order', 'constructor'];
const ODD = [
  null, '', ' ', 'x', 'x'.repeat(9000), '\u0000', '\ud800', '🙂'.repeat(50), '__proto__', 'constructor', '%00', "'; DROP TABLE messages; --", '../../etc/passwd', '2026-13-45', '25:99', '1e9',
  'https://', 'javascript:alert(1)', '+91', '9811122233', -1, 0, 0.5, 1e308, 2 ** 53, true, false, [], {}, [null], [[]], [{}], [1, 'a', null], { a: { b: [] } }, { toString: 1 },
];

/** The same numbers every time, so that a failure can be repeated. */
function dice(seed) {
  let state = seed;
  const roll = () => (state = (state * 48271) % 2147483647) / 2147483647;
  const pick = (list) => list[Math.floor(roll() * list.length)];
  const value = (depth) => (roll() < 0.75 || depth > 2 ? pick(ODD) : roll() < 0.5 ? [value(depth + 1), value(depth + 1)] : record(depth + 1));
  const record = (depth = 0) => {
    const made = Object.fromEntries(Array.from({ length: 1 + Math.floor(roll() * 8) }, () => [pick(FIELDS), value(depth)]));
    if (roll() < 0.4) made.type = pick(TYPES);
    if (roll() < 0.3) made.message = { ...made, type: pick(TYPES) };
    return made;
  };
  return { roll, pick, record };
}

test('nonsense is refused, and never causes an error inside the app', async () => {
  assert.ok(ROUTES.length > 100);
  for (const seed of [1, 2, 3]) {
    const world = await createWorld({ sample: true });
    const { db } = world.core;
    await world.says('Hello');
    const { roll, pick, record } = dice(seed);
    const tables = { conversations: 'conversations', contacts: 'contacts', messages: 'messages', products: 'products', orders: 'orders', templates: 'templates', campaigns: 'campaigns', rules: 'rules', team: 'users', calls: 'calls' };
    const real = (place) => tables[place] && pick(db.all(`SELECT id FROM ${tables[place]} LIMIT 40`))?.id;
    for (let i = 0; i < 1200; i++) {
      const { method, path, who } = pick(ROUTES);
      if (path === '/practice/clear') continue;
      const parts = path.split('/');
      const request = {
        method,
        path: parts.map((part, at) => (part.startsWith(':') ? (roll() < 0.85 && real(parts[at - 1])) || pick(['x', '..', '%00', '%E0%A4%A', '__proto__']) : part)).join('/'),
        query: roll() < 0.5 ? {} : { [pick(['q', 'filter', 'limit', 'offset', 'before', 'label', 'days', 'status'])]: String(pick(ODD.filter((odd) => typeof odd !== 'object'))) },
        body: method === 'GET' ? undefined : roll() < 0.05 ? pick([null, [], 'x', 5]) : record(),
        user: who === 'public' ? null : world.owner,
        ip: `10.0.0.${i % 250}`,
      };
      const { status } = await world.core.handle(request);
      assert.ok(status < 500 || status === 503, `${status} for ${JSON.stringify(request).slice(0, 600)}\n${world.problems.at(-1)?.stack}`);
    }
    await world.pass(5000);
  }
});
