import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLink, parseSource, indexSources, wordPageSpans, splitSourceLabel, relinkDocument, blockSource } from '../src/features/prep-documents/documentSources.ts';

const spans = [{ page: 8, from: 15, to: 30 }, { page: 9, from: 0, to: 4 }];
const link = sourceLink('doc-1', '样本.pdf', spans, 'pdf');
const md = '[' + link.label + '](' + link.href + ')';

test('同一页选中两个怪物时，创建第二个只引用第二段', () => {
  const text = '青铜龙雏龙 护甲17火蛇 护甲14';
  const origin = sourceLink('doc', '模组.pdf', [{ page: 38, from: 20, to: 20 + text.length }], 'pdf');
  const narrowed = blockSource(origin, text, '火蛇\n护甲14');
  const [span] = parseSource(narrowed.href).spans;
  assert.equal(text.slice(span.from - 20, span.to - 20), '火蛇 护甲14');
  assert.equal(blockSource(origin, text, '另一段'), origin);
});

test('重新关联只修改目标原文链接，保留跨页位置、普通文字和其他原文', () => {
  const note = { content: md + md, title: link.href };
  const other = { content: md.replace('doc-1', 'doc-12') };
  const data = { characters: [note, other], locations: [{ intro: md }] };
  const result = relinkDocument(data, parseSource(link.href), 'new');
  assert.equal(result.characters[0].content, (md + md).replaceAll('doc-1', 'new'));
  assert.equal(result.characters[0].title, link.href);
  assert.equal(result.characters[1], other);
  assert.equal(result.locations[0].intro, md.replace('doc-1', 'new'));
  assert.equal(note.content, md + md);
});

test('资料架重新关联只更新相同格式的目标原文，保留页码与置顶', () => {
  const ref = { entityType: 'documents', entityId: 'doc-1', format: 'pdf', page: 8, pinned: true };
  const word = { ...ref, format: 'docx' };
  const data = { gameSessions: [{ resourceRefs: [ref, word] }] };
  const result = relinkDocument(data, parseSource(link.href), 'new');
  assert.deepEqual(result.gameSessions[0].resourceRefs, [{ ...ref, entityId: 'new' }, word]);
  assert.equal(ref.entityId, 'doc-1');
});

test('只缩略来源名，保留完整页码、原文件名和自定义链接文字', () => {
  const pdf = sourceLink('doc-1', '阿齐夫发掘_瓦解 241106.pdf', spans, 'pdf');
  assert.deepEqual(splitSourceLabel(pdf.href, pdf.label), {
    stem: '阿齐夫发掘_瓦解 241106', filename: '阿齐夫发掘_瓦解 241106.pdf', suffix: ' · 第 8–9 页',
  });
  const word = sourceLink('doc-2', '记忆之网.DOCX', spans.slice(0, 1), 'docx');
  assert.equal(splitSourceLabel(word.href, word.label).stem, '记忆之网');
  assert.equal(splitSourceLabel(pdf.href, '手写标题'), null);
  assert.equal(splitSourceLabel('#heading', pdf.label), null);
});

test('跨页选区保留每一页的起止位置，附件改名不改变定位', () => {
  assert.equal(link.label, '样本.pdf · 第 8–9 页');
  assert.deepEqual(parseSource(link.href), { id: 'doc-1', format: 'pdf', spans });
  assert.equal(sourceLink('doc-1', '新名.pdf', spans, 'pdf').href, link.href);
  assert.equal(sourceLink('doc-1', '样本.pdf', [], 'pdf'), undefined);
});

test('DOCX 跨页摘录按全文偏移恢复，分页改变后关联随选区移动', () => {
  const original = [{ page: 2, from: 85, to: 110 }, { page: 3, from: 110, to: 124 }];
  const doc = sourceLink('word', '模组.docx', original, 'docx');
  const pages = [{ page: 1, from: 0, to: 95 }, { page: 2, from: 95, to: 130 }];
  assert.deepEqual(parseSource(doc.href), { format: 'docx', id: 'word', spans: original });
  assert.deepEqual(wordPageSpans(original, pages), [{ page: 1, from: 85, to: 95 }, { page: 2, from: 0, to: 29 }]);
  const data = { characters: [], monsters: [], locations: [], events: [], timelines: [], organizations: [],
    clues: [{ name: '来信', id: 'a', sectionSubItems: { detail: [{ id: 'n', content: '[原文](' + doc.href + ')' }] } }] };
  assert.deepEqual([...indexSources(data, 'word', pages).keys()], [1, 2]);
  assert.equal(indexSources(data, 'word').size, 0);
});

test('忽略外链、错误页码和无效选区', () => {
  for (const value of ['https://example.com/' + link.href, '#trpg-pdf/../1:2:3', '#heading',
    ...['0:0:1', '1:3:3', '1:4:2', '1:0:1,1:1:2', '3:0:2,2:0:1', '2:0:1?', '3:5:0.5'].map(x => '#trpg-pdf/doc-1/' + x)]) {
    assert.equal(parseSource(value), null);
  }
});

test('按文档和页码反查，子项目去重，忽略代码和隐藏区块，删除来源后同步移除', () => {
  const note = { id: 'n1', title: '房间', content: md + ' ' + md };
  const data = {
    locations: [{ name: '大楼', id: 'a', sectionSubItems: {
      detail: [note, { id: 'n2', content: '`' + md + '`' }],
      hidden: [{ id: 'n3', content: md }],
    }, sectionVisibility: { hidden: false } }],
    characters: [], organizations: [], events: [], monsters: [], clues: [],
    timelines: [{ id: 't', name: '夜晚', timelineEvents: [{ id: 'e', content: md }] }],
  };
  const byPage = indexSources(data, 'doc-1');
  assert.equal(byPage.size, 2);
  assert.deepEqual(byPage.get(8).map(link => link.itemId), ['n1', 'e']);
  assert.deepEqual(byPage.get(9), byPage.get(8));
  assert.equal(indexSources(data, 'doc-2').size, 0);
  note.content = '摘录仍保留';
  assert.deepEqual(indexSources(data, 'doc-1').get(8).map(link => link.itemId), ['e']);
});
