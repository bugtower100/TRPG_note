import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { history, redo, undo } from '@milkdown/prose/history';
import { Fragment, Schema, Slice } from '@milkdown/prose/model';
import { EditorState, TextSelection } from '@milkdown/prose/state';
import { createImagePastePlugin } from '../src/features/smart-paste/imagePastePlugin.ts';
import { resourceService } from '../src/services/resourceService.ts';

const schema = new Schema({ nodes: {
  doc: { content: 'paragraph+' }, paragraph: { content: 'inline*' },
  text: { group: 'inline' },
  image: { inline: true, group: 'inline', attrs: { src: {}, alt: { default: '' }, title: { default: '' } } },
} });
const file = name => new File([name], name, { type: 'image/png' });
const upload = async (image, _, prefix) => ({
  url: '/assets/' + image.name, ref: image.name, displayName: prefix + '-图片01', renameToken: 'private',
});

function editor(t, to = 2, uploader = upload) {
  const requests = t.mock.method(resourceService, 'upload', uploader);
  let result;
  const plugin = createImagePastePlugin(() => '古老宅邸', value => { result = value; });
  const doc = schema.node('doc', null, [schema.node('paragraph', null, schema.text('左右'))]);
  const view = {
    state: EditorState.create({ doc, selection: TextSelection.create(doc, 2, to), plugins: [history(), plugin] }),
    dispatch(tr) { view.state = view.state.apply(tr); },
  };
  return {
    view, requests,
    result: () => result,
    text: () => view.state.doc.textBetween(0, view.state.doc.content.size, '\n', node => '[' + node.attrs.src + ']'),
    paste: (files, slice = Slice.empty, html = '', items = []) => plugin.props.handlePaste(view, {
      clipboardData: { files, items, getData: () => html },
    }, slice),
  };
}

test('粘贴多张图片按原顺序替换选区，一次撤销，令牌不写进笔记', async t => {
  const e = editor(t, 3);
  assert.equal(e.paste([file('a.png'), file('b.png')]), true);
  await setImmediate();
  assert.equal(e.text(), '左[/assets/a.png][/assets/b.png]');
  assert.equal(e.view.state.doc.nodeAt(2).attrs.alt, '古老宅邸-图片01');
  assert.doesNotMatch(JSON.stringify(e.view.state.doc), /private/);
  undo(e.view.state, e.view.dispatch);
  assert.equal(e.text(), '左右');
  redo(e.view.state, e.view.dispatch);
  assert.equal(e.text(), '左[/assets/a.png][/assets/b.png]');
});

test('连续粘贴期间继续打字，保留插入点、粘贴顺序和后续光标', async t => {
  const e = editor(t);
  e.paste([file('a.png')]);
  e.paste([file('b.png')]);
  e.view.dispatch(e.view.state.tr.insertText('新'));
  await setImmediate();
  assert.equal(e.text(), '左[/assets/a.png][/assets/b.png]新右');
  assert.equal(e.view.state.selection.from, 5);
  undo(e.view.state, e.view.dispatch);
  assert.equal(e.text(), '左[/assets/a.png]新右');
});

test('等待上传时修改选区，或关闭编辑器，都不覆盖内容', async t => {
  const e = editor(t, 3);
  e.paste([file('a.png')]);
  e.view.dispatch(e.view.state.tr.insertText('新内容'));
  await setImmediate();
  assert.equal(e.text(), '左新内容');
  assert.match(e.result().message, /选区已变化/);
  e.paste([file('b.png')]);
  e.view.isDestroyed = true;
  await setImmediate();
  assert.equal(e.text(), '左新内容');
});

test('失败后保留原文，仍可继续粘贴', async t => {
  const e = editor(t, 3, async (...args) => {
    if (args[0].name === 'fail.png') throw new Error('offline');
    return upload(...args);
  });
  e.paste([file('fail.png')]);
  await setImmediate();
  assert.equal(e.text(), '左右');
  assert.match(e.result().message, /上传失败/);
  e.paste([file('ok.png')]);
  await setImmediate();
  assert.equal(e.text(), '左[/assets/ok.png]');
});

test('保留混排图文，同一张图的 HTML 和文件只处理一次，支持内嵌图片', async t => {
  const e = editor(t);
  const paragraph = schema.node('paragraph', null, [
    schema.text('前'), schema.node('image', { src: 'data:image/png;base64,YQ==' }), schema.text('后'),
  ]);
  const slice = new Slice(Fragment.from(paragraph), 1, 1);
  e.paste([file('clip.png')], slice);
  await setImmediate();
  assert.equal(e.text(), '左前[/assets/clip.png]后右');
  assert.equal(e.requests.mock.callCount(), 1);
  e.paste([], slice);
  await setImmediate();
  assert.equal(e.requests.mock.callCount(), 2);
  assert.equal(await e.requests.mock.calls[1].arguments[0].text(), 'a');
  assert.equal(e.text(), '左前[/assets/clip.png]后前[/assets/image.png]后右');
});

test('剪贴板分别提供文字和图片时不丢失文字', async t => {
  const e = editor(t);
  const paragraph = schema.node('paragraph', null, schema.text('文字说明'));
  e.paste([file('clip.png')], new Slice(Fragment.from(paragraph), 1, 1));
  await setImmediate();
  assert.equal(e.text(), '左文字说明\n[/assets/clip.png]右');
});

test('截图工具只提供剪贴板文件项时仍能粘贴图片', async t => {
  const e = editor(t);
  const item = { kind: 'file', type: 'image/png', getAsFile: () => file('screenshot.png') };
  assert.equal(e.paste([], Slice.empty, '', [item]), true);
  await setImmediate();
  assert.equal(e.text(), '左[/assets/screenshot.png]右');
  assert.equal(e.requests.mock.callCount(), 1);
});

test('浏览器同时复制图片和外链时只插入一份本地资源', async t => {
  const e = editor(t);
  const src = 'https://example.org/a.png';
  const slice = new Slice(Fragment.from(schema.node('image', { src })), 0, 0);
  assert.equal(e.paste([file('image.png')], slice, '<img src="' + src + '">'), true);
  await setImmediate();
  assert.equal(e.text(), '左[/assets/image.png]右');
  assert.equal(e.requests.mock.callCount(), 1);
});

test('外部剪贴板 WebP 没有扩展名时仍按图片格式上传，手动上传保留原名', async t => {
  const sent = [];
  t.mock.method(globalThis, 'fetch', async (_, { body }) => {
    sent.push([body.get('file').name, body.get('pastePrefix')]);
    return Response.json({ ref: 'example.webp', url: '/assets/example.webp', displayName: '示例' });
  });
  const screenshot = new File(['a'], 'wx-clipboard-53fbd', { type: 'image/webp' });
  await resourceService.upload(screenshot, undefined, '古老宅邸');
  await resourceService.upload(new File(['b'], '门厅.webp', { type: 'image/webp' }));
  assert.deepEqual(sent, [['image.webp', '古老宅邸'], ['门厅.webp', null]]);
});

test('文字、仅有外链的图片和编辑器内部复制沿用原粘贴逻辑', t => {
  const e = editor(t);
  const link = new Slice(Fragment.from(schema.node('image', { src: 'https://example.org/a.png' })), 0, 0);
  assert.equal(e.paste([], Slice.empty), false);
  assert.equal(e.paste([], link), false);
  assert.equal(e.paste([file('a.png')], link, '<img data-pm-slice="0 0 []">'), false);
  assert.equal(e.requests.mock.callCount(), 0);
});
