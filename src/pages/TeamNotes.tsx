import { isAndroidOffline } from '../utils/offlineMode';
import React, { useEffect, useMemo, useState } from 'react';
import { useCollaborationEditor } from '../hooks/useCollaborationEditor';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, FilePlus2, GripVertical, Lock, Trash2, Unlock } from 'lucide-react';
import RichTextEditor from '../components/common/RichTextEditor';
import RichTextDisplay from '../components/common/RichTextDisplay';
import ConfirmDialog from '../components/common/ConfirmDialog';
import ConflictResolveDialog from '../components/common/ConflictResolveDialog';
import { useCampaignSession } from '../context/CampaignContext';
import { queryKeys } from '../query/queryKeys';
import { CampaignConfig, TeamNoteDocument } from '../types';
import { teamNotesService } from '../services/teamNotesService';
import { useSearchParams } from 'react-router-dom';
import { getCampaignRoleLabel } from '../utils/campaignRoles';

const noteLabel = isAndroidOffline ? '笔记' : '团队笔记';

const mergeSavedNote = (notes: TeamNoteDocument[], saved: TeamNoteDocument) => {
  if (saved.sortLocked) {
    return notes.map((item) => item.id === saved.id ? saved : item);
  }
  return [saved, ...notes.filter((item) => item.id !== saved.id)];
};

