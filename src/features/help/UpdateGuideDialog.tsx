import { lazy, Suspense, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, BookOpen, X, Layers3, Archive, Users, Library, Search, Gauge, IdCard } from 'lucide-react';
import { APP_VERSION } from '../../constants/appVersion';
import type { TopicId } from './OfficialManual';

const updates = [
  { id: 'backup', title: '模组备份与恢复', summary: '备份包含角色卡、地图点位和绘制、共享资料及协作历史。完整备份按引用收集图片，缺图时提示并附清单。', icon: Archive },
  { id: 'online', title: '多人协作保存', summary: '连续输入时保留新修改，切换前检查保存结果。断网后可在当前页面重试，长时间失联会释放编辑锁。', icon: Users },
  { id: 'play', title: '跑团现场与资料架', summary: '同屏推进流程、记录现场、预览地图和角色卡。可插入时间、标记待办，点击计时器即可隐藏或恢复显示。', icon: Library },
  { id: 'entities', title: '快速检索', summary: '按 Ctrl / ⌘ + K 搜索名称、标签和正文，按资料类型筛选或查看最近访问。', icon: Search },
  { id: 'attributes', title: '角色卡属性识别', summary: '导入时，“生命”和“魔法值”等别名会填入 HP 和 MP，保留当前值与上限，不再重复出现在技能列表中。', icon: IdCard },
  { id: 'start', title: '启动与保存提速', summary: '打开应用时按需加载富文本编辑器，保存模组时跳过未改动的资料。', icon: Gauge },
  { id: 'update', title: '服务端模块整理', summary: '协作、资源管理和角色卡等功能分开维护，原有操作入口不变。点击查看升级和保留数据的方法。', icon: Layers3 },
] as const;

const OfficialManual = lazy(() => import('./OfficialManual'));
const seenKey = 'trpg:updates-seen:' + APP_VERSION;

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
          <p className="pb-1 pt-4 text-sm theme-text-secondary">点击更新条目，查看相关使用说明。</p>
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
