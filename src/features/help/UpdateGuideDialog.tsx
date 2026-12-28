import { lazy, Suspense, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, BookOpen, X, IdCard, Library, PackageOpen, Images, UserRound, Users, Cloud } from 'lucide-react';
import { APP_VERSION } from '../../constants/appVersion';
import { isAndroidOffline } from '../../utils/offlineMode';
import type { TopicId } from './OfficialManual';

const desktopUpdates = [
  { id: 'account', title: '旧档案与账号', summary: '首次升级请保留浏览器数据，在主机上用原浏览器打开原地址和端口，导入旧档案。', icon: UserRound },
  { id: 'online', title: '默认支持联机', summary: '输入昵称，点击“进入系统”即可建档，密码可选。其他人也能用相同昵称进入免密账号，请只向可信网络开放。', icon: Users },
  { id: 'cloud', title: '服务器管理', summary: '远程导入旧档案、管理自动备份或整理共享图片时，请使用服务器管理密钥。', icon: Cloud },
] as const;

const updates = [
  ...(isAndroidOffline ? [] : desktopUpdates),
  { id: 'cards', title: '自定义角色卡模板', summary: '可为独立规则系统设置分组、字段和计算方式。更新或删除本机模板后，已有卡片仍可编辑。', icon: IdCard },
  { id: 'rules', title: '规则包制作教程', summary: '从本机规则包或角色卡旁的问号直达教程，下载星航示例，复制 AI 提示词，试用属性提取和快速建卡。', icon: Library },
  { id: 'prep', title: '备团包导入', summary: '覆盖同名自定义角色卡时会核对系统和模板，保留使用其他模板的卡片。', icon: PackageOpen },
  { id: 'resources', title: '图片列表刷新', summary: '地图、白板和资源管理共用图片列表，上传图片后同步刷新。', icon: Images },
] as const;

const OfficialManual = lazy(() => import('./OfficialManual'));
// Only opt in versions with new features. Maintenance releases stay manual even on a fresh install.
const autoGuideVersion = isAndroidOffline ? '1.7.5' : '1.7.4';
const autoShow = APP_VERSION === `v${autoGuideVersion}`;
const seenKey = `trpg:updates-seen:${isAndroidOffline ? 'android-' : 'v'}${autoGuideVersion}`;

export function needsUpdateGuide() {
  if (!autoShow) return false;
  try { return !localStorage.getItem(seenKey); }
  catch { return true; }
}

export default function UpdateGuideDialog({ initialTopic = null, onClose }: {
  initialTopic?: TopicId | null;
  onClose: () => void;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [topic, setTopic] = useState<TopicId | 'home' | null>(initialTopic);

  useLayoutEffect(() => {
    const dialog = modal.current;
    dialog.showModal();
    if (autoShow && !initialTopic) {
      try { localStorage.setItem(seenKey, '1'); }
      catch { /* The dialog can still be opened without local storage. */ }
    }
    return () => dialog.close();
  }, [initialTopic]);

  useLayoutEffect(() => { heading.current.focus(); }, [topic]);

  return (
    <dialog ref={modal} aria-labelledby="update-guide-title" className={`update-guide${topic ? ' is-reading' : ''}`}
      onCancel={event => { event.preventDefault(); onClose(); }}>
      <div className="flex items-center gap-3 border-b border-theme px-4 py-3 sm:px-6">
        {topic && !initialTopic && <button type="button" className="inline-flex items-center gap-1 text-sm text-primary"
          onClick={() => setTopic(null)}><ArrowLeft size={16} />本次更新</button>}
        <h2 ref={heading} id="update-guide-title" tabIndex={-1} className="flex-1 text-base font-semibold outline-none">
          {topic ? '官方手册' : <>本次更新 <span className="ml-1 text-sm font-normal theme-text-secondary">{APP_VERSION}</span></>}
        </h2>
        <button type="button" className="rounded p-1 hover:bg-primary-light" aria-label={initialTopic ? '关闭手册' : '关闭更新与手册'} onClick={onClose}><X size={19} /></button>
      </div>
      {topic ? <div className="min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-6">
        <Suspense fallback={<p role="status">正在打开手册…</p>}>
          <OfficialManual initialTopic={topic === 'home' ? null : topic} />
        </Suspense>
      </div> : <>
        <div className="min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-6">
          <p className="pb-1 pt-4 text-sm theme-text-secondary">本版优化与修复，点击条目查看相关教程。</p>
          {updates.map(({ id, icon: Icon, title, summary }) => (
            <button type="button" className="update-guide-row" key={id} onClick={() => setTopic(id)}>
              <Icon size={19} className="text-primary" />
              <span><strong className="block text-sm font-medium">{title}</strong>
                <span className="mt-0.5 block text-xs leading-5 theme-text-secondary">{summary}</span></span>
              <ArrowRight size={16} className="theme-text-secondary" />
            </button>
          ))}
        </div>
        <div className="flex items-center justify-between gap-3 border-t border-theme px-4 py-3 sm:px-6">
          <button type="button" className="inline-flex items-center gap-2 text-sm text-primary" onClick={() => setTopic('home')}>
            <BookOpen size={17} />查看完整手册
          </button>
          <button type="button" className="rounded-md bg-primary px-4 py-2 text-sm text-white hover:bg-primary-dark" onClick={onClose}>知道了</button>
        </div>
      </>}
    </dialog>
  );
}
