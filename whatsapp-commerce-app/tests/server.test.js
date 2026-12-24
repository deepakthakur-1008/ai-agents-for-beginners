// The real web server over HTTP: sign-in, cookies, webhooks, files and pages.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { createAddress, proxies } from '../server/address.js';
import { openDatabase } from '../server/db.js';
import { freePort } from '../server/launch.js';
import { start } from '../server/start.js';
import { fakeMeta } from './helpers/meta.js';

const dataDir = mkdtempSync(join(tmpdir(), 'chatshop-'));
const quiet = { log: () => {}, info: () => {}, warn: () => {}, error: (e) => problems.push(e) };
const problems = [];
const meta = fakeMeta();
let app;
let base;
let cookie = '';

const call = async (path, { method = 'GET', body, headers = {}, as = cookie } = {}) => {
  const response = await fetch(base + path, {
    method,
    redirect: 'manual',
    headers: { ...(as && { cookie: as }), ...(body && !(body instanceof Uint8Array) && { 'content-type': 'application/json' }), ...headers },
    body: body && !(body instanceof Uint8Array) && typeof body !== 'string' ? JSON.stringify(body) : body,
  });
  const text = await response.text();
  let data = text;
  try {
    data = JSON.parse(text);
  } catch {
    // Not every answer is JSON.
  }
  return { status: response.status, data, headers: response.headers };
};

before(async () => {
  app = await start({ env: {}, port: 0, dataDir, log: quiet, fetch: meta.fetch });
  base = `http://127.0.0.1:${app.port}`;
});
after(async () => {
  await app.stop();
  rmSync(dataDir, { recursive: true, force: true });
  assert.deepEqual(problems, []);
});

test('the first visitor on this computer becomes the owner; strangers need the code', async () => {
  const owner = { name: 'Olive', email: 'olive@shop.example', password: 'correct horse' };
  const proxied = { 'x-forwarded-for': '203.0.113.5' };
  assert.equal((await call('/api/session', { headers: proxied })).data.needsCode, true);
  assert.equal((await call('/api/owner', { method: 'POST', body: owner, headers: proxied })).status, 403);
  const { status, data, headers } = await call('/api/owner', { method: 'POST', body: owner });
  assert.equal(status, 200);
  assert.ok(!('start' in data), 'the session key is only in the cookie');
  const set = headers.get('set-cookie');
  assert.match(set, /HttpOnly/);
  assert.match(set, /SameSite=Lax/);
  cookie = set.split(';')[0];
  assert.equal((await call('/api/setup', { method: 'POST', body: { name: 'Marigold Home', country: 'IN', sample: true } })).status, 200);
});

test('requests from other websites are refused', async () => {
  const { status } = await call('/api/labels', { method: 'POST', body: { name: 'x' }, headers: { origin: 'https://evil.example' } });
  assert.equal(status, 403);
  assert.equal((await call('/api/labels', { method: 'POST', body: { name: 'x' }, headers: { origin: base } })).status, 200);
});

test('files: private ones need a sign-in, and nothing can run as a page', async () => {
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
  const secret = await call('/api/media?filename=me.png', { method: 'POST', body: png, headers: { 'content-type': 'image/png' } });
  assert.equal(secret.data.kind, 'image');
  assert.equal((await call(`/media/${secret.data.id}`, { as: '' })).status, 401);
  assert.equal((await call(`/media/${secret.data.id}`)).headers.get('content-type'), 'image/png');
  const open = await call('/api/media?purpose=product&filename=vase.png', { method: 'POST', body: png, headers: { 'content-type': 'image/png' } });
  assert.equal((await call(`/media/${open.data.id}`, { as: '' })).status, 200);
  const page = await call('/api/media?filename=page.html', { method: 'POST', body: new TextEncoder().encode('<script>alert(1)</script>'), headers: { 'content-type': 'text/html' } });
  const served = await call(`/media/${page.data.id}`);
  assert.equal(served.headers.get('content-type'), 'application/octet-stream');
  assert.match(served.headers.get('content-disposition'), /^attachment/);
  assert.equal((await call('/media/..%2f..%2fchatshop.db')).status, 404);
  assert.equal((await call('/api/media', { method: 'POST', body: png, as: '' })).status, 401);
  assert.equal((await call('/admin.html', { as: '' })).status, 404, 'a page only comes with its rules');
});

