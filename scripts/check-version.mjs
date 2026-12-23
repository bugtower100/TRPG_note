import { readFileSync } from 'node:fs';

const version = readFileSync('version.txt', 'utf8').trim().replace(/^v/, '');
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
if (pkg.version !== version) {
  console.error(`package.json version (${pkg.version}) does not match version.txt (${version})`);
  process.exit(1);
}
