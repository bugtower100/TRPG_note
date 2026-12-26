import assert from 'node:assert/strict';
import test from 'node:test';
import { register } from 'node:module';
import React from 'react';
import { act, create } from 'react-test-renderer';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { WorkspaceLeaveContext } from '../src/hooks/useWorkspaceLeaveGuard.ts';
import { LeaseLostError, VersionConflictError } from '../src/services/conflictError.ts';
import * as collaboration from '../src/services/collaborationApi.ts';

// Keep page state, navigation and hooks real. Only substitute the transport, data and heavy editors.
const api = globalThis.collaborationApi = {};
const cache = globalThis.collaborationCache = {};
const stubs = {
  '../constants/appVersion': 'export const APP_VERSION = "test"',
  '../context/CampaignContext': `
    const session = {currentCampaignId: 'campaign', user: {id: 'gm'}, exitCampaign:() => globalThis.collaborationApi.exit()};
    export const useCampaignSession = () => session;
    export const useCampaignTabs = () => globalThis.testTabs;
    export const useCampaignData = () => ({campaignData:{meta:{}}, setCampaignData: () => globalThis.collaborationApi.bundleWrite()});`,
  '../hooks/useCampaignMemberRole': 'export const useCampaignMemberRole = () => ({canManageCampaignContent:true, configQuery:{}})',
  '../services/teamNotesService': 'export const teamNotesService = globalThis.collaborationApi',
  '../services/sessionTaskBoardService': 'export const sessionTaskBoardService = globalThis.collaborationApi',
  '../services/sharingService': 'export const sharingService = globalThis.collaborationApi',
  '../services/dataService': 'export const dataService = {}',
  '@tanstack/react-query': `
    const data = globalThis.collaborationCache;
    const client = {setQueryData: (key, value) => data[key[2]] = typeof value === 'function' ? value(data[key[2]]) : value};
    export const useQueryClient = () => client;
    export const useQuery = ({queryKey}) => ({data: data[queryKey[2]], refetch:async()=>{}});`,
};
register('data:text/javascript,' + encodeURIComponent(`
  const stubs = ${JSON.stringify(stubs)};
  export function resolve(id, ctx, next) {
    const source = id.startsWith('../components/common/') ? 'export default () => null' : stubs[id];
    return source ? {url: 'data:text/javascript,' + encodeURIComponent(source), shortCircuit: true} : next(id,ctx);
  }
`));
const { default: Notes } = await import('../src/pages/TeamNotes.tsx');
const { default: Tasks } = await import('../src/pages/SessionTaskBoard.tsx');
const { default: Shares } = await import('../src/pages/SharedContent.tsx');
const { default: Sidebar } = await import('../src/components/Sidebar.tsx');
const { default: TabPanel } = await import('../src/components/TabPanel.tsx');

async function mount(t, Page, overrides = {}, withPanel = false) {
  const timers = new Map(), intervals = new Map(), calls = [];
  let id = 0;
  globalThis.window = Object.assign(new EventTarget(), {
    setTimeout: fn => { timers.set(++id, fn); return id; }, clearTimeout: n => timers.delete(n),
    setInterval: fn => { intervals.set(++id, fn); return id; }, clearInterval: n => intervals.delete(n),
  });
  const activeLease = { userId: 'gm', startedAt: 7 };
  const note = { id: 'a', title: 'Alpha', content: '', version: 1 };
  const task = { id: 't', title: 'task', status: 'todo', description: '', tags: [] };
  const board = { version: 1, tasks: [task] };
  const share = { id: 's', targetUserId:'gm', permission:'edit', scope:'entity', snapshot:{scope:'entity'}, version: 1 };
  Object.assign(cache, { config: {members:[{userId:'gm',role:'GM'}]}, 'team-notes':[note], 'session-tasks':board, shares:[share] });
  Object.assign(api, {
    bundleWrite: () => calls.push('bundle'),
    exit: () => calls.push('exit'),
    startLease: async () => ({ ...(Page === Tasks ? board : note), activeLease }),
    startShareLease: async () => ({ ...share, activeLease }),
    endLease: async () => calls.push('end'),
    endShareLease: async () => calls.push('end-share'),
    refreshLease: async () => { throw new Error('offline'); },
    refreshShareLease: async () => { throw new Error('offline'); },
    createTeamNote: async () => { calls.push('create'); return { ...note, id:'b', title:'Beta' }; },
    saveTeamNote: async (_c,_id,_u,p) => {
      calls.push(p.title);
      return { ...note, title:p.title.trim() || '新的团队笔记', version:p.expectedVersion+1, activeLease };
    },
    ...overrides,
  });
  let tree, location;
  const leave = { current:null, panel:{ current:null } };
  function Track() { location = useLocation(); return null; }
  const h = React.createElement;
  await act(async () => {
    tree = create(h(MemoryRouter, null, h(WorkspaceLeaveContext.Provider, {value:leave},
      h(Page), h(Sidebar), h(Track), withPanel && h(TabPanel))));
  });
  t.after(async () => { await act(async () => tree.unmount()); });
  const click = text => act(async () => {
    const button = tree.root.findAllByType('button').find(b => b.findAll(n => n.children.includes(text)).length);
    await button.props.onClick();
  });
  if (Page !== Shares) await click('进入编辑');
  const field = () => tree.root.findAllByType('input').find(n => Page === Notes || n.props.value?.startsWith('task'));
  return {
    tree, calls, click, field, leave, location: () => location.pathname,
    type: value => act(async () => field().props.onChange({target:{value}})),
    refresh: () => act(async () => { for (const fn of [...intervals.values()]) fn(); }),
    tick: () => act(async () => { for (const [n,fn] of [...timers]) { timers.delete(n); fn(); } }),
  };
}

