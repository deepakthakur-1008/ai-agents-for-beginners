import { existsSync } from 'node:fs';
import { freePort, openPage } from './launch.js';
import { start } from './start.js';

if (existsSync('.env')) process.loadEnvFile('.env');
const { PORT, HOST } = process.env;
const wanted = Number(PORT) || 3000;
// The file for starting with a double click asks for this.
const open = process.argv.includes('--open');

try {
  // If nobody asked for a certain port, any free one will do.
  const app = await start({ port: PORT ? wanted : await freePort(wanted, HOST), patience: open ? 0 : 10_000 });
  console.log(`\n  ChatShop is running.\n\n  Open  ${app.address.get()}/admin\n`);
  console.log(`  Setup code: ${app.core.setupCode}\n  You only need it ${app.core.users.exists() ? 'if you forget the password of the owner' : 'to create your account from another computer'}.\n`);
  if (open) openPage(`http://localhost:${app.port}/admin`);
  // Windows calls it SIGHUP when somebody closes the window.
  for (const signal of ['SIGINT', 'SIGTERM', ...(process.platform === 'win32' ? ['SIGHUP'] : [])]) {
    process.once(signal, async () => {
      await app.stop();
      process.exit(0);
    });
  }
} catch (error) {
  const page = error.code === 'RUNNING' && error.port && `http://localhost:${error.port}/admin`;
  if (error.code === 'RUNNING') console.error(`\n  ChatShop is already running${page ? `.\n\n  Open  ${page}` : ' in another window.'}\n`);
  else if (error.code === 'EADDRINUSE') console.error(`\n  Another program is already using port ${wanted}. Choose another number for PORT.\n`);
  else console.error(error);
  if (open && page) await openPage(page);
  process.exit(open && page ? 0 : 1);
}
