import {
  getRecycleBin as getGeneratedRecycleBin,
  restoreRecycleBinItem as restoreGeneratedRecycleBinItem,
} from '../generated/api';
import type { BaseEntity, GraphEntityType, UserProfile } from '../types';
import { buildUserHeaders } from './apiClient';
import { getGeneratedApiClient } from './generatedApiClient';

export interface RecycleBinItem {
  id: string;
  entityType: GraphEntityType;
  entity: BaseEntity;
  deletedAt: number;
}

export interface RecycleBinDocument {
  retentionDays: number;
  version: number;
  items: RecycleBinItem[];
}

export interface RecycleBinAction {
  action?: 'restore' | 'delete' | 'settings';
  itemId?: string;
  retentionDays?: number;
  expectedVersion?: number;
}

const unwrapError = (error: unknown, fallback: string): never => {
  const payload = (error && typeof error === 'object' ? error : null) as { error?: string } | null;
  throw new Error(payload?.error || (error instanceof Error ? error.message : fallback));
};

export const recycleBinService = {
  async get(campaignId: string, user: UserProfile | null): Promise<RecycleBinDocument> {
    try {
      const result = await getGeneratedRecycleBin({
        client: getGeneratedApiClient(),
        headers: buildUserHeaders(user, { campaignId }),
        path: { campaignId },
      });
      return (result.data ?? { retentionDays: 3, version: 0, items: [] }) as unknown as RecycleBinDocument;
    } catch (error) {
      return unwrapError(error, '回收站操作失败');
    }
  },
  async post(campaignId: string, user: UserProfile | null, body: RecycleBinAction): Promise<RecycleBinDocument> {
    try {
      const result = await restoreGeneratedRecycleBinItem({
        client: getGeneratedApiClient(),
        headers: buildUserHeaders(user, { campaignId, includeJson: true }),
        path: { campaignId },
        body: { ...body },
      });
      return (result.data ?? { retentionDays: 3, version: 0, items: [] }) as unknown as RecycleBinDocument;
    } catch (error) {
      return unwrapError(error, '回收站操作失败');
    }
  },
};
