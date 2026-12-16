import assert from 'node:assert/strict';
import { test } from 'node:test';
import { history, redo, undo } from '@milkdown/prose/history';
import { Fragment, Schema, Slice } from '@milkdown/prose/model';
import { AllSelection, EditorState, TextSelection } from '@milkdown/prose/state';
import { cleanPasteText } from '../src/features/smart-paste/cleanPasteText.ts';
import { createSmartPastePlugin, insertExcerpt } from '../src/features/smart-paste/smartPastePlugin.ts';

test('PDF 中文断行、标点和空行保留自然段', () => {
  const raw = '推开橡木门，一股潮湿的木头气味迎面而来。门厅里没有开灯，\r\n只有楼梯转角\r\n处的一扇彩窗透进冷白的月光。\r\n \r\n走廊尽头立着一座落地钟。指针停在十一点四十\r\n七分，钟摆却仍在摇动。';
  assert.equal(cleanPasteText(raw), '推开橡木门，一股潮湿的木头气味迎面而来。门厅里没有开灯，只有楼梯转角处的一扇彩窗透进冷白的月光。\n走廊尽头立着一座落地钟。指针停在十一点四十七分，钟摆却仍在摇动。');
  assert.equal(cleanPasteText('墙上的画框已经脱落\n，角落里满是碎玻璃。'), '墙上的画框已经脱落，角落里满是碎玻璃。');
  assert.equal(cleanPasteText('入口旁边\n的旧报纸上印着日期。'), '入口旁边的旧报纸上印着日期。');
});

test('标题、对话、列表、检定和属性行不会拼到正文里', () => {
  const lines = [
    '第三章 旧宅调查', '门厅', '  墙上挂着一幅旧画像。', '调查员：这里有人吗？', '“我没见过他。”',
    '1. 地下室门上的划痕', '2. 地毯下的小钥匙', '（三）在门厅等候的访客', '• 在木箱里发现一本日记',
    '侦查：成功后发现一枚钥匙', '力量 60 体质 55 体型 70', '敏捷 60 外貌 45 智力 75',
    'STR 60 CON 55 SIZ 70', 'HP 13 MP 12 SAN 50', '侦查 65% 聆听 55%', '急救 20% 心理学 50%',
    '技能\t数值', '图书馆使用\t60%', '藏书室', '盥洗室',
  ];
  assert.equal(cleanPasteText(lines.join('\n')), lines.map(v => v.trim()).join('\n'));
});

test('保留整句、手动换行、缩进段落和规则表格', () => {
  assert.equal(cleanPasteText('他掩上门，转身离开。\n她站在灯下等候。'), '他掩上门，转身离开。\n她站在灯下等候。');
  assert.equal(cleanPasteText('那幅画原来就挂在这里  \n后来一直无人问津'), '那幅画原来就挂在这里\n后来一直无人问津');
  assert.equal(cleanPasteText('他们在门口听到脚步声\n　　有人从楼梯上跑了下来。'), '他们在门口听到脚步声\n有人从楼梯上跑了下来。');
  const table = '| 名称 | 数值 |\n| ---- | ---- |\n| 侦查 | 60% |';
  assert.equal(cleanPasteText(table), table);
});

test('英文保留词间距并拼回 PDF 断词，不改写数字和骰式', () => {
  assert.equal(cleanPasteText('The figure stood in the\nshadow of the door.\nThe investi-\ngator rolled 1d100.'), 'The figure stood in the shadow of the door.\nThe investigator rolled 1d100.');
  assert.equal(cleanPasteText('He heard an un\u00ad\nknown voice.'), 'He heard an unknown voice.');
  assert.equal(cleanPasteText('侦\u200b查\u00a0：60%\ufeff'), '侦查：60%');
  assert.equal(cleanPasteText('推 开 橡 木 门 ，有 一 封 信 。'), '推开橡木门，有一封信。');
});

test('合并全部断行需要显式选择，纯空白不会产生内容', () => {
  assert.equal(cleanPasteText('门厅\n\n地下室\nA locked\ndoor.', true), '门厅地下室A locked door.');
  assert.equal(cleanPasteText('\r\n \u200b\t'), '');
});

const schema = new Schema({ nodes: {
  doc: { content: 'paragraph+' }, paragraph: { content: 'text*' }, text: { inline: true },
}, marks: { link: { attrs: { href: {} } } } });
const paragraph = text => schema.node('paragraph', null, schema.text(text));
const wrapped = '老宅里唯一一扇通往外\n面的铁门';

