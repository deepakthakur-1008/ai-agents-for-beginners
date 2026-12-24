// Says in plain words that this Node.js is too old for the app.
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 13)) {
  console.error(`\n  This app needs Node.js 22.13 or newer. You have ${process.versions.node}.\n  Get the latest from https://nodejs.org\n`);
  process.exit(1);
}
