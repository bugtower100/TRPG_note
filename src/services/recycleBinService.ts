import { getRecycleBin, restoreRecycleBinItem, type RecycleBinRequest } from '../generated/api';
import type { UserProfile } from '../types';
import { buildUserHeaders } from './apiClient';
import { getGeneratedApiClient } from './generatedApiClient';

export async function requestRecycleBin(campaignId: string, user: UserProfile, body?: RecycleBinRequest) {
  const options = {
    client: getGeneratedApiClient(),
    headers: buildUserHeaders(user, { campaignId }),
    path: { campaignId },
  };
  try {
    const { data } = body
      ? await restoreRecycleBinItem({ ...options, body })
      : await getRecycleBin(options);
    if (!data || !Number.isInteger(data.version) || !Number.isInteger(data.retentionDays)
      || (data.items != null && !Array.isArray(data.items))) {
      throw new Error('回收站接口未返回有效的 JSON，请检查后端版本及 API 代理配置。');
    }
    return { ...data, items: data.items ?? [] };
  } catch (error) {
    if (error instanceof Error) throw error;
    const failure = error as { status?: number; error?: string; plainText?: boolean };
    if (failure?.status === 404 && (!failure.error || failure.plainText)) {
      throw new Error('当前后端未提供回收站接口，请更新并重启配套的 EXE；若使用开发前端，请检查 API 代理指向。');
    }
    throw new Error(failure?.error || '回收站操作失败');
  }
}
