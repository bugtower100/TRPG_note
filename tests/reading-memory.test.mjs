import test from 'node:test';
import assert from 'node:assert/strict';
import { createReadingMemory, restoreScroll } from '../src/features/prep-documents/readingMemory.ts';

const records = new Map();
Object.defineProperty(globalThis, 'localStorage', { value: {
  getItem: key => records.get(key) ?? null,
  setItem: (key, value) => records.set(key, value),
  removeItem: key => records.delete(key),
} });

const host = { clientWidth: 500, scrollWidth: 700, scrollLeft: 50, getBoundingClientRect: () => ({ top: 100 }) };
const sheet = { getBoundingClientRect: () => ({ top: -100, height: 800 }) };

test('同一用户和模组恢复标签、当前文档、各自的页码和缩放', () => {
  const memory = createReadingMemory('gm', 'a');
  memory.setTabs(['word', 'pdf'], 'word');
  memory.remember('pdf', 8, host, sheet, 1.2);
  memory.remember('word', 12, host, sheet);
  memory.flush();
  const saved = createReadingMemory('gm', 'a');
  assert.deepEqual(saved.tabs, ['word', 'pdf']);
  assert.equal(saved.selected, 'word');
  assert.deepEqual(saved.position('pdf'), { page: 8, offset: 0.25, left: 0.25, scale: 1.2 });
  assert.equal(saved.position('word').page, 12);
  assert.equal(saved.position('word').scale, undefined);
  assert.deepEqual(createReadingMemory('gm', 'b').tabs, []);
  assert.deepEqual(createReadingMemory('other', 'a').tabs, []);

  const resized = { ...host, scrollTop: 0, scrollWidth: 900 };
  restoreScroll(resized, { getBoundingClientRect: () => ({ top: 5100, height: 600 }) }, saved.position('word'));
  assert.equal(resized.scrollTop, 5150);
  assert.equal(resized.scrollLeft, 100);
});

test('关闭文档后延迟的滚动事件不会恢复旧记录，关闭全部后清空', () => {
  const memory = createReadingMemory('gm', 'c');
  memory.setTabs(['pdf', 'word'], 'word');
  memory.remember('pdf', 8, host, sheet);
  memory.remember('word', 7, host, sheet);
  memory.setTabs(['pdf'], 'pdf');
  memory.remember('word', 1, host, sheet);
  memory.flush();
  const saved = createReadingMemory('gm', 'c');
  assert.equal(saved.position('word'), undefined);
  assert.equal(saved.position('pdf').page, 8);
  saved.setTabs([], '');
  assert.deepEqual(createReadingMemory('gm', 'c').tabs, []);
});
