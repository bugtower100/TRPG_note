import { useState } from 'react';
import { CircleCheck, Pencil, X } from 'lucide-react';
import { resourceService, type UploadedResource } from '../../services/resourceService';

interface ImagePasteNoticeProps {
  image: UploadedResource;
  onRename: (saved: UploadedResource) => void;
  dismiss: () => void;
}

export default function ImagePasteNotice({ image, onRename, dismiss }: ImagePasteNoticeProps) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(image.displayName);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const suffix = image.ref.slice(image.ref.lastIndexOf('.'));
  const cancel = () => {
    setEditing(false);
    setName(image.displayName);
    setError('');
  };
  const save = async () => {
    if (!name.trim() || saving) return;
    if (name.trim() === image.displayName) return cancel();
    setSaving(true);
    try {
      const saved = await resourceService.renameImage(image, name.trim());
      onRename(saved);
      dismiss();
    } catch (err) {
      setError(err instanceof Error && !(err instanceof TypeError) ? err.message : '保存失败，请检查网络后重试。');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-1 py-0.5">
      {editing ? <>
        <label className="flex min-w-0 flex-1 basis-44 items-center gap-2">
          <span className="hidden shrink-0 sm:inline">图片名称</span>
          <span className="flex min-w-0 flex-1 items-center rounded border border-theme bg-theme-card px-2 focus-within:border-primary">
            <input autoFocus aria-label="图片名称" className="min-w-0 flex-1 bg-transparent py-1 text-sm text-theme-primary outline-none"
              value={name} disabled={saving} onFocus={e => e.target.select()}
              onChange={e => { setName(e.target.value); setError(''); }}
              onKeyDown={e => {
                if (e.nativeEvent.isComposing || !['Escape', 'Enter'].includes(e.key)) return;
                e.stopPropagation();
                e.preventDefault();
                if (e.key === 'Escape') cancel();
                else void save();
              }} />
            <span>{suffix}</span>
          </span>
        </label>
        <div className="ml-auto flex items-center gap-1">
          <button type="button" className="rounded bg-primary px-2.5 py-1.5 text-white disabled:opacity-50"
            disabled={saving || !name.trim()} onClick={save}>{saving ? '保存中…' : '保存'}</button>
          <button type="button" className="rounded px-2 py-1.5 hover:bg-primary-light" disabled={saving} onClick={cancel}>取消</button>
        </div>
        {error && <span role="alert" className="w-full text-red-500">{error}</span>}
      </> : <>
        <span role="status" className="flex items-center gap-1.5">
          <CircleCheck size={15} className="text-primary" />
          {image.renameToken ? '已添加至图片资源' : '已复用图片资源'}
        </span>
        <span className="min-w-0 flex-1 truncate" title={image.displayName + suffix}>{image.displayName}{suffix}</span>
        {image.renameToken && <button type="button" className="flex items-center gap-1 rounded px-1.5 py-1.5 text-primary hover:bg-primary-light"
          onClick={() => setEditing(true)}><Pencil size={13} />重命名</button>}
        <button type="button" aria-label="关闭图片提示" className="rounded p-1.5 hover:bg-primary-light" onClick={dismiss}><X size={14} /></button>
      </>}
    </div>
  );
}
