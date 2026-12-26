import React, { useMemo } from 'react';
import { HelpCircle } from 'lucide-react';
import { useGuide } from '../../../components/common/InteractiveGuide';
import type { CharacterSheetSummary } from '../../../generated/api';
import { getCampaignRoleLabel } from '../../../utils/campaignRoles';
import { formatCharacterSheetSystem, isBuiltinSystem } from '../utils';
import CardTransfer from './CardTransfer';
import type { CardData } from '../cardFile';
import type { SheetPack } from '../templates';

interface CharacterSheetListPanelProps {
  memberRole: string;
  createName: string;
  templates: SheetPack[];
  templateId: string;
  canCreateSheet: boolean;
  busy: boolean;
  searchText: string;
  systemFilter: string;
  sheets: CharacterSheetSummary[];
  compareSheetIds: string[];
  activeSheetId?: string;
  isLoading: boolean;
  onCreateNameChange: (value: string) => void;
  onTemplateChange: (value: string) => void;
  onImportCard: (card: CardData) => Promise<void>;
  onSearchTextChange: (value: string) => void;
  onSystemFilterChange: (value: string) => void;
  onCreate: () => void;
  onOpenImport: () => void;
  onToggleCompare: (sheetId: string) => void;
  onClearCompare: () => void;
  onSelectSheet: (sheetId: string) => void;
}

