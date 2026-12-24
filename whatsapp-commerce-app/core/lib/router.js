import { AppError, fail, isKey, isObject } from './util.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** Counts attempts per visitor, so nobody can guess passwords or codes, or flood the shop. */
function createLimiter(now) {
  const hits = new Map();
  return (key, max, minutes) => {
    if (hits.size > 5000) for (const [k, times] of hits) if (times.at(-1) < now() - 60 * MINUTE) hits.delete(k);
    const recent = (hits.get(key) ?? []).filter((at) => at > now() - minutes * MINUTE);
    if (recent.length >= max) fail('Too many tries. Please wait a few minutes.', { status: 429, code: 'slow_down' });
    recent.push(now());
    hits.set(key, recent);
  };
}

/**
 * The answer to a request can get lost on its way back. Whoever tries again sends the same key, and gets the answer of the first time.
 * So nobody gets a message or a broadcast twice because the connection dropped.
 */
function createMemory(now) {
  const answers = new Map();
  return async (key, body, work) => {
    for (let known = answers.get(key); known; known = answers.get(key)) {
      const answer = await known.answer;
      if (answer.status === 200 && known.at > now() - HOUR) {
        return known.body === body ? answer : refusal(new AppError('This had already gone through when the connection dropped. Have a look before you send it again.', { status: 409, code: 'already_done' }));
      }
      // It did not work the first time, so this is a new try.
      if (answers.get(key) === known) answers.delete(key);
    }
    for (const [old, { at }] of answers) {
      if (at > now() - HOUR && answers.size < 500) break;
      answers.delete(old);
    }
    const answer = work();
    answers.set(key, { at: now(), body, answer });
    return answer;
  };
}

const refusal = ({ status, message, code }) => ({ status, data: { error: { message, code } } });

const readable = (part) => {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
};

/**
 * Routes are rows of [method, path, who, handler, limit].
 * who: "public", "staff" (anyone signed in) or "owner". limit: [tries, minutes] per visitor.
 */
export function createRouter(routes, { now, log }) {
  const limiter = createLimiter(now);
  const memory = createMemory(now);
  const table = routes.map(([method, path, who, handler, limit]) => ({
    method,
    who,
    handler,
    limit,
    path,
    pattern: new RegExp(`^${path.replace(/:(\w+)/g, '(?<$1>[^/]+)')}$`),
  }));

  async function answer({ method, path, query = {}, body = {}, user = null, token = null, ip = '', local = false }) {
    try {
      const matches = table.filter((route) => route.pattern.test(path));
      const route = matches.find((r) => r.method === method);
      if (!route) fail('That page was not found.', { status: 404, code: 'not_found' });
      if (route.who !== 'public' && !user) fail('Please sign in.', { status: 401, code: 'signed_out' });
      if (route.who === 'owner' && user.role !== 'owner') fail('Only an owner can do this.', { status: 403, code: 'owner_only' });
      if (route.limit) limiter(`${route.path}|${ip}`, ...route.limit);
      if (body && !isObject(body)) fail('That could not be read.', { code: 'unreadable' });
      const params = Object.fromEntries(Object.entries(path.match(route.pattern).groups ?? {}).map(([k, v]) => [k, readable(v)]));
      const data = await route.handler({ params, query, body: body ?? {}, user, token, local });
      return { status: 200, data: data ?? { ok: true } };
    } catch (error) {
      if (error instanceof AppError) return refusal(error);
      log.error(error);
      return refusal({ status: 500, message: 'Something went wrong. Please try again.', code: 'server' });
    }
  }

  /** `key` stands for one wish of someone who is signed in, such as sending one broadcast. */
  return async function handle({ key, ...request }) {
    const { method, path, body, user } = request;
    if (!user || method === 'GET' || !isKey(key)) return answer(request);
    return memory(`${user.id} ${method} ${path} ${key}`, JSON.stringify(body), () => answer(request));
  };
}
