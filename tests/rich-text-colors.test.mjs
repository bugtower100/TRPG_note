import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement, useState } from 'react';
import { act, create } from 'react-test-renderer';
import { RichTextColorPanel } from '../src/components/common/RichTextColorPicker.tsx';

const records = new Map();
Object.defineProperty(globalThis, 'localStorage', { value: {
  getItem: key => records.get(key) ?? null,
  setItem: (key, value) => records.set(key, value),
} });

function panel(t, userId, kind = 'color', onApply = () => true) {
  function Picker() {
    const [draft, onDraftChange] = useState();
    return createElement(RichTextColorPanel, { userId, kind, draft, onDraftChange, onApply });
  }
  const tree = create(createElement(Picker));
  t.after(() => tree.unmount());
  return {
    colors(group) {
      const container = tree.root.findAllByProps({ 'aria-label': group })[0];
      return container?.findAllByType('button').filter(button => button.props.style)
        .map(button => button.props.style.backgroundColor) ?? [];
    },
    pick(value) {
      act(() => tree.root.findByType('input').props.onChange({ target: { value } }));
    },
    click(label) {
      const button = tree.root.findAllByType('button').find(node =>
        node.props.title === label || node.children.filter(child => typeof child === 'string').join('') === label);
      assert.ok(button && !button.props.disabled, label);
      act(() => button.props.onClick());
    },
  };
}

test('调整常用色不修改正文，按账号及文字颜色、底色分别保存，可恢复默认', t => {
  const picker = panel(t, 'gm', 'color', () => assert.fail('管理常用色时不应上色'));
  const original = picker.colors('常用色');
  assert.ok(original.includes('#808080'));
  picker.pick('#727272');
  picker.click('加入常用色');
  picker.click('管理');
  picker.click('移除常用色 #808080');
  const reopened = panel(t, 'gm');
  assert.deepEqual(reopened.colors('常用色'), ['#727272', ...original.filter(color => color !== '#808080')]);
  assert.deepEqual(reopened.colors('最近使用'), []);
  assert.deepEqual(panel(t, 'player').colors('常用色'), original);
  assert.ok(!panel(t, 'gm', 'bg').colors('常用色').includes('#727272'));
  reopened.click('管理');
  reopened.click('恢复默认');
  assert.deepEqual(panel(t, 'gm').colors('常用色'), original);
});

test('只记住实际应用的最近九色，重复使用移到最前，可从最近使用加入常用色', t => {
  const picker = panel(t, 'writer', 'bg', color => color !== null && color !== '#111111');
  const colors = Array.from({ length: 10 }, (_, i) => '#98989' + i);
  for (const color of [...colors, colors[1], '#111111']) {
    picker.pick(color);
    picker.click('使用自定义底色');
  }
  picker.click('清除底色');
  const reopened = panel(t, 'writer', 'bg');
  const recent = [colors[1], ...colors.slice(2).reverse()];
  assert.deepEqual(reopened.colors('最近使用'), recent);
  assert.deepEqual(panel(t, 'writer').colors('最近使用'), []);
  reopened.click('管理');
  reopened.click('加入常用色 ' + colors[2]);
  assert.equal(reopened.colors('常用色')[0], colors[2]);
  assert.deepEqual(reopened.colors('最近使用'), recent);
});

test('无法写入本地存储时，同一页面重新打开仍能使用已保存的颜色', t => {
  const unavailable = () => { throw new Error('storage disabled'); };
  t.mock.method(localStorage, 'getItem', unavailable);
  t.mock.method(localStorage, 'setItem', unavailable);
  const picker = panel(t, 'offline');
  picker.pick('#737373');
  picker.click('加入常用色');
  picker.click('使用自定义颜色');
  const reopened = panel(t, 'offline');
  assert.equal(reopened.colors('常用色')[0], '#737373');
  assert.deepEqual(reopened.colors('最近使用'), ['#737373']);
});
