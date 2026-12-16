import assert from 'node:assert/strict';
import { test } from 'node:test';
import React, { useState } from 'react';
import { act, create } from 'react-test-renderer';
import { ReactFlowProvider, useStoreApi } from '@xyflow/react';
import { getNodesInside } from '@xyflow/system';
import MindMapViewport from '../src/features/mind-maps/components/MindMapViewport.tsx';
import { useMindMapHistory } from '../src/features/mind-maps/hooks/useMindMapHistory.ts';
import { mindMapHistoryService, MindMapHistoryConflictError } from '../src/services/mindMapHistoryService.ts';

globalThis.window = new EventTarget();
window.requestAnimationFrame = callback => setTimeout(callback, 0);
globalThis.document = new EventTarget();
const tick = () => new Promise(resolve => setTimeout(resolve, 15));
const debounce = () => new Promise(resolve => setTimeout(resolve, 380));
const user = { id: 'test-user' };
const initialMap = { id: 'map', name: 'initial', nodes: [] };
const historyDocument = (campaignId, version = 1, histories = {}) => ({ campaignId, version, histories });

test('fit waits for current nodes, measurements and container; manual fit restores visibility', async () => {
  let store;
  const viewports = [];
  function Probe(props) {
    store = useStoreApi();
    return React.createElement(MindMapViewport, props);
  }
  const tree = props => React.createElement(ReactFlowProvider, { initialMinZoom: 0.2 }, React.createElement(Probe, props));
  let nodes = [{ id: 'root', position: { x: 4000, y: 4000 }, data: {} }];
  let props = { nodes, requestKey: 'initial', ready: true };
  let root;
  await act(async () => { root = create(tree(props)); });
  await act(async () => {
    store.setState({ panZoom: { setViewport: async viewport => { viewports.push(viewport); } } });
    store.getState().setNodes(nodes);
    await tick();
  });
  assert.equal(viewports.length, 0, 'unmeasured nodes must not be fitted');
  nodes = nodes.map(node => ({ ...node, measured: { width: 220, height: 96 } }));
  const adopt = (next) => {
    store.getState().setNodes(next);
    for (const node of store.getState().nodeLookup.values()) {
      node.internals.handleBounds = { source: [], target: [] };
    }
    store.setState({});
  };
  await act(async () => {
    props = { ...props, nodes };
    root.update(tree(props));
    adopt(nodes);
    await tick();
  });
  assert.equal(viewports.length, 0, 'zero size container must not be fitted');
  await act(async () => { store.setState({ width: 1000, height: 600 }); await tick(); });
  assert.equal(viewports.length, 1);
  const visible = viewport => getNodesInside(store.getState().nodeLookup,
    { x: 0, y: 0, width: 1000, height: 600 }, [viewport.x, viewport.y, viewport.zoom], true).length;
  assert.equal(visible(viewports.at(-1)), 1);
  assert.equal(visible({ x: 0, y: 0, zoom: 1 }), 0);

  // A new canvas snapshot must never fit the old nodes, even if they are measured.
  nodes = [{ ...nodes[0], id: 'replacement', position: { x: -4000, y: -4000 } }];
  await act(async () => {
    props = { nodes, requestKey: 'replacement', ready: false };
    root.update(tree(props)); await tick();
  });
  assert.equal(viewports.length, 1);
  await act(async () => {
    adopt(nodes);
    props = { ...props, ready: true };
    root.update(tree(props)); await tick();
  });
  assert.equal(viewports.length, 2);
  assert.equal(visible(viewports.at(-1)), 1);
  await act(async () => {
    props = { ...props, requestKey: 'manual-fit' };
    root.update(tree(props)); await tick();
  });
  assert.equal(viewports.length, 3, 'manual fit works without changing node data');
  await act(async () => { root.update(tree(props)); await tick(); });
  assert.equal(viewports.length, 3, 'ordinary rerenders must not reset a user viewport');

  nodes = [...nodes, { id: 'new-child', position: { x: 5000, y: 5000 }, data: {} }];
  await act(async () => {
    props = { nodes, requestKey: 'add', ready: true };
    root.update(tree(props)); adopt(nodes); await tick();
  });
  assert.equal(viewports.length, 3, 'adding a node waits for its measurement');
  nodes = nodes.map(node => ({ ...node, measured: { width: 220, height: 96 } }));
  await act(async () => {
    props = { ...props, nodes };
    root.update(tree(props)); adopt(nodes); await tick();
  });
  assert.equal(viewports.length, 4);
  assert.equal(visible(viewports.at(-1)), 2, 'fit must include widely separated nodes');
  nodes = nodes.slice(0, 1);
  await act(async () => {
    props = { nodes, requestKey: 'delete', ready: true };
    root.update(tree(props)); adopt(nodes); await tick();
  });
  assert.equal(viewports.length, 5);
  assert.equal(visible(viewports.at(-1)), 1, 'deleting a node fits the remaining nodes');
  await act(async () => { root.unmount(); });
});

