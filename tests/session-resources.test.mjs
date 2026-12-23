import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeGameSessions, orderedResources, resourceRoute, unfinishedTasks } from '../src/utils/gameSessions.ts';
import { buildGMSessionMarkdown, buildPlayerSessionMarkdown } from '../src/utils/gameSessionMarkdown.ts';

test('旧资料、地图、白板、关系图、角色卡和原文逐页去重并保留置顶顺序', () => {
  const refs = ['characters','locationMaps','mindMaps','relationGraphs','characterSheets'].map(entityType => ({entityType, entityId:'a'}));
  const doc = { entityType:'documents', entityId:'d', page:3, format:'pdf', usage:'密室', pinned:true };
  const [session] = normalizeGameSessions([{resourceRefs:[...refs,doc,doc,{...doc,page:7},{...doc,page:0}]}]);
  assert.equal(session.resourceRefs.length, 7);
  assert.deepEqual(orderedResources(session.resourceRefs).slice(0,2).map(r => r.page), [3,7]);
  assert.deepEqual(session.resourceRefs.slice(0,5).map(resourceRoute), [
    '/characters/a','/locations/maps?mapId=a','/mind-maps?mapId=a','/relation-graphs?graphId=a','/characters/sheets/a',
  ]);
  const gm = buildGMSessionMarkdown(session, {sessionTasks:[]}, [], () => '剧本');
  assert.match(gm, /剧本.*第 3 页/);
  assert.doesNotMatch(buildPlayerSessionMarkdown(session), /剧本|密室/);
});

test('已删除任务不计入遗留任务或带到下场', () => {
  assert.deepEqual(unfinishedTasks(['a','b','c'], [{id:'c',status:'todo'},{id:'b',status:'done'}]), ['c']);
});
