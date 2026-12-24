// For starting the app on your own computer: a free port, and the browser.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';

const PORTS = 10;

const isFree = (port, host) =>
  new Promise((done) => {
    const probe = createServer().once('error', () => done(false));
    probe.listen(port, host, () => probe.close(() => done(true)));
  });

/** This port, or the next one that no other program uses. */
export async function freePort(port, host = '0.0.0.0') {
  for (let next = port; next < port + PORTS; next++) if (await isFree(next, host)) return next;
  return port;
}

/**
 * Opens a page in the browser of this computer. If that does not work, the address is still on the screen.
 * A program that ends right afterwards has to wait for this, or Windows stops the command half way.
 */
export async function openPage(page) {
  const windows = process.platform === 'win32';
  const command = windows ? 'start ""' : process.platform === 'darwin' ? 'open' : 'xdg-open';
  const child = spawn(`${command} "${page}"`, { shell: true, stdio: 'ignore', windowsHide: true, detached: !windows });
  child.unref();
  await Promise.race([once(child, 'exit').catch(() => {}), sleep(3000)]);
}
