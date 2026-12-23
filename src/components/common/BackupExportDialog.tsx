import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import DocumentExportOptions from '../../features/prep-documents/DocumentExportOptions';

interface BackupExportDialogProps {
  open: boolean;
  title: string;
  campaignId?: string;
  onSelect: (includeAssets: boolean, documentIds: string[]) => void;
  onCancel: () => void;
}

function BackupOptions({ title, campaignId, onSelect, onCancel }: BackupExportDialogProps) {
  const [includeAssets, setIncludeAssets] = useState(true);
  const [documents, setDocuments] = useState<string[]>([]);

  return createPortal(
    <div className="fixed inset-0 z-[1400] bg-black/45 flex items-center justify-center p-4" onClick={onCancel}>
      <div role="dialog" aria-modal="true" aria-label={title}
        className="prep-export-dialog max-h-[90vh] w-full max-w-lg space-y-4 overflow-y-auto border border-theme rounded-xl shadow-2xl p-5"
        onClick={(event) => event.stopPropagation()}
      >
        <h3 className="text-lg font-semibold">{title}</h3>
        <p className="text-xs theme-text-secondary">{!campaignId && '仅导出你担任 GM 或副 GM 的模组。'}两种备份均保留角色卡、地图点位、绘制、共享资料和协作历史。完整备份包含引用的图片，PDF 和 Word 原文需单独勾选。</p>
        <div className="flex flex-wrap gap-4 text-sm">
          <label className="flex cursor-pointer items-center gap-2">
            <input type="radio" name="assets" checked={includeAssets} onChange={() => setIncludeAssets(true)} />
            完整备份（含图片）
          </label>
          <label className="flex cursor-pointer items-center gap-2">
            <input type="radio" name="assets" checked={!includeAssets} onChange={() => setIncludeAssets(false)} />
            轻量备份（不含图片）
          </label>
        </div>
        <DocumentExportOptions campaignId={campaignId} selected={documents} onChange={setDocuments} />
        <div className="flex justify-end gap-2 text-sm">
          <button type="button" onClick={onCancel} className="px-3 py-1.5 rounded border border-theme hover:bg-primary-light">取消</button>
          <button type="button" onClick={() => onSelect(includeAssets, documents)} className="px-3 py-1.5 rounded bg-primary text-white hover:bg-primary-dark">导出备份</button>
        </div>
      </div>
    </div>,
    document.body
  );
}

const BackupExportDialog: React.FC<BackupExportDialogProps> = props =>
  props.open ? <BackupOptions key={props.campaignId} {...props} /> : null;

export default BackupExportDialog;