async function mountHistory(t) {
  const calls = [];
  const originalLoad = mindMapHistoryService.load;
  const originalSave = mindMapHistoryService.save;
  mindMapHistoryService.load = async id => historyDocument(id);
  mindMapHistoryService.save = (id, _user, histories, version, keepalive) => new Promise((resolve, reject) => {
    calls.push({ id, histories, version, keepalive, resolve: () => resolve(historyDocument(id, version + 1, histories)), reject });
  });
  let api;
  function Probe({ campaignId }) {
    const [map, setMap] = useState(initialMap);
    api = { ...useMindMapHistory({ activeMindMap: map, campaignId, user, persistMindMap: setMap }), map };
    return null;
  }
  let root;
  await act(async () => { root = create(React.createElement(Probe, { campaignId: 'first' })); });
  t.after(async () => {
    await act(async () => { root.unmount(); });
    mindMapHistoryService.load = originalLoad;
    mindMapHistoryService.save = originalSave;
  });
  return {
    calls, api: () => api,
    edit: async name => { await act(async () => { api.commitMindMap({ ...api.map, name }); }); },
    flush: async () => { await act(async () => { await debounce(); }); },
    settle: async index => { await act(async () => { calls[index].resolve(); }); },
    switchCampaign: async () => { await act(async () => { root.update(React.createElement(Probe, { campaignId: 'second' })); }); },
  };
}

test('slow history saves serialize and drain newer edits using the acknowledged version', async t => {
  const h = await mountHistory(t);
  await h.edit('one'); await h.flush();
  await h.edit('two'); await h.flush();
  assert.equal(h.calls.length, 1, 'do not overlap requests when debounce expires');
  await h.settle(0);
  assert.equal(h.calls.length, 2);
  assert.equal(h.calls[1].version, 2);
  assert.deepEqual(h.calls[1].histories.map.past.map(map => map.name), ['initial', 'one']);
  await h.settle(1);
  assert.equal(h.api().syncStatus, 'ready');
});

test('campaign switching drains the old session without contaminating the new session', async t => {
  const h = await mountHistory(t);
  await h.edit('one'); await h.flush();
  await h.edit('two');
  await h.switchCampaign();
  assert.equal(h.api().canUndo, false);
  await h.settle(0);
  assert.equal(h.calls[1].id, 'first');
  assert.equal(h.calls[1].keepalive, true);
  assert.equal(h.calls[1].histories.map.past.length, 2);
  await h.settle(1);
  assert.equal(h.api().canUndo, false);
  assert.equal(h.api().syncStatus, 'ready');
});

test('a conflict retries the latest edits without duplicating undo history', async t => {
  const h = await mountHistory(t);
  await h.edit('one'); await h.flush();
  await h.edit('two');
  await act(async () => {
    h.calls[0].reject(new MindMapHistoryConflictError(historyDocument('first', 7, {
      map: { past: [initialMap], future: [] }, other: { past: [], future: [] },
    })));
  });
  assert.equal(h.calls[1].version, 7);
  assert.deepEqual(h.calls[1].histories.map.past.map(map => map.name), ['initial', 'one']);
  assert.ok(h.calls[1].histories.other);
  await h.settle(1);
  assert.equal(h.api().syncStatus, 'ready');
});

test('a failed history save retains local undo state and retries on the next edit', async t => {
  const h = await mountHistory(t);
  await h.edit('one'); await h.flush();
  await act(async () => { h.calls[0].reject(new Error('offline')); });
  assert.equal(h.api().syncStatus, 'error');
  assert.equal(h.api().canUndo, true);
  await h.edit('two'); await h.flush();
  assert.equal(h.calls[1].version, 1);
  assert.equal(h.calls[1].histories.map.past.length, 2);
  await h.settle(1);
  assert.equal(h.api().syncStatus, 'ready');
});
