import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { downloadResponse, saveAndroidDownload } from '../src/utils/fileDownload.ts';

function mockExport(result) {
  globalThis.window = new EventTarget();
  const parts = [];
  window.TRPGExport = {
    begin() { return true; },
    append(value) {
      assert.ok(value.length <= 256 * 1024);
      parts.push(Buffer.from(value, 'base64'));
      return true;
    },
    save(name, mime) {
      this.details = { name, mime };
      queueMicrotask(() => window.dispatchEvent(new CustomEvent('trpg-export-result', { detail: result })));
      return true;
    },
    abort() { this.aborted = true; },
  };
  return { parts, bridge: window.TRPGExport };
}

test('备团包分块送入手机保存窗口，保持扩展名和全部字节', async () => {
  const { parts, bridge } = mockExport('saved');
  const bytes = Buffer.alloc(1024 * 1024 + 5);
  for (let i = 0; i < bytes.length; i++) bytes[i] = i % 251;
  const response = new Response(bytes, { headers: { 'Content-Type': 'application/zip' } });
  response.blob = () => assert.fail('不能整包加载');
  assert.equal(await saveAndroidDownload(response, '雾港来信.trpgzip'), true);
  assert.deepEqual(bridge.details, { name: '雾港来信.trpgzip', mime: 'application/octet-stream' });
  assert.ok(parts.length > 1);
  assert.deepEqual(Buffer.concat(parts), bytes);
});

test('取消保存不会报告成功，写入失败会清理临时文件', async () => {
  const file = new Blob(['现场记录'], { type: 'text/markdown;charset=utf-8' });
  const { bridge } = mockExport('cancelled');
  assert.equal(await saveAndroidDownload(file, '记录.md'), false);
  assert.equal(bridge.details.mime, 'text/markdown');
  bridge.append = () => false;
  await assert.rejects(saveAndroidDownload(file, '记录.md'), /可用空间/);
  assert.equal(bridge.aborted, true);
});

test('桌面导出仍使用浏览器下载，即使页面存在同名桥接对象', async () => {
  const { bridge } = mockExport('failed');
  bridge.begin = () => assert.fail('桌面端不调用原生接口');
  let saved;
  globalThis.document = {
    createElement: () => ({ click() { saved = this.download; } }),
  };
  assert.equal(await downloadResponse(new Response('abc'), '预览.pdf'), true);
  assert.equal(saved, '预览.pdf');
});
