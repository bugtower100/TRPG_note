import { useEffect, useRef, useState } from 'react';
import type { CharacterSheetDocument } from '../../../generated/api';
import { exportCard, readCard, type CardData } from '../cardFile';
import { formatCharacterSheetSystem, getRecord, sheetDataKey } from '../utils';
import { savedTemplate } from '../templates';
import { useRuleLibrary } from '../../rule-library/library';
import '../../rule-library/settings.css';

type TransferProps = { sheet: CharacterSheetDocument } | { onImport: (card: CardData) => Promise<void> };

export default function CardTransfer(props: TransferProps & { busy: boolean }) {
  const { busy } = props;
  const sheet = 'sheet' in props ? props.sheet : null;
  const modal = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState<CardData>();
  const [error, setError] = useState('');
  const [include, setInclude] = useState(true);
  const card = sheet ?? pending;
  const template = card && savedTemplate(getRecord(card.payload[sheetDataKey(card.system)]), card.system);

  useEffect(() => {
    if (!open) return;
    const dialog = modal.current!;
    dialog.showModal();
    return () => dialog.close();
  }, [open]);

  async function load(file?: File) {
    if (!file) return;
    setError('');
    setPending(undefined);
    try {
      setPending(await readCard(file, useRuleLibrary.getState().packs));
    } catch (err) {
      setError((err as Error).message);
    }
    setOpen(true);
  }
  async function confirm() {
    if (busy) return;
    try {
      if ('sheet' in props) exportCard(props.sheet, include);
      else if (pending) await props.onImport(pending);
      setOpen(false);
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return <>
    {sheet ? <button type="button" disabled={busy} className="rounded border border-theme px-3 py-1.5 text-sm hover:bg-primary-light"
      onClick={() => { setError(''); setOpen(true); }}>导出卡片</button> :
      <label className="cursor-pointer text-xs text-primary hover:underline focus-within:underline">
        导入卡片
        <input type="file" accept=".json,application/json" disabled={busy} className="sr-only"
          onChange={event => { void load(event.target.files?.[0]); event.target.value = ''; }} />
      </label>}
    {open && <dialog ref={modal} className="rule-dialog text-left" aria-label={sheet ? '导出角色卡' : '导入角色卡'}
      onCancel={event => { event.preventDefault(); if (!busy) setOpen(false); }}>
      <h3 className="text-base font-semibold">{sheet ? '导出角色卡' : '导入角色卡'}</h3>
      {card && <>
        <p className="break-words text-xs theme-text-secondary">{formatCharacterSheetSystem(card.system)}
          {template && ` · ${template.name} v${template.revision}`}</p>
        {sheet ? <p>{sheet.name}</p> : <input aria-label="角色卡名称" className="rule-control w-full" value={pending.name}
          onChange={e => setPending({ ...pending, name: e.target.value })} />}
        {card.summary && <p className="text-sm">{card.summary}</p>}
        {sheet && template && <label className="flex items-center gap-2">
          <input type="checkbox" checked={include} onChange={event => setInclude(event.target.checked)} />
          附带当前模板，方便在其他设备打开
        </label>}
        <p className="text-xs theme-text-secondary">{sheet
          ? '包含属性、技能、扩展字段、背景和备注。请确认适合分享。头像、文档链接、模组关联和成员权限不会导出。'
          : '将以默认权限新建角色卡，保留已有卡片和本机模板。'}</p>
      </>}
      {error && <p role="alert">{error}</p>}
      <div className="flex justify-end gap-3 border-t border-theme pt-3">
        <button type="button" disabled={busy} onClick={() => setOpen(false)}>取消</button>
        {card && <button type="button" className="rounded bg-primary px-3 py-1.5 text-white disabled:opacity-50"
          disabled={busy || !card.name.trim()} onClick={confirm}>{sheet ? '导出 JSON' : '新建角色卡'}</button>}
      </div>
    </dialog>}
  </>;
}
