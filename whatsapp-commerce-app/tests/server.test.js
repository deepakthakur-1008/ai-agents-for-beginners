// The real web server over HTTP: sign-in, cookies, webhooks, files and pages.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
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

test('a backup is a real copy, for the owner only', async () => {
  assert.equal((await call('/download/backup', { as: '' })).status, 401);
  const response = await fetch(`${base}/download/backup`, { headers: { cookie } });
  assert.match(await response.text(), /^SQLite format 3/);
});

test('products feed, sitemap and chat button', async () => {
  await call('/api/products', { method: 'POST', body: { name: 'Clay bowl', price: 45000 } });
  const feed = await call('/feed/products.csv', { as: '' });
  assert.match(feed.data, /^id,title,description/);
  assert.match(feed.data, /"Clay bowl".*"in stock"/);
  assert.doesNotMatch(feed.data, /vase/, 'sample products are never offered to Meta or Google');
  assert.match((await call('/sitemap.xml', { as: '' })).data, /<loc>http.*\/shop\/p\//);
  assert.match((await call('/widget.js', { as: '' })).data, /Chat with us/);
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
});
