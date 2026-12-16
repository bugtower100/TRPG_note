import { useQuery } from '@tanstack/react-query';
import { useCampaignSession } from '../../context/CampaignContext';
import { queryKeys } from '../../query/queryKeys';
import { backupService } from '../../services/backupService';
import { campaignAttachmentService } from '../../services/campaignAttachmentService';
import { DocumentIcon, formatSize } from './documentInfo';

interface Props {
  campaignId?: string;
  cited?: Set<string>;
  selected: string[];
  onChange: (ids: string[]) => void;
}

export default function DocumentExportOptions({ campaignId, cited, selected, onChange }: Props) {
  const { user, campaignList } = useCampaignSession();
  const files = useQuery({
    queryKey: campaignId ? queryKeys.campaigns.attachments(campaignId, user?.id) : ['backup-documents', user?.id],
    queryFn: ({ signal }) => campaignId ? campaignAttachmentService(campaignId, user).list(signal) : backupService.listDocuments(user, signal),
    enabled: !!user && (!cited || cited.size > 0),
    gcTime: 0,
    retry: false,
  });
  if (!user || cited?.size === 0) return null;
  if (files.isPending) return <p className="text-sm theme-text-secondary">正在读取原文清单…</p>;
  if (files.isError) return <p className="text-sm theme-text-secondary">无法读取原文，可继续导出笔记。<button type="button" className="text-primary" onClick={() => void files.refetch()}>重试</button></p>;
  const docs = files.data.filter(doc => doc.type !== 'chm' && (!cited || cited.has(doc.id)));
  const included = docs.filter(doc => selected.includes(doc.id));
  const missing = cited ? cited.size - docs.length : 0;
  if (!docs.length && !missing) return null;

  return (
    <div className="space-y-2 border-t border-theme pt-3 text-sm">
      {docs.length > 0 && <>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="flex cursor-pointer items-center gap-2 font-medium">
            <input type="checkbox" checked={included.length === docs.length}
              ref={el => { if (el) el.indeterminate = !!included.length && included.length < docs.length; }}
              onChange={e => onChange(e.target.checked ? docs.map(doc => doc.id) : [])} />
            {cited ? '附带引用的原文' : '附带原文'}
          </label>
          <span className="text-xs theme-text-secondary">{included.length}/{docs.length} 份 · {formatSize(included.reduce((sum, doc) => sum + doc.size, 0))}</span>
        </div>
        <div className="max-h-[min(9rem,18vh)] overflow-y-auto">
          {docs.map(doc => (
            <label key={doc.id} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 hover:bg-primary-light/50">
              <input type="checkbox" checked={selected.includes(doc.id)} onChange={e => onChange(e.target.checked ? [...selected, doc.id] : selected.filter(id => id !== doc.id))} />
              <DocumentIcon type={doc.type} />
              <span className="min-w-0 flex-1 truncate" title={doc.name}>{!campaignId && <span className="theme-text-secondary">{campaignList.find(c => c.id === doc.campaignId)?.name || doc.campaignId} · </span>}{doc.name}</span>
              <span className="shrink-0 text-xs theme-text-secondary">{formatSize(doc.size)}</span>
            </label>
          ))}
        </div>
        <p className="text-xs theme-text-secondary">{included.length ? '接收者可以阅读所选文件的全部内容。' : '未附带原文时，摘录和出处仍会保留。'}</p>
      </>}
      {missing > 0 && <p className="text-xs theme-text-secondary">{missing} 份引用的原文已缺失，导入后可重新关联。</p>}
    </div>
  );
}
