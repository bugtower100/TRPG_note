import assert from 'node:assert/strict';
import test from 'node:test';
import { teamNotesService } from '../src/services/teamNotesService.ts';
import { sharingService } from '../src/services/sharingService.ts';
import { sessionTaskBoardService } from '../src/services/sessionTaskBoardService.ts';
import { resourceService, buildResourceFileUrl } from '../src/services/resourceService.ts';
import { requestRecycleBin } from '../src/services/recycleBinService.ts';
import { LeaseLostError, VersionConflictError } from '../src/services/conflictError.ts';

const user = { id: 'gm' };
globalThis.window = { localStorage: { getItem: () => null } };

test('断网重命名和回收站接口异常时显示可操作的提示', async t => {
  const mock = t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('offline'); });
  await assert.rejects(resourceService.renameImage({ ref: 'map.png' }, '地图'), /无法连接服务器/);
  mock.mock.mockImplementation(async () => new Response('404 page not found', { status: 404 }));
  await assert.rejects(requestRecycleBin('c', user), /未提供回收站接口/);
  mock.mock.mockImplementation(async () => Response.json({ error: 'not_found' }, { status: 404 }));
  await assert.rejects(requestRecycleBin('c', user), /not_found/);
  mock.mock.mockImplementation(async () => new Response(null, { headers: { 'Content-Length': '0' } }));
  await assert.rejects(requestRecycleBin('c', user), /未返回有效的 JSON/);
  mock.mock.mockImplementation(async () => Response.json({ version: 0, retentionDays: 3, items: null }));
  assert.deepEqual((await requestRecycleBin('c', user)).items, []);
});

test('协作列表兼容旧服务返回的 null', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json(null));
  assert.deepEqual(await teamNotesService.listTeamNotes('c', user), []);
  assert.deepEqual(await teamNotesService.listPublicCampaigns(user), []);
  assert.deepEqual(await sharingService.listReceivedShares('c', user), []);
  assert.deepEqual(await sharingService.listManagedShares('c', user), []);
});

test('生成客户端保留编辑租约错误、冲突详情和离开页面时的保存请求', async t => {
  const remote = { id: 'n', version: 4 };
  const mock = t.mock.method(globalThis, 'fetch', async request => {
    assert.equal(request.keepalive, true);
    assert.equal(request.credentials, 'same-origin');
    assert.equal(request.headers.get('X-TRPG-Expected-User'), user.id);
    assert.equal(request.headers.has('X-TRPG-User-Id'), false);
    assert.equal((await request.json()).expectedVersion, 3);
    return Response.json({error: 'version_conflict', version: 4, remoteNote: remote}, { status: 409 });
  });
  await assert.rejects(teamNotesService.saveTeamNote('c', 'n', user, { expectedVersion: 3 }, true), error => {
    assert.ok(error instanceof VersionConflictError);
    assert.deepEqual(error.remote, remote);
    return true;
  });
  mock.mock.mockImplementation(async () => Response.json({ error: 'lease_missing' }, { status: 409 }));
  await assert.rejects(sessionTaskBoardService.refreshLease('c', user, 'GM', 42), LeaseLostError);
  await sessionTaskBoardService.endLease('c', user, 42, true);
  mock.mock.mockImplementation(async () => Response.json({ error: 'database_error' }, { status: 500 }));
  await assert.rejects(sessionTaskBoardService.endLease('c', user, 42), /database_error/);
});

test('向多人创建分享保留数组结果，资源路径分段编码并保留部分失败信息', async t => {
  const items = [{ id: 'a' }, { id: 'b' }];
  const mock = t.mock.method(globalThis, 'fetch', async () => Response.json(items));
  assert.deepEqual(await sharingService.createShare('c', user, { targetUserIds: ['a', 'b'] }), items);
  assert.equal(buildResourceFileUrl('graph_assets/房间/old map.webp'), '/api/resources/file/graph_assets/%E6%88%BF%E9%97%B4/old%20map.webp');
  mock.mock.mockImplementation(async () => Response.json({failed: [], blocked: ['a']}, {status: 207}));
  assert.deepEqual(await resourceService.deleteMany(['a', 'b']), {failed: [], blocked: ['a']});
  mock.mock.mockImplementation(async () => new Response(null, {status: 204}));
  assert.deepEqual(await resourceService.deleteMany(['b']), {failed: [], blocked: []});
});