test('creating a note flushes the old note and releases its lease before switching', async t => {
  const page = await mount(t, Notes);
  await page.type('draft');
  await page.click('新建');
  assert.deepEqual(page.calls, ['draft', 'end', 'create']);
  assert.equal(page.field().props.value, 'Beta');
  assert.equal(page.field().props.disabled, true);
});

test('failed save keeps the original note when creating or navigating from the sidebar', async t => {
  const page = await mount(t, Notes, { saveTeamNote: async () => { throw new Error('offline'); } });
  await page.type('draft');
  await page.click('新建');
  const link = page.tree.root.findAllByType('a').find(a => a.props.href === '/settings');
  await act(async () => link.props.onClick({ button:0, preventDefault(){this.defaultPrevented=true;} }));
  assert.equal(page.location(), '/');
  assert.equal(page.field().props.value, 'draft');
  assert.deepEqual(page.calls, []);
});

test('normalized titles stop scheduling writes after the first save', async t => {
  const page = await mount(t, Notes);
  await page.type('Beta ');
  await page.tick();
  await page.tick();
  await page.type('');
  await page.tick();
  await page.tick();
  assert.equal(page.calls.length, 2);
});

test('a failed heartbeat keeps the editable draft until the next save', async t => {
  const page = await mount(t, Notes);
  await page.type('pending');
  await page.refresh();
  assert.equal(page.field().props.value, 'pending');
  assert.equal(page.field().props.disabled, false);
  await page.tick();
  assert.deepEqual(page.calls, ['pending']);
});

test('a slow task response preserves subsequent input and saves it against the returned version', async t => {
  const requests = [];
  let reply;
  const page = await mount(t, Tasks, {
    saveTaskBoard: async (_c,_u,p) => {
      requests.push([p.expectedVersion, p.tasks[0].title]);
      if (requests.length === 1) await new Promise(resolve => { reply = resolve; });
      return {...cache['session-tasks'], tasks:p.tasks, version:p.expectedVersion+1};
    },
  });
  await page.type('task A');
  await page.tick();
  await page.type('task AB');
  await page.tick();
  await act(async () => reply());
  await page.tick();
  assert.equal(page.field().props.value, 'task AB');
  assert.deepEqual(requests, [[1, 'task A'], [2, 'task AB']]);
  assert.deepEqual(page.calls, []);
});

test('share editors participate in the same leave guard and keep the draft on a failed heartbeat', async t => {
  const page = await mount(t, Shares);
  const editor = () => page.tree.root.find(n => n.props.placeholder?.includes('概览内容'));
  await act(async () => editor().props.onChange('draft'));
  await page.refresh();
  assert.equal(editor().props.value, 'draft');
  assert.equal(typeof page.leave.current, 'function');
});

