import test from 'node:test';
import assert from 'node:assert/strict';
import { elapsedTime, sessionTiming } from '../src/features/live-session/sessionClock.ts';
import { createGameSession, normalizeGameSessions } from '../src/utils/gameSessions.ts';

test('预览不计时，结束后冻结，再次开团不把中间的间隔算进去', () => {
  let session = createGameSession(2);
  const change = (status, now) => { session = { ...session, status, ...sessionTiming(session, status, now) }; };
  assert.equal(elapsedTime(session, 10000), '00:00:00');
  change('active', 1000);
  assert.equal(elapsedTime(session, 3662000), '01:01:01');
  change('completed', 3662000);
  assert.equal(elapsedTime(session, 8000000), '01:01:01');
  change('active', 8000000);
  const [saved] = normalizeGameSessions([session]);
  assert.equal(elapsedTime(saved, 8001000), '01:01:02');
  assert.equal(saved.startedAt, 1000);
});

test('兼容没有暂停字段的旧场次和设备间的时间差', () => {
  const session = { status: 'active', startedAt: 5000 };
  assert.equal(elapsedTime(session, 4000), '00:00:00');
  assert.equal(elapsedTime(session, 360005000), '100:00:00');
});
