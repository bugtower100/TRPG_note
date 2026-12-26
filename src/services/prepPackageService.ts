import { getPrepPackageCatalog } from '../generated/api';
import { getGeneratedApiClient } from './generatedApiClient';
import type { UserProfile } from '../types';
import { downloadResponse } from '../utils/fileDownload';
import { buildUserHeaders, readApiPayload } from './apiClient';

export interface PrepPackageCatalogItem { id: string; name: string; documentIds?: string[]; dependencies?: Array<{ key: string; id: string }> }
export interface PrepPackageCatalogCategory { key: string; label: string; items: PrepPackageCatalogItem[] }
const readDownloadFileName = (response: Response) => {
  const disposition = response.headers.get('Content-Disposition') || '';
  const encoded = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  if (encoded) {
    try { return decodeURIComponent(encoded); } catch { /* Use the fallback below. */ }
  }
  return `TRPG模组导出-${new Date().toISOString().slice(0, 10)}.trpgzip`;
};

const readError = async (response: Response, fallback: string) => {
  const { text, payload } = await readApiPayload<{ error?: string }>(response);
  switch (payload?.error) {
    case 'forbidden': return '只有 GM 和副 GM 可以导入或导出备团包。';
    case 'empty_selection': return '请至少选择一个要导出的条目。';
    case 'uncited_document':
    case 'not_found': return '所选条目的原文已变化，请刷新清单后重新选择。';
    case 'unsupported_package': return '这不是受支持的备团包，或包版本过新。';
    case 'invalid_zip':
    case 'invalid_package': return '备团包文件已损坏或格式不正确。';
    case 'empty_package': return '备团包中没有可导入的内容。';
    default: return text || fallback;
  }
};

export const prepPackageService = {
  async getCatalog(campaignId: string, user: UserProfile | null) {
    const { data, error } = await getPrepPackageCatalog({
      client: getGeneratedApiClient(),
      path: { campaignId },
      headers: buildUserHeaders(user, { campaignId }),
      throwOnError: false,
    });
    if (error) throw new Error(error.error === 'forbidden' ? '只有 GM 和副 GM 可以导入或导出备团包。' : '读取可导出内容失败。');
    return data.categories ?? [];
  },

  async exportPackage(campaignId: string, user: UserProfile | null, name: string, selections: Record<string, string[]>, documentIds: string[]) {
    const response = await fetch(`/api/prep-packages/campaigns/${encodeURIComponent(campaignId)}/export`, {
      method: 'POST',
      headers: buildUserHeaders(user, { campaignId, includeJson: true }),
      body: JSON.stringify({ name, selections, documentIds }),
    });
    if (!response.ok) throw new Error(await readError(response, '备团包导出失败。'));
    return downloadResponse(response, readDownloadFileName(response));
  },
};
