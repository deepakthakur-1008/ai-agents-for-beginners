import { start } from './start.js';

try {
  const app = await start();
  const address = app.address.get();
  console.log(`\n  ChatShop is running.\n\n  Open  ${address}/admin\n`);
  console.log(`  Setup code: ${app.core.setupCode}\n  You only need it ${app.core.users.exists() ? 'if you forget the password of the owner' : 'to create your account from another computer'}.\n`);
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
