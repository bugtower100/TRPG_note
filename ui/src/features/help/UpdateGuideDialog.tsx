import { lazy, Suspense, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, BookOpen, X, Archive, Library, Search, CalendarDays, ListChecks, Smartphone } from 'lucide-react';
import { APP_VERSION } from '../../constants/appVersion';
import { isAndroidOffline } from '../../utils/offlineMode';
import type { TopicId } from './OfficialManual';

const features = [
  { id: 'live', title: '跑团现场', summary: '一边推进场景，一边记下玩家的行动。计时器可以随时隐藏。', icon: CalendarDays },
  { id: 'shelf', title: '本场资料架', summary: '提前放好地图、角色卡和要用的原文页，开团时点开就能看。', icon: Library },
  { id: 'todo', title: '现场记录与待办', summary: '把没弄清的问题标为待办，下一场接着跟进。', icon: ListChecks },
  { id: 'lookup', title: '快速检索', summary: isAndroidOffline ? '点顶栏的放大镜，按名称、标签或正文查资料。' : '按 Ctrl / ⌘ + K 搜索资料，也能找回最近看过的条目。', icon: Search },
] as const;

const updates = isAndroidOffline ? [
  { id: 'mobile', title: '手机和平板单机使用', summary: '打开就能记，资料保存在本机。窄屏和横屏都能查看场次。', icon: Smartphone },
  { id: 'backup', title: '从电脑带来模组', summary: '在电脑导出备份，复制到本机后从“工具与备份”导入。', icon: Archive },
  ...features,
] as const : features;

const OfficialManual = lazy(() => import('./OfficialManual'));
// Bump only when this platform has new features to introduce.
const seenKey = isAndroidOffline ? 'trpg:updates-seen:android-1.7.5' : 'trpg:updates-seen:v1.7.4';

export function needsUpdateGuide() {
  try { return !localStorage.getItem(seenKey); }
  catch { return true; }
}

export default function UpdateGuideDialog({ onClose }: { onClose: () => void }) {
  const modal = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [topic, setTopic] = useState<TopicId | 'home'>(null);

  useLayoutEffect(() => {
    const dialog = modal.current;
    dialog.showModal();
    try { localStorage.setItem(seenKey, '1'); }
    catch { /* The dialog can still be opened without local storage. */ }
    return () => dialog.close();
  }, []);

  useLayoutEffect(() => { heading.current.focus(); }, [topic]);

  return (
    <dialog ref={modal} aria-labelledby="update-guide-title" className={`update-guide${topic ? ' is-reading' : ''}`}
      onCancel={event => { event.preventDefault(); onClose(); }}>
      <div className="flex items-center gap-3 border-b border-theme px-4 py-3 sm:px-6">
        {topic && <button type="button" className="inline-flex items-center gap-1 text-sm text-primary"
          onClick={() => setTopic(null)}><ArrowLeft size={16} />本次更新</button>}
        <h2 ref={heading} id="update-guide-title" tabIndex={-1} className="flex-1 text-base font-semibold outline-none">
          {topic ? '官方手册' : <>本次更新 <span className="ml-1 text-sm font-normal theme-text-secondary">{APP_VERSION}</span></>}
        </h2>
        <button type="button" className="rounded p-1 hover:bg-primary-light" aria-label="关闭更新与手册" onClick={onClose}><X size={19} /></button>
      </div>
      {topic ? <div className="min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-6">
        <Suspense fallback={<p role="status">正在打开手册…</p>}>
          <OfficialManual initialTopic={topic === 'home' ? null : topic} />
        </Suspense>
      </div> : <>
        <div className="min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-6">
          <p className="pb-1 pt-4 text-sm theme-text-secondary">点选新功能，查看具体用法。</p>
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
