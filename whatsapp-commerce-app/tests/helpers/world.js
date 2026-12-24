import { createCore } from '../../core/index.js';
import { openDatabase } from '../../server/db.js';
import { passwords } from '../../server/secrets.js';

const PIXEL = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1]);

/** A complete app in memory, with a clock the test controls and no internet. */
export async function createWorld({ setup = true, sample = false, country = 'IN', fetch, publicUrl = 'https://shop.example' } = {}) {
  const stored = new Map();
  const timers = [];
  let clock = Date.UTC(2026, 11, 24, 6, 30); // noon in India
  const problems = [];
  const core = createCore({
    db: openDatabase(':memory:'),
    files: { put: async (id, bytes) => void stored.set(id, bytes), get: async (id) => stored.get(id), remove: async (id) => void stored.delete(id) },
    secrets: { seal: (text) => `sealed:${Buffer.from(text).toString('base64')}`, open: (text) => Buffer.from(text.replace(/^sealed:/, ''), 'base64').toString() },
    passwords,
    assets: async () => PIXEL,
    publicUrl: () => publicUrl,
    fetch: fetch ?? (() => Promise.reject(new Error('This test did not expect to use the internet.'))),
    now: () => clock,
    later: (work, ms) => timers.push({ at: clock + ms, work }),
    log: { error: (e) => problems.push(e), warn: () => {}, info: () => {} },
  });
  const world = {
    core,
    problems,
    now: () => clock,
    /** Lets time pass, running everything that falls due on the way. */
    async pass(ms = 10_000) {
      const end = clock + ms;
      await core.tick();
      for (;;) {
        await core.idle();
        timers.sort((a, b) => a.at - b.at);
        if (!timers.length || timers[0].at > end) break;
        const timer = timers.shift();
        clock = Math.max(clock, timer.at);
        timer.work();
      }
      clock = end;
      await core.tick();
      await core.idle();
      if (timers.length && timers[0].at <= clock) await world.pass(0);
    },
    owner: null,
    /** Calls the API as the owner, a colleague, or a visitor. Throws when the answer is an error. */
    async api(method, path, body, user = world.owner, { token = null, key } = {}) {
      const [pathname, search = ''] = path.split('?');
      const { status, data } = await core.handle({ method, path: pathname, query: Object.fromEntries(new URLSearchParams(search)), body, user, token, key, ip: '1.2.3.4' });
      if (status !== 200) throw Object.assign(new Error(data.error.message), { status, code: data.error.code });
      return data;
    },
    visitor: (method, path, body) => world.api(method, path, body, null),
    /** Turns the sample products into the shop's own, which is what editing them one by one does. */
    ownProducts: () => core.db.run('UPDATE products SET demo = 0'),
    /** The practice customer, with shortcuts for what they can do. */
    customer: null,
    async says(text) {
      core.practice.act(world.customer, { type: 'text', text });
      await world.pass(5000);
      return world.last();
    },
    async taps(title) {
      const button = world.choices().find((c) => c.title === title || c.id === title);
      if (!button) throw new Error(`No choice called "${title}". There are: ${world.choices().map((c) => c.title).join(', ')}`);
      core.practice.act(world.customer, { type: world.last().type === 'list' ? 'row' : 'button', id: button.id, title: button.title });
      await world.pass(5000);
      return world.last();
    },
    thread: (contact = world.customer) => core.messages.list(core.conversations.ensure(contact.id).id, { limit: 100 }).messages,
    last: (contact) => world.thread(contact).at(-1),
    choices() {
      const { content } = world.last();
      return [...(content.buttons ?? []), ...(content.sections ?? []).flatMap((s) => s.rows), ...(content.cards ?? []).flatMap((c) => c.buttons ?? [])];
    },
  };
  if (setup) {
    const { user } = await world.visitor('POST', '/owner', { name: 'Olive Owner', email: 'olive@shop.example', password: 'correct horse' });
    world.owner = user;
    await world.api('POST', '/setup', { name: 'Marigold Home', country, sample });
    world.customer = core.db.get("SELECT * FROM contacts WHERE source = 'practice'");
  }
  return world;
}
