import {
  exportAllBackup as exportGeneratedAllBackup,
  exportCampaignBackup as exportGeneratedCampaignBackup,
  importBackup as importGeneratedBackup,
  listBackupDocuments as listGeneratedBackupDocuments,
  previewBackupImport as previewGeneratedBackupImport,
} from '../generated/api';
import type { UserProfile } from '../types';
import { downloadBlob, saveAndroidDownload } from '../utils/fileDownload';
import { isAndroidOffline } from '../utils/offlineMode';
import { buildUserHeaders } from './apiClient';
import { getGeneratedApiClient } from './generatedApiClient';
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

const readDownloadFileName = (response: Response | undefined, fallbackName: string) => {
  const disposition = response?.headers.get('Content-Disposition') || '';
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

function backupErrorMessage(error: unknown, fallbackMessage: string) {
  const payload = (error && typeof error === 'object' ? error : null) as BackupErrorResponse | null;
  if (!payload) return error instanceof Error ? error.message : fallbackMessage;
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
      return payload.error ? `${fallbackMessage}（${payload.error}）` : (error instanceof Error ? error.message : fallbackMessage);
  }
}

async function triggerBlobDownload(blob: Blob, response: Response | undefined, fallbackName: string) {
  const name = readDownloadFileName(response, fallbackName);
  if (isAndroidOffline) {
    await saveAndroidDownload(blob, name);
  } else {
    downloadBlob(blob, name);
  }
  if (response?.headers.get('X-TRPG-Backup-Warnings') === 'missing_assets') {
    window.alert('备份已导出，但部分图片在服务器上缺失。请查看包内 warnings.json 清单，补齐图片后重新备份。');
  }
}

const emptyImportResult = (): BackupImportResult => ({
  packageType: 'backup', importedCount: 0, addedCount: 0, overwrittenCount: 0,
  skippedCount: 0, campaigns: [], skippedCampaigns: [],
});

export const backupService = {
  isBundleFile(file: File) {
    const lower = (file.name || '').toLowerCase();
    return lower.endsWith('.zip') || lower.endsWith('.trpgzip');
  },

  async listDocuments(user: UserProfile, signal: AbortSignal): Promise<CampaignAttachment[]> {
    try {
      const result = await listGeneratedBackupDocuments({
        client: getGeneratedApiClient(),
        headers: buildUserHeaders(user),
        signal,
      } as never);
      return (result.data ?? []) as unknown as CampaignAttachment[];
    } catch (error) {
      throw new Error(backupErrorMessage(error, '读取原文失败'));
    }
  },

  async exportCampaign(campaignId: string, user: UserProfile | null, includeAssets = true, documentIds: string[] = []) {
    try {
      const result = await exportGeneratedCampaignBackup({
        client: getGeneratedApiClient(),
        headers: buildUserHeaders(user),
        path: { campaignId },
        query: { includeAssets: includeAssets ? '1' : '0', documentIds: documentIds.join(',') },
        parseAs: 'blob',
      } as never) as unknown as { data?: Blob; response?: Response };
      await triggerBlobDownload(result.data as Blob, result.response, `campaign-${campaignId}.trpgzip`);
    } catch (error) {
      throw new Error(backupErrorMessage(error, '单模组备份导出失败'));
    }
  },

  async exportAll(user: UserProfile | null, includeAssets = true, documentIds: string[] = []) {
    try {
      const result = await exportGeneratedAllBackup({
        client: getGeneratedApiClient(),
        headers: buildUserHeaders(user),
        query: { includeAssets: includeAssets ? '1' : '0', documentIds: documentIds.join(',') },
        parseAs: 'blob',
      } as never) as unknown as { data?: Blob; response?: Response };
      await triggerBlobDownload(result.data as Blob, result.response, 'trpg-note-backup.trpgzip');
    } catch (error) {
      throw new Error(backupErrorMessage(error, '全量备份导出失败'));
    }
  },

  async previewBundle(file: File, user: UserProfile | null) {
    try {
      const result = await previewGeneratedBackupImport({
        client: getGeneratedApiClient(),
        headers: buildUserHeaders(user),
        body: { file } as unknown as Blob,
      });
      return (result.data ?? undefined) as unknown as BackupPreviewResult | undefined;
    } catch (error) {
      throw new Error(backupErrorMessage(error, '备份预览失败'));
    }
  },

  async importBundle(file: File, user: UserProfile | null, mode: BackupImportMode = 'add', targetCampaignId?: string, previewToken?: string) {
    const body = previewToken
      ? { previewToken, mode, targetCampaignId }
      : { file, mode, targetCampaignId };
    try {
      const result = await importGeneratedBackup({
        client: getGeneratedApiClient(),
        headers: buildUserHeaders(user),
        body: body as unknown as Blob,
      });
      return ((result.data as unknown) as BackupImportResult | undefined) ?? emptyImportResult();
    } catch (error) {
      const payload = (error && typeof error === 'object' ? error : null) as BackupErrorResponse | null;
      if (payload?.error === 'preview_expired' && previewToken) {
        try {
          const retry = await importGeneratedBackup({
            client: getGeneratedApiClient(),
            headers: buildUserHeaders(user),
            body: { file, mode, targetCampaignId } as unknown as Blob,
          });
          return ((retry.data as unknown) as BackupImportResult | undefined) ?? emptyImportResult();
        } catch (retryError) {
          throw new Error(backupErrorMessage(retryError, '备份导入失败'));
        }
      }
      throw new Error(backupErrorMessage(error, '备份导入失败'));
    }
  },
};
