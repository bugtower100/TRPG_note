import { createContext, useContext, useLayoutEffect, useMemo, useRef, type MutableRefObject } from 'react';

type LeaveGuard = (() => Promise<boolean>) | null;

type GuardSlot = MutableRefObject<LeaveGuard> & { panel?: MutableRefObject<LeaveGuard> };
export const WorkspaceLeaveContext = createContext<GuardSlot | null>(null);

// The route and the detail panel can each hold a different editing lease.
export function useWorkspaceGuards() {
  const panel = useRef<LeaveGuard>(null);
  return useMemo(() => ({ current: null as LeaveGuard, panel }), []);
}

export function useWorkspaceLeaveGuard(guard: LeaveGuard) {
  const slot = useContext(WorkspaceLeaveContext);
  useLayoutEffect(() => {
    if (!slot) return;
    slot.current = guard;
    return () => { slot.current = null; };
  }, [guard, slot]);
}
