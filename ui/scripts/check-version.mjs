import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const version = readFileSync(path.join(repoRoot, 'version.txt'), 'utf8').trim().replace(/^v/, '');
const pkg = JSON.parse(readFileSync(path.join(repoRoot, 'ui', 'package.json'), 'utf8'));
if (pkg.version !== version) {
  console.error(`package.json version (${pkg.version}) does not match version.txt (${version})`);
  process.exit(1);
}
