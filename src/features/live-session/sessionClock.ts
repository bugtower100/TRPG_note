import type { GameSession, GameSessionStatus } from '../../types';

export function sessionTiming(session: GameSession, status: GameSessionStatus, now: number) {
  if (status === 'preparing') return { startedAt: undefined, completedAt: undefined, pausedMs: undefined };
  if (status === 'completed') return { completedAt: now };
  const pause = session.startedAt && session.completedAt ? Math.max(0, now - session.completedAt) : 0;
  return { startedAt: session.startedAt || now, completedAt: undefined, pausedMs: (session.pausedMs || 0) + pause };
}

export function elapsedTime(session: GameSession, now: number) {
  const end = session.status === 'active' ? now : session.completedAt;
  const seconds = session.startedAt && end
    ? Math.max(0, Math.floor((end - session.startedAt - (session.pausedMs || 0)) / 1000)) : 0;
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(value => String(value).padStart(2, '0')).join(':');
}
