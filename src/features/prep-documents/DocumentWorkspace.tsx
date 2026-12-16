import { lazy, Suspense, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download, Files, FolderOpen, Plus, Upload, X } from 'lucide-react';
import { queryKeys } from '../../query/queryKeys';
import { useCampaignData } from '../../context/CampaignContext';
import { relinkDocument, type DocumentSource } from './documentSources';
import { campaignAttachmentService, type AttachmentService, type CampaignAttachment } from '../../services/campaignAttachmentService';
import type { UserProfile } from '../../types';
import DocumentPicker from './DocumentPicker';
import { DocumentIcon, formatSize } from './documentInfo';
import { ExcerptContext } from './excerptContext';
import { createReadingMemory, type ReadingMemory } from './readingMemory';

const PdfReader = lazy(() => import('./PdfReader'));
const DocxReader = lazy(() => import('./DocxReader'));

interface WorkspaceProps {
  campaignId: string;
  user: UserProfile;
  hidden: boolean;
  onUpload: (files: File[]) => void;
  children: ReactNode;
}

export default function DocumentWorkspace({ campaignId, user, children, onUpload, hidden }: WorkspaceProps) {
  const api = useMemo(() => campaignAttachmentService(campaignId, user), [campaignId, user]);
  const files = useQuery({
    queryKey: queryKeys.campaigns.attachments(campaignId, user.id),
    queryFn: ({ signal }) => api.list(signal),
    gcTime: 0,
    retry: false,
  });
  const [picker, setPicker] = useState<'list' | 'upload' | null>(null);
  const { source, setSource } = useContext(ExcerptContext);
  const [memory] = useState(() => createReadingMemory(user.id, campaignId));
  const [tabs, setTabs] = useState(memory.tabs);
  const [selected, setSelected] = useState(memory.selected);
  const openDocs = tabs.flatMap(id => files.data?.find(doc => doc.id === id) ?? []);
  const activeTab = useRef<HTMLDivElement>(null);
  const cited = files.data?.find(doc => doc.id === source?.id && doc.type === source.format);
  const active = cited ?? openDocs.find(doc => doc.id === selected) ?? openDocs.at(-1);

  useEffect(() => {
    window.addEventListener('pagehide', memory.flush);
    return () => {
      window.removeEventListener('pagehide', memory.flush);
      memory.flush();
    };
  }, [memory]);

  useEffect(() => {
    if (!files.data) return;
    const ids = tabs.filter(id => files.data.some(doc => doc.id === id));
    if (ids.length !== tabs.length) setTabs(ids);
    memory.setTabs(ids, active?.id ?? '');
  }, [memory, tabs, active?.id, files.data]);

  useEffect(() => {
    if (!source || !cited) return;
    setTabs(ids => ids.includes(source.id) ? ids : [...ids, source.id]);
    setSelected(source.id);
    setPicker(null);
  }, [source, cited]);

  useEffect(() => {
    activeTab.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [active?.id, tabs, hidden]);

  function open(doc: CampaignAttachment) {
    setSource(null);
    setTabs(ids => ids.includes(doc.id) ? ids : [...ids, doc.id]);
    setSelected(doc.id);
    setPicker(null);
  }

  function showFiles() {
    setPicker('list');
    void files.refetch();
  }

  function close(id: string) {
    if (source?.id === id) setSource(null);
    setTabs(ids => ids.filter(tab => tab !== id));
    if (selected === id) setSelected('');
  }

  return (
    <>
      <div className="prep-document__header">
        {active ? (
          <div className="flex min-w-0 overflow-x-auto self-stretch">
            {openDocs.map(doc => (
              <div className="prep-file-tab" key={doc.id} ref={doc === active ? activeTab : undefined}>
                <button type="button" title={doc.name} aria-pressed={doc === active} onClick={() => open(doc)}
                  className="flex min-w-0 items-center gap-2 self-stretch pl-3">
                  <DocumentIcon type={doc.type} /><span className="truncate">{doc.name}</span>
                </button>
                <button type="button" className="prep-icon" aria-label={`关闭 ${doc.name}`} onClick={() => close(doc.id)}><X size={14} /></button>
              </div>
            ))}
          </div>
        ) : <span className="flex items-center gap-2 pl-4"><Files size={17} /> 模组原文</span>}
        <button type="button" className="prep-icon" title="打开文档" aria-label="添加文档标签" onClick={showFiles}><Plus size={17} /></button>
        {children}
      </div>
      {(source || tabs.length > 0) && !cited && !files.isFetching && (
        files.isError ? <button type="button" className="p-2 text-sm" onClick={() => void files.refetch()}>暂时无法获取附件，点击重试</button> :
          source && <MissingDocument key={source.id} source={source} docs={files.data.filter(doc => doc.type === source.format)} onUpload={() => setPicker('upload')} />
      )}
      {!active && tabs.length > 0 && files.isLoading && <div className="prep-document__content" role="status">正在恢复文档…</div>}
      {!active && !(tabs.length > 0 && files.isLoading) && (
        <div className="prep-document__content">
          <Files size={36} strokeWidth={1.5} className="text-primary" />
          <h2 className="text-lg font-semibold">手边的模组文档</h2>
          <p className="theme-text-secondary text-sm">从当前模组打开附件，或上传 PDF、Word（DOCX）文件。</p>
          <div className="flex flex-wrap justify-center gap-2 pt-1">
            <button className="prep-action bg-primary text-white" onClick={showFiles}><FolderOpen size={16} />打开文档</button>
            <button className="prep-action border border-theme" onClick={() => setPicker('upload')}><Upload size={16} />上传文档</button>
          </div>
        </div>
      )}
      {openDocs.map(doc => (
        <div key={doc.id} hidden={doc !== active} className="prep-file-view">
          <DocumentView doc={doc} api={api} active={doc === active && !hidden} memory={memory} />
        </div>
      ))}
      {picker && <DocumentPicker initial={picker} api={api} files={files}
        onOpen={open} onDeleted={close} onClose={() => setPicker(null)}
        onUpload={batch => { if (batch.length) { setPicker(null); onUpload(batch); } }} />}
    </>
  );
}

function MissingDocument({ source, docs, onUpload }: { source: DocumentSource; docs: CampaignAttachment[]; onUpload: () => void }) {
  const { setSource } = useContext(ExcerptContext);
  const { setCampaignData } = useCampaignData();
  const [id, setId] = useState('');
  const chosen = docs.find(doc => doc.id === id);
  return (
    <div role="status" className="space-y-2 border-b border-theme px-3 py-2 text-sm">
      <div className="flex items-center justify-between gap-2">
        <span className="truncate" title={source.filename}>未找到 {source.filename || source.format.toUpperCase() + ' 原文'}</span>
        <button className="prep-icon" aria-label="关闭提示" onClick={() => setSource(null)}><X size={15} /></button>
      </div>
      <p className="text-xs theme-text-secondary">摘录已保留。请选择相同版本的文件，重新关联本模组中引用它的全部笔记。</p>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="prep-action border border-theme" onClick={onUpload}>上传原文</button>
        {!!docs.length && <>
          <select aria-label="选择对应原文" value={id} className="min-w-0 flex-1 rounded border border-theme bg-theme-card p-1.5" onChange={e => setId(e.target.value)}>
            <option value="">选择已有原文</option>
            {docs.map(doc => <option key={doc.id} value={doc.id}>{doc.name} · {formatSize(doc.size)}</option>)}
          </select>
          <button type="button" disabled={!chosen} className="prep-action bg-primary text-white disabled:opacity-50" onClick={() => {
            setCampaignData(data => relinkDocument(data, source, id));
            setSource({ ...source, id });
          }}>重新关联</button>
        </>}
      </div>
    </div>
  );
}

function DocumentView({ doc, api, active, memory }: { doc: CampaignAttachment; api: AttachmentService; active: boolean; memory: ReadingMemory }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // Restoring a tab list should only fetch the file currently in view.
  const [visited, setVisited] = useState(active);
  useEffect(() => { if (active) setVisited(true); }, [active]);
  if (!visited && !active) return null;

  const Reader = doc.type === 'docx' ? DocxReader : doc.type === 'pdf' ? PdfReader : null;
  if (Reader && !error) return (
    <Suspense fallback={<div className="prep-document__content">正在加载阅读器…</div>}>
      <Reader api={api} id={doc.id} name={doc.name} active={active} memory={memory} onError={setError} />
    </Suspense>
  );
  return (
    <div className="prep-document__content">
      <DocumentIcon type={doc.type} size={34} />
      <h2 className="break-all text-lg font-semibold">{doc.name}</h2>
      <p className="theme-text-secondary text-sm">{doc.type.toUpperCase()} · {formatSize(doc.size)}</p>
      <p className="theme-text-secondary text-sm">{error || '请下载原文件，使用本地阅读器打开。'}</p>
      <button type="button" className="prep-action bg-primary text-white" disabled={busy} onClick={async () => {
        setBusy(true);
        try { await api.download(doc); } catch { setError('下载失败，请检查网络或刷新附件列表。'); }
        finally { setBusy(false); }
      }}><Download size={16} />{busy ? '正在下载…' : '下载原文件'}</button>
    </div>
  );
}
