import { useEffect, useMemo, useRef, useState } from 'react';
import { Dices, X } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { useCampaignData, useCampaignSession, useCampaignTabs } from '../../context/CampaignContext';
import { characterSheetService } from '../../services/characterSheetService';
import { queryKeys } from '../../query/queryKeys';
import { quickSheet } from '../character-sheets/quickSheet';
import { isSheetPack } from '../character-sheets/templates';
import { useCampaignMemberRole } from '../../hooks/useCampaignMemberRole';
import { dataService } from '../../services/dataService';
import type { Character, Monster } from '../../types';
import { blockSource, type SourceLink } from '../prep-documents/documentSources';
import { attributeKey } from '../rule-library/rulePack';
import { useRuleLibrary } from '../rule-library/library';
import { attributeBlocks, attributeCandidates, rollAttributes, type AttributeDraft } from '../rule-library/extractAttributes';
import { rollDice } from '../rule-library/dice';
import '../rule-library/settings.css';

type Target = 'characters' | 'monsters';
interface Candidate {
  key: string;
  block: string;
  id: string;
  name: string;
  system: string;
  draft: AttributeDraft;
}
interface OfferProps {
  campaignId: string;
  text: string;
  source?: SourceLink;
  sourceText?: string;
  character?: Character;
  direct?: boolean;
  dismiss: () => void;
}

export default function AttributeOffer(props: OfferProps) {
  const { active, settings } = useRuleLibrary();
  const { campaignId, text } = props;
  const candidates = useMemo(() => {
    const system = settings.campaigns[campaignId];
    if (text.length > 16000) return [];
    const blocks = props.character ? [text] : attributeBlocks(text);
    const packs = active.filter(pack => (!system || pack.system === system) && !settings.disabled[pack.id]?.includes(attributeKey));
    return blocks.flatMap((block, i) => attributeCandidates(block, packs).map(item => ({ ...item, key: item.id + ':' + i })));
  }, [campaignId, text, active, settings, props.character]);

  if (!candidates.length) return props.character || props.direct ? <span role="status" className="text-sm theme-text-secondary">
    请选中名称和完整属性表，并确认当前模组已启用对应的属性提取规则。
    <button type="button" className="ml-2 text-primary" onClick={props.dismiss}>关闭</button>
  </span> : null;
  return <AttributePrompt {...props} candidates={candidates} />;
}

