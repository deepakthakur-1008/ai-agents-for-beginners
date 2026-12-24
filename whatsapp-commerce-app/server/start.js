import { mkdirSync } from 'node:fs';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCore } from '../core/index.js';
import { newCode } from '../core/lib/util.js';
import { migrate } from '../core/schema.js';
import { behindProxy, createAddress } from './address.js';
import { createApp } from './app.js';
import { openDatabase } from './db.js';
import { createSecrets, passwords } from './secrets.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Puts everything together and starts listening. */
export async function start({ env = process.env, port = Number(env.PORT) || 3000, dataDir = resolve(root, env.DATA_DIR ?? 'data'), dev = null, log = console, ...extra } = {}) {
  mkdirSync(join(dataDir, 'files'), { recursive: true });
  const db = openDatabase(join(dataDir, 'chatshop.db'));
  const pathOf = (id) => join(dataDir, 'files', id.replace(/[^a-z0-9_]/gi, ''));
  const files = {
    path: pathOf,
    put: (id, bytes) => writeFile(pathOf(id), bytes),
    get: async (id) => new Uint8Array(await readFile(pathOf(id))),
    remove: (id) => rm(pathOf(id), { force: true }),
    /** A complete copy of the database, safe to make while the app is running. */
    async backup() {
      const target = join(dataDir, 'backup.db');
      await rm(target, { force: true });
      db.run('VACUUM INTO ?', target);
      return target;
    },
  };

  migrate(db);
  const address = createAddress({
    env,
    port,
    load: () => db.get("SELECT value FROM settings WHERE key = 'address'")?.value ?? null,
    save: (url) => db.run("INSERT INTO settings (key, value) VALUES ('address', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", url),
  });
  const core = createCore({
    db,
    files,
    secrets: createSecrets(dataDir, env.ENCRYPTION_KEY),
    passwords,
    assets: async (name) => new Uint8Array(await readFile(join(root, 'core', 'photos', name))),
    publicUrl: () => address.get(),
    setupCode: env.SETUP_CODE || newCode(8),
    log,
    ...extra,
  });
  core.recover();

  const app = createApp({ core, address, files, distDir: join(root, 'web', 'dist'), trustProxy: behindProxy(env), dev });
  const server = await new Promise((done, failed) => {
    const listening = app.listen(port, env.HOST ?? '0.0.0.0', (error) => (error ? failed(error) : done(listening)));
  });
  const timer = setInterval(() => core.tick(), 1000);

  async function stop() {
    clearInterval(timer);
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    await core.idle();
    db.close();
  }
  return { core, server, port: server.address().port, address, stop };
}
