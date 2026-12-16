import { useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { v4 as uuid } from 'uuid';
import { compilePack, recognize } from './recognition';
import { importedDisabled, installPack, isBuiltin, useRuleLibrary } from './library';
import { attributeKey, categoriesFor, downloadJson, parseRulePack, type RulePack } from './rulePack';
import { extractAttributes } from './extractAttributes';

export default function RuleImportDialog({ pack, mode, onClose }: {
  pack: RulePack; mode: 'import' | 'export' | 'template'; onClose: (name?: string) => void;
}) {
  const exporting = mode === 'export';
  const editing = mode === 'template';
  const modal = useRef<HTMLDialogElement>(null);
  const { packs, active, settings, error } = useRuleLibrary();
  const existing = packs.find(item => item.id === pack.id);
  const current = active.find(item => item.system === pack.system);
  const canUpdate = existing && !isBuiltin(pack.id) && existing.system === pack.system;
  const [update, setUpdate] = useState(false);
  const [name, setName] = useState(pack.name);
  const [checks, setChecks] = useState(!editing && !!pack.recognition);
  const [templateJson, setTemplateJson] = useState(() => editing ? JSON.stringify(pack.template, null, 2) : '');
  const [revision, setRevision] = useState(pack.revision);
  const [sheet, setSheet] = useState(!!pack.template);
  const [text, setText] = useState(pack.recognition?.sample ?? '');
  const [notice, setNotice] = useState('');
  const disabled = useMemo(() => importedDisabled(pack, update ? existing : undefined, settings),
    [pack, update, existing, settings]);
  const compiled = useMemo(() => mode === 'import' && checks ? compilePack(pack, disabled) : [], [pack, disabled, mode, checks]);
  const attrs = useMemo(() => mode !== 'import' || !checks || disabled.includes(attributeKey) ? null :
    extractAttributes(text, pack), [disabled, text, pack, mode, checks]);
  const hits = useMemo(() => recognize(text, compiled), [text, compiled]);
  const copying = existing && !update;
  const suggested = name.trim() === existing?.name && copying ? name.trim().slice(0, 59) + ' · 副本' : name.trim();
  const updatingActive = update && current?.id === pack.id;

  useEffect(() => {
    const dialog = modal.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  function transfer(enable: boolean) {
    if (!checks && !sheet) return;
    const selected = {
      format: pack.format, version: pack.version, id: pack.id, system: pack.system, name: pack.name,
      revision, author: pack.author, description: pack.description,
      recognition: checks ? pack.recognition : undefined,
      attributes: checks ? pack.attributes : undefined,
      template: sheet ? pack.template : undefined,
    };
    if (exporting) {
      downloadJson(pack.id + '.rules.json', selected);
      onClose();
      return;
    }
    if (update && existing) {
      if (!checks) {
        selected.recognition = existing.recognition;
        selected.attributes = existing.attributes;
      }
      if (!sheet) selected.template = existing.template;
    }
    const id = copying ? uuid() : pack.id;
    if (!suggested || packs.some(item => item.name === suggested && item.id !== id)) {
      setNotice('请填写一个未使用的规则包名称。');
      return;
    }
    try {
      if (editing) selected.template = JSON.parse(templateJson);
      const validated = parseRulePack({ ...selected, id, name: suggested });
      if (new Blob([JSON.stringify(validated, null, 2)]).size > 256 * 1024) throw new Error('规则包不能超过 256 KB。');
      if (installPack(validated, enable)) onClose(suggested);
      else setNotice('保存失败，请检查本机存储空间。');
    } catch (err) {
      setNotice(err instanceof SyntaxError ? 'JSON 格式错误，' + err.message : (err as Error).message);
    }
  }

  return (
    <dialog ref={modal} className="rule-dialog" aria-labelledby="rule-dialog-title"
      onCancel={e => { e.preventDefault(); onClose(); }}>
      <div className="flex items-center justify-between gap-2">
        <h3 id="rule-dialog-title" className="text-base font-semibold">{editing ? '编辑角色卡模板' : exporting ? '导出规则包' : '导入规则包'}</h3>
        <button type="button" aria-label="关闭" onClick={() => onClose()}><X size={18} /></button>
      </div>
      {exporting ? <p>{pack.name}</p> : <label className="block">规则包名称
        <input className="rule-control mt-1 w-full" maxLength={64} value={name}
          onChange={e => { setName(e.target.value); setNotice(''); }} />
      </label>}
      <p className="break-words text-xs theme-text-secondary">
        {[pack.system, pack.revision, pack.author, pack.description].filter(Boolean).join(' · ')}
      </p>
      {!exporting && canUpdate && <div className="flex flex-wrap gap-4">
        <label><input type="radio" checked={!update} onChange={() => setUpdate(false)} /> 另存副本</label>
        <label><input type="radio" checked={update} onChange={() => setUpdate(true)} /> 更新「{existing.name}」</label>
      </div>}
      {!exporting && copying && <p className="text-xs theme-text-secondary">原规则保留，另存为「{suggested}」。</p>}
      {update && <p className="text-xs theme-text-secondary">仅更新所选内容，保留已有分类开关和已创建的角色卡。</p>}
      {editing ? <>
        <label className="flex items-center gap-3">版本
          <input className="rule-control min-w-0 flex-1" maxLength={32} value={revision} onChange={event => setRevision(event.target.value)} />
        </label>
        <label className="block">模板 JSON
          <textarea spellCheck={false} className="rule-control mt-1 w-full font-mono text-xs" rows={12}
            value={templateJson} onChange={event => { setTemplateJson(event.target.value); setNotice(''); }} />
        </label>
        <p className="text-xs theme-text-secondary">bindings 对应提取的属性，defaults 设置初始值，groups 定义扩展分组。修改后只影响新建的卡片。</p>
      </> : <div className="space-y-3 rounded-md border border-theme p-3">
        {pack.recognition && <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-0.5" checked={checks} onChange={e => setChecks(e.target.checked)} />
          <span>识别规则<small className="mt-1 block theme-text-secondary">{categoriesFor(pack).map(c => c.name).join('、')}</small></span>
        </label>}
        {pack.template && <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-0.5" checked={sheet} onChange={e => setSheet(e.target.checked)} />
          <span>角色卡模板<small className="mt-1 block theme-text-secondary">属性映射、默认值和 {pack.template.groups.length} 个扩展分组，不含玩家数据。</small></span>
        </label>}
      </div>}
      {mode === 'import' && checks && <>
      <label className="block">试一下识别效果
        <textarea className="rule-control mt-1 w-full" rows={3} maxLength={500} placeholder="输入一段检定或属性文字"
          value={text} onChange={e => setText(e.target.value)} />
      </label>
      <div className="max-h-36 overflow-y-auto text-xs">
        {!hits.length && !attrs && <p className="theme-text-secondary">没有匹配到已启用的分类。</p>}
        {attrs && <p className="break-words">属性提取 · {[attrs.name, ...attrs.fields.map(f => f.name + ' ' + f.value),
          attrs.skills, attrs.abilities].filter(Boolean).join('、')}</p>}
        {hits.map(hit => <div key={hit.start} className="my-1.5 break-words">
          <span className="rounded px-1" style={{ backgroundColor: hit.color + '40' }}>{text.slice(hit.start, hit.end)}</span>
          <span className="ml-2 theme-text-secondary">{[hit.hint, hit.command].filter(Boolean).join(' · ')}</span>
        </div>)}
      </div>
      {current && !updatingActive && <p className="text-xs theme-text-secondary">启用后将停用「{current.name}」的识别规则。</p>}
      </>}
      {(notice || error) && <p role="alert" className="text-sm">{notice || error}</p>}
      <div className="flex flex-wrap justify-end gap-2 border-t border-theme pt-3">
        <button type="button" className="px-2" onClick={() => onClose()}>取消</button>
        {!exporting && checks && !updatingActive && <button type="button" className="rule-control" onClick={() => transfer(false)}>
          {update ? '仅更新' : '仅导入'}
        </button>}
        <button type="button" className="rounded-md bg-primary px-3 py-1.5 text-white disabled:opacity-50"
          disabled={!checks && !sheet} onClick={() => transfer(checks || updatingActive)}>
          {editing ? '保存模板' : exporting ? '导出 JSON' : updatingActive || (update && !checks) ? '确认更新' : !checks ? '导入模板' : update ? '更新并启用' : '导入并启用'}
        </button>
      </div>
    </dialog>
  );
}