test('after losing a lease, retry retains the original version until a conflict is resolved', async t => {
  const attempts = [];
  const page = await mount(t, Notes);
  api.refreshLease = async () => { throw new LeaseLostError('expired'); };
  const remote = { ...cache['team-notes'][0], version:4, title:'remote', activeLease:{userId:'gm',startedAt:30} };
  api.startLease = async () => remote;
  api.saveTeamNote = async (_c,_id,_u,p) => {
    attempts.push([p.title, p.expectedVersion, p.leaseStartedAt]);
    throw new VersionConflictError('changed', { remote });
  };
  await page.type('mine');
  await page.refresh();
  await page.tick();
  assert.deepEqual(attempts, []);
  await page.click('重试保存');
  assert.deepEqual(attempts, [['mine',1,30]]);
  assert.equal(page.field().props.value, 'mine');
  const dialog = page.tree.root.find(n => n.props.onUseRemote && n.props.open);
  await act(async () => dialog.props.onUseRemote());
  await page.tick();
  assert.equal(page.field().props.value, 'remote');
  assert.equal(attempts.length, 1);
});

test('leaving waits for the latest draft and releases once, even on a double click', async t => {
  const page = await mount(t, Notes);
  let send;
  const save = api.saveTeamNote;
  api.saveTeamNote = async (...args) => {
    if (!send) await new Promise(resolve => { send = resolve; });
    return save(...args);
  };
  await page.type('first');
  await page.tick();
  await page.type('last');
  let result;
  await act(async () => {
    const leaving = page.leave.current();
    assert.equal(await page.leave.current(), false);
    send();
    result = await leaving;
  });
  assert.equal(result, true);
  assert.deepEqual(page.calls, ['first','last','end']);
});

test('unmounting before debounce drains a draft before releasing the lease', async t => {
  const page = await mount(t, Notes);
  await page.type('unsaved');
  const event = new Event('beforeunload', {cancelable:true});
  Object.defineProperty(event, 'returnValue', {writable:true});
  window.dispatchEvent(event);
  assert.equal(event.defaultPrevented, true);
  await act(async () => page.tree.unmount());
  assert.deepEqual(page.calls, ['unsaved','end']);
});

test('a late lease response for a previously opened share is released on unmount', async t => {
  let reply;
  const releases = [];
  const page = await mount(t, Shares, {
    startShareLease: () => new Promise(resolve => { reply = resolve; }),
    endShareLease: async (_c,id,_u,token) => releases.push([id,token]),
  });
  await act(async () => page.tree.unmount());
  await act(async () => reply({ ...cache.shares[0], activeLease:{startedAt:44} }));
  assert.deepEqual(releases, [['s',44]]);
});

test('only releases are idempotent for an already missing lease', async () => {
  const send = (status, error, releasing = false) => collaboration.callGeneratedCollaboration(
    () => Promise.reject({status, error}),
    { remoteFieldNames:[], messageFromPayload: payload => payload.error },
    releasing,
  );
  await assert.rejects(send(409, 'lease_missing'), LeaseLostError);
  await send(409, 'lease_missing', true);
  await assert.rejects(send(500, 'lease_missing', true), LeaseLostError);
  await assert.rejects(send(500, 'database_error', true), /database_error/);
});

test('an editable shared tab cannot hide the main guard or close after a failed save', async t => {
  const tab = {id:'tab', type:'characters', entityId:'shared:s', title:'share'};
  const closed = [];
  globalThis.testTabs = { tabs:[tab], activeTabId:tab.id, closeTab:id => closed.push(id) };
  const page = await mount(t, Notes, {
    saveShareContent: async () => { throw new Error('offline'); },
  }, true);
  await act(async () => { await import('../src/pages/SharedContent.tsx'); });
  await page.type('note');
  const editor = page.tree.root.find(n => n.props.placeholder?.includes('概览内容'));
  await act(async () => editor.props.onChange('share'));
  assert.equal(typeof page.leave.current, 'function');
  assert.equal(typeof page.leave.panel.current, 'function');
  const close = page.tree.root.findByType(TabPanel).findAllByType('button').find(b => b.props.title === '关闭标签页');
  await act(async () => close.props.onClick({stopPropagation(){}}));
  assert.deepEqual(closed, []);
  await page.click('返回主页');
  assert.deepEqual(page.calls, ['note','end']);
});
