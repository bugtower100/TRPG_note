import test from 'node:test';
import assert from 'node:assert/strict';
import { Schema } from '@milkdown/prose/model';
import { EditorState, TextSelection } from '@milkdown/prose/state';
import { history, undo } from '@milkdown/prose/history';
import { readQuestions, remainingQuestions, writeQuestions } from '../src/features/live-session/liveNoteItems.ts';
import { insertTime, questionFromSelection } from '../src/features/live-session/liveNoteActions.ts';

test('原来的逐行问题可编辑、勾选，创建下一场时只带未完成的内容', () => {
  const questions = readQuestions('谁留下了钥匙？\r\n钟声从何处传来？');
  questions[0].done = true;
  questions[1].text = '钟声来自哪座灯塔？';
  const saved = writeQuestions(questions);
  assert.deepEqual(readQuestions(saved), questions);
  assert.equal(remainingQuestions(saved), '钟声来自哪座灯塔？');
  assert.equal(remainingQuestions('- [X] 已完成\n- [ ] \n'), '');
  assert.deepEqual(readQuestions(''), []);
});

function editor(value, from, to = from) {
  const schema = new Schema({ nodes: {
    doc: { content: 'paragraph+' }, paragraph: { content: 'text*' }, text: { inline: true },
  }, marks: { inlineCode: { code: true } } });
  const doc = schema.node('doc', null, [schema.node('paragraph', null, value ? schema.text(value) : null)]);
  const view = {
    state: EditorState.create({ doc, selection: TextSelection.create(doc, from, to), plugins: [history()] }),
    dispatch(tr) { view.state = view.state.apply(tr); },
    focus() {},
  };
  return view;
}

test('首条记录从当前空行开始，中文输入法组合期间不修改内容', () => {
  const view = editor('', 1);
  view.composing = true;
  insertTime(view);
  assert.equal(view.state.doc.textContent, '');
  view.composing = false;
  insertTime(view, new Date(2026, 1, 1, 8, 5));
  assert.equal(view.state.doc.childCount, 1);
  assert.equal(view.state.doc.firstChild.firstChild.marks[0].type.name, 'inlineCode');
  assert.equal(questionFromSelection(view.state), '');
});

test('时间戳另起一段、可整体撤销，标记当前段时去掉时间前缀', () => {
  const view = editor('旧记录', 4);
  insertTime(view, new Date(2026, 1, 1, 8, 5));
  assert.equal(view.state.doc.childCount, 2);
  assert.equal(view.state.doc.lastChild.textContent.trim(), '08:05');
  view.dispatch(view.state.tr.insertText('钥匙在哪？'));
  assert.equal(questionFromSelection(view.state), '钥匙在哪？');
  assert.equal(view.state.doc.lastChild.lastChild.marks.length, 0);
  undo(view.state, view.dispatch);
  assert.equal(view.state.doc.textContent, '旧记录');
});

test('待办优先使用选中文字，插入时间不会覆盖选区', () => {
  const view = editor('失踪的水手', 4, 6);
  assert.equal(questionFromSelection(view.state), '水手');
  insertTime(view, new Date(2026, 1, 1, 21, 34));
  assert.match(view.state.doc.textContent, /失踪的21:34\s+水手/);
  assert.equal(questionFromSelection(editor('', 1).state), '');
});
