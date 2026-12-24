import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createCore } from '../core/index.js';
import { newCode, newToken } from '../core/lib/util.js';
import { migrate } from '../core/schema.js';
import { createAddress, proxies } from './address.js';
import { createApp } from './app.js';
import { backup } from './backup.js';
import { openDatabase } from './db.js';
import { lock } from './lock.js';
import { createSecrets, passwords } from './secrets.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Puts everything together and starts listening. */
export async function start({ env = process.env, port = Number(env.PORT) || 3000, dataDir = resolve(root, env.DATA_DIR ?? 'data'), log = console, patience = 10_000, ...extra } = {}) {
  mkdirSync(join(dataDir, 'files'), { recursive: true });
  const mine = lock(dataDir, patience);
  // Left behind when the app stopped in the middle of a backup.
  for (const name of readdirSync(dataDir)) if (/^backup(-\w+)?\.db$/.test(name)) rmSync(join(dataDir, name));
  const db = openDatabase(join(dataDir, 'chatshop.db'));
  const pathOf = (id) => join(dataDir, 'files', id.replace(/[^a-z0-9_]/gi, ''));
  const files = {
    path: pathOf,
    put: (id, bytes) => writeFile(pathOf(id), bytes),
    get: async (id) => new Uint8Array(await readFile(pathOf(id))),
    remove: (id) => rm(pathOf(id), { force: true }),
    backup: () => backup(db, { copy: join(dataDir, `backup-${newToken(8)}.db`), pathOf }),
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

  const app = createApp({ core, address, files, distDir: join(root, 'web', 'dist'), proxies: proxies(env) });
  const server = await new Promise((done, failed) => {
    const listening = app.listen(port, env.HOST ?? '0.0.0.0', (error) => (error ? failed(error) : done(listening)));
  });
  mine.tell(server.address().port);
  const timer = setInterval(() => core.tick().catch((error) => log.error(error)), 1000);

  /** Takes nothing new, but finishes what is being sent. Hosting services usually wait 10 seconds before they pull the plug. */
  async function stop() {
    clearInterval(timer);
    const closed = new Promise((done) => server.close(done));
    await Promise.race([core.idle(), sleep(8000, null, { ref: false })]);
    server.closeAllConnections();
    await closed;
    db.close();
    mine.release();
  }
  return { core, server, port: server.address().port, address, stop };
}
