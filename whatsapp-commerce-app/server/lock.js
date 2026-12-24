// One app for each data folder.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const BUSY = 5;

/**
 * Only one app at a time may use a data folder, because two would send everything twice. The lock ends with the
 * program, even after a crash. After a restart the old one may still be finishing, so this waits as long as you say.
 */
export function lock(dataDir, patience) {
  const portFile = join(dataDir, 'port.txt');
  const raw = new DatabaseSync(join(dataDir, 'lock.db'));
  try {
    raw.exec(`PRAGMA busy_timeout = ${patience}; BEGIN EXCLUSIVE`);
  } catch (error) {
    raw.close();
    if (error.errcode !== BUSY) throw error;
    const port = existsSync(portFile) ? Number(readFileSync(portFile, 'utf8')) : null;
    throw Object.assign(new Error('The app is already running with this data folder.'), { code: 'RUNNING', port });
  }
  return {
    /** So that a second start can say where the app already runs. */
    tell: (port) => writeFileSync(portFile, String(port)),
    release: () => raw.close(),
  };
}
