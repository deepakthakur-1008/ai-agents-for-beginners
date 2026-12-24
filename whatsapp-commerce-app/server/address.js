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
  let learned = fixed ?? load() ?? `http://localhost:${port}`;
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
      if (/^http:\/\/(localhost|127\.)/.test(address) && learned.startsWith('https://')) return;
      learned = address;
      save(address);
    },
  };
}

/** Behind a hosting service, visitors' own addresses arrive in a header set by its proxy. */
export const behindProxy = (env) =>
  env.TRUST_PROXY ? env.TRUST_PROXY === 'true' : Boolean(env.RENDER || env.RAILWAY_ENVIRONMENT || env.FLY_APP_NAME || env.CODESPACES);
