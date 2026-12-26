import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BookOpen, Building2, CalendarDays, Clock, FileText, IdCard, Map as MapIcon, MapPin,
  Minus, Network, Plus, Search, Skull, User, Waypoints, X,
} from 'lucide-react';
import { useCampaignData, useCampaignSession } from '../../context/CampaignContext';
import { getEntityPrimaryMarkdown, markdownToPreviewText } from '../../components/common/richTextReference';
import { queryKeys } from '../../query/queryKeys';
import { buildResourceFileUrl } from '../../services/resourceService';
import { characterSheetService } from '../../services/characterSheetService';
import { locationMapDrawingService } from '../../services/locationMapDrawingService';
import { locationMapService } from '../../services/locationMapService';
import type { CharacterSheetDocument, CharacterSheetSummary } from '../../generated/api';
import type { BaseEntity, GameSessionResourceRef, LocationMapDocument } from '../../types';
import { getRecord, isBuiltinSystem, sheetDataKey } from '../character-sheets/utils';
import TemplateFields, { SheetTemplateLabel } from '../character-sheets/components/TemplateFields';
import LocationMapDrawingLayer from '../location-maps/drawing/LocationMapDrawingLayer';

interface PreviewProps {
  resource: GameSessionResourceRef;
  onOpen: () => void;
}

const icons = {
  characters: User, monsters: Skull, locations: MapPin, organizations: Building2, events: CalendarDays,
  clues: Search, timelines: Clock, locationMaps: MapIcon, mindMaps: Network, relationGraphs: Waypoints,
  characterSheets: IdCard, documents: FileText,
};

function entityImage(entity?: BaseEntity) {
  if (!entity) return;
  const path = entity.relatedImages?.[0];
  if (path?.startsWith('graph_assets/')) return buildResourceFileUrl(path);
  if (path?.startsWith('/api/resources/file/')) return path;
  const items = Object.entries(entity.sectionSubItems || {}).flatMap(([key, list]) =>
    entity.sectionVisibility?.[key] === false ? [] : list);
  for (const text of [entity.details, ...items.map(item => item.content)]) {
    const src = /!\[[^\]]*\]\((\/api\/resources\/file\/[^\s)]+)/.exec(text)?.[1];
    if (src) return src;
  }
}

export function ResourceThumbnail({ resource }: Pick<PreviewProps, 'resource'>) {
  const { currentCampaignId, user } = useCampaignSession();
  const { campaignData } = useCampaignData();
  const client = useQueryClient();
  const { entityType, entityId } = resource;
  const [failed, setFailed] = useState('');
  const Icon = icons[entityType];
  // Only use already loaded lists and previews. Scrolling a shelf must not fetch every sheet.
  const image = () => {
    switch (entityType) {
      case 'documents': return;
      case 'locationMaps': {
        const maps = client.getQueryData<LocationMapDocument>(queryKeys.campaigns.locationMaps(currentCampaignId, user.id));
        const ref = maps?.maps?.find(map => map.id === entityId)?.imageRef;
        return ref && buildResourceFileUrl(ref);
      }
      case 'characterSheets': {
        const sheet = client.getQueryData<CharacterSheetDocument>(queryKeys.campaigns.characterSheetDetail(currentCampaignId, entityId, user.id));
        const avatar = sheet?.avatarAssetPath || sheet?.payload.base.avatarAssetPath;
        if (avatar) return buildResourceFileUrl(avatar);
        const sheets = client.getQueryData<CharacterSheetSummary[]>(queryKeys.campaigns.characterSheets(currentCampaignId, user.id));
        const id = sheets?.find(s => s.id === entityId)?.linkedEntityId;
        return id && entityImage(campaignData.characters.find(c => c.id === id));
      }
      case 'mindMaps':
      case 'relationGraphs': return;
      default: return entityImage(campaignData[entityType].find(item => item.id === entityId));
    }
  };
  const src = image();
  return <span aria-hidden="true" className="grid h-full w-full place-items-center overflow-hidden rounded-lg bg-[var(--live-tint)] text-[var(--live-accent)]">
    {src && failed !== src
      ? <img src={src} alt="" loading="lazy" className="h-full w-full object-cover" onError={() => setFailed(src)} />
      : <Icon size={22} strokeWidth={1.6} />}
  </span>;
}

const noop = () => {};

