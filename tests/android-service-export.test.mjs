import { strict as assert } from 'node:assert';
import { register } from 'node:module';
import { test } from 'node:test';

// Emulate the Android Vite build flag while exercising both real service callers.
register('data:text/javascript,' + encodeURIComponent(`
  export async function resolve(specifier, context, next) {
    if (specifier === './offlineMode') {
      return { url: 'data:text/javascript,export const isAndroidOffline=true', shortCircuit: true };
    }
    return next(specifier, context);
  }
`), import.meta.url);
const { backupService } = await import('../src/services/backupService.ts');
const { prepPackageService } = await import('../src/services/prepPackageService.ts');

test('手机备份和备团包都使用原生分块保存，取消后不提示导出成功', async (t) => {
  const user = { id: 'gm' };
  const bytes = Buffer.alloc(300000, 42);
  let result = 'saved';
  let parts;
  const names = [];
  globalThis.window = new EventTarget();
  window.localStorage = { getItem: () => null };
  window.alert = () => assert.fail('取消保存时不应显示缺图警告');
  window.TRPGExport = {
    begin() { parts = []; return true; },
    append(part) { parts.push(Buffer.from(part, 'base64')); return true; },
    save(name) {
      assert.ok(parts.length > 1);
      assert.deepEqual(Buffer.concat(parts), bytes);
      names.push(name);
      queueMicrotask(() => window.dispatchEvent(new CustomEvent('trpg-export-result', { detail: result })));
      return true;
    },
    abort() {},
  };
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.headers['X-TRPG-Expected-User'], user.id);
    const headers = { 'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent('模组.trpgzip') };
    if (result === 'cancelled') headers['X-TRPG-Backup-Warnings'] = 'missing_assets';
    const response = new Response(bytes, { headers });
    response.blob = () => assert.fail('禁止整包读取');
    return response;
  });
  const exportPackage = () => prepPackageService.exportPackage('campaign', user, '模组', {}, []);
  assert.equal(await exportPackage(), true);
  await backupService.exportCampaign('campaign', user);
  result = 'cancelled';
  assert.equal(await exportPackage(), false);
  await backupService.exportAll(user);
  assert.deepEqual(names, Array(4).fill('模组.trpgzip'));
});
