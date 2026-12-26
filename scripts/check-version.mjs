import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8').trim();
const version = read('version.txt').replace(/^v/, '');
const lock = JSON.parse(read('package-lock.json'));
for (const [file, actual] of Object.entries({
  'package.json': JSON.parse(read('package.json')).version,
  'package-lock.json': lock.version,
  'package-lock.json packages[""]': lock.packages[''].version,
  'server/resource/version.txt': read('server/resource/version.txt').replace(/^v/, ''),
})) {
  if (actual !== version) throw new Error(`${file} 版本 ${actual} 与 version.txt 的 ${version} 不一致`);
}
