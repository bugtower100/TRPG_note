import { useState } from 'react';
import { BookOpen, Download, Plus, Trash2, Upload } from 'lucide-react';
import { useGuide } from '../../components/common/InteractiveGuide';
import { defaultDisabled, isBuiltin, removePack, saveLibrary, setActive, useRuleLibrary } from './library';
import { categoriesFor, readRuleFile, type RulePack } from './rulePack';
import { starshipExample } from './customExample';
import RuleImportDialog, { type RuleDialogMode } from './RuleImportDialog';
import './settings.css';

export default function RuleLibrarySettings({ campaignId }: { campaignId: string | null }) {
  const { openManual } = useGuide();
  const { settings, packs, active, error } = useRuleLibrary();
  const [dialog, setDialog] = useState<{ pack: RulePack; mode: RuleDialogMode }>();
  const [message, setMessage] = useState('');
  const system = campaignId && settings.campaigns[campaignId];
  const updateSystem = (value: string) => {
    if (!campaignId) return;
    const campaigns = { ...settings.campaigns };
    if (value) campaigns[campaignId] = value;
    else delete campaigns[campaignId];
    saveLibrary({ campaigns });
  };

  async function load(file?: File) {
    if (!file) return;
    setMessage('');
    try {
      setDialog({ pack: await readRuleFile(file), mode: 'import' });
    } catch (err) {
      setMessage(err instanceof Error ? err.message : '无法读取规则包。');
    }
  }

  return (
    <section className="settings-section settings-form-row rule-settings">
      <h3 className="font-semibold">规则库</h3>
      <div className="min-w-0 space-y-4 text-sm">
        <label className="rule-option">
          <span>启用检定识别<small>在单栏和双栏笔记中自动匹配，规则保存在本机。</small></span>
          <input type="checkbox" checked={settings.enabled} onChange={e => saveLibrary({ enabled: e.target.checked })} />
        </label>
        <label className="rule-option">
          <span>检定高亮<small>关闭颜色后仍可悬停查看说明。骰式悬停显示结果，点击重掷。</small></span>
          <input type="checkbox" disabled={!settings.enabled} checked={settings.highlight}
            onChange={e => saveLibrary({ highlight: e.target.checked })} />
        </label>
        {campaignId && <label className="rule-option">
          <span>当前模组</span>
          <select className="rule-control max-w-[68%]" value={system || ''} onChange={e => updateSystem(e.target.value)}>
            <option value="">自动匹配已启用规则</option>
            {active.map(pack => <option key={pack.id} value={pack.system}>{pack.name}</option>)}
            {system && !active.some(pack => pack.system === system) &&
              <option disabled value={system}>{packs.find(pack => pack.system === system)?.name}（已停用）</option>}
          </select>
        </label>}
        <details className="border-t border-theme pt-3">
          <summary className="cursor-pointer font-medium">本机规则包
            <span className="ml-3 text-xs font-normal theme-text-secondary">已启用 {active.length} / {packs.length}</span>
            <button type="button" className="ml-3 inline-flex items-center gap-1 py-1 align-middle text-sm text-primary hover:underline"
              aria-haspopup="dialog" onClick={() => openManual('rules')}>
              <BookOpen size={15} />规则与角色卡模板制作教程
            </button>
          </summary>
          <div className="my-3 flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs theme-text-secondary">同一系统同时启用一份识别规则。建卡时可选用任意已安装模板。</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="rule-control" aria-haspopup="dialog" onClick={() => {
                setMessage('');
                setDialog({ pack: starshipExample, mode: 'create' });
              }}><Plus size={15} />新建规则模板</button>
              <label className="rule-control cursor-pointer"><Upload size={15} />导入规则包
                <input type="file" className="sr-only" accept=".json,application/json" onChange={e => {
                  void load(e.target.files?.[0]);
                  e.target.value = '';
                }} />
              </label>
            </div>
          </div>
          {packs.map(pack => {
            const builtin = isBuiltin(pack.id);
            const disabled = settings.disabled[pack.id] ?? defaultDisabled(pack);
            const checked = active.includes(pack);
            const other = active.find(item => item.system === pack.system && item.id !== pack.id);
            return (
              <div className="rule-row" key={pack.id}>
                <details className="min-w-0">
                  <summary className="cursor-pointer break-words">{pack.name}
                    <span className="ml-2 text-xs theme-text-secondary">{builtin ? '内置' : '自定义'} · {pack.revision}{pack.template && ' · 角色卡模板'}</span>
                  </summary>
                  <div className="rule-categories">
                    {(pack.author || pack.description) && <p className="w-full break-words theme-text-secondary">
                      {[pack.author, pack.description].filter(Boolean).join(' · ')}
                    </p>}
                    {pack.template && <p className="w-full theme-text-secondary">
                      建卡模板 · {pack.system} · {Object.keys(pack.template.bindings).length} 项属性映射
                      {pack.template.groups.map(group => ' · ' + group.title)}
                      <button type="button" className="ml-3 text-primary hover:underline"
                        onClick={() => setDialog({ pack, mode: 'template' })}>编辑模板</button>
                    </p>}
                    {categoriesFor(pack).map(category => (
                      <label key={category.id} className="flex cursor-pointer items-center gap-1.5">
                        <input type="checkbox" checked={!disabled.includes(category.id)} onChange={e => {
                          const next = e.target.checked ? disabled.filter(id => id !== category.id) : [...disabled, category.id];
                          saveLibrary({ disabled: { ...settings.disabled, [pack.id]: next } });
                        }} />
                        {category.name}
                      </label>
                    ))}
                  </div>
                </details>
                <div className="flex items-center gap-3">
                  {!builtin && <button type="button" className="theme-text-secondary" aria-label={`删除 ${pack.name}`}
                    title="删除自定义规则" onClick={() => {
                      if (window.confirm(`删除本机规则包「${pack.name}」？笔记原文不会改变。`)) {
                        setMessage('');
                        removePack(pack);
                      }
                    }}><Trash2 size={15} /></button>}
                  <button type="button" className="flex items-center gap-1 text-primary-dark" aria-label={`导出 ${pack.name}`}
                    onClick={() => setDialog({ pack, mode: 'export' })}><Download size={15} />导出</button>
                  {pack.recognition && <input type="checkbox" checked={checked} aria-label={`启用 ${pack.name}`}
                    title={other ? `启用后将停用「${other.name}」` : '启用规则包'}
                    onChange={e => {
                      setMessage('');
                      if (setActive(pack, e.target.checked) && other) setMessage(`已切换到「${pack.name}」，「${other.name}」已停用。`);
                    }} />}
                </div>
              </div>
            );
          })}
        </details>
        {(error || message) && <p role="status" className="break-words text-xs theme-text-secondary">{error || message}</p>}
        {dialog && <RuleImportDialog {...dialog} onClose={name => {
          setDialog(undefined);
          if (name) setMessage(`已保存「${name}」。`);
        }} />}
      </div>
    </section>
  );
}