const CharacterSheetListPanel: React.FC<CharacterSheetListPanelProps> = ({
  memberRole,
  createName,
  templates,
  templateId,
  canCreateSheet,
  busy,
  searchText,
  systemFilter,
  sheets,
  compareSheetIds,
  activeSheetId,
  isLoading,
  onCreateNameChange,
  onTemplateChange,
  onImportCard,
  onSearchTextChange,
  onSystemFilterChange,
  onCreate,
  onOpenImport,
  onToggleCompare,
  onClearCompare,
  onSelectSheet,
}) => {
  const { openManual } = useGuide();
  const selected = templates.find(pack => pack.id === templateId);
  const supportsTextImport = selected && isBuiltinSystem(selected.system);
  const systems = useMemo(() => {
    const labels = new Map<string, string>();
    for (const { system, name } of templates) {
      // The summary has no template ID, so only name an unambiguous local template.
      labels.set(system, isBuiltinSystem(system) || labels.has(system)
        ? formatCharacterSheetSystem(system) : `${name} · ${system}`);
    }
    for (const { system } of sheets) {
      if (!labels.has(system)) labels.set(system, formatCharacterSheetSystem(system));
    }
    return labels;
  }, [sheets, templates]);
  const filteredSheets = useMemo(() => {
    const search = searchText.trim().toLowerCase();
    return sheets.filter(sheet => (!systemFilter || sheet.system === systemFilter)
      && (!search || `${sheet.name} ${sheet.summary}`.toLowerCase().includes(search)));
  }, [sheets, searchText, systemFilter]);
  return (
    <aside className="workspace-list-pane space-y-4">
      <div>
        <div className="flex items-center gap-2">
          <h2 className="text-xl font-semibold">角色卡管理器</h2>
          <button type="button" aria-label="角色卡模板制作帮助" title="角色卡模板制作帮助" aria-haspopup="dialog"
            className="inline-flex h-9 w-9 items-center justify-center rounded-full text-primary hover:bg-primary-light"
            onClick={() => openManual('cards')}>
            <HelpCircle size={19} />
          </button>
        </div>
        <div className="text-sm theme-text-secondary mt-1">
          当前身份：{getCampaignRoleLabel(memberRole)}
        </div>
      </div>

      <div className="page-section space-y-3">
        <div className="flex items-center justify-between gap-2 text-sm font-medium">
          新建角色卡
          {canCreateSheet && <CardTransfer busy={busy} onImport={onImportCard} />}
        </div>
        <input
          value={createName}
          onChange={(event) => onCreateNameChange(event.target.value)}
          placeholder="输入角色卡名称"
          className="w-full px-3 py-2 border border-theme rounded bg-transparent text-sm"
        />
        <select
          value={templateId}
          aria-label="角色卡模板"
          onChange={(event) => onTemplateChange(event.target.value)}
          className="w-full px-3 py-2 border border-theme rounded bg-transparent text-sm"
        >
          {templates.map(pack => <option key={pack.id} value={pack.id}>
            {pack.name}{pack.id !== pack.system && ' · ' + formatCharacterSheetSystem(pack.system)}
          </option>)}
        </select>
        <div className={supportsTextImport ? 'grid grid-cols-2 gap-2' : ''}>
          <button
            type="button"
            onClick={onCreate}
            disabled={!canCreateSheet || busy}
            className="w-full px-3 py-2 rounded bg-primary text-white hover:bg-primary-dark disabled:opacity-60 text-sm"
          >
            创建
          </button>
          {supportsTextImport && <button
            type="button"
            onClick={onOpenImport}
            disabled={!canCreateSheet || busy}
            className="w-full px-3 py-2 rounded border border-theme hover:bg-primary-light disabled:opacity-60 text-sm"
          >
            文本导入
          </button>}
        </div>
        {canCreateSheet && !supportsTextImport && (
          <p className="text-xs theme-text-secondary">
            从文本建卡时，先启用此系统的属性提取规则，再在笔记中点“提取属性”，选择“快速建卡”。
          </p>
        )}
        {!canCreateSheet && (
          <div className="text-xs theme-text-secondary">当前仅 GM / 副GM 可创建角色卡。</div>
        )}
      </div>

      <div className="space-y-2 border border-theme rounded-xl p-3 bg-theme-card/60">
        <div className="text-sm font-medium">筛选</div>
        <input
          value={searchText}
          onChange={(event) => onSearchTextChange(event.target.value)}
          placeholder="搜索名称或摘要"
          className="w-full px-3 py-2 border border-theme rounded bg-transparent text-sm"
        />
        <select
          value={systemFilter}
          aria-label="按系统筛选角色卡"
          onChange={(event) => onSystemFilterChange(event.target.value)}
          className="w-full px-3 py-2 border border-theme rounded bg-transparent text-sm"
        >
          <option value="">全部系统</option>
          {systemFilter && !systems.has(systemFilter) && <option value={systemFilter}>{systemFilter}</option>}
          {Array.from(systems, ([system, label]) => <option key={system} value={system}>{label}</option>)}
        </select>
      </div>

      <div className="space-y-2">
        {compareSheetIds.length > 0 && (
          <div className="flex items-center justify-between rounded-xl border border-theme px-3 py-2 text-xs theme-text-secondary bg-theme-card/60">
            <span>已加入对比 {compareSheetIds.length} 张</span>
            <button type="button" onClick={onClearCompare} className="hover:text-primary">
              清空
            </button>
          </div>
        )}
        {filteredSheets.map((sheet) => {
          const active = sheet.id === activeSheetId;
          const checked = compareSheetIds.includes(sheet.id);
          return (
            <div
              key={sheet.id}
              className={`rounded-xl border px-3 py-3 transition-colors ${
                active ? 'border-primary bg-primary/10 shadow-sm' : 'border-theme hover:bg-primary-light'
              }`}
            >
              <div className="flex items-start gap-2">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => onToggleCompare(sheet.id)}
                  className="mt-1"
                  aria-label={`加入对比 ${sheet.name}`}
                />
                <button type="button" onClick={() => onSelectSheet(sheet.id)} className="flex-1 text-left min-w-0">
                  <div className="flex items-start justify-between gap-3">
                    <div className="font-medium break-words">{sheet.name}</div>
                    <span title={systems.get(sheet.system)} className="max-w-[55%] truncate shrink-0 px-2 py-1 rounded-full text-[11px] border border-theme theme-text-secondary">
                      {formatCharacterSheetSystem(sheet.system)}
                    </span>
                  </div>
                  <div className="text-xs theme-text-secondary mt-2">
                    最近更新：{sheet.updatedBy || '未知'}
                  </div>
                  {sheet.summary && (
                    <div className="text-xs theme-text-secondary mt-2 line-clamp-2">{sheet.summary}</div>
                  )}
                </button>
              </div>
            </div>
          );
        })}

        {!isLoading && filteredSheets.length === 0 && (
          <div className="text-sm theme-text-secondary border border-dashed border-theme rounded-lg px-3 py-4 text-center">
            {searchText || systemFilter ? '当前筛选条件下没有角色卡。' : '当前还没有角色卡。'}
          </div>
        )}
      </div>
    </aside>
  );
};

export default CharacterSheetListPanel;
