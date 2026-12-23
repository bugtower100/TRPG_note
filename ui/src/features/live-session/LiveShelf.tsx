import { useRef, useState, type ReactNode } from 'react';
import { ExternalLink, Library, Map, Maximize, Minimize, Pin, Plus, Trash2, X } from 'lucide-react';
import { orderedResources, resourceKey, resourceLabels } from '../../utils/gameSessions';
import type { GameSessionResourceRef as Resource } from '../../types';
import LiveResourcePreview, { ResourceThumbnail } from './LiveResourcePreview';

interface LiveShelfProps {
  items: Resource[];
  name: (item: Resource) => string;
  canOpen: (item: Resource) => boolean;
  onOpen: (item: Resource) => void;
  onChange: (items: Resource[]) => void;
  picker: (onAdded: (item: Resource) => void) => ReactNode;
}

export default function LiveShelf({ items, name, canOpen, onOpen, onChange, picker }: LiveShelfProps) {
  const [selected, setSelected] = useState('');
  const [expanded, setExpanded] = useState(false);
  const manage = useRef<HTMLDialogElement>(null);
  const sorted = orderedResources(items);
  const current = sorted.find(ref => resourceKey(ref) === selected) || sorted[0];
  const description = (ref: Resource) => resourceLabels[ref.entityType] + (ref.page ? ' · 第 ' + ref.page + ' 页' : '');
  const update = (ref: Resource, patch: Partial<Resource>) =>
    onChange(items.map(item => item === ref ? { ...item, ...patch } : item));

  function actions(ref: Resource) {
    const pinned = ref.pinned ? '取消置顶' : '置顶';
    return <>
      <button type="button" className="live-icon" aria-pressed={ref.pinned} aria-label={pinned + name(ref)} title={pinned}
        onClick={() => update(ref, { pinned: !ref.pinned })}><Pin size={17} /></button>
      <button type="button" className="live-icon" disabled={!canOpen(ref)} title="打开资料" aria-label={'打开' + name(ref)}
        onClick={() => onOpen(ref)}><ExternalLink size={17} /></button>
    </>;
  }

  return <>
    <h3 className="live-pane-title">
      <Library size={20} />本场资料架
      <button type="button" className="live-shelf-add" onClick={() => manage.current.showModal()}>
        <Plus size={17} />添加
      </button>
    </h3>
    {!current ? <div className="live-shelf-empty">
      <Library size={32} strokeWidth={1.4} />
      <p>尚未加入本场资料</p>
      <button type="button" onClick={() => manage.current.showModal()}>添加地图、角色卡或原文</button>
    </div> : <div className="live-shelf">
      <div className={expanded ? 'live-shelf-view is-expanded' : 'live-shelf-view'}
        onKeyDown={event => { if (event.key === 'Escape') setExpanded(false); }}>
        <div className="live-shelf-heading">
          {current.entityType === 'locationMaps' && <Map size={18} />}
          <strong title={name(current)}>{name(current)}</strong>
          {actions(current)}
          <button type="button" className="live-icon" aria-label={expanded ? '还原预览' : '放大预览'} title={expanded ? '还原预览' : '放大预览'}
            onClick={() => setExpanded(!expanded)}>{expanded ? <Minimize size={17}/> : <Maximize size={17}/>}</button>
        </div>
        <div className="live-shelf-preview">
          <LiveResourcePreview resource={current} onOpen={() => onOpen(current)} />
        </div>
        {!!current.usage && <p className="live-shelf-usage">{current.usage}</p>}
      </div>
      {sorted.length > 1 && <div className="live-shelf-list">
        {sorted.filter(item => item !== current).map(item => <div key={resourceKey(item)} className="live-shelf-row">
          <button type="button" className="live-shelf-select" title={'预览' + name(item)} onClick={() => setSelected(resourceKey(item))}>
            <span className="live-shelf-thumb"><ResourceThumbnail resource={item} /></span>
            <span><strong>{name(item)}</strong><small>{description(item)}{item.usage && ' · ' + item.usage}</small></span>
          </button>
          {actions(item)}
        </div>)}
      </div>}
    </div>}
    <dialog className="live-shelf-manage" aria-label="管理本场资料架" ref={manage}>
      <header className="live-pane-title">管理本场资料架
        <button type="button" className="live-icon ml-auto" aria-label="关闭资料管理" onClick={() => manage.current.close()}><X size={18}/></button>
      </header>
      {picker(ref => {
        setSelected(resourceKey(ref));
        manage.current.close();
      })}
      {sorted.map(ref => <div key={resourceKey(ref)} className="live-shelf-entry">
        <div className="live-shelf-heading">
          <strong>{name(ref)} · {description(ref)}</strong>
          <button type="button" className="live-icon" title="从资料架移除" aria-label={'移除' + name(ref)}
            onClick={() => onChange(items.filter(item => item !== ref))}><Trash2 size={16} /></button>
        </div>
        <input aria-label={name(ref) + '的本场用途'} value={ref.usage} placeholder="填写本场用途"
          onChange={event => update(ref, { usage: event.target.value })} />
      </div>)}
    </dialog>
  </>;
}
