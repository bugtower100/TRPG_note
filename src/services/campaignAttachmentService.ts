import type { UserProfile } from '../types';
import { buildUserHeaders } from './apiClient';
import { sha256 } from '@noble/hashes/sha2';
import { bytesToHex } from '@noble/hashes/utils';

export interface CampaignAttachment {
  id: string;
  campaignId: string;
  name: string;
  type: 'pdf' | 'docx' | 'chm'; // Older campaigns may still have download-only attachments.
  size: number;
  createdAt: number;
}

export class UploadInterrupted extends Error {}

export async function attachmentDigest(file: File, signal: AbortSignal) {
  if (!/\.(pdf|docx)$/i.test(file.name)) throw new Error('请上传 PDF 或 Word（DOCX）文件。');
  if (!file.size) throw new Error('无法上传空文件。');
  if (file.size > 512 * 1024 * 1024) throw new Error('单个文件不能超过 512 MB。');
  const hash = sha256.create();
  const block = 512 * 1024;
  for (let start = 0; start < file.size; start += block) {
    signal.throwIfAborted();
    hash.update(new Uint8Array(await file.slice(start, start + block).arrayBuffer()));
  }
  return bytesToHex(hash.digest());
}

export interface UploadProgress {
  offset: number;
  speed: number;
  retrying?: boolean;
}

export function campaignAttachmentService(campaignId: string, user: UserProfile) {
  const base = `/api/campaigns/${encodeURIComponent(campaignId)}/attachments`;
  const request = async (path: string, options: RequestInit = {}) => {
    const headers = buildUserHeaders(user, { campaignId, includeJson: typeof options.body === 'string' });
    const response = await fetch(base + path, { ...options, headers });
    if (response.ok) return response;
    if (path.startsWith('/uploads/') && ([408, 409, 429].includes(response.status) || response.status >= 500)) {
      throw new UploadInterrupted('上传中断，请检查连接后继续。');
    }
    switch (response.status) {
      case 400: throw new Error('请检查文件名，支持 PDF 和 Word（DOCX）格式。');
      case 403: throw new Error('只有 GM 和副 GM 可以管理模组附件。');
      case 404: throw new Error('找不到原文件，请刷新列表或重新上传。');
      case 413: throw new Error('单个文件不能超过 512 MB。');
      case 415: throw new Error('文件内容与格式不符，或文件已损坏。');
      case 422: throw new Error('文件校验失败，请重新上传。');
      default: throw new Error('文档操作失败，请检查服务器后重试。');
    }
  };

  return {
    async list(signal: AbortSignal): Promise<CampaignAttachment[]> {
      return (await request('', { signal })).json();
    },
    async upload(file: File, digest: string, signal: AbortSignal, progress: (value: UploadProgress) => void) {
      const path = '/uploads/' + digest;
      const body = JSON.stringify({ name: file.name, size: file.size });
      const timedSignal = () => AbortSignal.any([signal, AbortSignal.timeout(90_000)]);
      let offset = 0;
      let retries = 0;
      while (true) {
        signal.throwIfAborted();
        try {
          // Reconcile with the server after a lost response, including the final acknowledgement.
          const response = await request(path, { method: 'POST', body, signal: timedSignal() });
          const state: { offset: number; chunkSize?: number; document?: CampaignAttachment } = await response.json();
          if (state.document) return { duplicate: response.status === 200 && offset === 0 };
          if (!state.chunkSize || !Number.isSafeInteger(state.offset) || state.offset < 0 || state.offset >= file.size) {
            throw new Error('服务器返回的上传进度无效。');
          }
          offset = state.offset;
          progress({ offset, speed: 0 });
          const started = performance.now();
          while (offset < file.size) {
            signal.throwIfAborted();
            const part = file.slice(offset, offset + state.chunkSize);
            const result = await request(`${path}?offset=${offset}&size=${file.size}`, {
              method: 'PUT', body: part, signal: timedSignal(),
            });
            const next = (await result.json()).offset;
            if (!Number.isSafeInteger(next) || next <= offset || next > file.size) throw new Error('分片进度异常，请重试。');
            offset = next;
            retries = 0;
            progress({ offset, speed: (offset - state.offset) * 1000 / Math.max(performance.now() - started, 1) });
          }
        } catch (err) {
          signal.throwIfAborted();
          if (!(err instanceof TypeError || err instanceof UploadInterrupted || (err instanceof DOMException && err.name === 'TimeoutError'))) throw err;
          if (retries >= 2) throw new UploadInterrupted('上传中断，可从已确认的分片继续。');
          progress({ offset, speed: 0, retrying: true });
          await new Promise(resolve => setTimeout(resolve, [1000, 3000][retries++]));
        }
      }
    },
    async cancelUpload(digest: string) {
      await request('/uploads/' + digest, { method: 'DELETE', signal: AbortSignal.timeout(15_000) });
    },
    async rename(id: string, name: string) {
      await request('/' + id, { method: 'PATCH', body: JSON.stringify({ name }) });
    },
    async remove(id: string) {
      await request('/' + id, { method: 'DELETE' });
    },
    pdfSource(id: string) {
      return { url: base + '/' + encodeURIComponent(id), httpHeaders: buildUserHeaders(user, { campaignId }) };
    },
    async read(id: string, signal?: AbortSignal) {
      return (await request('/' + id, { signal })).blob();
    },
    async download(doc: Pick<CampaignAttachment, 'id' | 'name'>) {
      const url = URL.createObjectURL(await this.read(doc.id));
      const link = document.createElement('a');
      link.download = doc.name;
      link.href = url;
      link.click();
      URL.revokeObjectURL(url);
    },
  };
}

export type AttachmentService = ReturnType<typeof campaignAttachmentService>;
