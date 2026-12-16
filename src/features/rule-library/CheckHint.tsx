import { useEffect, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { Recognition } from './recognition';
import { rollDice } from './dice';

interface Hint {
  hit: Recognition;
  x: number;
  y: number;
  above: boolean;
  result?: number;
}

export default function CheckHint({ container, hits }: { container: RefObject<HTMLElement>; hits: Recognition[] }) {
  const [hint, setHint] = useState<Hint | null>(null);

  useEffect(() => {
    const root = container.current!;
    let roll: { hit: Recognition; result: number } | undefined;
    function hide() {
      roll = undefined;
      setHint(null);
    }
    function targetOf(event: Event) {
      return (event.target as Element).closest<HTMLElement>('[data-rule-index]');
    }
    function show(event: Event) {
      const target = targetOf(event);
      const hit = target && hits[Number(target.dataset.ruleIndex)];
      if (!target || !hit) return;
      if (event.type === 'click') {
        if (window.getSelection()?.toString()) return;
        event.stopPropagation();
      }
      if (hit.dice && (roll?.hit !== hit || event.type === 'click')) {
        roll = { hit, result: rollDice(hit.dice) };
      }
      const rect = target.getBoundingClientRect();
      const above = rect.top > 140;
      const padding = Math.min(window.innerWidth / 2, 158);
      const x = Math.max(padding, Math.min(rect.left + rect.width / 2, window.innerWidth - padding));
      setHint({ hit, x, above, y: above ? rect.top - 7 : rect.bottom + 7, result: roll?.hit === hit ? roll.result : undefined });
    }
    function leave(event: Event) {
      const target = targetOf(event);
      if (!target) return;
      const next = (event as MouseEvent).relatedTarget;
      if (next instanceof Element && next.closest<HTMLElement>('[data-rule-index]')?.dataset.ruleIndex === target.dataset.ruleIndex && root.contains(next)) return;
      hide();
    }
    function key(event: KeyboardEvent) {
      const target = targetOf(event);
      if (!target) return;
      if (event.key === 'Escape') hide();
      if (target.role === 'button' && (event.key === ' ' || event.key === 'Enter')) {
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) target.click();
      }
    }
    root.addEventListener('mouseover', show);
    root.addEventListener('focusin', show);
    root.addEventListener('mouseout', leave);
    root.addEventListener('focusout', leave);
    root.addEventListener('click', show);
    root.addEventListener('keydown', key);
    return () => {
      root.removeEventListener('mouseover', show);
      root.removeEventListener('focusin', show);
      root.removeEventListener('mouseout', leave);
      root.removeEventListener('focusout', leave);
      root.removeEventListener('click', show);
      root.removeEventListener('keydown', key);
    };
  }, [container, hits]);

  useEffect(() => {
    if (!hint) return;
    const clear = () => setHint(null);
    window.addEventListener('scroll', clear, true);
    window.addEventListener('resize', clear);
    return () => {
      window.removeEventListener('scroll', clear, true);
      window.removeEventListener('resize', clear);
    };
  }, [hint]);

  if (!hint || !hits.includes(hint.hit)) return null;
  return createPortal(
    <div role="status" className="note-check-hint bg-theme-card theme-text-primary border border-theme rounded-md shadow-md"
      style={{ left: hint.x, top: hint.y, transform: hint.above ? 'translate(-50%,-100%)' : 'translateX(-50%)' }}>
      <div className="text-xs theme-text-secondary">{hint.hit.label}</div>
      <div className="my-0.5">{hint.hit.hint}</div>
      {hint.result !== undefined && <div className="flex items-baseline gap-2" aria-live="polite">
        <strong className="text-lg text-primary tabular-nums">{hint.result}</strong>
        <span className="text-xs theme-text-secondary">点击重掷</span>
      </div>}
    </div>, document.body,
  );
}