// Store structured excerpts in the same editable sections that normal entity pages use.
function createEntry(target: Target, draft: AttributeDraft, source?: SourceLink) {
  const literal = (s: string) => s.trim().replace(/[\\`*_{}[\]<>#|~]/g, '\\$&');
  const item = (title: string, content: string) => ({ id: dataService.generateId(), title, content });
  const stats = draft.fields.filter(field => field.value.trim()).map(field => field.name + ' ' + field.value.trim()).join('　');
  const details = literal(stats) + (source ? ` [${literal(source.label)}](${source.href})` : '');
  const extra = [];
  if (draft.skills.trim()) extra.push(item('技能', literal(draft.skills)));
  if (draft.abilities.trim()) extra.push(item('能力', literal(draft.abilities)));
  const base = {
    name: draft.name.trim(), details, relatedImages: [], relations: [],
    sectionSubItems: {
      basic: [item('属性', details)],
      [target === 'characters' ? 'goals' : 'combat']: extra.length ? extra : [item('详细情况', '')],
    },
  };
  return target === 'characters'
    ? dataService.createEntity<Character>({ ...base, identity: '', appearance: '', attributes: stats, desireOrGoal: extra[0]?.content || '' })
    : dataService.createEntity<Monster>({ ...base, type: '', stats, abilities: draft.abilities.trim(), drops: '' });
}

function suggestedTarget(draft: AttributeDraft): Target {
  return draft.fields.some(field => ['护甲等级', '挑战等级', '体格', '伤害加值'].includes(field.name))
    || draft.fields.filter(field => field.formula).length >= 3 ? 'monsters' : 'characters';
}

function AttributePrompt({ source: original, sourceText, campaignId, dismiss, candidates, character, direct }: OfferProps & { candidates: Candidate[] }) {
  const { canManageCampaignContent } = useCampaignMemberRole();
  const { campaignData, addEntity } = useCampaignData();
  const { openInTab } = useCampaignTabs();
  const { user, currentCampaignId } = useCampaignSession();
  const packs = useRuleLibrary(state => state.packs);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [created, setCreated] = useState<{ id: string; name: string; target: Target | 'sheet' }>();
  const [open, setOpen] = useState(!!character || !!direct);
  const [selected, setSelected] = useState(candidates[0].key);
  const [draft, setDraft] = useState(() => {
    const initial = candidates[0].draft;
    return open ? rollAttributes({ ...initial, name: character?.name ?? initial.name }) : initial;
  });
  const [target, setTarget] = useState<Target | 'sheet'>(() => character ? 'sheet' : suggestedTarget(draft));
  const [templateId, setTemplateId] = useState(candidates[0].id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const modal = useRef<HTMLDialogElement>(null);
  const kind = target === 'sheet' ? '角色卡' : target === 'characters' ? 'NPC' : '怪物';
  const current = candidates.find(item => item.key === selected);
  const source = useMemo(() => original && sourceText && current
    ? blockSource(original, sourceText, current.block) : original, [original, sourceText, current]);
  const templates = packs.filter(isSheetPack).filter(item => item.system === current?.system);
  const template = templates.find(item => item.id === templateId) ?? templates[0];
  const allowed = canManageCampaignContent && campaignId === campaignData.id && campaignId === currentCampaignId && !!current;
  useEffect(() => {
    if (!open || !allowed) return;
    const dialog = modal.current!;
    dialog.showModal();
    return () => dialog.close();
  }, [open, allowed]);

  if (!allowed) return null;
  if (created) return (
    <span className="flex min-w-0 items-center gap-2 py-1" role="status">
      <span className="truncate">已创建 {created.name}</span>
      <button type="button" className="shrink-0 text-primary" onClick={() => {
        if (created.target === 'sheet') navigate('/characters/sheets/' + created.id);
        else openInTab(created.target, created.id, created.name);
        dismiss();
      }}>查看</button>
      <button type="button" aria-label="关闭" onClick={dismiss}><X size={14} /></button>
    </span>
  );

  const name = draft.name.trim();
  const duplicate = target !== 'sheet' && campaignData[target].some(entry => entry.name === name);
  const card = target === 'sheet' && template ? quickSheet(template, draft, source) : null;
  function editValue(index: number, value: string) {
    setDraft(prev => ({ ...prev, fields: prev.fields.map((field, i) => i === index ? { ...field, value } : field) }));
  }
  const canCreate = !!name && !busy && draft.fields.some(field => field.value.trim()) && (target !== 'sheet' || !!card);
  async function confirm() {
    if (!canCreate || created || !allowed) return;
    if (target === 'sheet') {
      if (!user || !card) return;
      setBusy(true);
      try {
        const saved = await characterSheetService.create(campaignId, {
          name, system: template.system, payload: card, summary: '', linkedEntityId: character?.id,
        }, user);
        queryClient.setQueryData(queryKeys.campaigns.characterSheetDetail(campaignId, saved.id, user.id), saved);
        void queryClient.invalidateQueries({ queryKey: queryKeys.campaigns.characterSheets(campaignId, user.id) });
        setCreated({ id: saved.id, name: saved.name, target });
        setOpen(false);
      } catch (err) {
        setError(err instanceof Error ? err.message : '角色卡创建失败，请重试。');
      } finally {
        setBusy(false);
      }
      return;
    }
    const entry = createEntry(target, draft, source);
    addEntity(target, entry);
    setCreated({ id: entry.id, name: entry.name, target });
    setOpen(false);
  }

  return (
    <>
      {!character && !direct && <button type="button" className="rounded border border-primary/30 bg-primary/5 px-2 py-1 text-xs font-medium text-primary hover:bg-primary-light"
        onMouseDown={e => e.preventDefault()} onClick={() => { setDraft(rollAttributes(draft)); setOpen(true); }}>提取属性 · 创建{kind}</button>}
      {open && <dialog ref={modal} className="rule-dialog text-left" aria-label={character ? '快速建卡' : '提取属性'}
        onCancel={event => { event.preventDefault(); if (!busy) dismiss(); }}>
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-base font-semibold">{character ? '快速建卡' : '提取属性'}</h3>
          <button type="button" disabled={busy} aria-label="关闭" onClick={dismiss}><X size={17} /></button>
        </div>
        <div className="flex flex-wrap gap-2">
          {candidates.length === 1 ? <span className="min-w-0 flex-1 self-center truncate theme-text-secondary">{current.name}</span>
            : <select className="rule-control min-w-0 flex-1" aria-label="识别规则与条目" value={selected}
            onChange={event => {
              const next = candidates.find(item => item.key === event.target.value)!;
              setSelected(next.key);
              setDraft(rollAttributes({ ...next.draft, name: character?.name ?? next.draft.name }));
              setTemplateId(next.id);
              if (!character && (target !== 'sheet' || !packs.some(p => p.template && p.system === next.system))) setTarget(suggestedTarget(next.draft));
              setError('');
            }}>
            {candidates.map(item => <option key={item.key} value={item.key}>{item.draft.name && item.draft.name + ' · '}{item.name}</option>)}
          </select>}
          {!character && <select className="rule-control" aria-label="创建类型" value={target}
            onChange={event => { setTarget(event.target.value as Target | 'sheet'); setError(''); }}>
            <option value="characters">新建 NPC</option>
            <option value="monsters">新建怪物</option>
            {template && <option value="sheet">快速建卡</option>}
          </select>}
          {target === 'sheet' && templates.length > 1 && <select aria-label="角色卡模板" className="rule-control w-full"
            value={template.id} onChange={e => setTemplateId(e.target.value)}>
            {templates.map(item => <option key={item.id} value={item.id}>模板 · {item.name}</option>)}
          </select>}
          <input className="rule-control w-full" aria-label={kind + ' 名称'} placeholder={kind + ' 名称'}
            value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value })} />
          {duplicate && <small className="theme-text-secondary">已存在同名{kind}，确认后将另建一条。</small>}
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {draft.fields.map((field, i) => (
            <div className="rule-control flex-wrap justify-between" key={field.name}>
              <label className="flex w-full min-w-0 items-center justify-between gap-1">
                <span className="min-w-0 truncate theme-text-secondary" title={field.name}>{field.name}</span>
                <input className="min-w-0 w-14 bg-transparent text-right font-semibold" aria-label={field.name}
                  value={field.value} onChange={event => editValue(i, event.target.value)} />
              </label>
              {field.formula && <button type="button" className="flex w-full items-center justify-between gap-1 text-xs text-primary"
                aria-label={'重掷' + field.name} title={'重掷 ' + field.formula}
                onClick={() => editValue(i, String(rollDice(field.formula)))}>
                {field.formula.replace(/[*x]/i, '×')} <Dices size={15} />
              </button>}
            </div>
          ))}
        </div>
        {(['skills', 'abilities'] as const).map(key => current.draft[key] && (
          <label key={key} className="block">{key === 'skills' ? '技能' : '能力'}
            <textarea className="rule-control mt-1 block w-full" rows={2} value={draft[key]}
              onChange={event => setDraft({ ...draft, [key]: event.target.value })} />
          </label>
        ))}
        <details className="text-xs theme-text-secondary">
          <summary className="cursor-pointer">查看原文</summary>
          <p className="mt-2 max-h-32 overflow-auto whitespace-pre-wrap">{current.block}</p>
        </details>
        {target === 'sheet' && <p className="text-xs theme-text-secondary">
          {!card ? '当前系统暂无兼容的角色卡模板。' : <>
            {character && '新卡将关联当前角色。'}未识别的字段使用模板默认值。
            {card.base.notes && <span className="block whitespace-pre-wrap">存入备注 · {card.base.notes}</span>}
          </>}
        </p>}
        {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
        <div className="flex justify-end gap-3 border-t border-theme pt-3">
          <button type="button" disabled={busy} onClick={dismiss}>{character || direct ? '取消' : '仅保留文本'}</button>
          <button type="button" disabled={!canCreate} onClick={confirm}
            className="rounded-md bg-primary px-3 py-1.5 text-white disabled:opacity-50">创建{kind}</button>
        </div>
      </dialog>}
    </>
  );
}
