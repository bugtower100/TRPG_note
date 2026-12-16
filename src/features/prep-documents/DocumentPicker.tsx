import { useEffect, useRef, useState } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { CloudUpload, Download, Ellipsis, FolderOpen, LockKeyhole, Pencil, Search, Trash2, Upload, X } from 'lucide-react';
import type { AttachmentService, CampaignAttachment } from '../../services/campaignAttachmentService';
import { DocumentIcon, formatSize } from './documentInfo';

interface PickerProps {
  initial: 'list' | 'upload';
  api: AttachmentService;
  files: UseQueryResult<CampaignAttachment[]>;
  onOpen: (doc: CampaignAttachment) => void;
  onUpload: (files: File[]) => void;
  onDeleted: (id: string) => void;
  onClose: () => void;
}

const titles = { list: '打开文档', upload: '上传文档', rename: '重命名', delete: '删除这份文档？' };

export default function DocumentPicker({ initial, api, files, onOpen, onUpload, onDeleted, onClose }: PickerProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [view, setView] = useState<keyof typeof titles>(initial);
  const [query, setQuery] = useState('');
  const [menu, setMenu] = useState<{ doc: CampaignAttachment; top: number } | null>(null);
  const [target, setTarget] = useState<CampaignAttachment>();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [dragging, setDragging] = useState(false);
  const docs = files.data ?? [];
  const results = docs.filter(doc => doc.name.toLowerCase().includes(query.trim().toLowerCase()));

  useEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    return () => modal.close();
  }, []);

  function dismiss() {
    if (busy) return;
    setError('');
    if (menu) setMenu(null);
    else if (view !== initial) setView(initial);
    else onClose();
  }

  async function perform(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    setMenu(null);
    try {
      await action();
      setView('list');
    } catch (err) {
      setError(err instanceof TypeError ? '网络连接失败，请稍后重试。' : (err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const edit = (doc: CampaignAttachment, mode: 'rename' | 'delete') => {
    setMenu(null);
    setTarget(doc);
    setName(doc.name.slice(0, doc.name.lastIndexOf('.')));
    setError('');
    setView(mode);
  };

  return (
    <dialog ref={dialog} className="prep-picker" aria-labelledby="prep-picker-title"
      onCancel={event => { event.preventDefault(); dismiss(); }}
      onClick={event => {
        if (event.target === event.currentTarget) dismiss();
        else if (!(event.target as Element).closest('[data-doc-menu]')) setMenu(null);
      }}>
      <div className="space-y-4 p-5">
        <div className="flex items-center justify-between">
          <h2 id="prep-picker-title" className="text-lg font-semibold">{titles[view]}</h2>
          <button type="button" aria-label="关闭窗口" className="prep-icon" disabled={busy} onClick={dismiss}><X size={17} /></button>
        </div>
        {view === 'list' && <>
          <div className="flex gap-2">
            <label className="prep-input flex-1">
              <Search size={16} className="shrink-0 theme-text-secondary" />
              <input type="search" placeholder="搜索模组文档" aria-label="搜索模组文档" value={query} onChange={event => setQuery(event.target.value)} />
            </label>
            <button type="button" className="prep-action bg-primary text-white" disabled={busy}
              onClick={() => { setError(''); setView('upload'); }}><Upload size={15} />上传文档</button>
          </div>
          <div className="relative">
            <div className="h-[clamp(200px,32vh,300px)] overflow-y-auto" onScroll={() => setMenu(null)}>
              {files.isError ? (
                <div className="grid h-full place-content-center gap-3 text-center">
                  无法加载文档列表
                  <button type="button" className="text-primary" onClick={() => void files.refetch()}>重新加载</button>
                </div>
              ) : !results.length ? (
                <p className="grid h-full place-items-center theme-text-secondary">
                  {files.isPending ? '正在加载…' : docs.length ? '没有匹配的文档' : '当前模组还没有附件'}
                </p>
              ) : results.map(doc => (
                <div key={doc.id} className={`flex items-center rounded px-1 hover:bg-primary-light ${menu?.doc.id === doc.id ? 'bg-primary-light' : ''}`}>
                  <button type="button" className="flex min-w-0 flex-1 items-center gap-3 p-3 text-left" title={doc.name} disabled={busy} onClick={() => onOpen(doc)}>
                    <DocumentIcon type={doc.type} size={18} />
                    <span className="flex-1 truncate">{doc.name}</span>
                    <span className="shrink-0 text-xs theme-text-secondary">{formatSize(doc.size)}</span>
                  </button>
                  <button type="button" className="prep-icon" data-doc-menu aria-label={`管理 ${doc.name}`} aria-expanded={menu?.doc.id === doc.id} disabled={busy}
                    onClick={event => {
                      const button = event.currentTarget;
                      const bounds = button.offsetParent!.getBoundingClientRect();
                      const top = Math.min(bounds.height - 168, button.getBoundingClientRect().bottom - bounds.top);
                      setMenu(menu?.doc.id === doc.id ? null : { doc, top });
                    }}><Ellipsis size={17} /></button>
                </div>
              ))}
            </div>
            {menu && (
              <div data-doc-menu className="prep-file-menu" style={{ top: menu.top }}>
                <button type="button" onClick={() => onOpen(menu.doc)}><FolderOpen size={15} />打开文档</button>
                {menu.doc.type !== 'chm' && <button type="button" onClick={() => edit(menu.doc, 'rename')}><Pencil size={15} />重命名</button>}
                <button type="button" onClick={() => void perform(() => api.download(menu.doc))}><Download size={15} />下载原文件</button>
                <button type="button" className="border-t border-theme text-red-500" onClick={() => edit(menu.doc, 'delete')}><Trash2 size={15} />删除附件</button>
              </div>
            )}
          </div>
        </>}
        {view === 'upload' && (
          <div className={`flex flex-col items-center gap-3 rounded-lg border border-dashed px-4 py-10 text-center ${dragging ? 'border-primary bg-primary-light' : 'border-theme'}`}
            onDragOver={event => { event.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={event => { event.preventDefault(); setDragging(false); onUpload(Array.from(event.dataTransfer.files)); }}>
            <CloudUpload size={32} className="text-primary" />
            <p className="font-medium">将文件拖到此处</p>
            <p className="text-xs theme-text-secondary">支持 PDF 和 Word（DOCX），可多选，单个文件上限 512 MB</p>
            <p className="text-xs theme-text-secondary">进度保留 7 天，刷新后重新选择原文件即可续传。</p>
            <button type="button" className="prep-action mt-1 bg-primary text-white" onClick={() => input.current?.click()}><FolderOpen size={16} />选择文件</button>
            <input ref={input} type="file" multiple hidden accept=".pdf,.docx" onChange={event => onUpload(Array.from(event.target.files ?? []))} />
          </div>
        )}
        {target && (view === 'rename' || view === 'delete') && (
          <form className="space-y-4" onSubmit={event => {
            event.preventDefault();
            if (busy) return;
            void perform(async () => {
              if (view === 'rename') {
                await api.rename(target.id, name.trim() + target.name.slice(target.name.lastIndexOf('.')));
                setQuery('');
              } else {
                await api.remove(target.id);
                onDeleted(target.id);
              }
              await files.refetch();
            });
          }}>
            <div className="flex items-center gap-2">
              <DocumentIcon type={target.type} /><span className="flex-1 break-all">{target.name}</span>
              <span className="text-xs theme-text-secondary">{formatSize(target.size)}</span>
            </div>
            {view === 'rename' ? (
              <label className="prep-input">
                <input aria-label="文件名" autoFocus required value={name} onChange={event => setName(event.target.value)} />
                <span className="theme-text-secondary">{target.name.slice(target.name.lastIndexOf('.'))}</span>
              </label>
            ) : <p className="theme-text-secondary">原文件将从当前模组中永久删除。已写入笔记的内容会保留。</p>}
            <div className="flex justify-end gap-2">
              <button type="button" className="prep-action border border-theme" disabled={busy} onClick={dismiss}>取消</button>
              {view === 'rename'
                ? <button className="prep-action bg-primary text-white" disabled={busy || !name.trim()}>保存</button>
                : <button className="prep-action bg-red-600 text-white" disabled={busy}><Trash2 size={15} />删除附件</button>}
            </div>
          </form>
        )}
        {busy && <p role="status" className="text-xs theme-text-secondary">{view === 'list' ? '正在下载原文件…' : '正在处理…'}</p>}
        {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
      </div>
      {(view === 'list' || view === 'upload') && (
        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-theme px-5 py-3 text-xs theme-text-secondary">
          <span>{view === 'list' ? `共 ${docs.length} 个文档 · ${formatSize(docs.reduce((sum, doc) => sum + doc.size, 0))}` : '导出时可选择随包附带原文'}</span>
          <span className="flex items-center gap-1"><LockKeyhole size={12} />仅 GM 和副 GM 可见</span>
        </footer>
      )}
    </dialog>
  );
}
