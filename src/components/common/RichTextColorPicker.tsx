import { useEffect, useRef, useState } from 'react';
import { Check, Highlighter, Palette, Plus, Star, X } from 'lucide-react';
import { useCampaignSession } from '../../context/CampaignContext';

export type ColorKind = 'color' | 'bg';
interface ColorPalette {
  favorites: string[];
  recent: string[];
}

const defaults = {
  color: ['#b91c1c', '#ea580c', '#ca8a04', '#15803d', '#0f766e', '#1d4ed8', '#7c3aed', '#be185d', '#808080'],
  bg: ['#fda4af', '#fdba74', '#fde047', '#86efac', '#5eead4', '#93c5fd', '#c4b5fd', '#f9a8d4', '#d1d5db'],
};
const recentLimit = 9;
const sessionPalettes = new Map<string, string>();

export const isValidTextColor = (value: unknown): value is string =>
  typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value);

function colors(value: unknown, fallback: string[]) {
  if (!Array.isArray(value)) return fallback;
  return [...new Set(value.filter(isValidTextColor).map(color => color.toLowerCase()))];
}

function readPalette(key: string, kind: ColorKind): ColorPalette {
  try {
    const saved = JSON.parse(sessionPalettes.get(key) ?? localStorage.getItem(key) ?? '{}');
    return {
      favorites: colors(saved.favorites, defaults[kind]),
      recent: colors(saved.recent, []).slice(0, recentLimit),
    };
  } catch {
    return { favorites: defaults[kind], recent: [] };
  }
}

interface PanelProps {
  userId: string;
  kind: ColorKind;
  draft: string | undefined;
  onDraftChange: (color: string) => void;
  onApply: (color: string | null) => boolean;
}

export function RichTextColorPanel({ userId, kind, draft, onDraftChange, onApply }: PanelProps) {
  const key = `trpg:editor-colors:v1:${kind}:${userId}`;
  const [{ favorites, recent }, setPalette] = useState(() => readPalette(key, kind));
  const [editing, setEditing] = useState(false);
  const custom = draft ?? recent[0] ?? (kind === 'color' ? '#1d4ed8' : '#fef3c7');
  const label = kind === 'color' ? '颜色' : '底色';
  const saved = favorites.includes(custom);

  function save(palette: ColorPalette) {
    setPalette(palette);
    const data = JSON.stringify(palette);
    try {
      localStorage.setItem(key, data);
      sessionPalettes.delete(key);
    } catch {
      sessionPalettes.set(key, data);
    }
  }

  function addFavorite(color: string) {
    if (!favorites.includes(color)) save({ favorites: [color, ...favorites], recent });
  }

  function apply(color: string) {
    if (onApply(color) && color !== recent[0]) {
      save({ favorites, recent: [color, ...recent.filter(item => item !== color)].slice(0, recentLimit) });
    }
  }

  function swatches(list: string[], isFavorite: boolean) {
    return (
      <div className="grid grid-cols-9 gap-1.5">
        {list.map(color => {
          const included = isFavorite || favorites.includes(color);
          const action = isFavorite ? '移除常用色' : included ? '已在常用色' : '加入常用色';
          const Icon = isFavorite ? X : included ? Check : Plus;
          return (
            <button
              key={color}
              type="button"
              title={editing ? `${action} ${color}` : color}
              disabled={editing && !isFavorite && included}
              className="aspect-square rounded-md border border-black/10 hover:ring-2 hover:ring-primary hover:ring-offset-1"
              style={{ backgroundColor: color }}
              onClick={() => {
                if (!editing) apply(color);
                else if (isFavorite) save({ favorites: favorites.filter(item => item !== color), recent });
                else addFavorite(color);
              }}
            >
              {editing && <Icon size={16} className="mx-auto rounded-full bg-black/55 p-0.5 text-white" />}
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div
      className="absolute left-2 top-full z-30 w-[19rem] max-w-[calc(100%-1rem)] space-y-3 rounded-lg border border-theme p-3 text-left text-xs text-theme-primary shadow-lg"
      style={{ background: 'linear-gradient(var(--bg-card), var(--bg-card)), var(--primary-light)' }}
    >
      <div role="group" aria-label="常用色">
        <div className="mb-1.5 flex items-center gap-3">
          <span className="mr-auto font-medium">常用色</span>
          {editing && <button type="button" className="theme-text-secondary hover:underline"
            onClick={() => save({ favorites: defaults[kind], recent })}>恢复默认</button>}
          <button type="button" className="py-1 text-primary hover:underline" onClick={() => setEditing(!editing)}>
            {editing ? '完成' : '管理'}
          </button>
        </div>
        <div className="max-h-24 overflow-y-auto p-1 -m-1">
          {favorites.length ? swatches(favorites, true) : <span className="theme-text-secondary">可将下方的颜色加入常用色</span>}
        </div>
      </div>
      {recent.length > 0 && (
        <div role="group" aria-label="最近使用">
          <div className="mb-1.5 font-medium">最近使用</div>
          {swatches(recent, false)}
        </div>
      )}
      <div className="flex items-center gap-2 border-t border-theme pt-2">
        <input type="color" value={custom} onChange={event => onDraftChange(event.target.value)}
          className="h-8 w-10 shrink-0 cursor-pointer rounded border border-theme bg-transparent p-0" title={`自定义${label}`} />
        {editing ? <span className="flex-1 font-mono">{custom}</span> : (
          <button type="button" onClick={() => apply(custom)}
            className="flex-1 rounded border border-theme px-1 py-1.5 hover:bg-primary-light">
            使用自定义{label}
          </button>
        )}
        <button type="button" disabled={saved} onClick={() => addFavorite(custom)}
          className="flex items-center gap-1 rounded px-1 py-1.5 text-primary enabled:hover:bg-primary-light disabled:opacity-70">
          <Star size={14} fill={saved ? 'currentColor' : 'none'} />
          {saved ? '已在常用色' : '加入常用色'}
        </button>
      </div>
      {!editing && <button type="button" onClick={() => onApply(null)}
        className="w-full rounded border border-theme py-1.5 hover:bg-primary-light">清除{label}</button>}
    </div>
  );
}

export default function RichTextColorPicker({ onApply }: { onApply: (kind: ColorKind, color: string | null) => boolean }) {
  const { user } = useCampaignSession();
  const [active, setActive] = useState<ColorKind | null>(null);
  const [drafts, setDrafts] = useState<Partial<Record<ColorKind, string>>>({});
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!active) return;
    const dismiss = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) setActive(null);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [active]);

  return (
    <div ref={ref} className="flex shrink-0 gap-1" onMouseDown={event => {
      if (!(event.target instanceof HTMLInputElement)) event.preventDefault();
    }}>
      {(['color', 'bg'] as const).map(kind => (
        <button key={kind} type="button" title={kind === 'color' ? '文字颜色' : '文字底色'}
          aria-expanded={active === kind} onClick={() => setActive(active === kind ? null : kind)}
          className="rounded p-1.5 theme-text-secondary hover:bg-primary-light hover:text-primary aria-expanded:bg-primary-light">
          {kind === 'color' ? <Palette size={16} /> : <Highlighter size={16} />}
        </button>
      ))}
      {active && <RichTextColorPanel key={`${active}:${user?.id}`} userId={user?.id ?? ''} kind={active}
        draft={drafts[active]} onDraftChange={color => setDrafts({ ...drafts, [active]: color })}
        onApply={color => {
          const applied = onApply(active, color);
          setActive(null);
          return applied;
        }} />}
    </div>
  );
}
