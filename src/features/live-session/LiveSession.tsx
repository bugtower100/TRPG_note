import { lazy, Suspense, useContext, useEffect, useLayoutEffect, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronLeft, Clock3, TimerOff, Library, Route, NotebookPen } from 'lucide-react';
import { useCampaignSession } from '../../context/CampaignContext';
import type { GameSession, GameSessionStatus } from '../../types';
import { LiveModeContext } from './liveMode';
import { elapsedTime } from './sessionClock';
import LiveFlow from './LiveFlow';
import './live-session.css';

const LiveNotes = lazy(() => import('./LiveNotes'));

function SessionClock({ session, userId }: { session: GameSession; userId: string }) {
  const key = 'trpg:live:clock:' + userId;
  const [visible, setVisible] = useState(() => {
    try { return localStorage.getItem(key) !== 'hidden'; }
    catch { return true; }
  });
  const [now, setNow] = useState(Date.now);
  const running = visible && session.status === 'active' && !!session.startedAt;
  useEffect(() => {
    if (!running) return;
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, [running]);

  const toggle = () => {
    setVisible(!visible);
    setNow(Date.now());
    try { localStorage.setItem(key, visible ? 'hidden' : 'visible'); }
    catch { /* Keep the current choice when browser storage is disabled. */ }
  };
  const label = visible ? '隐藏计时' : '显示计时';
  return <button type="button" className="live-clock" title={label} aria-label={label} aria-pressed={visible} onClick={toggle}>
    {visible ? <><Clock3 size={18} /><time role="timer">{elapsedTime(session, now)}</time></> : <TimerOff size={18} />}
  </button>;
}

const panes = [
  { key: 'flow', label: '流程', icon: Route },
  { key: 'notes', label: '记录', icon: NotebookPen },
  { key: 'shelf', label: '资料', icon: Library },
] as const;

interface LiveSessionProps {
  session: GameSession;
  onChange: (patch: Partial<GameSession>) => void;
  onStatus: (status: GameSessionStatus) => void;
  onTab: (tab: 'prepare' | 'recap') => void;
  children: ReactNode;
}

export default function LiveSession({ session, onChange, onStatus, onTab, children }: LiveSessionProps) {
  const navigate = useNavigate();
  const { user } = useCampaignSession();
  const setLiveMode = useContext(LiveModeContext);
  const [pane, setPane] = useState<typeof panes[number]['key']>('notes');
  useLayoutEffect(() => {
    setLiveMode(true);
    return () => setLiveMode(false);
  }, [setLiveMode]);
  const active = session.status === 'active';
  const ended = session.status === 'completed';
  const prepare = () => onTab('prepare');

  return <div className="live-session">
    <header className="live-session-bar">
      <div className="live-session-name">
        <button type="button" title="返回场次列表" aria-label="返回场次列表" onClick={() => navigate('/sessions')}>
          <ChevronLeft size={19} />第 {String(session.sessionNumber).padStart(2, '0')} 场
        </button>
        <h2 title={session.title}>{session.title}</h2>
        <span className="live-session-status" data-status={session.status}>{active ? '进行中' : ended ? '已结束' : '准备中'}</span>
      </div>
      <nav aria-label="场次工作区" className="live-session-tabs">
        <button type="button" onClick={prepare}>准备</button>
        <button type="button" aria-current="page">现场</button>
        <button type="button" onClick={() => onTab('recap')}>复盘</button>
      </nav>
      <div className="live-session-controls">
        <SessionClock key={user.id} session={session} userId={user.id} />
        <button type="button" className="live-status-action" onClick={() => onStatus(active ? 'completed' : 'active')}>
          {active ? '结束场次' : ended ? '重新开始场次' : '开始场次'}
        </button>
      </div>
    </header>
    <div className="live-pane-switch" role="group" aria-label="现场视图">
      {panes.map(({ key, label, icon: Icon }) => <button type="button" key={key} aria-pressed={key === pane} onClick={() => setPane(key)}>
        <Icon size={16}/>{label}
      </button>)}
    </div>
    <div className="live-columns" data-pane={pane}>
      <aside className="live-pane" data-column="flow">
        <LiveFlow session={session} onChange={onChange} onPrepare={prepare} />
      </aside>
      <section className="live-pane" data-column="notes">
        <Suspense fallback={<p className="p-5 text-sm">正在加载记录编辑器…</p>}>
          <LiveNotes session={session} onChange={onChange} />
        </Suspense>
      </section>
      <aside className="live-pane" data-column="shelf">{children}</aside>
    </div>
  </div>;
}
