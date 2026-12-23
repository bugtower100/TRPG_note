import { UserProfile } from '../types';
import { buildUserHeaders, readApiPayload } from './apiClient';
import type { CampaignAttachment } from './campaignAttachmentService';

export type BackupImportMode = 'add' | 'overwrite';

export interface BackupPreviewCampaign {
  originalCampaignId: string;
  name: string;
  description: string;
  collectionCounts: Record<string, number>;
  teamNoteCount: number;
  taskCount: number;
  assetCount: number;
  documents?: Pick<CampaignAttachment, 'id' | 'name' | 'type' | 'size'>[];
  missingDocumentCount?: number;
  matchedCampaignId?: string;
  matchedCampaignName?: string;
}

export interface BackupPreviewResult {
  previewToken?: string;
  packageType: 'backup' | 'selective';
  manifest: {
    exportType: string;
    exportedAt: number;
    appVersion: string;
    campaignCount: number;
    containsAssets: boolean;
  };
  fileName: string;
  campaigns: BackupPreviewCampaign[];
}

export interface BackupImportResult {
  packageType: 'backup' | 'selective';
  importedCount: number;
  addedCount: number;
  overwrittenCount: number;
  skippedCount?: number;
  campaigns: Array<{ id: string; name: string; mode: 'added' | 'overwritten' | 'merged' }>;
  importedCounts?: Record<string, number>;
  importedAssetCount?: number;
  skippedCampaigns?: Array<{ originalCampaignId: string; name: string; reason: 'no_match' }>;
  missingAssetCount?: number;
  missingAssets?: string[];
}

type BackupErrorResponse = {
  campaignName?: string;
  campaignId?: string;
  error?: string;
  ref?: string;
};

const readDownloadFileName = (response: Response, fallbackName: string) => {
  const disposition = response.headers.get('Content-Disposition') || '';
  const encodedMatch = disposition.match(/filename\*=UTF-8''([^;]+)/i);
  if (encodedMatch?.[1]) {
    try {
      return decodeURIComponent(encodedMatch[1]);
    } catch {
      return fallbackName;
    }
  }
  const plainMatch = disposition.match(/filename="?([^"]+)"?/i);
  if (plainMatch?.[1]) return plainMatch[1];
  return fallbackName;
};

const triggerDownload = (blob: Blob, fileName: string) => {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
};

async function parseImportResponse(response: Response) {
  if (!response.ok) throw new Error(await readBackupError(response, '备份导入失败'));
  const { payload } = await readApiPayload<BackupImportResult>(response);
  return payload ?? { packageType: 'backup', importedCount: 0, addedCount: 0, overwrittenCount: 0, skippedCount: 0, campaigns: [], skippedCampaigns: [] };
}

async function parsePreviewResponse(response: Response) {
  if (!response.ok) throw new Error(await readBackupError(response, '备份预览失败'));
  const { payload } = await readApiPayload<BackupPreviewResult>(response);
  return payload;
}

async function readBackupError(response: Response, fallbackMessage: string) {
  const text = await response.text();
  if (!text) return fallbackMessage;
  try {
    const payload = JSON.parse(text) as BackupErrorResponse;
    switch (payload.error) {
      case 'missing_identity':
        return '当前用户信息缺失，请重新登录后再试。';
      case 'not_found':
        return '找不到模组或所选原文，请刷新后重新选择。';
      case 'invalid_document':
        return '包内原文缺失、损坏或校验失败，请重新导出。';
      case 'backup_write_failed':
        return '备份打包失败，请检查服务器临时磁盘空间、图片和原文文件是否可读。';
      case 'backup_campaign_failed':
        return '无法读取模组“' + (payload.campaignName || payload.campaignId || '未知模组') + '”，导出已停止。请检查该模组后重试。';
      case 'invalid_bundle':
        return '备份包缺少必要数据或内容损坏，请检查文件。';
      case 'no_campaigns':
        return '后端未找到可导出的模组。';
      case 'database_error':
        return '后端读取存档失败，请稍后重试。';
      case 'bundle_collect_failed':
        return '整理备份资源失败，请检查当前模组数据。';
      case 'invalid_payload':
        return '本地备份数据整理失败。';
      case 'target_campaign_required':
        return '选择性模组导出包需要在目标模组的设置页中导入。';
      case 'forbidden':
        return '只有 GM 和副 GM 可以备份或覆盖模组、管理原文和合并备团包。';
      default:
        return payload.error ? `${fallbackMessage}（${payload.error}）` : text;
    }
  } catch {
    return text;
  }
}

async function triggerResponseDownload(response: Response, fallbackName: string) {
  const blob = await response.blob();
  triggerDownload(blob, readDownloadFileName(response, fallbackName));
  if (response.headers.get('X-TRPG-Backup-Warnings') === 'missing_assets') {
    window.alert('备份已导出，但部分图片在服务器上缺失。请查看包内 warnings.json 清单，补齐图片后重新备份。');
  }
}

export const backupService = {
  isBundleFile(file: File) {
    const lower = (file.name || '').toLowerCase();
    return lower.endsWith('.zip') || lower.endsWith('.trpgzip');
  },

  async listDocuments(user: UserProfile, signal: AbortSignal): Promise<CampaignAttachment[]> {
    const response = await fetch('/api/backups/documents', { headers: buildUserHeaders(user), signal });
    if (!response.ok) throw new Error(await readBackupError(response, '读取原文失败'));
    return response.json();
  },

  async exportCampaign(campaignId: string, user: UserProfile | null, includeAssets = true, documentIds: string[] = []) {
    const query = new URLSearchParams({ includeAssets: includeAssets ? '1' : '0', documentIds: documentIds.join(',') });
    const response = await fetch(`/api/backups/campaigns/${encodeURIComponent(campaignId)}/export?${query}`, {
      headers: buildUserHeaders(user),
    });
    if (!response.ok) {
      throw new Error(await readBackupError(response, '单模组备份导出失败'));
    }
    await triggerResponseDownload(response, `campaign-${campaignId}.trpgzip`);
  },

  async exportAll(user: UserProfile | null, includeAssets = true, documentIds: string[] = []) {
    const query = new URLSearchParams({ includeAssets: includeAssets ? '1' : '0', documentIds: documentIds.join(',') });
    const response = await fetch(`/api/backups/export-all?${query}`, {
      headers: buildUserHeaders(user),
    });
    if (!response.ok) {
      throw new Error(await readBackupError(response, '全量备份导出失败'));
    }
    await triggerResponseDownload(response, 'trpg-note-backup.trpgzip');
  },

  async previewBundle(file: File, user: UserProfile | null) {
    const formData = new FormData();
    formData.append('file', file);
    const response = await fetch('/api/backups/preview', {
      method: 'POST',
      headers: buildUserHeaders(user),
      body: formData,
    });
    return parsePreviewResponse(response);
  },

  async importBundle(file: File, user: UserProfile | null, mode: BackupImportMode = 'add', targetCampaignId?: string, previewToken?: string) {
    const formData = new FormData();
    if (previewToken) formData.append('previewToken', previewToken);
    else formData.append('file', file);
    formData.append('mode', mode);
    if (targetCampaignId) formData.append('targetCampaignId', targetCampaignId);
    const submit = () => fetch('/api/backups/import', {
      method: 'POST',
      headers: buildUserHeaders(user),
      body: formData,
    });
    const response = await submit();
    if (response.status === 410 && previewToken) {
      formData.delete('previewToken');
      formData.append('file', file);
      return parseImportResponse(await submit());
    }
    return parseImportResponse(response);
  },
};
