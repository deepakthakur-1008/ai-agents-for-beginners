import { start } from './start.js';

try {
  const app = await start();
  const address = app.address.get();
  console.log(`\n  ChatShop is running.\n\n  Open  ${address}/admin\n`);
  if (!app.core.users.exists()) console.log(`  Setup code (only needed from another computer): ${app.core.setupCode}\n`);
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, async () => {
      await app.stop();
      process.exit(0);
    });
  }
} catch (error) {
  if (error.code === 'EADDRINUSE') console.error(`Another program is already using this port. Try: PORT=3001 npm start`);
  else console.error(error);
  process.exit(1);
}
