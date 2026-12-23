import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronUp, CircleCheck, CloudOff, CloudUpload, FileText, Pause, Play, RotateCw, X } from 'lucide-react';
import { queryKeys } from '../../query/queryKeys';
import {
  attachmentDigest, campaignAttachmentService, UploadInterrupted, type UploadProgress,
} from '../../services/campaignAttachmentService';
import type { UserProfile } from '../../types';
import { DocumentIcon, formatSize } from './documentInfo';

export interface UploadQueueHandle {
  enqueue: (files: File[]) => void;
}

type Status = 'waiting' | 'hashing' | 'sending' | 'paused' | 'interrupted' | 'failed' | 'done' | 'duplicate';
interface Job extends UploadProgress {
  id: number;
  file?: File;
  name: string;
  size: number;
  status: Status;
  digest?: string;
  message?: string;
}

const running = (job: Job) => job.status === 'hashing' || job.status === 'sending';
const complete = (job: Job) => job.status === 'done' || job.status === 'duplicate';
const resumable = (job: Job) => job.status === 'interrupted' || job.status === 'paused';

function progressLabel(job: Job) {
  if (job.retrying) return '正在重试';
  if (job.status === 'sending') {
    if (job.offset === job.size) return '校验中';
    return Math.floor(job.offset / job.size * 100) + '%';
  }
  return {
    waiting: '等待上传', hashing: '检查文件', paused: '已暂停', interrupted: '已中断',
    failed: '失败', done: '已完成', duplicate: '已存在',
  }[job.status];
}

function remaining(job: Job) {
  const seconds = Math.ceil((job.size - job.offset) / job.speed);
  if (!job.speed || !seconds) return '';
  return `${formatSize(job.speed)}/s · 剩余约 ${seconds < 90 ? seconds + ' 秒' : Math.ceil(seconds / 60) + ' 分钟'}`;
}