function editor(selectAll = false) {
  let options;
  const plugin = createSmartPastePlugin(value => { options = value; });
  const doc = schema.node('doc', null, [paragraph('左原文右')]);
  const selection = selectAll ? new AllSelection(doc) : TextSelection.create(doc, 2, 4);
  const view = {
    editable: true,
    state: EditorState.create({ doc, selection, plugins: [history(), plugin] }),
    focus() {},
    dispatch(tr) {
      const prev = view.state;
      view.state = prev.apply(tr);
      hooks.update(view, prev);
    },
  };
  const hooks = plugin.spec.view(view);
  const slice = new Slice(Fragment.fromArray(wrapped.split('\n').map(paragraph)), 1, 1);
  return {
    view,
    text: () => view.state.doc.textBetween(0, view.state.doc.content.size, '\n'),
    options: () => options,
    paste: (html = '') => plugin.props.handlePaste(view, {
      clipboardData: { files: [], getData: type => type === 'text/html' ? html : wrapped },
    }, slice),
  };
}

test('PDF 摘录整理跨行文字，保留分段和光标两侧原文，一次撤销可恢复原选区', () => {
  const e = editor();
  assert.equal(insertExcerpt(e.view, wrapped + '\n\n【调查要点】'), true);
  assert.equal(e.text(), '左老宅里唯一一扇通往外面的铁门\n【调查要点】右');
  undo(e.view.state, e.view.dispatch);
  assert.equal(e.text(), '左原文右');
  assert.deepEqual(e.view.state.selection.toJSON(), { type: 'text', anchor: 2, head: 4 });
  redo(e.view.state, e.view.dispatch);
  assert.equal(e.text(), '左老宅里唯一一扇通往外面的铁门\n【调查要点】右');
});

test('摘录和来源一同撤销，继续输入不延长链接', () => {
  const e = editor();
  const source = { label: '原文 · 第 8 页', href: '#trpg-pdf/doc/8:3:8' };
  assert.equal(insertExcerpt(e.view, '一段\n\n两段', source), true);
  assert.equal(e.text(), '左一段\n两段原文 · 第 8 页右');
  const { state } = e.view;
  assert.equal(state.selection.$from.nodeBefore.marks[0].attrs.href, source.href);
  assert.equal(state.tr.insertText('后续').selection.$from.nodeBefore.marks.length, 0);
  undo(state, e.view.dispatch);
  assert.equal(e.text(), '左原文右');
});

test('空白选区、只读或已关闭的编辑器不写入摘录', () => {
  const e = editor();
  assert.equal(insertExcerpt(e.view, ' \n '), false);
  e.view.editable = false;
  assert.equal(insertExcerpt(e.view, wrapped), false);
  e.view.editable = true;
  e.view.isDestroyed = true;
  assert.equal(insertExcerpt(e.view, wrapped), false);
  assert.equal(e.text(), '左原文右');
});

test('切换粘贴方式只替换选区，恢复时保留原来的选中范围', () => {
  const e = editor();
  assert.equal(e.paste(), true);
  assert.equal(e.text(), '左老宅里唯一一扇通往外面的铁门右');
  e.options().apply('plain');
  assert.equal(e.text(), '左' + wrapped + '右');
  e.options().apply('restore');
  assert.equal(e.text(), '左原文右');
  assert.deepEqual(e.view.state.selection.toJSON(), { type: 'text', anchor: 2, head: 4 });
});

test('全选和模式切换可以一起撤销重做，旧菜单不能覆盖后续编辑', () => {
  const e = editor(true);
  e.paste();
  e.options().apply('plain');
  e.options().apply('merge');
  assert.equal(e.text(), wrapped.replace('\n', ''));
  const stale = e.options();
  undo(e.view.state, e.view.dispatch);
  assert.equal(e.text(), '左原文右');
  redo(e.view.state, e.view.dispatch);
  assert.equal(e.text(), wrapped.replace('\n', ''));
  e.view.dispatch(e.view.state.tr.insertText('继续编辑'));
  assert.equal(e.options(), null);
  stale.apply('restore');
  assert.equal(e.text(), wrapped.replace('\n', '') + '继续编辑');
});

test('内部复制、表格、代码和图片交给原编辑器处理', () => {
  const e = editor();
  for (const html of ['<p data-pm-slice="1 1 []">文字</p>', '<table></table>', '<pre>test</pre>', '<img src="a.png">']) {
    assert.equal(e.paste(html), false);
  }
  assert.equal(e.text(), '左原文右');
});
