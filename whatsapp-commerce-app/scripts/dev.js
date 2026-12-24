// For people changing the code: rebuilds the pages and restarts the server whenever a file changes.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
// Watching a file that does not exist would stop Node.
const env = existsSync(join(root, '.env')) ? ['--env-file=.env'] : [];
const run = (...args) => spawn(process.execPath, args, { cwd: root, stdio: 'inherit' });
const children = [
  run(join('node_modules', 'vite', 'bin', 'vite.js'), 'build', '--watch', '--logLevel', 'warn'),
  run('--disable-warning=ExperimentalWarning', ...env, '--watch-path=server', '--watch-path=core', 'server/index.js'),
];
const stop = () => children.forEach((child) => child.kill());
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
children.forEach((child) => child.on('exit', stop));
