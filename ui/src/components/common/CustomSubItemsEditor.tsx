import React, { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { v4 as uuidv4 } from 'uuid';
import RichTextEditor from './RichTextEditor';
import RichTextDisplay from './RichTextDisplay';
import ConfirmDialog from './ConfirmDialog';
import { CustomSubItem } from '../../types';
import { useCampaignSession } from '../../context/CampaignContext';
import AttributeOffer from '../../features/smart-paste/AttributeOffer';
import { selectedAttributes } from '../../features/rule-library/extractAttributes';

interface CustomSubItemsEditorProps {
  imageNamePrefix?: string;
  compact?: boolean;
  items: CustomSubItem[];
  onChange: (items: CustomSubItem[]) => void;
  title?: string;
  defaultFirstItemTitle?: string;
  ensureOneItem?: boolean;
  renderItemActions?: (item: CustomSubItem) => React.ReactNode;
  useNativeDeleteConfirm?: boolean;
  directEditOnContentClick?: boolean;
}

const CustomSubItemsEditor: React.FC<CustomSubItemsEditorProps> = ({
  imageNamePrefix,
  compact = false,
  items,
  onChange,
  title = '子项目',
  defaultFirstItemTitle = '详细情况',
  ensureOneItem = false,
  renderItemActions,
  useNativeDeleteConfirm = false,
  directEditOnContentClick = false,
}) => {
  const [search, setSearch] = useState('');
  const [removingItem, setRemovingItem] = useState<CustomSubItem | null>(null);
  const [editingIds, setEditingIds] = useState<string[]>([]);
  const { currentCampaignId } = useCampaignSession();
  const [selection, setSelection] = useState<{ id: string; input: ReturnType<typeof selectedAttributes> }>();

  useEffect(() => {
    if (ensureOneItem && items.length === 0) {
      onChange([
        {
          id: uuidv4(),
          title: defaultFirstItemTitle,
          content: '',
        },
      ]);
    }
  }, [ensureOneItem, items.length, onChange, defaultFirstItemTitle]);

  useEffect(() => {
    if (!removingItem) return;
    const stillExists = items.some((item) => item.id === removingItem.id);
    if (!stillExists) setRemovingItem(null);
  }, [items, removingItem]);

  useEffect(() => {
    setEditingIds((prev) => prev.filter((id) => items.some((item) => item.id === id)));
  }, [items]);

  const toggleCollapse = (id: string) => {
    const next = items.map((item) =>
      item.id === id ? { ...item, collapsed: !item.collapsed } : item
    );
    setEditingIds((prev) => prev.filter((editingId) => editingId !== id));
    onChange(next);
  };

  const addItem = () => {
    const newItem = {
      id: uuidv4(),
      title: '新子项目',
      content: ''
    } as CustomSubItem;
    setEditingIds((prev) => [...prev, newItem.id]);
    onChange([
      ...items,
      newItem,
    ]);
  };

  const updateItem = (id: string, patch: Partial<CustomSubItem>) => {
    onChange(items.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  };

  const moveItem = (id: string, direction: -1 | 1) => {
    const currentIndex = items.findIndex((item) => item.id === id);
    const targetIndex = currentIndex + direction;
    if (currentIndex < 0 || targetIndex < 0 || targetIndex >= items.length) return;
    const next = [...items];
    [next[currentIndex], next[targetIndex]] = [next[targetIndex], next[currentIndex]];
    onChange(next);
  };

  const removeItem = (id: string) => {
    const target = items.find((item) => item.id === id);
    if (!target) return;
    if (useNativeDeleteConfirm) {
      if (window.confirm(`确定要删除子项目「${target.title || '未命名子项目'}」吗？`)) {
        onChange(items.filter((item) => item.id !== target.id));
      }
      return;
    }
    setRemovingItem(target);
  };

  const startEditing = (id: string) => {
    setEditingIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
  };

  const stopEditing = (id: string) => {
    setEditingIds((prev) => prev.filter((editingId) => editingId !== id));
  };

  const handleContentDoubleClick = (event: React.MouseEvent<HTMLDivElement>, id: string) => {
    if (!directEditOnContentClick) return;
    const target = event.target as HTMLElement;
    const interactiveTarget = target.closest('a, button, input, select, textarea, [role="button"], .entity-link, .section-link');
    if (interactiveTarget && interactiveTarget !== event.currentTarget) return;
    event.stopPropagation();
    setEditingIds([id]);
  };

  const handleContentKeyDown = (event: React.KeyboardEvent<HTMLDivElement>, id: string) => {
    if (!directEditOnContentClick || (event.key !== 'Enter' && event.key !== ' ')) return;
    event.preventDefault();
    startEditing(id);
  };

  useEffect(() => {
    if (!directEditOnContentClick || editingIds.length === 0) return;

    const finishEditingOutside = (event: MouseEvent) => {
      const target = event.target as HTMLElement;
      const activeEditor = target.closest<HTMLElement>('[data-direct-content-editor-id]');
      if (activeEditor && editingIds.includes(activeEditor.dataset.directContentEditorId || '')) return;
      setEditingIds([]);
    };

    document.addEventListener('dblclick', finishEditingOutside);
    return () => document.removeEventListener('dblclick', finishEditingOutside);
  }, [directEditOnContentClick, editingIds]);

  const filteredItems = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    if (!keyword) return items;
    return items.filter(
      (item) =>
        item.title.toLowerCase().includes(keyword) ||
        (item.content || '').toLowerCase().includes(keyword)
    );
  }, [items, search]);
  const orderingEnabled = search.trim().length === 0;

  return (
    <div className={compact ? 'entity-subitems-flat' : 'space-y-4'}>
      <div className="subitems-toolbar flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-medium">{title}</h3>
          <span className="text-xs theme-text-secondary">共 {items.length} 项</span>
        </div>
        <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
          {(!compact || items.length > 3 || search) && <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索子项目..."
            className="px-2 py-1.5 text-sm border border-theme rounded bg-transparent min-w-[140px] flex-1 md:flex-none"
          />}
          <button
            type="button"
            onClick={addItem}
            className="px-3 py-1.5 border border-theme rounded hover:bg-primary-light text-xs"
          >
            + 添加子项目
          </button>
        </div>
      </div>
      {items.length === 0 && (
        <div className="text-sm theme-text-secondary p-3 border border-dashed border-theme rounded">
          暂无子项目，点击上方按钮添加。
        </div>
      )}
      {items.length > 0 && filteredItems.length === 0 && (
        <div className="text-sm theme-text-secondary p-3 border border-dashed border-theme rounded">
          未找到匹配的子项目。
        </div>
      )}
      {!orderingEnabled && filteredItems.length > 0 ? (
        <div className="text-xs theme-text-secondary">清除搜索条件后可调整子项目顺序。</div>
      ) : null}
      {filteredItems.map((item) => {
        const collapsed = Boolean(item.collapsed);
        const isEditing = editingIds.includes(item.id);
        const itemIndex = items.findIndex((candidate) => candidate.id === item.id);
        return (
          <div
            key={item.id}
            data-subitem-id={item.id}
            data-subitem-title={item.title.toLowerCase()}
            className="border border-theme rounded-lg p-3 bg-theme-card"
          >
            <div className="subitem-heading flex flex-wrap items-center gap-2 mb-2">
              <button
                type="button"
                onClick={() => toggleCollapse(item.id)}
                data-role="subitem-toggle"
                aria-expanded={!collapsed}
                className="text-xs theme-text-secondary hover:text-primary px-2 py-1 border border-theme rounded"
              >
                {collapsed ? '展开' : '收起'}
              </button>
              <div className="flex items-center" aria-label="调整子项目顺序">
                <button
                  type="button"
                  onClick={() => moveItem(item.id, -1)}
                  disabled={!orderingEnabled || itemIndex <= 0}
                  aria-label={`上移子项目 ${item.title || '未命名子项目'}`}
                  title="上移子项目"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-l border border-theme theme-text-secondary hover:text-primary disabled:cursor-not-allowed disabled:opacity-30"
                >
                  <ArrowUp size={14} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => moveItem(item.id, 1)}
                  disabled={!orderingEnabled || itemIndex >= items.length - 1}
                  aria-label={`下移子项目 ${item.title || '未命名子项目'}`}
                  title="下移子项目"
                  className="-ml-px inline-flex h-7 w-7 items-center justify-center rounded-r border border-theme theme-text-secondary hover:text-primary disabled:cursor-not-allowed disabled:opacity-30"
                >
                  <ArrowDown size={14} aria-hidden="true" />
                </button>
              </div>
              {isEditing ? (
                <input
                  type="text"
                  value={item.title}
                  data-direct-content-editor-id={item.id}
                  onChange={(e) => updateItem(item.id, { title: e.target.value })}
                  className="flex-1 min-w-0 p-2 border border-theme rounded focus:outline-none focus:border-primary bg-transparent"
                  placeholder="子项目标题"
                />
              ) : (
                <div className="flex-1 min-w-0 px-1 py-1 text-sm font-medium break-words">
                  {item.title || '未命名子项目'}
                </div>
              )}
              {!collapsed && (
                <button
                  type="button"
                  onClick={() => (isEditing ? stopEditing(item.id) : startEditing(item.id))}
                  className={`text-xs px-2 py-1 rounded border ${
                    isEditing
                      ? 'border-primary/40 text-primary hover:bg-primary/10'
                      : 'border-theme theme-text-secondary hover:text-primary'
                  }`}
                >
                  {isEditing ? '结束编辑' : '开始编辑'}
                </button>
              )}
              {renderItemActions?.(item)}
              <button
                type="button"
                onClick={() => removeItem(item.id)}
                className="text-xs text-red-500 hover:text-red-700 px-2 py-1 border border-red-200 rounded hover:bg-red-50 ml-3 sm:ml-5"
              >
                删除
              </button>
            </div>
            {!collapsed && (
              isEditing ? (
                <div data-direct-content-editor-id={item.id} className={compact ? 'subitem-editor' : undefined}>
                  <RichTextEditor
                    imageNamePrefix={imageNamePrefix || item.title}
                    excerptLabel={[imageNamePrefix, item.title].filter(Boolean).join(' / ')}
                    value={item.content}
                    onChange={(val) => updateItem(item.id, { content: val })}
                    placeholder="子项目内容..."
                    minHeight="180px"
                  />
                </div>
              ) : (
                <div
                  className={`${compact ? 'subitem-reading' : 'border border-theme rounded-md bg-theme-card/60 px-3 py-3 min-h-[96px]'} ${
                    directEditOnContentClick ? 'cursor-text focus:outline-none focus:ring-2 focus:ring-primary' : ''
                  }`}
                  role={directEditOnContentClick ? 'button' : undefined}
                  tabIndex={directEditOnContentClick ? 0 : undefined}
                  aria-label={directEditOnContentClick ? `编辑${item.title || '未命名子项目'}的内容` : undefined}
                  onDoubleClick={(event) => handleContentDoubleClick(event, item.id)}
                  onMouseUp={event => {
                    const input = selectedAttributes(event.currentTarget);
                    setSelection(input ? { id: item.id, input } : undefined);
                  }}
                  onKeyDown={(event) => handleContentKeyDown(event, item.id)}
                >
                  {item.content?.trim() ? (
                    <RichTextDisplay content={item.content} />
                  ) : (
                    <div className="text-sm theme-text-secondary">
                      {directEditOnContentClick ? '暂无内容，双击此处即可补充。' : '暂无内容，点击“开始编辑”补充。'}
                    </div>
                  )}
                </div>
              )
            )}
            {!collapsed && !isEditing && selection?.id === item.id && selection.input && (
              <AttributeOffer key={selection.input.text} campaignId={currentCampaignId} {...selection.input}
                dismiss={() => setSelection(undefined)} />
            )}
          </div>
        );
      })}
      {!useNativeDeleteConfirm && (
        <ConfirmDialog
          open={Boolean(removingItem)}
          title="确认删除子项目"
          description={`确定要删除子项目「${removingItem?.title || '未命名子项目'}」吗？`}
          confirmText="删除"
          cancelText="取消"
          onCancel={() => setRemovingItem(null)}
          onConfirm={() => {
            if (!removingItem) return;
            onChange(items.filter((item) => item.id !== removingItem.id));
            setRemovingItem(null);
          }}
        />
      )}
    </div>
  );
};

export default CustomSubItemsEditor;
