import { AppError, fail, isObject } from './util.js';

const MINUTE = 60_000;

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
  const table = routes.map(([method, path, who, handler, limit]) => ({
    method,
    who,
    handler,
    limit,
    path,
    pattern: new RegExp(`^${path.replace(/:(\w+)/g, '(?<$1>[^/]+)')}$`),
  }));

  return async function handle({ method, path, query = {}, body = {}, user = null, token = null, ip = '', local = false }) {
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
      if (error instanceof AppError) return { status: error.status, data: { error: { message: error.message, code: error.code } } };
      log.error(error);
      return { status: 500, data: { error: { message: 'Something went wrong. Please try again.', code: 'server' } } };
    }
  };
}
