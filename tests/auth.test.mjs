import assert from 'node:assert/strict';
import { test } from 'node:test';
import { authError, authService, importLegacyProfiles } from '../src/services/authService.ts';
import { campaignAccessService } from '../src/services/campaignAccessService.ts';
import { migrationService } from '../src/services/migrationService.ts';

const oldProfile = { id: 'u_00000001', username: '陈主持🎲', loginPasswordHash: 'h_1234abcd' };

function browser(records = [oldProfile]) {
  const storage = {
    trpg_users: JSON.stringify(records),
    trpg_current_user: JSON.stringify({ id: oldProfile.id }),
    __trpg_pending__draft: '未同步的笔记',
    trpg_campaign_access_c1: '进入口令',
    getItem(key) { return this[key] ?? null; },
    removeItem(key) { delete this[key]; },
  };
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true });
  globalThis.window = { localStorage: storage };
  return storage;
}

test('旧档案保留原 ID、中文昵称和密码摘要，服务端确认全部导入后才移除旧账号记录', async t => {
  const storage = browser();
  t.mock.method(globalThis, 'fetch', async request => {
    assert.equal(new URL(request.url).pathname, '/api/auth/import-legacy');
    assert.equal(request.credentials, 'same-origin');
    assert.deepEqual(await request.json(), { users: [
      { id: oldProfile.id, username: oldProfile.username, passwordHash: oldProfile.loginPasswordHash },
    ] });
    return Response.json({ imported: 1 });
  });
  assert.equal(await importLegacyProfiles(), true);
  assert.equal(await importLegacyProfiles(), false);
  assert.equal(storage.trpg_users, undefined);
  assert.equal(storage.trpg_current_user, undefined);
  assert.equal(storage.__trpg_pending__draft, '未同步的笔记');
});

test('部分导入、拒绝、断线、其他标签页写入或旧档案格式异常均保留本地数据', async t => {
  const storage = browser();
  const original = storage.trpg_users;
  const request = t.mock.method(globalThis, 'fetch', async () => Response.json({ imported: 0 }));
  await assert.rejects(importLegacyProfiles(), /未确认全部/);
  request.mock.mockImplementation(async () => Response.json({ error: 'legacy_conflict' }, { status: 409 }));
  await assert.rejects(importLegacyProfiles(), error => authError(error, '').includes('冲突'));
  request.mock.mockImplementation(async () => { throw new TypeError('offline'); });
  await assert.rejects(importLegacyProfiles(), /offline/);
  assert.equal(storage.trpg_users, original);
  assert.ok(storage.trpg_current_user);
  const updated = JSON.stringify([oldProfile, { id: 'u_00000002', username: '玩家' }]);
  request.mock.mockImplementation(async () => {
    storage.trpg_users = updated;
    return Response.json({ imported: 1 });
  });
  await importLegacyProfiles();
  assert.equal(storage.trpg_users, updated);
  storage.trpg_users = '{';
  await assert.rejects(importLegacyProfiles(), /格式无效/);
  assert.equal(storage.trpg_users, '{');
});

test('新昵称可直接免密进入，设置和清除密码沿用当前会话', async t => {
  browser([]);
  const calls = [];
  t.mock.method(globalThis, 'fetch', async request => {
    const path = new URL(request.url).pathname;
    const body = await request.json();
    calls.push([request.method, path, body]);
    if (path === '/api/auth/password') {
      assert.equal(request.headers.get('X-TRPG-Expected-User'), 'p1');
    }
    return Response.json({ id: 'p1', username: '玩家', passwordConfigured: Boolean(body.password) });
  });
  const user = await authService.login('玩家', '');
  assert.equal(user.passwordConfigured, false);
  const protectedUser = await authService.updatePassword(user, '测试密码');
  assert.equal(protectedUser.passwordConfigured, true);
  assert.equal((await authService.updatePassword(protectedUser, '')).passwordConfigured, false);
  assert.deepEqual(calls, [
    ['POST', '/api/auth/login', { username: '玩家', password: '' }],
    ['PUT', '/api/auth/password', { password: '测试密码' }],
    ['PUT', '/api/auth/password', { password: '' }],
  ]);
});

test('远程登录不自动提交旧档案，退出错误可见', async t => {
  const storage = browser();
  const calls = [];
  t.mock.method(globalThis, 'fetch', async request => {
    const path = new URL(request.url).pathname;
    calls.push(path);
    if (path === '/api/auth/login') {
      assert.deepEqual(await request.json(), { username: '玩家', password: '测试密码' });
      return Response.json({ id: 'p1', username: '玩家', canManageBackups: false });
    }
    assert.equal(request.headers.get('X-TRPG-Expected-User'), 'p1');
    assert.equal(request.headers.get('X-TRPG-User-Id'), null);
    return Response.json({ error: 'database_error' }, { status: 500 });
  });
  const user = await authService.login('玩家', '测试密码');
  assert.equal(user.canManageBackups, false);
  await assert.rejects(authService.logout(user));
  assert.deepEqual(calls, ['/api/auth/login', '/api/auth/logout']);
  campaignAccessService.clearAll();
  assert.equal(storage.trpg_campaign_access_c1, undefined);
  assert.ok(storage.trpg_users);
  assert.equal(storage.__trpg_pending__draft, '未同步的笔记');
});

test('远端数据库迁移可用管理密钥重试，密钥不写入浏览器存储或 URL', async t => {
  const storage = browser();
  const token = 'admin-token-example';
  t.mock.method(globalThis, 'fetch', async request => {
    assert.equal(new URL(request.url).pathname, '/api/system/migration/start');
    assert.ok(!request.url.includes(token));
    if (request.headers.get('X-TRPG-Admin-Token') !== token) {
      return Response.json({ error: 'admin_required' }, { status: 403 });
    }
    return Response.json({ started: true, status: { canEnterApp: true } });
  });
  await assert.rejects(migrationService.startMigration(), /admin_required/);
  assert.equal((await migrationService.startMigration(token)).status.canEnterApp, true);
  assert.ok(!JSON.stringify(storage).includes(token));
});

test('管理员可在远端导入旧档案再登录，密钥仅随本次操作提交', async t => {
  const storage = browser();
  const calls = [];
  const token = 'controlled-import';
  t.mock.method(globalThis, 'fetch', async request => {
    const path = new URL(request.url).pathname;
    calls.push(path);
    if (path === '/api/auth/status') {
      assert.equal(request.cache, 'no-store');
      return Response.json({ mode: 'shared', adminTokenEnabled: true, canImportLegacy: false });
    }
    const body = await request.json();
    if (path === '/api/auth/import-legacy') {
      assert.equal(body.users[0].id, oldProfile.id);
      assert.equal(body.adminToken, token);
      return Response.json({ imported: 1 });
    }
    if (path === '/api/auth/login') {
      assert.deepEqual(body, { username: oldProfile.username, password: '新密码一', adminToken: token });
    } else {
      assert.equal(request.headers.get('X-TRPG-Expected-User'), oldProfile.id);
      assert.deepEqual(body, { password: '新密码二' });
    }
    return Response.json({ id: oldProfile.id, username: oldProfile.username, canManageBackups: true, passwordConfigured: true });
  });
  assert.equal((await authService.status()).canImportLegacy, false);
  const user = await authService.login(oldProfile.username, '新密码一', token);
  assert.equal(user.canManageBackups, true);
  await authService.updatePassword(user, '新密码二');
  assert.deepEqual(calls, ['/api/auth/status', '/api/auth/import-legacy', '/api/auth/login', '/api/auth/password']);
  assert.ok(!JSON.stringify(storage).includes(token));
});
