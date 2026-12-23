import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const outputPath = path.join(repoRoot, 'openapi', 'openapi.json');

fs.mkdirSync(path.dirname(outputPath), { recursive: true });

const result = spawnSync(
  'go',
  ['run', '.', '--export-openapi', path.join('openapi', 'openapi.json')],
  {
    cwd: repoRoot,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  }
);

if (result.status !== 0) {
  process.exit(result.status ?? 1);
}

if (!fs.existsSync(outputPath)) {
  console.error(`OpenAPI export not found: ${outputPath}`);
  process.exit(1);
}
