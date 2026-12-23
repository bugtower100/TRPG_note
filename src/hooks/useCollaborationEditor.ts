import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { LeaseLostError, VersionConflictError } from '../services/conflictError';
import { useWorkspaceLeaveGuard } from './useWorkspaceLeaveGuard';

interface Versioned {
  version: number;
  updatedAt: number;
  activeLease?: { startedAt: number } | null;
}

interface Editor<T extends Versioned> {
  id: string | null;
  editing: boolean;
  setEditing: (editing: boolean) => void;
  draft: string;
  start: () => Promise<T>;
  refresh: (startedAt: number) => Promise<T>;
  save: (version: number, startedAt: number, keepalive: boolean) => Promise<T>;
  release: (startedAt: number, keepalive: boolean) => Promise<void>;
  update: (saved: T) => void;
  hydrate: (document: T) => void;
  stopped: () => void;
  setStatus: (message: string) => void;
  setConflict: (remote: T | null) => void;
}

interface Session<T extends Versioned> {
  version: number;
  startedAt: number;
  baseline: string | null;
  latest: Editor<T>;
  pending?: Promise<void>;
  refreshing?: Promise<void>;
  closing?: boolean;
  lost?: boolean;
  detached?: boolean;
}

// Compare with the submitted draft. Servers can normalize titles and optional fields.
async function flush<T extends Versioned>(session: Session<T>, overwriteVersion?: number) {
  if (session.pending) return session.pending;
  const write = async () => {
    if (session.refreshing) await session.refreshing;
    while (overwriteVersion != null || session.latest.draft !== session.baseline) {
      if (session.lost) throw new LeaseLostError('编辑已中断，请重新获取编辑权');
      const request = session.latest;
      const saved = await request.save(overwriteVersion ?? session.version, session.startedAt, !!session.detached);
      overwriteVersion = undefined;
      session.baseline = request.draft;
      session.version = saved.version;
      session.startedAt = saved.activeLease?.startedAt ?? session.startedAt;
      request.update(saved);
      if (!session.detached) {
        request.setConflict(null);
        request.setStatus(`已保存：${new Date(saved.updatedAt).toLocaleTimeString()}`);
      }
      // Input can change during the request, even if its debounce has already fired.
    }
  };
  session.pending = write().finally(() => { session.pending = undefined; });
  return session.pending;
}

export function useCollaborationEditor<T extends Versioned>(options: Editor<T>) {
  const { editing, id, draft, setStatus, setConflict } = options;
  const current = useRef<Session<T> | null>(null);
  const latest = useRef(options);
  const opening = useRef<Editor<T> | null>(null);
  const [closing, setClosing] = useState(false);
  const [retryNeeded, setRetryNeeded] = useState(false);

  useLayoutEffect(() => {
    latest.current = options;
    if (editing && current.current) {
      current.current.latest = options;
      current.current.baseline ??= draft;
    }
  });

  const failed = useCallback((session: Session<T>, error: unknown) => {
    if (current.current !== session) return;
    if (error instanceof VersionConflictError && error.remote) {
      setConflict(error.remote);
    } else {
      if (error instanceof LeaseLostError) session.lost = true;
      setRetryNeeded(true);
    }
    setStatus(`${error instanceof Error ? error.message : '保存失败'}，草稿保留在当前页面`);
  }, [setConflict, setStatus]);

  const start = useCallback(async () => {
    const editor = latest.current;
    if (!editor.id || opening.current || current.current) return;
    opening.current = editor;
    try {
      const locked = await editor.start();
      const startedAt = locked.activeLease.startedAt;
      if (opening.current !== editor) {
        await editor.release(startedAt, true);
        return;
      }
      editor.update(locked);
      editor.hydrate(locked);
      current.current = { latest: editor, baseline: null, version: locked.version, startedAt };
      setRetryNeeded(false);
      editor.setEditing(true);
      editor.setStatus('已进入编辑状态');
    } catch (error) {
      if (opening.current === editor) editor.setStatus(error instanceof Error ? error.message : '当前无法进入编辑');
    } finally {
      if (opening.current === editor) opening.current = null;
    }
  }, []);

  const save = useCallback(async (overwriteVersion?: number) => {
    const session = current.current;
    if (!session || session.closing || session.lost) return;
    try {
      await flush(session, overwriteVersion);
      if (current.current === session) setRetryNeeded(false);
    } catch (error) {
      failed(session, error);
    }
  }, [failed]);

  const stop = useCallback(async () => {
    const session = current.current;
    if (!session || session.closing) return false;
    session.closing = true;
    setClosing(true);
    try {
      await flush(session);
      if (!session.lost) await session.latest.release(session.startedAt, false);
      current.current = null;
      setRetryNeeded(false);
      session.latest.stopped();
      session.latest.setEditing(false);
      return true;
    } catch (error) {
      failed(session, error);
      return false;
    } finally {
      session.closing = false;
      setClosing(false);
    }
  }, [failed]);

  useWorkspaceLeaveGuard(editing ? stop : null);

  useEffect(() => {
    const session = current.current;
    if (!editing || !session || session.baseline === draft) return;
    const timer = window.setTimeout(() => void save(), 1200);
    return () => window.clearTimeout(timer);
  }, [editing, draft, save]);

  useEffect(() => {
    const session = current.current;
    if (!editing || !session) return;
    const refresh = () => {
      if (session.pending || session.closing || session.refreshing || session.lost) return;
      session.refreshing = session.latest.refresh(session.startedAt)
        .then(() => { /* A heartbeat must never replace the editing version. */ })
        .catch(error => failed(session, error))
        .finally(() => { session.refreshing = undefined; });
    };
    const online = () => void save();
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (!session.pending && session.latest.draft === session.baseline) return;
      event.preventDefault();
      event.returnValue = true;
    };
    const timer = window.setInterval(refresh, 60_000);
    window.addEventListener('online', online);
    window.addEventListener('beforeunload', beforeUnload);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', online);
      window.removeEventListener('beforeunload', beforeUnload);
    };
  }, [editing, failed, save]);

  useLayoutEffect(() => {
    const detach = (event?: PageTransitionEvent) => {
      if (event?.persisted) return;
      opening.current = null;
      const session = current.current;
      current.current = null;
      if (!session || session.closing) return;
      session.detached = true;
      const release = () => session.latest.release(session.startedAt, true);
      if (session.pending || session.latest.draft !== session.baseline) {
        void flush(session).then(release, release).catch(() => {});
      } else {
        void release().catch(() => {});
      }
    };
    window.addEventListener('pagehide', detach);
    return () => {
      window.removeEventListener('pagehide', detach);
      detach();
    };
  }, [id]);

  const retry = async () => {
    const session = current.current;
    if (!session || session.closing) return;
    if (session.lost) {
      try {
        const locked = await options.start();
        session.startedAt = locked.activeLease.startedAt;
        session.lost = false;
        if (current.current !== session) return options.release(session.startedAt, true);
        // Preserve the original expected version so a remote change still raises a conflict.
      } catch (error) {
        failed(session, error);
        return;
      }
    }
    await save();
  };

  const loadRemote = (remote: T) => {
    const session = current.current;
    if (!session) return;
    session.version = remote.version;
    options.update(remote);
    options.hydrate(remote);
    session.baseline = null;
    setConflict(null);
    setStatus('已加载远端最新版本');
  };

  return { start, stop, save, loadRemote, closing, retry: retryNeeded ? retry : null };
}
