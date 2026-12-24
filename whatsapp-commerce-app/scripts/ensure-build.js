// Runs before "npm start" and "npm test": builds the web pages if they are missing or out of date.
import './check-node.js';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const newest = (path) => {
  const info = statSync(path);
  if (!info.isDirectory()) return info.mtimeMs;
  return Math.max(0, ...readdirSync(path).map((name) => newest(join(path, name))));
};
const built = join(root, 'web', 'dist', 'admin.html');
const vite = join(root, 'node_modules', 'vite', 'bin', 'vite.js');
const sources = ['web/src', 'web/public', 'web/admin.html', 'web/shop.html', 'web/phone.html', 'core/lib', 'vite.config.ts'].map((p) => join(root, p));
const upToDate = existsSync(built) && sources.every((path) => !existsSync(path) || newest(path) <= statSync(built).mtimeMs);

if (!upToDate && existsSync(vite)) {
  console.log('  Preparing the pages. This takes a few seconds the first time.');
  const { status } = spawnSync(process.execPath, [vite, 'build', '--logLevel', 'warn'], { cwd: root, stdio: 'inherit' });
  if (status) process.exit(status);
} else if (!existsSync(built)) {
  console.error('\n  Run "npm install" first.\n');
  process.exit(1);
}