test('a stranger is turned away before a large file is read', async () => {
  const status = await new Promise((done, failed) => {
    const sending = request(`${base}/api/media`, { method: 'POST', headers: { 'content-type': 'image/png', 'content-length': 500_000_000 } }, (response) => {
      done(response.statusCode);
      sending.destroy();
    });
    sending.on('error', failed);
    sending.flushHeaders();
  });
  assert.equal(status, 401);
  const long = 'x'.repeat(300_000);
  assert.equal((await call('/api/shop/quote', { method: 'POST', body: { items: [], long }, as: '' })).status, 413);
  assert.equal((await call('/api/labels', { method: 'POST', body: { name: 'Long note', long } })).status, 200);
});

test('the recording of a call can be sent by the team only', async () => {
  const send = (id, as) => call(`/api/calls/${id}/recording`, { method: 'POST', body: Uint8Array.from([0x4f, 0x67, 0x67, 0x53, 0, 2, 0, 0]), headers: { 'content-type': 'audio/ogg' }, as });
  const { calls } = (await call('/api/calls')).data;
  const answered = calls.find((c) => c.connectedAt && !c.recording);
  assert.equal((await send(answered.id, null)).status, 401);
  assert.equal((await send('call_nobody')).status, 404);
  assert.equal((await send(answered.id)).status, 200);
  const { recording } = (await call('/api/calls')).data.calls.find((c) => c.id === answered.id);
  assert.equal((await call(`/media/${recording}`)).headers.get('content-type'), 'audio/ogg');
  assert.equal((await call(`/media/${recording}`, { as: null })).status, 401);
});

test('only the owner can add a file to what the AI knows', async () => {
  const send = (as) => call('/api/ai/policies/file?filename=Returns.txt', { method: 'POST', body: new TextEncoder().encode('Within 14 days.'), headers: { 'content-type': 'text/plain' }, as });
  assert.equal((await send(null)).status, 401);
  await call('/api/team', { method: 'POST', body: { name: 'Tara', email: 'tara@shop.example', password: 'battery staple' } });
  const signedIn = await call('/api/login', { method: 'POST', body: { email: 'tara@shop.example', password: 'battery staple' }, as: null });
  assert.equal((await send(signedIn.headers.get('set-cookie').split(';')[0])).status, 403);
  const { status, data } = await send();
  assert.equal(status, 200);
  assert.deepEqual([data.title, data.text, data.state], ['Returns', 'Within 14 days.', 'ready']);
});

test('secrets are encrypted on disk', async () => {
  await call('/api/connection', { method: 'POST', body: { phoneNumberId: '111', wabaId: '222', appId: '333', accessToken: 'EAAtoken', appSecret: 'shhh' } });
  const saved = app.core.db.get("SELECT value FROM settings WHERE key = 'whatsapp'").value;
  assert.ok(!saved.includes('EAAtoken') && !saved.includes('shhh'));
  assert.ok(existsSync(join(dataDir, 'secret.key')));
  assert.ok(!readFileSync(join(dataDir, 'chatshop.db')).includes('EAAtoken'));
});

test('Meta’s webhooks: the handshake, and only signed messages count', async () => {
  app.core.settings.save('whatsapp', { mode: 'live', verifyToken: 'hello123' });
  const handshake = (token) => call(`/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=${token}&hub.challenge=42`, { as: '' });
  assert.deepEqual([(await handshake('hello123')).data, (await handshake('wrong')).status], [42, 403]);
  const body = JSON.stringify(meta.incoming({ type: 'text', text: { body: 'नमस्ते 👋' } }));
  const post = (secret) => call('/webhooks/whatsapp', { method: 'POST', body, as: '', headers: { 'x-hub-signature-256': `sha256=${createHmac('sha256', secret).update(body).digest('hex')}` } });
  assert.equal((await post('guess')).status, 401);
  assert.equal((await call('/webhooks/whatsapp', { method: 'POST', body, as: '' })).status, 401);
  assert.equal(app.core.contacts.byPhone('919811122233'), undefined);
  assert.equal((await post('shhh')).status, 200);
  await app.core.idle();
  const { data } = await call('/api/conversations?q=Real');
  assert.equal(data.conversations.length, 1);
  assert.equal(meta.sent().at(-1).interactive.type, 'button');
  app.core.settings.save('whatsapp', { mode: 'demo' });
});

