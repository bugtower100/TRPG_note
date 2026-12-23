import {
  appendCampaignAttachmentChunk as appendGeneratedAttachmentChunk,
  cancelCampaignAttachmentUpload as cancelGeneratedAttachmentUpload,
  deleteCampaignAttachment as deleteGeneratedAttachment,
  downloadCampaignAttachment as downloadGeneratedAttachment,
  listCampaignAttachments as listGeneratedCampaignAttachments,
  renameCampaignAttachment as renameGeneratedAttachment,
  syncCampaignAttachmentUpload as syncGeneratedAttachmentUpload,
} from '../generated/api';
import type { UserProfile } from '../types';
import { buildUserHeaders } from './apiClient';
import { getGeneratedApiClient } from './generatedApiClient';
import { downloadBlob } from '../utils/fileDownload';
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

const attachmentErrorMessage = (error: unknown): never => {
  const payload = (error && typeof error === 'object' ? error : null) as { error?: string; status?: number } | null;
  switch (payload?.error) {
    case 'upload_missing':
    case 'offset_mismatch':
      throw new UploadInterrupted('上传中断，请检查连接后继续。');
    case 'invalid_attachment_name':
    case 'invalid_chunk':
    case 'invalid_digest':
      throw new Error('请检查文件名，支持 PDF 和 Word（DOCX）格式。');
    case 'forbidden':
      throw new Error('只有 GM 和副 GM 可以管理模组附件。');
    case 'not_found':
      throw new Error('找不到原文件，请刷新列表或重新上传。');
    case 'attachment_too_large':
      throw new Error('单个文件不能超过 512 MB。');
    case 'invalid_attachment_format':
      throw new Error('文件内容与格式不符，或文件已损坏。');
    case 'digest_mismatch':
      throw new Error('文件校验失败，请重新上传。');
    default:
      if (error instanceof TypeError || error instanceof DOMException || error instanceof UploadInterrupted) {
        throw error;
      }
      throw new Error('文档操作失败，请检查服务器后重试。');
  }
};

export function campaignAttachmentService(campaignId: string, user: UserProfile) {
  const base = `/api/campaigns/${encodeURIComponent(campaignId)}/attachments`;
  const client = () => getGeneratedApiClient();
  const headers = (includeJson = false) => buildUserHeaders(user, { campaignId, includeJson });

  return {
    async list(signal: AbortSignal): Promise<CampaignAttachment[]> {
      try {
        const result = await listGeneratedCampaignAttachments({
          client: client(),
          headers: headers(),
          path: { campaignId },
          signal,
        } as never);
        return (result.data ?? []) as unknown as CampaignAttachment[];
      } catch (error) {
        return attachmentErrorMessage(error);
      }
    },
    async upload(file: File, digest: string, signal: AbortSignal, progress: (value: UploadProgress) => void) {
      const timedSignal = () => AbortSignal.any([signal, AbortSignal.timeout(90_000)]);
      let offset = 0;
      let retries = 0;
      while (true) {
        signal.throwIfAborted();
        try {
          // Reconcile with the server after a lost response, including the final acknowledgement.
          let state: { offset?: number; chunkSize?: number; document?: CampaignAttachment };
          let status = 200;
          try {
            const result = await syncGeneratedAttachmentUpload({
              client: client(),
              headers: headers(true),
              path: { campaignId, digest },
              body: { name: file.name, size: file.size },
              signal: timedSignal(),
            } as never) as unknown as { data?: typeof state; response?: Response };
            state = result.data ?? {};
            status = result.response?.status ?? 200;
          } catch (error) {
            return attachmentErrorMessage(error);
          }
          if (state.document) return { duplicate: status === 200 && offset === 0 };
          if (!state.chunkSize || !Number.isSafeInteger(state.offset) || state.offset! < 0 || state.offset! >= file.size) {
            throw new Error('服务器返回的上传进度无效。');
          }
          offset = state.offset!;
          progress({ offset, speed: 0 });
          const started = performance.now();
          while (offset < file.size) {
            signal.throwIfAborted();
            const part = file.slice(offset, offset + state.chunkSize);
            let next: number;
            try {
              const result = await appendGeneratedAttachmentChunk({
                client: client(),
                headers: headers(),
                path: { campaignId, digest },
                query: { offset: String(offset), size: String(file.size) },
                body: part,
                signal: timedSignal(),
              } as never);
              next = Number((result.data as { offset?: number } | undefined)?.offset);
            } catch (error) {
              return attachmentErrorMessage(error);
            }
            if (!Number.isSafeInteger(next) || next <= offset || next > file.size) throw new Error('分片进度异常，请重试。');
            offset = next;
            retries = 0;
            progress({ offset, speed: (offset - (state.offset ?? 0)) * 1000 / Math.max(performance.now() - started, 1) });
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
      try {
        await cancelGeneratedAttachmentUpload({
          client: client(),
          headers: headers(),
          path: { campaignId, digest },
          signal: AbortSignal.timeout(15_000),
        } as never);
      } catch (error) {
        return attachmentErrorMessage(error);
      }
    },
    async rename(id: string, name: string) {
      try {
        await renameGeneratedAttachment({
          client: client(),
          headers: headers(true),
          path: { campaignId, attachmentId: id },
          body: { name },
        });
      } catch (error) {
        return attachmentErrorMessage(error);
      }
    },
    async remove(id: string) {
      try {
        await deleteGeneratedAttachment({
          client: client(),
          headers: headers(),
          path: { campaignId, attachmentId: id },
        });
      } catch (error) {
        return attachmentErrorMessage(error);
      }
    },
    pdfSource(id: string) {
      // PDF.js loads this URL directly; same-origin requests carry the auth cookie.
      return { url: base + '/' + encodeURIComponent(id), httpHeaders: headers() };
    },
    async read(id: string, signal?: AbortSignal) {
      try {
        const result = await downloadGeneratedAttachment({
          client: client(),
          headers: headers(),
          path: { campaignId, attachmentId: id },
          parseAs: 'blob',
          signal,
        } as never) as unknown as { data?: Blob };
        return result.data as Blob;
      } catch (error) {
        return attachmentErrorMessage(error);
      }
    },
    async download(doc: Pick<CampaignAttachment, 'id' | 'name'>) {
      const blob = await this.read(encodeURIComponent(doc.id));
      downloadBlob(blob, doc.name);
    },
  };
}

export type AttachmentService = ReturnType<typeof campaignAttachmentService>;
