import test from 'node:test';
import assert from 'node:assert/strict';
import { recentReferences, matchReferences } from '../src/utils/quickReference.ts';

test('访问记录按账号和模组隔离，重复打开移到最前，不显示失效授权', () => {
  const memory = new Map();
  const store = { getItem: key => memory.get(key), setItem: (key, value) => memory.set(key, value) };
  const visit = recentReferences('gm', 'one', store);
  visit.record('characters:a');
  visit.record('clues:shared:hidden');
  visit.record('characters:b');
  visit.record('characters:a');
  const ids = recentReferences('gm', 'one', store).getSnapshot();
  assert.deepEqual(ids, ['characters:a', 'characters:b', 'clues:shared:hidden']);
  assert.deepEqual(recentReferences('pl', 'one', store).getSnapshot(), []);
  assert.deepEqual(recentReferences('gm', 'two', store).getSnapshot(), []);
  const entries = ['b','a'].map(id => ({id, entityType:'characters', name:id, content:'教堂'}));
  assert.deepEqual(matchReferences(entries, '教堂', 'characters', ids).map(x => x.id), ['a','b']);
  assert.deepEqual(matchReferences(entries, '', 'clues', ids), []);
});

test('固定检索窗及时收到访问记录更新，浏览器禁用存储时仍可使用', () => {
  const unavailable = () => { throw new Error('unavailable'); };
  const history = recentReferences('gm', 'one', { getItem: unavailable, setItem: unavailable });
  const snapshots = [];
  const unsubscribe = history.subscribe(() => snapshots.push(history.getSnapshot()));
  history.record('characters:a');
  history.record('characters:a');
  history.record('locations:b');
  unsubscribe();
  history.record('locations:c');
  assert.deepEqual(snapshots, [['characters:a'], ['locations:b', 'characters:a']]);
});

test('检索优先名称匹配，仍可查正文和分类', () => {
  const entries = [
    { id: 'c', entityType: 'clues', name: '钥匙', content: '教堂里的钥匙' },
    { id: 'l', entityType: 'locations', name: '教堂', content: '教堂' },
  ];
  assert.equal(matchReferences(entries, '教堂', '')[0].id, 'l');
  assert.deepEqual(matchReferences(entries, '教堂', 'clues'), [entries[0]]);
});
