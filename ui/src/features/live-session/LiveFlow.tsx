import { ArrowRight, Check, Ellipsis, Route, Target } from 'lucide-react';
import type { GameSession } from '../../types';
import { currentStep, updateStep } from './liveAgenda';
import './live-flow.css';

interface LiveFlowProps {
  session: GameSession;
  onChange: (patch: Partial<GameSession>) => void;
  onPrepare: () => void;
}

function revealStep(step: HTMLLIElement | null) {
  if (!step) return;
  const list = step.parentElement;
  if (step.offsetTop < list.scrollTop || step.offsetTop + step.offsetHeight > list.scrollTop + list.clientHeight) {
    list.scrollTop = step.offsetTop - 12;
  }
}

export default function LiveFlow({ session, onChange, onPrepare }: LiveFlowProps) {
  const { agenda, goals } = session;
  const current = currentStep(agenda);
  const hasNext = agenda.some((item, i) => i !== current && (item.status === 'pending' || item.status === 'active'));
  const advance = (status: 'completed' | 'skipped' | 'deferred') =>
    onChange({ agenda: updateStep(agenda, current, status) });

  return <>
    <section className="live-flow-panel">
      <h3 className="live-pane-title">
        <Route size={20} />场次流程
        {agenda.length > 0 && <span className="live-flow-progress" aria-live="polite">
          {current < 0 ? '已处理' : `${current + 1} / ${agenda.length}`}
        </span>}
      </h3>
      {agenda.length === 0 && <button type="button" className="live-flow-empty" onClick={onPrepare}>去准备页添加流程</button>}
      <ol className="live-flow-steps">
        {agenda.map((item, i) => {
          const active = i === current;
          return <li key={item.id} className="live-flow-step" data-status={item.status}
            ref={active ? revealStep : undefined} aria-current={active ? 'step' : undefined}>
            <span className="live-flow-marker" aria-hidden="true">
              {item.status === 'completed' ? <Check size={16} strokeWidth={3} /> : i + 1}
            </span>
            {active ? <div className="min-w-0">
              <div className="live-flow-label">{item.title}</div>
              {item.notes.trim() && <p className="live-flow-notes">{item.notes}</p>}
              <div className="live-flow-actions">
                <button type="button" onClick={() => advance('completed')}>
                  {hasNext ? <>完成并继续 <ArrowRight size={15} /></> : '完成节点'}
                </button>
                <label className="live-flow-options" title="跳过或顺延">
                  <Ellipsis size={18} />
                  <select aria-label="其他流程操作" value="" onChange={event => advance(event.target.value as 'skipped' | 'deferred')}>
                    <option value="" disabled>其他流程操作</option>
                    <option value="skipped">跳过</option>
                    <option value="deferred">顺延下场</option>
                  </select>
                </label>
              </div>
            </div> : <button type="button" className="live-flow-label" title={`切换到「${item.title}」`}
              onClick={() => onChange({ agenda: updateStep(agenda, i, 'active') })}>
              <span>{item.title}</span>
              {item.status === 'completed' && <span className="sr-only">已完成</span>}
              {item.status === 'skipped' && <small>已跳过</small>}
              {item.status === 'deferred' && <small>已顺延</small>}
            </button>}
          </li>;
        })}
      </ol>
    </section>
    <section className="live-flow-panel live-flow-goals">
      <h3 className="live-pane-title"><Target size={20} />本场目标</h3>
      {goals.length === 0 && <button type="button" className="live-flow-empty" onClick={onPrepare}>去准备页添加目标</button>}
      <div className="live-flow-checklist">
        {goals.map((goal, i) => <label key={goal.id}>
          <input type="checkbox" checked={goal.status === 'completed'} onChange={event =>
            onChange({ goals: goals.map((item, j) => i === j ? { ...item, status: event.target.checked ? 'completed' : 'pending' } : item) })} />
          <span className={goal.status === 'dropped' ? 'line-through' : ''}>{goal.title}</span>
          {goal.status === 'progressed' && <small>已推进</small>}
          {goal.status === 'dropped' && <small>已放弃</small>}
        </label>)}
      </div>
    </section>
  </>;
}
