import { isAndroidOffline } from '../utils/offlineMode';
import { useQuery } from '@tanstack/react-query';
import { queryKeys } from '../query/queryKeys';
import { characterSheetService } from '../services/characterSheetService';
import { locationMapService } from '../services/locationMapService';
import { campaignAttachmentService } from '../services/campaignAttachmentService';
import { sessionTaskBoardService } from '../services/sessionTaskBoardService';
import { OpenDocumentContext } from '../features/prep-documents/excerptContext';
import { lazy, Suspense, useContext, useDeferredValue, useMemo, useState } from 'react';
import { remainingQuestions } from '../features/live-session/liveNoteItems';
import { sessionTiming } from '../features/live-session/sessionClock';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowDown, ArrowUp, CalendarDays, ChevronLeft, Copy, Download, ExternalLink, Pin, Plus, Search, Trash2 } from 'lucide-react';
import { v4 as uuidv4 } from 'uuid';
import { useCampaignData, useCampaignSession } from '../context/CampaignContext';
import { useCampaignMemberRole } from '../hooks/useCampaignMemberRole';
import type {
  CampaignData,
  GameSession,
  GameSessionAgendaStatus,
  GameSessionGoalStatus,
  GameSessionResourceRef,
  GameSessionStatus,
  GameSessionResourceType,
} from '../types';
import { createGameSession, createGameSessionFromPreparation, orderedResources, resourceKey, resourceLabels, resourceRoute, unfinishedTasks } from '../utils/gameSessions';
import {
  buildGMSessionMarkdown,
  buildPlayerSessionMarkdown,
  downloadSessionMarkdown,
  gameSessionMarkdownFileName,
} from '../utils/gameSessionMarkdown';

const LiveSession = lazy(() => import('../features/live-session/LiveSession'));
const LiveShelf = lazy(() => import('../features/live-session/LiveShelf'));

const STATUS_LABELS: Record<GameSessionStatus, string> = {
  preparing: '准备中',
  active: '进行中',
  completed: '已结束',
};

const GOAL_STATUS_LABELS: Record<GameSessionGoalStatus, string> = {
  pending: '未推进',
  progressed: '已推进',
  completed: '已完成',
  dropped: '放弃',
};

const AGENDA_STATUS_LABELS: Record<GameSessionAgendaStatus, string> = {
  pending: '未开始',
  active: '进行中',
  completed: '已发生',
  skipped: '跳过',
  deferred: '顺延下场',
};

const TASK_STATUS_LABELS = {
  todo: '待准备',
  in_progress: '进行中',
  done: '已完成',
} as const;

const RESOURCE_TYPES = Object.keys(resourceLabels) as GameSessionResourceType[];

const formatDateTime = (value?: number) => value ? new Date(value).toLocaleString() : '未记录';

const formatDuration = (minutes: number) => {
  if (minutes < 60) return `${minutes} 分钟`;
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return remainder > 0 ? `${hours} 小时 ${remainder} 分钟` : `${hours} 小时`;
};

const moveItem = <T,>(items: T[], fromIndex: number, toIndex: number) => {
  if (toIndex < 0 || toIndex >= items.length || fromIndex === toIndex) return items;
  const next = items.slice();
  const [item] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, item);
  return next;
};

const sessionMatchesQuery = (session: GameSession, query: string, playerView: boolean) => {
  if (!query) return true;
  const fields = playerView
    ? [session.title, session.scheduledAt, session.inWorldDate, session.playerRecap]
    : [
      session.title,
      session.scheduledAt,
      session.inWorldDate,
      session.summary,
      session.liveNotes,
      session.unresolvedItems,
      session.gmSummary,
      session.playerRecap,
      ...session.goals.map((goal) => goal.title),
      ...session.agenda.flatMap((item) => [item.title, item.notes]),
    ];
  return fields.some((field) => field.toLocaleLowerCase().includes(query));
};

interface SessionListProps {
  sessions: GameSession[];
  canEdit: boolean;
  playerView?: boolean;
  onCreate: () => void;
  onOpen: (id: string) => void;
}

