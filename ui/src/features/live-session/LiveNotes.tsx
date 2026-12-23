import { useEffect, useRef, useState } from 'react';
import { redo, undo } from '@milkdown/prose/history';
import type { EditorView } from '@milkdown/prose/view';
import { CircleHelp, Clock3, Flag, LockKeyhole, PenLine, Plus, Redo2, Undo2, X } from 'lucide-react';
import RichTextEditor from '../../components/common/RichTextEditor';
import type { GameSession } from '../../types';
import { insertTime, questionFromSelection } from './liveNoteActions';
import { readQuestions, writeQuestions } from './liveNoteItems';
import './live-notes.css';

interface LiveNotesProps {
  session: GameSession;
  onChange: (patch: Partial<GameSession>) => void;
}

export default function LiveNotes({ session, onChange }: LiveNotesProps) {
  const [view, setView] = useState<EditorView | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const questions = readQuestions(session.unresolvedItems);

  useEffect(() => {
    if (!view) return;
    view.dom.setAttribute('role', 'textbox');
    view.dom.setAttribute('aria-label', '现场记录');
    view.dom.setAttribute('aria-multiline', 'true');
  }, [view]);

  const saveQuestions = () => onChange({ unresolvedItems: writeQuestions(questions) });

  const addQuestion = (text = '') => {
    const last = questions.at(-1);
    if (!last || last.text.trim()) questions.push({ text, done: false });
    else Object.assign(last, { text, done: false });
    saveQuestions();
    requestAnimationFrame(() => {
      const input = list.current?.querySelector<HTMLTextAreaElement>('.live-notes-question:last-child textarea');
      if (text) input?.scrollIntoView({ block: 'nearest' });
      else input?.focus();
    });
  };

  const runHistory = (command: typeof undo) => {
    if (!view || view.isDestroyed || view.composing) return;
    command(view.state, view.dispatch);
    view.focus();
  };

  return <div className="live-notes">
    <div className="live-pane-title">
      <PenLine size={20} />
      <h2>现场记录</h2>
      <span className="live-notes-privacy"><LockKeyhole size={14} />仅 GM 可见</span>
      <div className="live-notes-history" onMouseDown={e => e.preventDefault()}>
        <button type="button" title="撤销" aria-label="撤销现场记录" disabled={!view} onClick={() => runHistory(undo)}><Undo2 size={17} /></button>
        <button type="button" title="重做" aria-label="重做现场记录" disabled={!view} onClick={() => runHistory(redo)}><Redo2 size={17} /></button>
      </div>
    </div>
    <div className="live-notes-writing">
      <RichTextEditor mode="edit" viewRef={setView} className="live-notes-editor" minHeight="96px"
        value={session.liveNotes} onChange={liveNotes => onChange({ liveNotes })}
        excerptLabel="现场记录" imageNamePrefix={session.title}
        placeholder="记录玩家决定、现场变化和临时信息…" />
    </div>
    <div className="live-notes-actions" onMouseDown={e => e.preventDefault()}>
      <button type="button" disabled={!view} onClick={() => insertTime(view)}><Clock3 size={16} />插入时间</button>
      <button type="button" title="将选中的文字或当前段落加入未解决问题" disabled={!view}
        onClick={() => addQuestion(questionFromSelection(view.state))}><Flag size={16} />标为待办</button>
    </div>
    <div className="live-pane-title live-notes-questions-title">
      <CircleHelp size={20} />
      <h2>未解决问题</h2>
      <button type="button" aria-label="添加未解决问题" title="添加未解决问题" onClick={() => addQuestion()}><Plus size={20} /></button>
    </div>
    <div className="live-notes-questions" ref={list}>
      {!questions.length && <button className="live-notes-empty" type="button" onClick={() => addQuestion()}>记录疑问，或选中上方文字标为待办</button>}
      {questions.map((item, index) => (
        <div key={index} className="live-notes-question">
          <input type="checkbox" checked={item.done} aria-label={`问题 ${index + 1} 已解决`}
            onChange={event => { item.done = event.target.checked; saveQuestions(); }} />
          <textarea rows={1} value={item.text} aria-label={`问题 ${index + 1}`} placeholder="输入问题，按回车继续添加"
            onChange={event => { item.text = event.target.value; saveQuestions(); }}
            onKeyDown={event => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
              event.preventDefault();
              if (item.text.trim()) addQuestion();
            }} />
          <button type="button" aria-label={`移除问题 ${index + 1}`} title="移除问题"
            onClick={() => { questions.splice(index, 1); saveQuestions(); }}><X size={15} /></button>
        </div>
      ))}
    </div>
  </div>;
}
