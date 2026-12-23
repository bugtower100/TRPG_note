import {
  exportPrepPackage as exportGeneratedPrepPackage,
  getPrepPackageCatalog as getGeneratedPrepPackageCatalog,
} from '../generated/api';
import type { UserProfile } from '../types';
import { downloadBlob, saveAndroidDownload } from '../utils/fileDownload';
import { isAndroidOffline } from '../utils/offlineMode';
import { buildUserHeaders } from './apiClient';
import { getGeneratedApiClient } from './generatedApiClient';

export interface PrepPackageCatalogItem { id: string; name: string; documentIds?: string[]; dependencies?: Array<{ key: string; id: string }> }
export interface PrepPackageCatalogCategory { key: string; label: string; items: PrepPackageCatalogItem[] }

const readDownloadFileName = (response: Response | undefined) => {
  const disposition = response?.headers.get('Content-Disposition') || '';
  const encoded = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  if (encoded) {
    try { return decodeURIComponent(encoded); } catch { /* Use the fallback below. */ }
  }
  return `TRPG模组导出-${new Date().toISOString().slice(0, 10)}.trpgzip`;
};

const readErrorPayload = (error: unknown, fallback: string) => {
  const payload = (error && typeof error === 'object' ? error : null) as { error?: string } | null;
  switch (payload?.error) {
    case 'forbidden': return '只有 GM 和副 GM 可以导入或导出备团包。';
    case 'empty_selection': return '请至少选择一个要导出的条目。';
    case 'uncited_document':
    case 'not_found': return '所选条目的原文已变化，请刷新清单后重新选择。';
    case 'unsupported_package': return '这不是受支持的备团包，或包版本过新。';
    case 'invalid_zip':
    case 'invalid_package': return '备团包文件已损坏或格式不正确。';
    case 'empty_package': return '备团包中没有可导入的内容。';
    default: return payload?.error || (error instanceof Error ? error.message : fallback);
  }
};

export const prepPackageService = {
  async getCatalog(campaignId: string, user: UserProfile | null) {
    try {
      const result = await getGeneratedPrepPackageCatalog({
        client: getGeneratedApiClient(),
        headers: buildUserHeaders(user, { campaignId }),
        path: { campaignId },
      });
      const payload = (result.data ?? {}) as { categories?: PrepPackageCatalogCategory[] };
      return payload.categories ?? [];
    } catch (error) {
      throw new Error(readErrorPayload(error, '读取可导出内容失败。'));
    }
  },

  async exportPackage(campaignId: string, user: UserProfile | null, name: string, selections: Record<string, string[]>, documentIds: string[]) {
    try {
      const result = await exportGeneratedPrepPackage({
        client: getGeneratedApiClient(),
        headers: buildUserHeaders(user, { campaignId, includeJson: true }),
        path: { campaignId },
        body: { name, selections, documentIds },
        parseAs: 'blob',
      } as never) as unknown as { data?: Blob; response?: Response };
      const blob = result.data as Blob;
      const fileName = readDownloadFileName(result.response);
      if (isAndroidOffline) {
        void saveAndroidDownload(blob, fileName).catch((error: Error) => window.alert(error.message));
      } else {
        downloadBlob(blob, fileName);
      }
      return undefined;
    } catch (error) {
      throw new Error(readErrorPayload(error, '备团包导出失败。'));
    }
  },
};
