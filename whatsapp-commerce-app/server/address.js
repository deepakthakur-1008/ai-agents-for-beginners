const ON_THIS_COMPUTER = /^http:\/\/(localhost|127\.)/;

/**
 * Works out the web address customers use, for links in messages. A hosting service usually says so in an
 * environment variable. Otherwise the address the owner is using is remembered. It is never taken from a
 * stranger's request, because that would let them put their own address into messages to customers.
 */
export function createAddress({ env, port, load, save }) {
  const tidy = (url) => url.trim().replace(/\/+$/, '');
  const fixed =
    (env.PUBLIC_URL && tidy(env.PUBLIC_URL)) ||
    (env.RENDER_EXTERNAL_URL && tidy(env.RENDER_EXTERNAL_URL)) ||
    (env.RAILWAY_PUBLIC_DOMAIN && `https://${tidy(env.RAILWAY_PUBLIC_DOMAIN)}`) ||
    (env.FLY_APP_NAME && `https://${env.FLY_APP_NAME}.fly.dev`) ||
    (env.CODESPACE_NAME && `https://${env.CODESPACE_NAME}-${port}.${env.GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN ?? 'app.github.dev'}`) ||
    null;
  const saved = load();
  // On the computer itself the port can be another one after each start.
  let learned = fixed ?? (saved && !ON_THIS_COMPUTER.test(saved) ? saved : `http://localhost:${port}`);
  return {
    get: () => learned,
    learnFromOwner(request) {
      if (fixed) return;
      const host = request.headers['x-forwarded-host'] ?? request.headers.host;
      if (!host || !/^[\w.-]+(:\d+)?$/.test(host)) return;
      const secure = request.secure || request.headers['x-forwarded-proto'] === 'https';
      const address = `${secure ? 'https' : 'http'}://${host}`;
      if (address === learned) return;
      // Opening the app on the computer itself does not change the address customers use.
      if (ON_THIS_COMPUTER.test(address) && learned.startsWith('https://')) return;
      learned = address;
      save(address);
    },
  };
}

// Each of these services writes the visitor's own address into this header, over anything the visitor sent.
const HOSTS = [
  ['RENDER', 'cf-connecting-ip'],
  ['RAILWAY_ENVIRONMENT', 'x-real-ip'],
  ['FLY_APP_NAME', 'fly-client-ip'],
];

/**
 * Behind a proxy every connection seems to come from the same place. This says how many proxies to look
 * past, and in which header the hosting service puts the visitor's address. TRUST_PROXY is "true", "false" or a number.
 */
export function proxies(env) {
  const host = HOSTS.find(([name]) => env[name]);
  const count = env.TRUST_PROXY ? Number(env.TRUST_PROXY.replace('true', '1')) || 0 : Number(Boolean(host || env.CODESPACES));
  return { count, header: count && host ? host[1] : null };
}