const TeamNotes: React.FC = () => {
  const { currentCampaignId, user } = useCampaignSession();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const [config, setConfig] = useState<CampaignConfig | null>(null);
  const [notes, setNotes] = useState<TeamNoteDocument[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftContent, setDraftContent] = useState('');
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [statusText, setStatusText] = useState('');
  const [deletingNote, setDeletingNote] = useState<TeamNoteDocument | null>(null);
  const [conflictNote, setConflictNote] = useState<TeamNoteDocument | null>(null);
  const [draggingNoteId, setDraggingNoteId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ id: string; position: 'before' | 'after' } | null>(null);
  const [lockingNoteId, setLockingNoteId] = useState<string | null>(null);
  const [isReordering, setIsReordering] = useState(false);
  const selectedNote = useMemo(() => notes.find((note) => note.id === selectedId) || null, [notes, selectedId]);
  const selectedNoteId = selectedNote?.id ?? null;
  const requestedNoteId = searchParams.get('noteId');
  const memberRole = useMemo(() => {
    if (!config || !user) return 'PL';
    return config.members.find((member) => member.userId === user.id)?.role || 'PL';
  }, [config, user]);
  const configQueryKey = currentCampaignId
    ? queryKeys.campaigns.config(currentCampaignId, user?.id)
    : ['campaigns', 'config', 'disabled'] as const;
  const notesQueryKey = useMemo(
    () => currentCampaignId
      ? queryKeys.campaigns.teamNotes(currentCampaignId, user?.id)
      : ['campaigns', 'team-notes', 'disabled'] as const,
    [currentCampaignId, user?.id]
  );
  const configQuery = useQuery({
    queryKey: configQueryKey,
    queryFn: async () => {
      if (!currentCampaignId || !user) {
        return null;
      }
      return teamNotesService.getConfig(currentCampaignId, user);
    },
    enabled: Boolean(currentCampaignId && user),
    refetchInterval: isAndroidOffline || editing ? false : 15_000,
  });
  const notesQuery = useQuery({
    queryKey: notesQueryKey,
    queryFn: async () => {
      if (!currentCampaignId || !user) {
        return [] as TeamNoteDocument[];
      }
      return teamNotesService.listTeamNotes(currentCampaignId, user);
    },
    enabled: Boolean(currentCampaignId && user),
    refetchInterval: isAndroidOffline || editing ? false : 15_000,
  });

  const summarizeNote = (note: { title: string; content: string }) => {
    const plainContent = note.content.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const contentPreview = plainContent.length > 120 ? `${plainContent.slice(0, 120)}...` : plainContent;
    return [note.title || '（无标题）', contentPreview || '（无正文）'].join('\n');
  };

  useEffect(() => {
    if (configQuery.data) {
      setConfig(configQuery.data);
    }
  }, [configQuery.data]);

  useEffect(() => {
    if (!notesQuery.data || editing) return;
    setNotes(notesQuery.data);
    setSelectedId((prev) => prev ?? notesQuery.data[0]?.id ?? null);
  }, [editing, notesQuery.data]);

  useEffect(() => {
    const error = notesQuery.error ?? configQuery.error;
    if (!error) return;
    setStatusText(error instanceof Error ? error.message : `${noteLabel}加载失败`);
  }, [configQuery.error, notesQuery.error]);

  useEffect(() => {
    if (!selectedNote || editing) return;
    setDraftTitle(selectedNote.title);
    setDraftContent(selectedNote.content);
  }, [selectedNote, editing]);

  useEffect(() => {
    if (editing || !requestedNoteId || notes.length === 0) return;
    const exists = notes.some((note) => note.id === requestedNoteId);
    if (!exists) return;
    setSelectedId(requestedNoteId);
    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete('noteId');
    setSearchParams(nextParams, { replace: true });
  }, [editing, notes, requestedNoteId, searchParams, setSearchParams]);

  const title = draftTitle.trim() || `新的${noteLabel}`;
  const editor = useCollaborationEditor<TeamNoteDocument>({
    id: selectedNoteId, editing, setEditing, setStatus: setStatusText, setConflict: setConflictNote,
    draft: JSON.stringify([title, draftContent]),
    start: () => teamNotesService.startLease(currentCampaignId, selectedNoteId, user, memberRole),
    refresh: startedAt => teamNotesService.refreshLease(currentCampaignId, selectedNoteId, user, memberRole, startedAt),
    save: (expectedVersion, leaseStartedAt, keepalive) => teamNotesService.saveTeamNote(currentCampaignId, selectedNoteId, user, {
      title, content: draftContent, expectedVersion, leaseStartedAt,
    }, keepalive),
    release: (startedAt, keepalive) => teamNotesService.endLease(currentCampaignId, selectedNoteId, user, startedAt, keepalive),
    update: saved => {
      const update = (prev: TeamNoteDocument[] = []) => editing
        ? mergeSavedNote(prev, saved)
        : prev.map(note => note.id === saved.id ? saved : note);
      setNotes(update);
      queryClient.setQueryData<TeamNoteDocument[]>(notesQueryKey, update);
    },
    hydrate: note => {
      setDraftTitle(note.title);
      setDraftContent(note.content);
    },
    stopped: () => {
      void configQuery.refetch();
      queryClient.setQueryData<TeamNoteDocument[]>(notesQueryKey, (prev = []) =>
        prev.map(note => note.id === selectedNoteId ? { ...note, activeLease: null } : note)
      );
    },
  });

  const stop = editor.stop;
  useEffect(() => {
    if (editing && requestedNoteId && requestedNoteId !== selectedNoteId) void stop();
  }, [editing, requestedNoteId, selectedNoteId, stop]);

  const toggleEdit = async () => {
    if (editing) return editor.stop();
    setBusy(true);
    try {
      await editor.start();
    } finally {
      setBusy(false);
    }
  };

  const handleCreate = async () => {
    if (!currentCampaignId || !user) return;
    setBusy(true);
    try {
      if (editing && !await editor.stop()) return;
      const created = await teamNotesService.createTeamNote(currentCampaignId, user, `新的${noteLabel}`);
      setNotes((prev) => [created, ...prev]);
      queryClient.setQueryData<TeamNoteDocument[]>(notesQueryKey, (prev = []) => [created, ...prev]);
      setSelectedId(created.id);
      setDraftTitle(created.title);
      setDraftContent(created.content);
      setStatusText(`已创建${noteLabel}`);
    } catch (error) {
      setStatusText(error instanceof Error ? error.message : '创建笔记失败');
    } finally {
      setBusy(false);
    }
  };

  const handleSelectNote = async (noteId: string) => {
    if (noteId === selectedId || busy) return;
    if (editing && !await editor.stop()) return;
    setConflictNote(null);
    setSelectedId(noteId);
  };

  const handleDeleteNote = async () => {
    if (!currentCampaignId || !user || !deletingNote) return;
    setBusy(true);
    try {
      if (editing && !await editor.stop()) return;
      await teamNotesService.deleteTeamNote(currentCampaignId, deletingNote.id, user);
      const removedId = deletingNote.id;
      const nextNotes = notes.filter((item) => item.id !== removedId);
      setDeletingNote(null);
      setNotes(nextNotes);
      queryClient.setQueryData<TeamNoteDocument[]>(notesQueryKey, nextNotes);
      setSelectedId((prev) => {
        if (prev !== removedId) return prev;
        const next = nextNotes[0];
        return next?.id ?? null;
      });
      if (selectedId === removedId) {
        setDraftTitle('');
        setDraftContent('');
      }
      setStatusText(`${noteLabel}已删除`);
    } catch (error) {
      setStatusText(error instanceof Error ? error.message : '删除笔记失败');
    } finally {
      setBusy(false);
    }
  };

  const leaseLabel = selectedNote?.activeLease && selectedNote.activeLease.userId !== user?.id
    ? `${selectedNote.activeLease.username} 正在编辑...`
    : selectedNote?.activeLease?.userId === user?.id
      ? '你正在编辑'
      : '';

  const handleToggleOrderLock = async (note: TeamNoteDocument) => {
    if (!currentCampaignId || !user || lockingNoteId) return;
    setLockingNoteId(note.id);
    try {
      const saved = await teamNotesService.setTeamNoteOrderLock(currentCampaignId, note.id, user, !note.sortLocked);
      setNotes((prev) => prev.map((item) => item.id === saved.id ? saved : item));
      queryClient.setQueryData<TeamNoteDocument[]>(notesQueryKey, (prev = []) =>
        prev.map((item) => item.id === saved.id ? saved : item)
      );
      setStatusText(saved.sortLocked ? '已锁定笔记顺序' : '已解除笔记顺序锁定');
    } catch (error) {
      setStatusText(error instanceof Error ? error.message : '更新顺序锁失败');
    } finally {
      setLockingNoteId(null);
    }
  };

  const clearNoteDragState = () => {
    setDraggingNoteId(null);
    setDropTarget(null);
  };

  const handleDropNote = async (targetId: string) => {
    if (!currentCampaignId || !user || !draggingNoteId || !dropTarget || isReordering) {
      clearNoteDragState();
      return;
    }
    const previousNotes = notes;
    const nextNotes = [...notes];
    const sourceIndex = nextNotes.findIndex((note) => note.id === draggingNoteId);
    if (sourceIndex < 0 || draggingNoteId === targetId) {
      clearNoteDragState();
      return;
    }
    const [draggedNote] = nextNotes.splice(sourceIndex, 1);
    const targetIndex = nextNotes.findIndex((note) => note.id === targetId);
    if (targetIndex < 0) {
      clearNoteDragState();
      return;
    }
    const insertIndex = dropTarget.position === 'after' ? targetIndex + 1 : targetIndex;
    nextNotes.splice(insertIndex, 0, draggedNote);
    clearNoteDragState();
    setNotes(nextNotes);
    queryClient.setQueryData<TeamNoteDocument[]>(notesQueryKey, nextNotes);
    setIsReordering(true);
    try {
      const saved = await teamNotesService.reorderTeamNotes(currentCampaignId, user, nextNotes.map((note) => note.id));
      setNotes(saved);
      queryClient.setQueryData<TeamNoteDocument[]>(notesQueryKey, saved);
      setStatusText('笔记顺序已保存');
    } catch (error) {
      setNotes(previousNotes);
      queryClient.setQueryData<TeamNoteDocument[]>(notesQueryKey, previousNotes);
      setStatusText(error instanceof Error ? error.message : '保存笔记顺序失败');
      void notesQuery.refetch();
    } finally {
      setIsReordering(false);
    }
  };

  return (
    <div className="notes-page space-y-4" {...(editor.closing ? { inert: '' } : {})}>
      <section className="page-section">
        <div className="flex flex-col lg:flex-row lg:items-end gap-4 lg:justify-between">
          <div>
            <h2 className="text-xl sm:text-2xl font-bold">跑团笔记</h2>
            {!isAndroidOffline && <div className="text-sm theme-text-secondary mt-1">
              当前身份：{getCampaignRoleLabel(memberRole)} · 模组可见性：{config?.visibility === 'public' ? '公开' : '私密'}
            </div>}
          </div>
          {!isAndroidOffline && <div className="text-sm theme-text-secondary">模组公开/私密请在主页设置</div>}
        </div>
        {statusText && <div className="mt-3 text-sm theme-text-secondary">{statusText}</div>}
        {editor.retry && <button type="button" onClick={editor.retry} className="mt-2 text-sm underline">重试保存</button>}
      </section>

      <div className="workspace-notes-grid">
        <aside data-tour="team-notes-list" className="workspace-list-pane">
          <div className="flex items-center justify-between gap-2 mb-3">
            <div className="font-semibold">笔记列表</div>
            <button
              type="button"
              onClick={handleCreate}
              disabled={busy}
              className="px-3 py-2 rounded border border-theme hover:bg-primary-light flex items-center gap-2 text-sm"
            >
              <FilePlus2 size={16} />
              新建
            </button>
          </div>
          <div className="space-y-2 max-h-[60vh] overflow-y-auto">
            {notes.map((note) => {
              const activeElsewhere = note.activeLease && note.activeLease.userId !== user?.id;
              const isDropBefore = dropTarget?.id === note.id && dropTarget.position === 'before' && draggingNoteId !== note.id;
              const isDropAfter = dropTarget?.id === note.id && dropTarget.position === 'after' && draggingNoteId !== note.id;
              return (
                <div
                  key={note.id}
                  onDragOver={(event) => {
                    if (!draggingNoteId || draggingNoteId === note.id) return;
                    event.preventDefault();
                    const rect = event.currentTarget.getBoundingClientRect();
                    setDropTarget({ id: note.id, position: event.clientY < rect.top + rect.height / 2 ? 'before' : 'after' });
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    void handleDropNote(note.id);
                  }}
                  className={`relative flex items-center gap-1 rounded border transition-colors ${
                    selectedId === note.id ? 'border-primary bg-primary-light' : 'border-theme hover:bg-primary-light/50'
                  } ${draggingNoteId === note.id ? 'opacity-50' : ''}`}
                >
                  {isDropBefore && <div className="absolute -top-1 left-0 right-0 h-0.5 bg-primary rounded" />}
                  <span
                    draggable={!isReordering}
                    onDragStart={(event) => {
                      event.dataTransfer.effectAllowed = 'move';
                      event.dataTransfer.setData('text/plain', note.id);
                      setDraggingNoteId(note.id);
                      setDropTarget(null);
                    }}
                    onDragEnd={clearNoteDragState}
                    className="pl-2 text-gray-400 cursor-grab active:cursor-grabbing"
                    title="拖拽调整顺序"
                  >
                    <GripVertical size={16} />
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleSelectNote(note.id)}
                    className="min-w-0 flex-1 p-3 text-left"
                  >
                    <div className="font-medium truncate">{note.title}</div>
                    <div className="text-xs theme-text-secondary mt-1 truncate">
                      {activeElsewhere ? `${note.activeLease?.username} 正在编辑...` : `版本 ${note.version}`}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleToggleOrderLock(note)}
                    disabled={lockingNoteId === note.id}
                    aria-pressed={note.sortLocked}
                    className={`mr-2 p-1.5 rounded border disabled:opacity-50 ${
                      note.sortLocked ? 'border-primary text-primary bg-primary/10' : 'border-theme theme-text-secondary hover:text-primary'
                    }`}
                    title={note.sortLocked ? '解除顺序锁定' : '锁定当前顺序'}
                  >
                    {note.sortLocked ? <Lock size={14} /> : <Unlock size={14} />}
                  </button>
                  {isDropAfter && <div className="absolute -bottom-1 left-0 right-0 h-0.5 bg-primary rounded" />}
                </div>
              );
            })}
            {notes.length === 0 && <div className="text-sm theme-text-secondary p-2">还没有{noteLabel}</div>}
          </div>
        </aside>

        <section className="workspace-editor-pane">
          {selectedNote ? (
            <div className="space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:justify-between">
                <div className="flex-1 min-w-0">
                  <input
                    value={editing ? draftTitle : selectedNote.title}
                    onChange={(e) => setDraftTitle(e.target.value)}
                    disabled={!editing}
                    className="w-full text-xl font-bold bg-transparent border-b border-theme focus:outline-none focus:border-primary disabled:opacity-100"
                  />
                  <div className="text-xs theme-text-secondary mt-1 flex items-center gap-2">
                    <span>更新者：{selectedNote.updatedByName}</span>
                    <span>·</span>
                    <span>{new Date(selectedNote.updatedAt).toLocaleString()}</span>
                  </div>
                </div>
                <div data-tour="team-notes-editor-actions" className="flex items-center gap-2 flex-wrap">
                  {leaseLabel && (
                    <span className="px-2 py-1 rounded text-xs border border-theme bg-primary-light flex items-center gap-1">
                      <AlertCircle size={14} />
                      {leaseLabel}
                    </span>
                  )}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={toggleEdit}
                    className={`px-3 py-2 rounded flex items-center gap-2 ${
                      editing
                        ? 'border border-theme hover:bg-primary-light'
                        : 'bg-primary text-white hover:bg-primary-dark'
                    }`}
                  >
                    {editing ? <Lock size={16} /> : <Unlock size={16} />}
                    {editing ? '结束编辑' : '进入编辑'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeletingNote(selectedNote)}
                    className="px-2 py-1.5 rounded border border-red-200 text-red-600 hover:bg-red-50 flex items-center gap-1.5 text-xs ml-2 sm:ml-4"
                    disabled={busy}
                  >
                    <Trash2 size={14} />
                    删除笔记
                  </button>
                </div>
              </div>
              {editing ? (
                <div data-tour="team-notes-editor-body">
                  <RichTextEditor
                    value={draftContent}
                    onChange={setDraftContent}
                    placeholder={isAndroidOffline ? '记录跑团笔记...' : '记录团队共用笔记...'}
                    minHeight="420px"
                    mode="edit"
                  />
                </div>
              ) : (
                <div data-tour="team-notes-editor-body" className="min-h-[280px] py-3 overflow-y-auto">
                  <RichTextDisplay content={selectedNote.content} />
                </div>
              )}
            </div>
          ) : (
            <div className="h-full flex items-center justify-center theme-text-secondary">请选择或新建一条{noteLabel}</div>
          )}
        </section>
      </div>
      <ConfirmDialog
        open={Boolean(deletingNote)}
        title={`确认删除${noteLabel}`}
        description={`确定要删除${noteLabel}「${deletingNote?.title || '未命名笔记'}」吗？此操作不可恢复。`}
        confirmText="删除"
        cancelText="取消"
        onCancel={() => setDeletingNote(null)}
        onConfirm={handleDeleteNote}
      />
      <ConflictResolveDialog
        open={Boolean(conflictNote) && selectedId === conflictNote?.id}
        title="检测到编辑冲突"
        description="远端内容已经更新。你可以加载远端版本，或使用当前草稿进行覆盖保存。"
        localSummary={summarizeNote({ title: draftTitle, content: draftContent })}
        remoteSummary={summarizeNote({
          title: conflictNote?.title || '',
          content: conflictNote?.content || '',
        })}
        onUseRemote={() => conflictNote && editor.loadRemote(conflictNote)}
        onOverwrite={() => conflictNote && void editor.save(conflictNote.version)}
        onCancel={() => setConflictNote(null)}
      />
    </div>
  );
};

export default TeamNotes;