function SessionList({ sessions, canEdit, playerView = false, onCreate, onOpen }: SessionListProps) {
  const [statusFilter, setStatusFilter] = useState<'all' | GameSessionStatus>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const deferredQuery = useDeferredValue(searchQuery.trim().toLocaleLowerCase());
  const visibleSessions = useMemo(() => sessions
    .filter((session) => (statusFilter === 'all' || session.status === statusFilter)
      && sessionMatchesQuery(session, deferredQuery, playerView))
    .slice()
    .sort((a, b) => b.sessionNumber - a.sessionNumber), [deferredQuery, playerView, sessions, statusFilter]);
  const hasActiveFilter = Boolean(searchQuery.trim()) || (!playerView && statusFilter !== 'all');

  return (
    <div className="session-list space-y-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">{playerView ? '场次回顾' : '场次列表'}</h2>
          <p className="mt-1 text-sm theme-text-secondary">{playerView ? '查看 GM 已发布的往期场次回顾。' : '按一次跑团集中准备资料、记录现场进展并完成复盘。'}</p>
        </div>
        {canEdit ? (
          <button type="button" onClick={onCreate} className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-white hover:bg-primary-dark">
            <Plus size={17} />新建场次
          </button>
        ) : null}
      </header>

      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-64 flex-1 md:max-w-md">
          <span className="sr-only">搜索场次</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 theme-text-secondary" size={17} />
          <input value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)} placeholder={playerView ? '搜索标题、日期或回顾内容' : '搜索标题、日期或场次记录'} className="w-full rounded-md border border-theme bg-transparent py-2 pl-9 pr-3 text-sm" />
        </label>
        {!playerView ? (['all', 'preparing', 'active', 'completed'] as const).map((status) => (
          <button
            key={status}
            type="button"
            onClick={() => setStatusFilter(status)}
            className={`rounded-md px-3 py-1.5 text-sm ${statusFilter === status ? 'bg-primary-light text-primary' : 'theme-text-secondary hover:bg-primary-light'}`}
          >
            {status === 'all' ? '全部' : STATUS_LABELS[status]}
          </button>
        )) : null}
        {hasActiveFilter ? <button type="button" onClick={() => { setSearchQuery(''); setStatusFilter('all'); }} className="rounded-md px-3 py-2 text-sm theme-text-secondary hover:bg-primary-light">清空筛选</button> : null}
      </div>

      {hasActiveFilter ? <p className="text-sm theme-text-secondary">找到 {visibleSessions.length} 个场次</p> : null}

      {visibleSessions.length === 0 ? (
        <div className="rounded-xl border border-dashed border-theme bg-theme-card px-6 py-14 text-center theme-text-secondary">
          <CalendarDays className="mx-auto mb-3" size={34} />
          <p>{sessions.length === 0 ? (playerView ? 'GM 还没有发布场次回顾。' : '还没有场次，先为下一次跑团建立准备页。') : '没有符合当前搜索或筛选条件的场次。'}</p>
        </div>
      ) : (
        <div className="session-rows">
          {visibleSessions.map((session) => {
            const completedGoals = session.goals.filter((goal) => goal.status === 'completed').length;
            return (
              <button key={session.id} type="button" onClick={() => onOpen(session.id)} className="session-row">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs theme-text-secondary">第 {session.sessionNumber} 次</div>
                    <h3 className="mt-1 truncate text-base font-semibold">{session.title}</h3>
                  </div>
                  <span className="shrink-0 rounded-full border border-theme px-2 py-1 text-xs">{STATUS_LABELS[session.status]}</span>
                </div>
                {(playerView ? session.playerRecap : session.summary) && <p className="mt-2 line-clamp-1 text-sm theme-text-secondary">{playerView ? session.playerRecap : session.summary}</p>}
                <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs theme-text-secondary">
                  <span>{session.scheduledAt ? new Date(session.scheduledAt).toLocaleString() : '时间待定'}</span>
                  {playerView ? <span>发布于 {formatDateTime(session.playerRecapPublishedAt)}</span> : <><span>目标 {completedGoals}/{session.goals.length}</span><span>资料 {session.resourceRefs.length}</span></>}
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function PlayerSessionDetail({ session }: { session: GameSession }) {
  const navigate = useNavigate();
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button type="button" onClick={() => navigate('/sessions')} className="inline-flex items-center gap-1 rounded-md border border-theme px-3 py-2 text-sm hover:bg-primary-light">
          <ChevronLeft size={17} />场次回顾列表
        </button>
        <button type="button" onClick={() => downloadSessionMarkdown(buildPlayerSessionMarkdown(session), gameSessionMarkdownFileName(session, true))} className="inline-flex items-center gap-2 rounded-md border border-theme px-3 py-2 text-sm hover:bg-primary-light">
          <Download size={16} />导出玩家回顾
        </button>
      </div>
      <article className="session-detail">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-theme pb-4">
          <div>
            <div className="text-sm theme-text-secondary">第 {session.sessionNumber} 次</div>
            <h2 className="mt-1 text-2xl font-bold">{session.title}</h2>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm theme-text-secondary">
              {session.scheduledAt ? <span>{new Date(session.scheduledAt).toLocaleString()}</span> : null}
              {session.inWorldDate ? <span>世界内日期：{session.inWorldDate}</span> : null}
            </div>
          </div>
          <span className="rounded-full border border-theme px-3 py-1 text-xs">发布于 {formatDateTime(session.playerRecapPublishedAt)}</span>
        </div>
        <div className="mt-5 whitespace-pre-wrap leading-7">{session.playerRecap}</div>
      </article>
    </div>
  );
}

interface SessionDetailProps {
  session: GameSession;
  canEdit: boolean;
  campaignData: CampaignData;
  members: Array<{ userId: string; username: string }>;
  onChange: (updater: (current: GameSession) => GameSession) => void;
  onDelete: () => void;
  onCreateNext: () => void;
  tasksReady: boolean;
  onReusePreparation: () => void;
}

function SessionDetail({ session, canEdit, campaignData, members, onChange, onDelete, onCreateNext, tasksReady, onReusePreparation }: SessionDetailProps) {
  const navigate = useNavigate();
  const [newGoal, setNewGoal] = useState('');
  const [newAgendaTitle, setNewAgendaTitle] = useState('');
  const [resourceType, setResourceType] = useState<GameSessionResourceType>('characters');
  const [resourceId, setResourceId] = useState('');
  const [page, setPage] = useState('1');
  const [activeTab, setActiveTab] = useState<'prepare' | 'live' | 'recap'>(() => session.status === 'completed' ? 'recap' : session.status === 'active' ? 'live' : 'prepare');
  const { currentCampaignId, user } = useCampaignSession();
  const openDocument = useContext(OpenDocumentContext);
  const needed = (type: GameSessionResourceType) => resourceType === type || session.resourceRefs.some(ref => ref.entityType === type);
  const maps = useQuery({
    queryKey: queryKeys.campaigns.locationMaps(currentCampaignId, user.id),
    queryFn: () => locationMapService.load(currentCampaignId, user),
    enabled: needed('locationMaps'),
  });
  const sheets = useQuery({
    queryKey: queryKeys.campaigns.characterSheets(currentCampaignId, user.id),
    queryFn: () => characterSheetService.list(currentCampaignId, user),
    enabled: needed('characterSheets'),
  });
  const documents = useQuery({
    queryKey: queryKeys.campaigns.attachments(currentCampaignId, user.id),
    queryFn: ({ signal }) => campaignAttachmentService(currentCampaignId, user).list(signal),
    enabled: needed('documents'),
  });

  const collections = {
    ...campaignData, locationMaps: maps.data?.maps ?? [], characterSheets: sheets.data ?? [],
    documents: documents.data?.filter(doc => doc.type !== 'chm') ?? [],
  };
  const options: {id: string; name: string}[] = collections[resourceType] ?? [];
  const file = collections.documents.find(item => item.id === resourceId);
  const selected: GameSessionResourceRef = { entityType: resourceType, entityId: resourceId, usage: '', pinned: false };
  if (resourceType === 'documents') {
    selected.page = Number(page);
    if (file && file.type !== 'chm') selected.format = file.type;
  }
  const duplicate = session.resourceRefs.some(ref => resourceKey(ref) === resourceKey(selected));
  const canAdd = options.some(item => item.id === resourceId) && !duplicate &&
    (resourceType !== 'documents' || (Number.isSafeInteger(selected.page) && selected.page > 0 && selected.format));
  const findResource = (ref: GameSessionResourceRef) => collections[ref.entityType]?.find(item => item.id === ref.entityId);
  const resourceName = (ref: GameSessionResourceRef) => {
    const query = { locationMaps: maps, characterSheets: sheets, documents }[ref.entityType];
    return findResource(ref)?.name || (query?.isPending ? '读取中…' : query?.isError ? '读取失败' : ref.entityType === 'documents' ? '原文缺失，点击重新关联' : '资料已删除');
  };
  const openResource = (ref: GameSessionResourceRef) => {
    const route = resourceRoute(ref);
    if (route) navigate(route);
    else openDocument({ id: ref.entityId, format: ref.format, page: ref.page, spans: [], filename: findResource(ref)?.name });
  };

  const update = (changes: Partial<GameSession>) => onChange((current) => ({
    ...current,
    ...changes,
    updatedAt: Date.now(),
  }));

  const addGoal = () => {
    const title = newGoal.trim();
    if (!title) return;
    update({ goals: [...session.goals, { id: uuidv4(), title, status: 'pending' }] });
    setNewGoal('');
  };

  const addAgenda = () => {
    const title = newAgendaTitle.trim();
    if (!title) return;
    update({ agenda: [...session.agenda, { id: uuidv4(), title, notes: '', status: 'pending' }] });
    setNewAgendaTitle('');
  };

  const addResource = (onAdded?: (item: GameSessionResourceRef) => void) => {
    if (!canAdd) return;
    update({ resourceRefs: [...session.resourceRefs, selected] });
    setResourceId('');
    setPage('1');
    onAdded?.(selected);
  };

  const setStatus = (status: GameSessionStatus) => {
    const now = Date.now();
    update({
      status,
      ...sessionTiming(session, status, now),
      playerRecapPublishedAt: status === 'completed' ? session.playerRecapPublishedAt : undefined,
    });
    if (status === 'active') setActiveTab('live');
    else if (status === 'completed') setActiveTab('recap');
    else setActiveTab('prepare');
  };

  const resourcePicker = (onAdded?: (item: GameSessionResourceRef) => void) => <>
    {canEdit ? (
      <div className="flex flex-wrap gap-2">
        <select aria-label="资料类型" value={resourceType} onChange={(event) => { setResourceType(event.target.value as GameSessionResourceType); setResourceId(''); setPage('1'); }} className="rounded-md border border-theme bg-theme-card px-3 py-2">{RESOURCE_TYPES.map((type) => <option key={type} value={type}>{resourceLabels[type]}</option>)}</select>
        <select aria-label="选择已有资料" value={resourceId} onChange={(event) => setResourceId(event.target.value)} className="min-w-0 flex-1 basis-40 rounded-md border border-theme bg-theme-card px-3 py-2"><option value="">选择已有资料</option>{options.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select>
        {resourceType === 'documents' && <label className="flex items-center gap-2 text-sm">第
          <input type="number" min={1} aria-label="原文页码" value={page} onChange={event => setPage(event.target.value)} className="w-20 rounded-md border border-theme bg-transparent px-2 py-2" />页
        </label>}
        <button type="button" onClick={() => addResource(onAdded)} disabled={!canAdd} className="rounded-md border border-theme px-4 py-2 disabled:opacity-50 hover:bg-primary-light">{duplicate ? '已加入' : '加入'}</button>
      </div>
    ) : null}
    {[maps, sheets, documents].map((query, i) => query.isError && (
      <button type="button" className="text-sm text-red-600" key={i} onClick={() => void query.refetch()}>{['地图', '角色卡', '原文'][i]}读取失败，点击重试</button>
    ))}
  </>;

  if (activeTab === 'live') return (
    <Suspense fallback={<p className="p-4 text-sm">正在打开现场…</p>}>
      <LiveSession session={session} onTab={setActiveTab} onChange={update} onStatus={setStatus}>
        <LiveShelf items={session.resourceRefs} name={resourceName} picker={resourcePicker}
          canOpen={ref => ref.entityType === 'documents' || !!findResource(ref)}
          onOpen={openResource} onChange={resourceRefs => update({ resourceRefs })} />
      </LiveSession>
    </Suspense>
  );

  const incompleteTaskIds = unfinishedTasks(session.taskIds, campaignData.sessionTasks);
  const unfinishedGoalCount = session.goals.filter((goal) => goal.status !== 'completed' && goal.status !== 'dropped').length;
  const unfinishedAgendaCount = session.agenda.filter((item) => item.status !== 'completed' && item.status !== 'skipped').length;
  const plannedAgendaMinutes = session.agenda.reduce((total, item) => total + (item.plannedMinutes ?? 0), 0);

  return (
    <div className="session-detail">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <button type="button" onClick={() => navigate('/sessions')} className="inline-flex items-center gap-1 rounded-md border border-theme px-3 py-2 text-sm hover:bg-primary-light">
          <ChevronLeft size={17} />场次列表
        </button>
        {canEdit ? (
          <div className="flex flex-wrap gap-2">
            {session.status === 'preparing' ? <button type="button" onClick={() => setStatus('active')} className="rounded-md bg-primary text-white px-3 py-1.5 text-sm hover:bg-primary-dark">开始场次</button> : null}
            {session.status === 'active' ? <button type="button" onClick={() => setStatus('completed')} className="rounded-md bg-primary px-3 py-1.5 text-sm text-white hover:bg-primary-dark">结束场次</button> : null}
            {session.status === 'completed' ? <button type="button" disabled={!tasksReady && session.taskIds.length > 0} onClick={onCreateNext} className="rounded-md border border-theme px-3 py-2 text-sm hover:bg-primary-light disabled:opacity-50">创建下一场</button> : null}
            <details className="compact-actions">
              <summary>更多操作</summary>
              <div className="compact-actions__menu">
                <button type="button" onClick={() => downloadSessionMarkdown(buildGMSessionMarkdown(session, campaignData, members, resourceName), gameSessionMarkdownFileName(session, false))}><Download size={15} />导出 Markdown</button>
                <button type="button" onClick={onReusePreparation}><Copy size={15} />复用准备结构</button>
                {session.status === 'completed' && <button type="button" onClick={() => setStatus('active')}>重新开始场次</button>}
                <button type="button" onClick={onDelete} className="text-red-600"><Trash2 size={15} />删除场次</button>
              </div>
            </details>
          </div>
        ) : null}
      </header>

      <section className="session-heading">
        <div className="flex flex-wrap items-center gap-3">
          <input aria-label="场次名称" disabled={!canEdit} value={session.title} onChange={(event) => update({ title: event.target.value })} className="min-w-0 flex-1 bg-transparent text-xl font-semibold border-b border-transparent focus:border-primary focus:outline-none" />
          <span className="text-xs theme-text-secondary">第 {session.sessionNumber} 场 · {STATUS_LABELS[session.status]}</span>
        </div>
        <details className="session-info">
          <summary className="cursor-pointer text-xs theme-text-secondary">场次信息与简介 · {session.scheduledAt ? new Date(session.scheduledAt).toLocaleString() : '时间待定'}{session.inWorldDate ? ` · ${session.inWorldDate}` : ''}</summary>
        <div className="grid gap-3 mt-3 sm:grid-cols-2">
          <label className="text-sm">场次序号<input disabled={!canEdit} type="number" min={1} value={session.sessionNumber} onChange={(event) => update({ sessionNumber: Math.max(1, Number(event.target.value) || 1) })} className="mt-1 w-full rounded-md border border-theme bg-transparent px-3 py-2" /></label>
          <label className="text-sm">状态<select disabled={!canEdit} value={session.status} onChange={(event) => setStatus(event.target.value as GameSessionStatus)} className="mt-1 w-full rounded-md border border-theme bg-theme-card px-3 py-2">{Object.entries(STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        </div>
        <div className="grid gap-3 mt-3 sm:grid-cols-2">
          <label className="text-sm">现实时间<input disabled={!canEdit} type="datetime-local" value={session.scheduledAt} onChange={(event) => update({ scheduledAt: event.target.value })} className="mt-1 w-full rounded-md border border-theme bg-transparent px-3 py-2" /></label>
          <label className="text-sm">世界内日期<input disabled={!canEdit} value={session.inWorldDate} onChange={(event) => update({ inWorldDate: event.target.value })} placeholder="例如：霜月 12 日" className="mt-1 w-full rounded-md border border-theme bg-transparent px-3 py-2" /></label>
          <div className="text-xs theme-text-secondary sm:col-span-2">开始：{formatDateTime(session.startedAt)} · 结束：{formatDateTime(session.completedAt)}</div>
        </div>
        <label className="block mt-3 text-sm">场次简介<textarea disabled={!canEdit} value={session.summary} onChange={(event) => update({ summary: event.target.value })} rows={2} className="mt-1 w-full resize-y rounded-md border border-theme bg-transparent px-3 py-2" /></label>
        </details>
      </section>

      <nav aria-label="场次工作区" className="content-tabs">
        {([{ id: 'prepare', label: '准备' }, { id: 'live', label: '现场' }, { id: 'recap', label: '复盘' }] as const).map((tab) => <button key={tab.id} type="button" aria-pressed={activeTab === tab.id} className={activeTab === tab.id ? 'is-active' : ''} onClick={() => setActiveTab(tab.id)}>{tab.label}</button>)}
      </nav>
      <div hidden={activeTab !== 'prepare'} className="session-tab-content">
      <div className="session-columns">
        <section className="theme-card space-y-3 rounded-xl border border-theme p-5">
          <div className="flex items-center justify-between"><h3 className="font-semibold">本场目标</h3><span className="text-xs theme-text-secondary">未完成 {unfinishedGoalCount}</span></div>
          {session.goals.map((goal, index) => (
            <div key={goal.id} className="grid gap-2 border-b border-theme py-3 sm:grid-cols-[110px_minmax(0,1fr)_auto]">
              <select disabled={!canEdit} value={goal.status} onChange={(event) => update({ goals: session.goals.map((item) => item.id === goal.id ? { ...item, status: event.target.value as GameSessionGoalStatus } : item) })} className="rounded-md border border-theme bg-theme-card px-2 py-2 text-sm">{Object.entries(GOAL_STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
              <input disabled={!canEdit} value={goal.title} onChange={(event) => update({ goals: session.goals.map((item) => item.id === goal.id ? { ...item, title: event.target.value } : item) })} className="rounded-md border border-theme bg-transparent px-3 py-2 text-sm" />
              {canEdit ? <div className="flex items-center justify-end gap-1">
                <button type="button" disabled={index === 0} onClick={() => update({ goals: moveItem(session.goals, index, index - 1) })} className="rounded p-2 theme-text-secondary hover:bg-primary-light disabled:cursor-not-allowed disabled:opacity-30" aria-label={`上移目标：${goal.title}`}><ArrowUp size={16} /></button>
                <button type="button" disabled={index === session.goals.length - 1} onClick={() => update({ goals: moveItem(session.goals, index, index + 1) })} className="rounded p-2 theme-text-secondary hover:bg-primary-light disabled:cursor-not-allowed disabled:opacity-30" aria-label={`下移目标：${goal.title}`}><ArrowDown size={16} /></button>
                <button type="button" onClick={() => update({ goals: session.goals.filter((item) => item.id !== goal.id) })} className="rounded p-2 text-red-600 hover:bg-red-50" aria-label="删除目标"><Trash2 size={16} /></button>
              </div> : null}
            </div>
          ))}
          {canEdit ? <div className="flex gap-2"><input value={newGoal} onChange={(event) => setNewGoal(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') addGoal(); }} placeholder="新增场次目标" className="min-w-0 flex-1 rounded-md border border-theme bg-transparent px-3 py-2 text-sm" /><button type="button" onClick={addGoal} className="rounded-md border border-theme px-3 hover:bg-primary-light">添加</button></div> : null}
        </section>

        <section className="theme-card space-y-3 rounded-xl border border-theme p-5">
          <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">流程提纲</h3><span className="text-xs theme-text-secondary">预计 {formatDuration(plannedAgendaMinutes)} · 待处理 {unfinishedAgendaCount}</span></div>
          {session.agenda.map((agenda, index) => (
            <div key={agenda.id} className="session-agenda-row space-y-2">
              <div className="flex gap-2">
                <select disabled={!canEdit} value={agenda.status} onChange={(event) => update({ agenda: session.agenda.map((item) => item.id === agenda.id ? { ...item, status: event.target.value as GameSessionAgendaStatus } : item) })} className="w-32 rounded-md border border-theme bg-theme-card px-2 py-2 text-sm">{Object.entries(AGENDA_STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
                <input disabled={!canEdit} value={agenda.title} onChange={(event) => update({ agenda: session.agenda.map((item) => item.id === agenda.id ? { ...item, title: event.target.value } : item) })} className="min-w-0 flex-1 rounded-md border border-theme bg-transparent px-3 py-2 text-sm" />
                {canEdit ? <div className="flex items-center gap-1">
                  <button type="button" disabled={index === 0} onClick={() => update({ agenda: moveItem(session.agenda, index, index - 1) })} className="rounded p-2 theme-text-secondary hover:bg-primary-light disabled:cursor-not-allowed disabled:opacity-30" aria-label={`上移流程：${agenda.title}`}><ArrowUp size={16} /></button>
                  <button type="button" disabled={index === session.agenda.length - 1} onClick={() => update({ agenda: moveItem(session.agenda, index, index + 1) })} className="rounded p-2 theme-text-secondary hover:bg-primary-light disabled:cursor-not-allowed disabled:opacity-30" aria-label={`下移流程：${agenda.title}`}><ArrowDown size={16} /></button>
                  <button type="button" onClick={() => update({ agenda: session.agenda.filter((item) => item.id !== agenda.id) })} className="rounded p-2 text-red-600 hover:bg-red-50" aria-label="删除流程"><Trash2 size={16} /></button>
                </div> : null}
              </div>
              <div className="grid gap-2 sm:grid-cols-[120px_minmax(0,1fr)]">
                <label className="text-xs theme-text-secondary">预计分钟
                  <input disabled={!canEdit} type="number" min={1} step={5} value={agenda.plannedMinutes ?? ''} onChange={(event) => {
                    const value = Number(event.target.value);
                    update({ agenda: session.agenda.map((item) => item.id === agenda.id ? { ...item, plannedMinutes: event.target.value && Number.isFinite(value) && value > 0 ? Math.trunc(value) : undefined } : item) });
                  }} className="mt-1 w-full rounded-md border border-theme bg-transparent px-3 py-2 text-sm" />
                </label>
                <label className="text-xs theme-text-secondary">节点说明
                  <textarea disabled={!canEdit} value={agenda.notes} onChange={(event) => update({ agenda: session.agenda.map((item) => item.id === agenda.id ? { ...item, notes: event.target.value } : item) })} rows={2} placeholder="节点说明或备用方案" className="mt-1 w-full resize-y rounded-md border border-theme bg-transparent px-3 py-2 text-sm" />
                </label>
              </div>
            </div>
          ))}
          {canEdit ? <div className="flex gap-2"><input value={newAgendaTitle} onChange={(event) => setNewAgendaTitle(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') addAgenda(); }} placeholder="新增流程节点" className="min-w-0 flex-1 rounded-md border border-theme bg-transparent px-3 py-2 text-sm" /><button type="button" onClick={addAgenda} className="rounded-md border border-theme px-3 hover:bg-primary-light">添加</button></div> : null}
        </section>
      </div>



      <section className="theme-card space-y-4 rounded-xl border border-theme p-5">
        <h3 className="font-semibold">关联任务</h3>
        <div className="grid gap-2 md:grid-cols-2">
          {campaignData.sessionTasks.map((task) => {
            const selected = session.taskIds.includes(task.id);
            return <label key={task.id} className="flex items-start gap-2 rounded-lg border border-theme p-3 text-sm"><input disabled={!canEdit} type="checkbox" checked={selected} onChange={() => update({ taskIds: selected ? session.taskIds.filter((id) => id !== task.id) : [...session.taskIds, task.id] })} className="mt-1" /><span><span className="font-medium">{task.title}</span><span className="ml-2 text-xs theme-text-secondary">{TASK_STATUS_LABELS[task.status]}</span></span></label>;
          })}
          {campaignData.sessionTasks.length === 0 ? <p className="text-sm theme-text-secondary">任务板中还没有任务。</p> : null}
        </div>
        <div className="text-xs theme-text-secondary">已关联 {session.taskIds.length} 项，其中未完成 {incompleteTaskIds.length} 项。任务状态仍在任务看板中维护。</div>
      </section>

      {!isAndroidOffline && <section className="theme-card space-y-4 rounded-xl border border-theme p-5">
        <h3 className="font-semibold">参与成员</h3>
        <div className="flex flex-wrap gap-3">
          {members.map((member) => {
            const selected = session.participantUserIds.includes(member.userId);
            return <label key={member.userId} className="inline-flex items-center gap-2 rounded-full border border-theme px-3 py-2 text-sm"><input disabled={!canEdit} type="checkbox" checked={selected} onChange={() => update({ participantUserIds: selected ? session.participantUserIds.filter((id) => id !== member.userId) : [...session.participantUserIds, member.userId] })} />{member.username}</label>;
          })}
        </div>
      </section>}
      </div>

      <div hidden={activeTab === 'recap'} className="session-tab-content">
      <section className="theme-card space-y-4 rounded-xl border border-theme p-5">
        <h3 className="font-semibold">本场资料架</h3>
        {resourcePicker()}
        <div className="grid gap-3 md:grid-cols-2">
          {orderedResources(session.resourceRefs).map((ref) => (
            <div key={resourceKey(ref)} className="session-resource-row">
              <div className="flex items-center gap-2">
                <button type="button" disabled={ref.entityType !== 'documents' && !findResource(ref)} onClick={() => openResource(ref)} className="min-w-0 flex-1 text-left font-medium hover:text-primary"><span className="text-xs theme-text-secondary">{resourceLabels[ref.entityType]} · </span>{resourceName(ref)}{ref.page && ' · 第 ' + ref.page + ' 页'} <ExternalLink className="inline" size={13} /></button>
                {canEdit ? <button type="button" onClick={() => update({ resourceRefs: session.resourceRefs.map((item) => item === ref ? { ...item, pinned: !item.pinned } : item) })} className={`rounded p-2 ${ref.pinned ? 'text-primary bg-primary-light' : 'theme-text-secondary hover:bg-primary-light'}`} aria-label={ref.pinned ? '取消置顶' : '置顶'}><Pin size={15} /></button> : null}
                {canEdit ? <button type="button" onClick={() => update({ resourceRefs: session.resourceRefs.filter((item) => item !== ref) })} className="rounded p-2 text-red-600 hover:bg-red-50" aria-label="移除资料"><Trash2 size={15} /></button> : null}
              </div>
              <input disabled={!canEdit} value={ref.usage} onChange={(event) => update({ resourceRefs: session.resourceRefs.map((item) => item === ref ? { ...item, usage: event.target.value } : item) })} placeholder="填写本场用途" className="mt-2 w-full rounded-md border border-theme bg-transparent px-3 py-2 text-sm" />
            </div>
          ))}
          {session.resourceRefs.length === 0 ? <p className="text-sm theme-text-secondary">尚未加入本场资料。</p> : null}
        </div>
      </section>
      </div>

      <div hidden={activeTab !== 'recap'} className="session-tab-content">
      <section className="theme-card space-y-4 rounded-xl border border-theme p-5">
        <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">结束与复盘</h3><div className="text-xs theme-text-secondary">未完成目标 {unfinishedGoalCount} · 待处理流程 {unfinishedAgendaCount} · 未完成任务 {incompleteTaskIds.length}</div></div>
        <div className="session-columns">
          <label className="block text-sm">GM 私有总结<textarea disabled={!canEdit} value={session.gmSummary} onChange={(event) => update({ gmSummary: event.target.value })} rows={8} className="mt-2 w-full resize-y rounded-md border border-theme bg-transparent px-3 py-2" /></label>
          <div className="space-y-2 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>玩家版回顾</span>
              {!isAndroidOffline && canEdit ? (
                session.playerRecapPublishedAt ? (
                  <button type="button" onClick={() => update({ playerRecapPublishedAt: undefined })} className="rounded-md border border-theme px-3 py-1.5 hover:bg-primary-light">撤回发布</button>
                ) : (
                  <button type="button" onClick={() => update({ playerRecapPublishedAt: Date.now() })} disabled={session.status !== 'completed' || !session.playerRecap.trim()} className="rounded-md bg-primary px-3 py-1.5 text-white hover:bg-primary-dark disabled:cursor-not-allowed disabled:opacity-50">发布给玩家</button>
                )
              ) : null}
            </div>
            <textarea disabled={!canEdit} value={session.playerRecap} onChange={(event) => update({ playerRecap: event.target.value })} rows={8} className="w-full resize-y rounded-md border border-theme bg-transparent px-3 py-2" />
            {!isAndroidOffline && <p className="text-xs theme-text-secondary">
              {session.playerRecapPublishedAt
                ? `已于 ${formatDateTime(session.playerRecapPublishedAt)} 发布；后续编辑会同步到玩家视图。`
                : session.status !== 'completed' ? '结束场次后才能发布。' : '填写回顾后即可发布。'}
            </p>}
          </div>
        </div>
      </section>
      </div>
    </div>
  );
}

export default function GameSessions() {
  const { campaignData: bundle, setCampaignData } = useCampaignData();
  const { currentCampaignId, user } = useCampaignSession();
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { canManageCampaignContent, config } = useCampaignMemberRole();
  const board = useQuery({
    queryKey: queryKeys.campaigns.sessionTasks(currentCampaignId, user.id),
    queryFn: () => sessionTaskBoardService.getTaskBoard(currentCampaignId, user),
    enabled: Boolean(id && canManageCampaignContent),
    refetchInterval: 15_000,
  });
  const campaignData = board.data ? { ...bundle, sessionTasks: board.data.tasks } : bundle;
  const sessions = useMemo(() => campaignData.gameSessions ?? [], [campaignData.gameSessions]);
  const accessibleSessions = useMemo(() => canManageCampaignContent
    ? sessions
    : sessions.filter((item) => item.status === 'completed' && Boolean(item.playerRecapPublishedAt) && Boolean(item.playerRecap.trim())),
  [canManageCampaignContent, sessions]);
  const session = id ? accessibleSessions.find((item) => item.id === id) : undefined;

  const updateSession = (updater: (current: GameSession) => GameSession) => {
    if (!session || !canManageCampaignContent) return;
    setCampaignData((current) => ({
      ...current,
      gameSessions: (current.gameSessions ?? []).map((item) => item.id === session.id ? updater(item) : item),
    }));
  };

  const createSession = (base?: GameSession) => {
    if (!canManageCampaignContent) return;
    const nextNumber = sessions.reduce((maximum, item) => Math.max(maximum, item.sessionNumber), 0) + 1;
    const next = createGameSession(nextNumber);
    if (base) {
      const questions = remainingQuestions(base.unresolvedItems);
      next.summary = questions ? `上场遗留：\n${questions}` : '';
      next.goals = base.goals.filter((goal) => goal.status !== 'completed' && goal.status !== 'dropped').map((goal) => ({ ...goal, id: uuidv4(), status: 'pending' }));
      next.agenda = base.agenda.filter((item) => item.status === 'deferred').map((item) => ({ ...item, id: uuidv4(), status: 'pending' }));
      next.taskIds = unfinishedTasks(base.taskIds, campaignData.sessionTasks);
      next.resourceRefs = base.resourceRefs.filter((ref) => ref.pinned).map((ref) => ({ ...ref }));
    }
    setCampaignData((current) => ({ ...current, gameSessions: [...(current.gameSessions ?? []), next] }));
    navigate(`/sessions/${next.id}`);
  };

  const deleteSession = () => {
    if (!session || !canManageCampaignContent || !window.confirm(`确定删除场次“${session.title}”吗？`)) return;
    setCampaignData((current) => ({ ...current, gameSessions: (current.gameSessions ?? []).filter((item) => item.id !== session.id) }));
    navigate('/sessions');
  };

  const reusePreparation = () => {
    if (!session || !canManageCampaignContent) return;
    const nextNumber = sessions.reduce((maximum, item) => Math.max(maximum, item.sessionNumber), 0) + 1;
    const next = createGameSessionFromPreparation(session, nextNumber);
    setCampaignData((current) => ({ ...current, gameSessions: [...(current.gameSessions ?? []), next] }));
    navigate(`/sessions/${next.id}`);
  };

  if (id && !session) {
    return <div className="rounded-xl border border-dashed border-theme bg-theme-card p-10 text-center"><p>场次不存在或已被删除。</p><button type="button" onClick={() => navigate('/sessions')} className="mt-4 rounded-md border border-theme px-3 py-2 hover:bg-primary-light">返回场次列表</button></div>;
  }

  if (!session) {
    return <SessionList sessions={accessibleSessions} canEdit={canManageCampaignContent} playerView={!canManageCampaignContent} onCreate={() => createSession()} onOpen={(sessionId) => navigate(`/sessions/${sessionId}`)} />;
  }

  if (!canManageCampaignContent) return <PlayerSessionDetail session={session} />;

  return <>
    {board.isError && <button type="button" onClick={() => void board.refetch()} className="text-sm text-red-600">任务看板读取失败，任务状态可能已过期。点击重试</button>}
    {board.isPending && session.taskIds.length > 0 && <p className="text-sm theme-text-secondary">正在读取关联任务，完成后可创建下一场。</p>}
    <SessionDetail key={session.id} session={session} canEdit={canManageCampaignContent} campaignData={campaignData} tasksReady={board.isSuccess} members={config?.members ?? []} onChange={updateSession} onDelete={deleteSession} onCreateNext={() => createSession(session)} onReusePreparation={reusePreparation} />
  </>;
}
