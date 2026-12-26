import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { attachmentDigest, campaignAttachmentService } from '../src/services/campaignAttachmentService.ts';

globalThis.window = { localStorage: { getItem: () => null } };
const api = campaignAttachmentService('campaign', { id: 'gm', username: '主持人' });
const chunk = 512 * 1024;
const data = Buffer.alloc(2 * chunk + 11, 97);
data.write('%PDF-1.7');
const file = new File([data], '原文.pdf');
const digest = createHash('sha256').update(data).digest('hex');

test('PDF 分段读取沿用模组身份和访问口令，口令不会出现在链接中', t => {
  t.mock.method(window.localStorage, 'getItem', key => key === 'trpg_campaign_access_campaign' ? '测试口令' : null);
  const { url, httpHeaders } = api.pdfSource('pdf01');
  assert.equal(url, '/api/campaigns/campaign/attachments/pdf01');
  assert.equal(httpHeaders['X-TRPG-User-Id'], undefined);
  assert.equal(httpHeaders['X-TRPG-Username'], undefined);
  assert.equal(httpHeaders['X-TRPG-Expected-User'], 'gm');
  assert.equal(httpHeaders['X-TRPG-Campaign-Password-Encoded'], encodeURIComponent('测试口令'));
});

test('file identity uses all bytes, including the short final chunk', async () => {
  const { signal } = new AbortController();
  assert.equal(await attachmentDigest(file, signal), digest);
  const other = new File([file.slice(0, -1), 'b'], file.name);
  assert.notEqual(await attachmentDigest(other, signal), digest);
  await assert.rejects(attachmentDigest(new File([], 'empty.pdf'), signal), /空文件/);
  await assert.rejects(attachmentDigest(new File(['x'], 'image.png'), signal), /PDF/);
  await assert.rejects(attachmentDigest(new File(['ITSF'], 'book.chm'), signal), /PDF/);
});

test('resume asks for confirmed bytes after an acknowledgement is lost', async t => {
  let offset = chunk;
  const sent = [];
  const events = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.headers['X-TRPG-User-Id'], undefined);
    assert.equal(options.headers['X-TRPG-Expected-User'], 'gm');
    if (options.method === 'POST') {
      assert.ok(url.endsWith('/uploads/' + digest));
      assert.deepEqual(JSON.parse(options.body), { name: file.name, size: file.size });
      if (offset === file.size) return Response.json({ offset, document: { id: 'one' } }, { status: 201 });
      return Response.json({ offset, chunkSize: chunk });
    }
    assert.equal(options.method, 'PUT');
    assert.ok(url.endsWith('?offset=' + offset + '&size=' + file.size));
    const bytes = Buffer.from(await options.body.arrayBuffer());
    assert.deepEqual(bytes, data.subarray(offset, offset + chunk));
    sent.push(offset);
    offset += bytes.length;
    if (sent.length === 1) throw new TypeError('connection reset');
    return Response.json({ offset });
  });
  const result = await api.upload(file, digest, new AbortController().signal, value => events.push(value));
  assert.equal(result.duplicate, false);
  assert.deepEqual(sent, [chunk, chunk * 2]);
  assert.equal(events.filter(e => e.retrying).length, 1);
  assert.equal(events.at(-1).offset, file.size);
});

test('known content skips file data and a paused transfer sends no further chunks', async t => {
  const controller = new AbortController();
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    calls++;
    if (calls === 1) return Response.json({ offset: file.size, document: { id: 'one' } });
    if (options.method === 'POST') return Response.json({ offset: 0, chunkSize: chunk });
    assert.equal(calls, 3);
    return Response.json({ offset: chunk });
  });
  assert.equal((await api.upload(file, digest, controller.signal, () => {})).duplicate, true);
  assert.equal(calls, 1);
  await assert.rejects(api.upload(file, digest, controller.signal, ({ offset }) => {
    if (offset === chunk) controller.abort();
  }), { name: 'AbortError' });
  assert.equal(calls, 3);
});
