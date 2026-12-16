import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, ClipboardCheck, Undo2 } from 'lucide-react';
import type { PasteMode, PasteOptions } from './smartPastePlugin';

const labels = { smart: '智能整理', original: '保留原格式', plain: '纯文本', merge: '合并全部断行' };
const modes = Object.keys(labels) as PasteMode[];

export default function SmartPasteMenu({ options, dismiss }: { options: PasteOptions; dismiss: () => void }) {
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [above, setAbove] = useState(false);

  useEffect(() => {
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) dismiss();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (open) {
        setOpen(false);
        trigger.current?.focus();
      } else dismiss();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open, dismiss]);

  return (
    <div ref={root} className="relative ml-auto" onMouseDown={event => event.preventDefault()}>
      <button ref={trigger} type="button" aria-expanded={open} aria-label="粘贴选项"
        className="flex items-center gap-1.5 rounded bg-primary-light px-2 py-1 text-theme-primary hover:text-primary"
        onClick={event => {
          const rect = event.currentTarget.getBoundingClientRect();
          setAbove(rect.bottom + 210 > window.innerHeight && rect.top > 210);
          setOpen(!open);
        }}>
        <ClipboardCheck size={14} />
        {options.mode === 'smart' ? '智能整理完成' : labels[options.mode]}
        <ChevronDown size={13} />
      </button>
      {open && (
        <div role="group" aria-label="粘贴方式"
          className={`absolute right-0 z-30 w-44 max-w-[80vw] rounded-lg border border-theme p-1 text-theme-primary shadow-lg ${above ? 'bottom-full mb-1' : 'top-full mt-1'}`}
          style={{ background: 'linear-gradient(var(--bg-card), var(--bg-card)), var(--primary-light)' }}>
          {modes.map(mode => (
            <button key={mode} type="button" aria-pressed={mode === options.mode}
              className="flex w-full items-center gap-2 rounded px-2 py-2 text-left hover:bg-primary-light aria-pressed:bg-primary-light"
              onClick={() => {
                setOpen(false);
                if (mode !== options.mode) options.apply(mode);
              }}>
              <Check size={14} className={mode === options.mode ? 'text-primary' : 'invisible'} />
              {labels[mode]}
            </button>
          ))}
          <button type="button" title="还原粘贴前的内容和选区"
            className="mt-1 flex w-full items-center gap-2 border-t border-theme px-2 py-2 hover:bg-primary-light"
            onClick={() => options.apply('restore')}>
            <Undo2 size={14} />恢复原始内容
          </button>
        </div>
      )}
    </div>
  );
}