function MapPreview({ id }: { id: string }) {
  const { currentCampaignId, user } = useCampaignSession();
  const maps = useQuery({
    queryKey: queryKeys.campaigns.locationMaps(currentCampaignId, user.id),
    queryFn: () => locationMapService.load(currentCampaignId, user),
    refetchInterval: 15_000,
    staleTime: 15_000,
  });
  const map = maps.data?.maps?.find(m => m.id === id);
  const drawing = useQuery({
    queryKey: queryKeys.campaigns.locationMapDrawing(currentCampaignId, id, user.id),
    queryFn: () => locationMapDrawingService.load(currentCampaignId, id, user),
    enabled: !!map?.imageRef,
    refetchInterval: 5_000,
  });
  const viewport = useRef<HTMLDivElement>(null);
  const [ratio, setRatio] = useState(1);
  const [scale, setScale] = useState(1);
  const [selected, setSelected] = useState('');
  const [failed, setFailed] = useState('');
  const point = map?.points?.find(p => p.id === selected);
  const zoom = (next: number) => {
    const view = viewport.current;
    const x = (view.scrollLeft + view.clientWidth / 2) / scale;
    const y = (view.scrollTop + view.clientHeight / 2) / scale;
    setScale(next);
    requestAnimationFrame(() => view.scrollTo(x * next - view.clientWidth / 2, y * next - view.clientHeight / 2));
  };
  if (maps.isPending) return '正在读取地图…';
  if (maps.isError) return <button type="button" onClick={() => void maps.refetch()}>读取地图失败，点击重试</button>;
  if (!map) return '地图已删除';
  if (!map.imageRef) return '地图尚未设置底图';
  if (failed === map.imageRef) return <button type="button" onClick={() => setFailed('')}>底图加载失败，点击重试</button>;

  return <div className="relative isolate h-full w-full">
    <div ref={viewport} className="h-full w-full overflow-auto overscroll-contain" aria-label="地图预览" role="region"
      onPointerDown={event => {
        if (scale > 1 && event.pointerType === 'mouse' && event.button === 0 && !(event.target as Element).closest('button')) {
          event.currentTarget.setPointerCapture(event.pointerId);
        }
      }}
      onPointerMove={event => {
        if (event.pointerType === 'mouse' && event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.scrollBy(-event.movementX, -event.movementY);
        }
      }}>
      <div style={{ width: scale * 100 + '%', height: scale * 100 + '%', containerType: 'size' }}
        className={`grid select-none place-items-center ${scale > 1 ? 'cursor-grab active:cursor-grabbing' : ''}`}>
        <div className="relative">
          <img src={buildResourceFileUrl(map.imageRef)} alt={map.name} draggable={false} onError={() => setFailed(map.imageRef)}
            onLoad={({ currentTarget: img }) => setRatio(img.naturalWidth / img.naturalHeight)}
            style={{ width: `min(100cqw, ${ratio * 100}cqh)` }} className="block max-w-none" />
          <LocationMapDrawingLayer enabled={false} tool="freehand" shapes={drawing.data?.shapes ?? []} draftShape={null}
            onBegin={noop} onUpdate={noop} onFinish={noop} onCancel={noop} onErase={noop} />
          {map.points?.map((p, i) => <button type="button" key={p.id} title={p.name} aria-label={p.name} aria-pressed={selected === p.id}
            onClick={() => setSelected(selected === p.id ? '' : p.id)}
            style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%` }}
            className="absolute z-20 h-6 min-w-6 -translate-x-1/2 -translate-y-1/2 rounded-full border border-slate-700 bg-amber-50 px-1 text-xs font-bold text-slate-900 shadow-md hover:border-white hover:bg-[var(--live-accent)] hover:text-white aria-pressed:z-30 aria-pressed:border-white aria-pressed:bg-[var(--live-accent)] aria-pressed:text-white">{i + 1}</button>)}
        </div>
      </div>
    </div>
    {point && <div className="absolute inset-x-2 top-2 z-40 max-h-[65%] overflow-auto rounded-lg bg-[var(--live-paper)] p-2 shadow-md">
      <button type="button" aria-label="关闭点位简介" className="float-right p-1" onClick={() => setSelected('')}><X size={16} /></button>
      <strong>{point.name}</strong>{point.introduction && <p className="whitespace-pre-wrap">{markdownToPreviewText(point.introduction)}</p>}
    </div>}
    {drawing.isError && <button type="button" className="absolute bottom-2 left-2 z-40 rounded bg-[var(--live-paper)] p-1 text-xs"
      onClick={() => void drawing.refetch()}>重试加载绘制</button>}
    <div className="absolute bottom-2 right-2 z-40 flex rounded-lg bg-[var(--live-paper)] shadow-md">
      <button type="button" className="p-2 disabled:opacity-40" aria-label="缩小地图" disabled={scale <= 1} onClick={() => zoom(scale / 1.5)}><Minus size={16} /></button>
      <button type="button" className="p-2 disabled:opacity-40" aria-label="放大地图" disabled={scale >= 5} onClick={() => zoom(scale * 1.5)}><Plus size={16} /></button>
    </div>
  </div>;
}

function SheetPreview({ id }: { id: string }) {
  const { currentCampaignId, user } = useCampaignSession();
  const sheet = useQuery({
    queryKey: queryKeys.campaigns.characterSheetDetail(currentCampaignId, id, user.id),
    queryFn: () => characterSheetService.get(currentCampaignId, id, user),
  });
  if (sheet.isPending) return '正在读取角色卡…';
  if (sheet.isError) return <button type="button" onClick={() => void sheet.refetch()}>角色卡读取失败，点击重试</button>;
  const { payload, summary, avatarAssetPath, system, name } = sheet.data;
  const avatar = avatarAssetPath || payload.base.avatarAssetPath;
  const fields = getRecord(payload[sheetDataKey(system)]);
  const derived = getRecord(fields.derived);
  const stat = (key: string) => {
    const { current, max } = getRecord(derived[key]);
    return [current, max].filter(v => typeof v === 'number').join(' / ');
  };
  const stats = !isBuiltinSystem(system) ? null : system === 'dnd5e'
    ? { HP: stat('hp'), AC: derived.ac, 等级: fields.level }
    : { HP: stat('hp'), SAN: stat('san'), MP: stat('mp') };
  return <div className="w-full space-y-3 p-3">
    <div className="flex items-center gap-3">
      {avatar && <img className="h-14 w-14 rounded-lg object-cover" src={buildResourceFileUrl(avatar)} alt="" />}
      <div className="min-w-0 break-words">
        <strong>{name}</strong>
        <div className="text-xs text-[var(--live-muted)]">
          <SheetTemplateLabel sheet={sheet.data} />
          {stats && [fields.occupation, fields.race, fields.className].filter(Boolean).map(value => ' · ' + value)}
        </div>
      </div>
    </div>
    {stats ? <dl className="grid grid-cols-3 gap-2 text-center">
      {Object.entries(stats).map(([key, value]) => <div key={key} className="rounded-md bg-[var(--live-paper)] p-2">
        <dt className="text-xs text-[var(--live-muted)]">{key}</dt><dd className="font-semibold">{String(value ?? '') || '—'}</dd>
      </div>)}
    </dl> : <TemplateFields sheet={sheet.data} />}
    <p className="whitespace-pre-wrap">{markdownToPreviewText(summary || payload.base.background || payload.base.notes)}</p>
  </div>;
}

function Contents({ resource, onOpen }: PreviewProps) {
  const { campaignData } = useCampaignData();
  const { entityType, entityId, page } = resource;
  switch (entityType) {
    case 'locationMaps': return <MapPreview id={entityId} />;
    case 'characterSheets': return <SheetPreview id={entityId} />;
    case 'documents': return <button type="button" onClick={onOpen} className="flex items-center gap-2 rounded-lg bg-[var(--live-paper)] px-4 py-3 text-[var(--live-accent)]">
      <BookOpen size={19} />打开第 {page} 页
    </button>;
    case 'mindMaps': {
      const board = campaignData.mindMaps?.find(m => m.id === entityId);
      if (!board) return '白板已删除';
      return <div className="w-full space-y-2 p-3">
        <strong>节点 {board.nodes.length} · 连线 {board.connections?.length ?? 0}</strong>
        {board.nodes.map(node => <p key={node.id}>{node.title || markdownToPreviewText(node.content) || '未命名节点'}</p>)}
      </div>;
    }
    case 'relationGraphs': {
      const graph = campaignData.relationGraphs?.find(g => g.id === entityId);
      if (!graph) return '关系图已删除';
      const names = new Map(graph.nodes.map(n => [n.id, n.label]));
      return <div className="w-full space-y-2 p-3">
        <strong>节点 {graph.nodes.length} · 关系 {graph.edges.length}</strong>
        {graph.edges.length === 0 && <p>{[...names.values()].join('、')}</p>}
        {graph.edges.map(edge => <p key={edge.id}>{names.get(edge.fromNodeId)} · {edge.label || '关联'} · {names.get(edge.toNodeId)}</p>)}
      </div>;
    }
    default: {
      const entity = campaignData[entityType].find(item => item.id === entityId);
      if (!entity) return '资料已删除';
      const image = entityImage(entity);
      const body = markdownToPreviewText(getEntityPrimaryMarkdown(entity, entityType));
      return <div className="w-full space-y-2 p-3">
        {image && <img alt="" src={image} className="float-left mr-3 max-h-28 max-w-[40%] rounded-lg object-contain" />}
        {!!entity.tags?.length && <p className="text-xs text-[var(--live-accent)]">{entity.tags.join(' · ')}</p>}
        <p className="whitespace-pre-wrap">{body || (!image && '暂无简介')}</p>
        {'timelineEvents' in entity && entity.timelineEvents.map(event =>
          <p key={event.id}><strong>{event.time} {event.title}</strong> {markdownToPreviewText(event.content)}</p>)}
      </div>;
    }
  }
}

export default function LiveResourcePreview(props: PreviewProps) {
  const { resource } = props;
  return <div key={resource.entityType + resource.entityId} className="grid h-full w-full grid-cols-[minmax(0,1fr)] place-items-center overflow-auto overscroll-contain rounded-lg bg-[var(--live-tint)] text-sm leading-relaxed text-[var(--live-ink)] [overflow-wrap:anywhere]">
    <Contents {...props} />
  </div>;
}
