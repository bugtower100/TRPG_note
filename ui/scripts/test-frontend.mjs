import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const dir = path.resolve('tests');
const files = readdirSync(dir).filter((name) => name.endsWith('.test.mjs')).sort().map((name) => path.join('tests', name));
const result = spawnSync(process.execPath, ['--import', './tests/register-typescript.mjs', '--test', ...files], { stdio: 'inherit' });
process.exit(result.status ?? 1);