test('staff see changes the moment they happen', async () => {
  assert.equal((await call('/api/events', { as: '' })).status, 401);
  const stop = new AbortController();
  const response = await fetch(`${base}/api/events`, { headers: { cookie }, signal: stop.signal });
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  assert.match((await reader.read()).value, /event: ready/);
  const label = await call('/api/labels', { method: 'POST', body: { name: 'Fresh' } });
  assert.equal(label.status, 200);
  assert.match((await reader.read()).value, /labels\.changed/);
  stop.abort();
});

test('someone who leaves the team hears nothing more, not even in a window that is still open', async () => {
  const { data } = await call('/api/team', { method: 'POST', body: { name: 'Lee', email: 'lee@shop.example', password: 'battery staple' } });
  const signedIn = await call('/api/login', { method: 'POST', body: { email: 'lee@shop.example', password: 'battery staple' }, as: null });
  const response = await fetch(`${base}/api/events`, { headers: { cookie: signedIn.headers.get('set-cookie').split(';')[0] } });
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  assert.match((await reader.read()).value, /event: ready/);
  assert.equal((await call(`/api/team/${data.id}`, { method: 'PATCH', body: { active: false } })).status, 200);
  let heard = '';
  for (let part = await reader.read(); !part.done; part = await reader.read()) heard += part.value;
  assert.match(heard, /team\.changed/);
});

