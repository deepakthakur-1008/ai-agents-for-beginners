import { createHmac, timingSafeEqual } from 'node:crypto';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import compression from 'compression';
import express from 'express';
import QRCode from 'qrcode';
import { AppError, fail } from '../core/lib/util.js';
import { createPages } from './pages.js';

// Only these are shown inside the browser. Everything else is downloaded, so a file can never run as a page.
const SHOWN = /^(image\/(jpeg|png|webp|gif)|audio\/[\w.+-]+|video\/(mp4|3gpp|webm))$/;
const PAGE_POLICY = [
  "default-src 'self'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "script-src 'self'",
  "connect-src 'self'",
  "frame-ancestors 'self'",
  "base-uri 'none'",
  "form-action 'self'",
].join('; ');

const cookieOf = (request) => request.headers.cookie?.match(/(?:^|;\s*)session=([a-z0-9]+)/)?.[1] ?? null;
const THIS_COMPUTER = /^(::1|(::ffff:)?127\.\d+\.\d+\.\d+)$/;

export function createApp({ core, address, files, distDir, proxies = { count: 0, header: null } }) {
  const app = express();
  const pages = createPages(core, distDir);
  const visitor = (request) => (proxies.header && request.headers[proxies.header]) || request.ip;
  // A proxy on this computer makes strangers look local.
  const isLocal = (request) => !proxies.count && !request.headers['x-forwarded-for'] && THIS_COMPUTER.test(request.socket.remoteAddress ?? '');
  app.disable('x-powered-by');
  app.set('trust proxy', proxies.count || false);
  app.use((request, response, next) => {
    response.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin' });
    if (request.secure) response.set('Strict-Transport-Security', 'max-age=31536000');
    next();
  });
  app.use(compression({ filter: (request, response) => request.path !== '/api/events' && compression.filter(request, response) }));

  const say = (response, error) => {
    if (error instanceof AppError) return response.status(error.status).json({ error: { message: error.message, code: error.code } });
    core.log.error(error);
    return response.status(500).json({ error: { message: 'Something went wrong. Please try again.', code: 'server' } });
  };

  app.get('/healthz', (_, response) => response.type('text').send('ok'));

  // ---- Meta and payment companies

  const raw = express.raw({ type: () => true, limit: '5mb' });
  const bytesOf = (request) => (request.body instanceof Uint8Array ? request.body : Buffer.alloc(0));

  app.get('/webhooks/whatsapp', (request, response) => {
    const { verifyToken } = core.settings.get('whatsapp');
    const { 'hub.mode': mode, 'hub.verify_token': token, 'hub.challenge': challenge } = request.query;
    if (mode === 'subscribe' && verifyToken && token === verifyToken) return response.type('text').send(String(challenge));
    return response.sendStatus(403);
  });

  app.post('/webhooks/whatsapp', raw, (request, response) => {
    const { appSecret } = core.settings.get('whatsapp');
    const given = Buffer.from(String(request.headers['x-hub-signature-256'] ?? ''));
    const expected = Buffer.from(`sha256=${createHmac('sha256', appSecret).update(bytesOf(request)).digest('hex')}`);
    if (!appSecret || given.length !== expected.length || !timingSafeEqual(given, expected)) return response.sendStatus(401);
    try {
      core.webhook(JSON.parse(request.body.toString('utf8')));
      return response.sendStatus(200);
    } catch (error) {
      // Anything but 200 makes Meta send the message again later.
      core.log.error(error);
      return response.sendStatus(500);
    }
  });

  for (const [name, header] of [['razorpay', 'x-razorpay-signature'], ['stripe', 'stripe-signature']]) {
    app.post(`/webhooks/${name}`, raw, async (request, response) => {
      try {
        await core.payments[`${name}Webhook`](bytesOf(request).toString('utf8'), request.headers[header]);
        response.sendStatus(200);
      } catch (error) {
        say(response, error);
      }
    });
  }

  // ---- The API

  app.use('/api', async (request, response, next) => {
    response.set('Cache-Control', 'no-store');
    // A page on another website must not be able to act as someone who is signed in here.
    const { origin } = request.headers;
    if (origin && request.method !== 'GET') {
      const host = request.headers['x-forwarded-host'] ?? request.headers.host;
      if (URL.parse(origin)?.host !== host) return response.status(403).json({ error: { message: 'This request came from another website.', code: 'origin' } });
    }
    request.token = cookieOf(request);
    request.person = await core.users.fromToken(request.token);
    if (request.person?.role === 'owner') address.learnFromOwner(request);
    return next();
  });

  app.get('/api/events', (request, response) => {
    if (!request.person) return response.sendStatus(401);
    response.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' });
    response.write('retry: 2000\n\nevent: ready\ndata: {}\n\n');
    // Someone who has signed out or left the team since then gets no more news.
    const check = async () => {
      if (await core.users.fromToken(request.token)) response.write(': still here\n\n');
      else response.end();
    };
    const stop = core.subscribe(({ type, data }) => {
      response.write(`event: update\ndata: ${JSON.stringify({ type, data })}\n\n`);
      if (type === 'team.changed') check();
    });
    const pulse = setInterval(check, 25_000);
    response.on('close', () => {
      clearInterval(pulse);
      stop();
    });
    return undefined;
  });

  /** Takes a file from someone who is signed in. Nobody else gets to fill the memory with one. */
  const takeFile = (path, save, { ownerOnly = false } = {}) =>
    app.post(
      path,
      (request, response, next) => {
        if (!request.person) return response.sendStatus(401);
        if (ownerOnly && request.person.role !== 'owner') fail('Only the owner can do this.', { status: 403 });
        return next();
      },
      express.raw({ type: () => true, limit: '101mb' }),
      async (request, response) => response.json(await save(request, new Uint8Array(bytesOf(request)), request.headers['content-type'])),
    );
  takeFile('/api/media', ({ query }, bytes, mime) => core.media.upload(bytes, { mime, filename: query.filename, purpose: query.purpose }));
  takeFile('/api/calls/:id/recording', ({ params }, bytes, mime) => core.calls.keepRecording(params.id, bytes, mime));
  takeFile('/api/ai/policies/file', ({ query }, bytes, mime) => core.ai.policies.addFile(bytes, { mime, filename: query.filename }), { ownerOnly: true });

  app.get('/api/qr', async (request, response) => {
    const text = String(request.query.text ?? '').slice(0, 1000);
    if (!text) return response.sendStatus(400);
    const code = await QRCode.toString(text, { type: 'svg', margin: 1 }).catch(() => null);
    return code ? response.type('svg').send(code) : response.sendStatus(400);
  });

  const smallBody = express.json({ limit: '200kb' });
  const largeBody = express.json({ limit: '6mb' });
  app.use('/api', (request, response, next) => (request.person ? largeBody : smallBody)(request, response, next), async (request, response) => {
    const { status, data } = await core.handle({
      method: request.method,
      path: request.path,
      // The same name twice makes a list. The last one counts.
      query: Object.fromEntries(Object.entries(request.query).map(([name, value]) => [name, [value].flat().at(-1)])),
      body: request.body,
      user: request.person,
      token: request.token,
      key: request.headers['x-request-key'],
      ip: visitor(request),
      local: isLocal(request),
    });
    if (status === 200 && data.start) {
      const { token, maxAge } = data.start;
      delete data.start;
      response.cookie('session', token, { httpOnly: true, sameSite: 'lax', secure: request.secure, maxAge, path: '/' });
    }
    if (status === 200 && data.signedOut) response.clearCookie('session', { path: '/' });
    response.status(status).json(data);
  });

  // ---- Files

  app.get('/media/:id', async (request, response) => {
    let file;
    try {
      file = core.media.row(request.params.id);
    } catch {
      return response.sendStatus(404);
    }
    if (!file.is_public && !(await core.users.fromToken(cookieOf(request)))) return response.sendStatus(401);
    const shown = SHOWN.test(file.mime);
    const name = encodeURIComponent(file.filename ?? file.id);
    return response.sendFile(files.path(file.id), {
      headers: {
        'Content-Type': shown ? file.mime : 'application/octet-stream',
        'Content-Disposition': `${shown && !('download' in request.query) ? 'inline' : 'attachment'}; filename*=UTF-8''${name}`,
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Cache-Control': `${file.is_public ? 'public' : 'private'}, max-age=31536000, immutable`,
      },
    });
  });

  app.get('/feed/products.csv', (_, response) => response.type('text/csv').send(core.products.feed()));
  app.get('/widget.js', (_, response) => response.set('Cache-Control', 'public, max-age=300').type('js').send(pages.widget()));
  app.get('/sitemap.xml', (_, response) => response.type('xml').send(pages.sitemap()));
  app.get('/robots.txt', (_, response) =>
    response.type('text').send(`User-agent: *\nDisallow: /admin\nDisallow: /phone\nDisallow: /api\nSitemap: ${core.publicUrl()}/sitemap.xml\n`));

  app.get('/pay/:token', async (request, response) => {
    const order = core.orders.byToken(request.params.token);
    if (!order) return response.redirect('/shop');
    try {
      return response.redirect(303, (await core.payments.link(order)) ?? `/shop/order/${order.token}`);
    } catch (error) {
      core.log.warn(error.message);
      return response.redirect(303, `/shop/order/${order.token}?problem=payment`);
    }
  });

  app.get('/download/backup', async (request, response) => {
    const person = await core.users.fromToken(cookieOf(request));
    if (person?.role !== 'owner') return response.sendStatus(401);
    const archive = files.backup();
    response.attachment(`chatshop-backup-${new Date(core.now()).toISOString().slice(0, 10)}.tar.gz`);
    // Photos and sound are small already, so there is little to gain from trying hard.
    return pipeline(archive, createGzip({ level: 1 }), response).catch((error) => {
      if (error.code !== 'ERR_STREAM_PREMATURE_CLOSE') core.log.error(error);
    });
  });

  // ---- Pages

  const missing = (_, response) => response.status(404).type('text').send('Page not found');
  // The bare pages, without the rules and the shop's own title that are added below.
  app.get(/^\/\w+\.html$/, missing);
  app.use('/assets', express.static(join(distDir, 'assets'), { immutable: true, maxAge: '1y' }));
  app.use(express.static(distDir, { index: false, maxAge: '1h', extensions: [] }));

  const page = (response, html, status = 200) => response.status(status).set({ 'Content-Security-Policy': PAGE_POLICY, 'Cache-Control': 'no-cache' }).type('html').send(html);
  app.get('/', (_, response) => response.redirect(core.settings.get('store').ready ? '/shop' : '/admin'));
  app.get(/^\/shop(\/.*)?$/, (request, response) => {
    if (!core.settings.get('store').ready) return response.redirect('/admin');
    const { html, status } = pages.shop(request.path);
    return page(response, html, status);
  });
  app.get(/^\/admin(\/.*)?$/, (_, response) => page(response, pages.plain('admin')));
  app.get('/phone', (_, response) => page(response, pages.plain('phone')));
  app.use(missing);
  app.use((error, _request, response, next) => {
    if (response.headersSent) return next(error);
    if (error instanceof AppError) return say(response, error);
    if (error.type === 'entity.too.large') return response.status(413).json({ error: { message: 'That file is too big.', code: 'too_big' } });
    if (error.status && error.status < 500) return response.status(error.status).json({ error: { message: 'That request could not be read.', code: 'invalid' } });
    return say(response, error);
  });
  return app;
}