const UploadQueue = forwardRef<UploadQueueHandle, { campaignId: string; user: UserProfile }>(
  function UploadQueue({ campaignId, user }, ref) {
    const api = useMemo(() => campaignAttachmentService(campaignId, user), [campaignId, user]);
    const client = useQueryClient();
    const [jobs, setJobs] = useState<Job[]>([]);
    const [open, setOpen] = useState(false);
    const root = useRef<HTMLDivElement>(null);
    const seq = useRef(0);
    const interrupted = jobs.some(job => job.status === 'interrupted');
    const paused = jobs.some(resumable);
    const finished = jobs.filter(complete).length;
    const current = jobs.find(running) ?? (!interrupted ? jobs.find(job => job.status === 'waiting') : undefined);
    const id = current?.id;
    const file = current?.file;

    useImperativeHandle(ref, () => ({
      enqueue(files) {
        const batch = files.map((file): Job => ({
          id: ++seq.current, file, name: file.name, size: file.size, status: 'waiting', offset: 0, speed: 0,
        }));
        setJobs(items => [...items.filter(job => !complete(job)), ...batch]);
        setOpen(true);
      },
    }), []);

    // The current job is stable across progress updates and editor navigation.
    useEffect(() => {
      if (!file || !id) return;
      const controller = new AbortController();
      const { signal } = controller;
      const update = (patch: Partial<Job>) => {
        if (!signal.aborted) setJobs(items => items.map(job =>
          job.id === id && (running(job) || job.status === 'waiting') ? { ...job, ...patch } : job));
      };

      async function send() {
        update({ status: 'hashing', message: '', retrying: false, speed: 0 });
        try {
          const digest = await attachmentDigest(file, signal);
          update({ status: 'sending', digest });
          const result = await api.upload(file, digest, signal, value => update({ retrying: false, ...value }));
          update({ status: result.duplicate ? 'duplicate' : 'done', file: undefined, offset: file.size, retrying: false });
          void client.invalidateQueries({ queryKey: queryKeys.campaigns.attachments(campaignId, user.id) });
        } catch (err) {
          if (signal.aborted) return;
          update({
            status: err instanceof UploadInterrupted ? 'interrupted' : 'failed', retrying: false, speed: 0,
            message: err instanceof Error ? err.message : '上传失败，请重试。',
          });
        }
      }
      void send();
      return () => controller.abort();
    }, [api, campaignId, client, file, id, user.id]);

    useEffect(() => {
      if (!interrupted) return;
      const resume = () => setJobs(items => items.map(job => job.status === 'interrupted' ? { ...job, status: 'waiting', message: '' } : job));
      window.addEventListener('online', resume);
      return () => window.removeEventListener('online', resume);
    }, [interrupted]);

    useEffect(() => {
      if (!open) return;
      const outside = (event: PointerEvent) => {
        if (!root.current?.contains(event.target as Node)) setOpen(false);
      };
      const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
      document.addEventListener('pointerdown', outside);
      document.addEventListener('keydown', escape);
      return () => {
        document.removeEventListener('pointerdown', outside);
        document.removeEventListener('keydown', escape);
      };
    }, [open]);

    function change(status: 'paused' | 'waiting', target?: number) {
      setJobs(items => items.map(job => {
        if (target !== undefined && job.id !== target) return job;
        if (status === 'paused' && !running(job) && job.status !== 'waiting') return job;
        if (status === 'waiting' && !resumable(job) && !(job.status === 'failed' && (target || !paused))) return job;
        return { ...job, status, message: '', speed: 0, retrying: false };
      }));
    }

    function cancel(job: Job) {
      setJobs(items => items.filter(item => item.id !== job.id));
      if (job.digest) {
        // Unreachable servers discard abandoned parts on expiry.
        void api.cancelUpload(job.digest).catch(() => {});
      }
    }

    if (!jobs.length) return null;
    const count = `${finished}/${jobs.length}`;
    const label = interrupted ? '上传中断' : current ? '上传 ' + count : paused ? '已暂停' : finished === jobs.length ? '已完成' : '上传失败';
    const Icon = interrupted ? CloudOff : current ? CloudUpload : paused ? Pause : finished === jobs.length ? CircleCheck : CloudOff;
    return (
      <div ref={root} className="prep-transfers">
        <button type="button" className="shell-icon-button prep-transfer-toggle" title={label} aria-expanded={open}
          aria-label={`文件传输，${label}`} onClick={() => setOpen(!open)}>
          <Icon size={17} /><span className="hidden lg:inline">{label}</span>
        </button>
        {open && (
          <section className="prep-transfer-menu" aria-label="文件传输">
            <header className="flex items-center gap-3 border-b border-theme px-4 py-2">
              <h2 className="font-semibold">文件传输</h2>
              <span role="status" className="text-xs theme-text-secondary">{count} 已完成</span>
              <button type="button" className="prep-icon ml-auto" aria-label="收起传输队列" onClick={() => setOpen(false)}><ChevronUp size={16} /></button>
            </header>
            <ul className="overflow-y-auto">
              {jobs.map(job => {
                const type = job.name.split('.').pop()?.toLowerCase();
                return (
                  <li key={job.id} className="border-b border-theme px-4 py-3">
                    <div className="flex min-h-7 items-center gap-1">
                      {type === 'pdf' || type === 'docx' ? <DocumentIcon type={type} /> : <FileText size={16} />}
                      <span title={job.name} className="mx-1 min-w-0 flex-1 truncate">{job.name}</span>
                      {complete(job) && <CircleCheck size={14} className="text-emerald-600" />}
                      <span className={job.message ? 'text-xs text-red-500' : 'text-xs theme-text-secondary'}>{progressLabel(job)}</span>
                      {running(job) && <button type="button" className="prep-icon" aria-label={`暂停 ${job.name}`} onClick={() => change('paused', job.id)}><Pause size={15} /></button>}
                      {(resumable(job) || job.status === 'failed') && (
                        <button type="button" className="prep-icon" aria-label={`继续上传 ${job.name}`} onClick={() => change('waiting', job.id)}>
                          {job.status === 'paused' ? <Play size={15} /> : <RotateCw size={15} />}
                        </button>
                      )}
                      {!complete(job) && (
                        <button type="button" className="prep-icon" aria-label={`取消上传 ${job.name}`} onClick={() => cancel(job)}><X size={15} /></button>
                      )}
                    </div>
                    {(job.status === 'sending' || resumable(job)) && <>
                      <progress aria-label={job.name} className="my-2 block h-1.5 w-full" max={job.size || 1} value={job.offset} />
                      <div className="flex flex-wrap justify-between gap-1 text-xs theme-text-secondary">
                        <span>{formatSize(job.offset)} / {formatSize(job.size)}</span>
                        <span>{resumable(job) && job.offset ? '已保留进度' : remaining(job)}</span>
                      </div>
                    </>}
                    {job.message && <p className="mt-1 text-xs theme-text-secondary">{job.message}</p>}
                  </li>
                );
              })}
            </ul>
            <footer className="flex items-center justify-between gap-2 px-4 py-2 text-sm">
              {current ? <button className="prep-action" onClick={() => change('paused')}><Pause size={14} />全部暂停</button>
                : paused ? <button className="prep-action bg-primary text-white" onClick={() => change('waiting')}><Play size={14} />继续上传</button>
                : finished ? <button onClick={() => setJobs(items => items.filter(job => !complete(job)))}>清除已完成</button>
                : <button onClick={() => change('waiting')}><RotateCw size={15} className="mr-1 inline" />重新上传</button>}
              <button className="prep-action border border-theme" onClick={() => setOpen(false)}>收起</button>
            </footer>
          </section>
        )}
      </div>
    );
  }
);

export default UploadQueue;