test('data that was put back without its key still opens, and says which keys to enter again', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'chatshop-'));
  const run = async (key, look) => {
    const other = await start({ env: { ENCRYPTION_KEY: key }, port: 0, dataDir: dir, log: quiet, fetch: meta.fetch });
    try {
      return look(other.core);
    } finally {
      await other.stop();
    }
  };
  try {
    await run('first', ({ settings }) => settings.save('whatsapp', { accessToken: 'EAAtoken', appSecret: 'shhh', phoneNumberId: '111' }));
    await run('second', ({ settings, alerts }) => {
      assert.deepEqual([settings.get('whatsapp').accessToken, settings.get('whatsapp').phoneNumberId], ['', '111']);
      assert.match(alerts.list()[0].text, /for WhatsApp cannot be opened.*secret\.key/);
      settings.save('whatsapp', { quality: 'GREEN' });
      assert.equal(alerts.list().length, 1, 'saving something else is no reason to forget it');
    });
    await run('first', ({ settings }) => assert.equal(settings.get('whatsapp').accessToken, 'EAAtoken', 'with the right key everything is there again'));
    await run('second', ({ settings, alerts }) => {
      settings.save('whatsapp', { accessToken: 'EAAnew', appSecret: 'new' });
      assert.equal(alerts.list().length, 0);
    });
    await run('second', ({ settings }) => assert.equal(settings.get('whatsapp').accessToken, 'EAAnew'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('only one app at a time works with the same data', async () => {
  await assert.rejects(start({ env: {}, port: 0, dataDir, log: quiet, patience: 0 }), { code: 'RUNNING', port: app.port });
  assert.equal((await call('/healthz')).status, 200, 'the first one goes on');
  const dir = mkdtempSync(join(tmpdir(), 'chatshop-'));
  try {
    const first = await start({ env: {}, port: 0, dataDir: dir, log: quiet });
    await first.stop();
    await (await start({ env: {}, port: 0, dataDir: dir, log: quiet, patience: 0 })).stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the app finds a free port, and says the right address', async () => {
  const other = await freePort(app.port);
  assert.ok(other > app.port && other < app.port + 10, 'the port of the app is taken');
  assert.equal(await freePort(other), other);
  const at = (saved, port) => createAddress({ env: {}, port, load: () => saved, save: () => {} }).get();
  assert.equal(at('http://localhost:3000', 3001), 'http://localhost:3001', 'the port of today');
  assert.equal(at('https://shop.example', 3001), 'https://shop.example');
  assert.equal(at(null, 3000), 'http://localhost:3000');
});

test('stopping the app finishes what is being sent, and the rest goes out after the next start', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'chatshop-'));
  let begun;
  const slow = async (url, options) => {
    const response = await meta.fetch(url, options);
    if (begun && String(url).endsWith('/messages')) {
      begun();
      await new Promise((done) => setTimeout(done, 200));
    }
    return response;
  };
  const started = [];
  const run = async () => (started.push(await start({ env: { PUBLIC_URL: 'https://shop.example' }, port: 0, dataDir: dir, log: quiet, fetch: slow })), started.at(-1));
  const states = ({ core }) => Object.fromEntries(core.db.all('SELECT status, count(*) AS n FROM campaign_recipients GROUP BY status').map((r) => [r.status, r.n]));
  try {
    const first = await run();
    let user;
    const as = async (method, path, body) => {
      const { status, data } = await first.core.handle({ method, path, body, user, local: true });
      assert.equal(status, 200, JSON.stringify(data));
      return data;
    };
    ({ user } = await as('POST', '/owner', { name: 'Olive', email: 'olive@shop.example', password: 'correct horse' }));
    await as('POST', '/setup', { name: 'Marigold Home', country: 'IN', sample: false });
    await as('POST', '/connection', { phoneNumberId: '111', wabaId: '222', appId: '333', accessToken: 'EAAtoken', appSecret: 'shhh' });
    assert.equal((await as('POST', '/connection/live')).live, true);
    await as('POST', '/contacts/import', { rows: Array.from({ length: 25 }, (_, i) => ({ name: `Person ${i}`, phone: `+91981000${1000 + i}` })), agreed: true });
    first.core.db.run("UPDATE templates SET status = 'APPROVED'");
    const template = (await as('GET', '/templates')).find((t) => t.category === 'MARKETING' && !t.header);
    const going = new Promise((done) => (begun = done));
    await as('POST', '/campaigns', { templateId: template.id, variables: Object.fromEntries(template.variables.map((v) => [v.key, 'x'])), audience: { kind: 'all' } });
    await going;
    await first.stop();

    const second = await run();
    assert.deepEqual(states(second), { sent: 20, waiting: 5 });
    await second.core.tick();
    assert.deepEqual(states(second), { sent: 25 });
    await second.stop();
    started.length = 0;
  } finally {
    // Something went wrong above, and an app that is still running would keep the tests from ending.
    for (const other of started) await other.stop().catch(() => {});
    rmSync(dir, { recursive: true, force: true });
  }
});

test('behind a hosting service, visitors are told apart by their own address', () => {
  assert.deepEqual(proxies({}), { count: 0, header: null });
  assert.deepEqual(proxies({ RENDER: 'true' }), { count: 1, header: 'cf-connecting-ip' });
  assert.deepEqual(proxies({ FLY_APP_NAME: 'shop', TRUST_PROXY: 'false' }), { count: 0, header: null });
  assert.deepEqual(proxies({ TRUST_PROXY: 'true' }), { count: 1, header: null });
  assert.deepEqual(proxies({ TRUST_PROXY: '2' }), { count: 2, header: null });
});

test('a backup holds everything, for the owner only', async () => {
  assert.equal((await call('/download/backup', { as: '' })).status, 401);
  // A photo of exactly one block, and one that ends in the middle of a block.
  const photos = [];
  for (const size of [512, 70_001]) {
    const body = new Uint8Array(size).fill(7);
    body.set([0xff, 0xd8, 0xff]);
    photos.push([(await (await fetch(`${base}/api/media?filename=a.jpg`, { method: 'POST', headers: { cookie, 'content-type': 'image/jpeg' }, body })).json()).id, body]);
  }
  const response = await fetch(`${base}/download/backup`, { headers: { cookie } });
  assert.match(response.headers.get('content-disposition'), /chatshop-backup-\d{4}-\d\d-\d\d\.tar\.gz/);
  const folder = mkdtempSync(join(tmpdir(), 'chatshop-restored-'));
  try {
    writeFileSync(join(folder, 'copy.tar.gz'), Buffer.from(await response.arrayBuffer()));
    execFileSync('tar', ['-xzf', 'copy.tar.gz'], { cwd: folder });
    for (const [id, body] of photos) assert.deepEqual(new Uint8Array(readFileSync(join(folder, 'files', id))), body);
    const db = openDatabase(join(folder, 'chatshop.db'));
    assert.equal(db.get("SELECT email FROM users WHERE role = 'owner'").email, 'olive@shop.example');
    db.close();
    assert.deepEqual(readdirSync(dataDir).filter((name) => name.startsWith('backup')), [], 'nothing is left on the server');
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('products feed, sitemap and chat button', async () => {
  await call('/api/products', { method: 'POST', body: { name: 'Clay bowl', price: 45000 } });
  const feed = await call('/feed/products.csv', { as: '' });
  assert.match(feed.data, /^id,title,description/);
  assert.match(feed.data, /"Clay bowl".*"in stock"/);
  assert.doesNotMatch(feed.data, /vase/, 'sample products are never offered to Meta or Google');
  assert.match((await call('/sitemap.xml', { as: '' })).data, /<loc>http.*\/shop\/p\//);
  assert.match((await call('/widget.js', { as: '' })).data, /Chat with us/);
  await call('/api/settings/store', { method: 'PATCH', body: { returns: 'Within 14 days.' } });
  assert.match((await call('/shop/returns', { as: '' })).data, /<title>Returns \| Marigold Home<\/title>/);
});

test('an owner who forgot the password gets back in with the setup code', async () => {
  await call('/api/team', { method: 'POST', body: { name: 'Tara', email: 'tara@shop.example', password: 'correct horse' } });
  const reset = (values) => call('/api/owner/password', { method: 'POST', body: { email: 'olive@shop.example', password: 'battery staple', setupCode: app.core.setupCode, ...values }, as: '' });
  assert.equal((await reset({ setupCode: 'WRONG234' })).status, 403, 'also on the computer the app runs on');
  assert.equal((await reset({ setupCode: undefined })).status, 403);
  assert.equal((await reset({ email: 'tara@shop.example' })).status, 400, 'only for an owner');
  assert.equal((await reset({ password: 'short' })).status, 400);
  assert.equal((await call('/api/home')).status, 200, 'nothing has changed so far');
  const { status, headers } = await reset({ setupCode: ` ${app.core.setupCode.toLowerCase()}` });
  assert.equal(status, 200);
  assert.equal((await call('/api/home')).status, 401, 'whoever was signed in has to sign in again');
  cookie = headers.get('set-cookie').split(';')[0];
  assert.equal((await call('/api/home')).status, 200);
  const signIn = async (password) => (await call('/api/login', { method: 'POST', body: { email: 'olive@shop.example', password }, as: '' })).status;
  assert.deepEqual([await signIn('correct horse'), await signIn('battery staple')], [401, 200]);
  assert.equal((await call('/api/me/password', { method: 'POST', body: { current: 'battery staple', next: 'correct horse' } })).status, 200);
});

test('signing out ends the session, and wrong passwords are slowed down', async () => {
  const { headers } = await call('/api/login', { method: 'POST', body: { email: 'olive@shop.example', password: 'correct horse' }, as: '' });
  const other = headers.get('set-cookie').split(';')[0];
  assert.equal((await call('/api/home', { as: other })).status, 200);
  await call('/api/logout', { method: 'POST', as: other });
  assert.equal((await call('/api/home', { as: other })).status, 401);
  const attempts = [];
  for (let i = 0; i < 12; i++) attempts.push((await call('/api/login', { method: 'POST', body: { email: 'olive@shop.example', password: `guess ${i}` }, as: '' })).status);
  assert.equal(attempts[0], 401);
  assert.equal(attempts.at(-1), 429);
  const sly = await call('/api/login', { method: 'POST', body: { email: 'olive@shop.example', password: 'guess' }, as: '', headers: { null: '203.0.113.9', 'x-real-ip': '203.0.113.9', 'x-forwarded-for': '203.0.113.9' } });
  assert.equal(sly.status, 429, 'nobody gets new tries by claiming to be somewhere else');
});
