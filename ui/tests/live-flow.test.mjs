import test from 'node:test';
import assert from 'node:assert/strict';
import { currentStep, updateStep } from '../src/features/live-session/liveAgenda.ts';

const agenda = (...statuses) => statuses.map((status, i) => ({
  id: String(i), status, title: '流程 ' + i, notes: '节点说明', plannedMinutes: 15,
}));
const states = items => items.map(item => item.status);

test('进入现场先找进行中节点，再找第一个未处理节点，空流程和已结束流程不误选', () => {
  assert.equal(currentStep(agenda('pending', 'active', 'pending')), 1);
  assert.equal(currentStep(agenda('completed', 'deferred', 'pending')), 2);
  assert.equal(currentStep(agenda('completed', 'skipped', 'deferred')), -1);
  assert.equal(currentStep([]), -1);
});

test('完成、跳过和顺延保留独立状态，继续时略过已处理节点', () => {
  const original = agenda('pending', 'skipped', 'deferred', 'pending', 'pending');
  const after = updateStep(original, 0, 'completed');
  assert.deepEqual(states(after), ['completed', 'skipped', 'deferred', 'active', 'pending']);
  assert.deepEqual(after[0], { ...original[0], status: 'completed' });
  assert.equal(original[0].status, 'pending');
  assert.equal(after[1], original[1]);
  const skipped = updateStep(after, 3, 'skipped');
  const finished = updateStep(skipped, 4, 'deferred');
  assert.deepEqual(states(finished), ['completed', 'skipped', 'deferred', 'skipped', 'deferred']);
  assert.equal(currentStep(finished), -1);
});

test('手动切换不会擅自完成原节点，末尾推进时回到前面未处理的节点', () => {
  const selected = updateStep(agenda('active', 'pending', 'completed'), 2, 'active');
  assert.deepEqual(states(selected), ['pending', 'pending', 'active']);
  assert.deepEqual(states(updateStep(selected, 2, 'completed')), ['active', 'pending', 'completed']);
});

test('从准备页带入多个进行中节点时，一次推进后只保留一个当前节点', () => {
  const after = updateStep(agenda('active', 'active', 'active'), 0, 'completed');
  assert.deepEqual(states(after), ['completed', 'active', 'pending']);
});
