import {
  getMindMapHistory as getGeneratedMindMapHistory,
  updateMindMapHistory as updateGeneratedMindMapHistory,
} from '../generated/api';
import type {
  MindMapHistoryDocument,
  MindMapHistoryState,
  UserProfile,
} from '../types';
import { normalizeMindMapCompatibility } from '../utils/mindMapCompatibility';
import { buildUserHeaders } from './apiClient';
import { getGeneratedApiClient } from './generatedApiClient';

interface MindMapHistoryErrorPayload {
  error?: string;
  history?: MindMapHistoryDocument;
}

const normalizeHistoryDocument = (
  document: MindMapHistoryDocument
): MindMapHistoryDocument => {
  const histories = Object.fromEntries(
    Object.entries(document.histories || {}).map(([mindMapId, history]) => [
      mindMapId,
      {
        past: Array.isArray(history?.past)
          ? history.past.map(normalizeMindMapCompatibility)
          : [],
        future: Array.isArray(history?.future)
          ? history.future.map(normalizeMindMapCompatibility)
          : [],
      },
    ])
  );
  return { ...document, histories };
};

export class MindMapHistoryConflictError extends Error {
  current: MindMapHistoryDocument;

  constructor(current: MindMapHistoryDocument) {
    super('思维导图/白板撤销历史已被其他会话更新。');
    this.name = 'MindMapHistoryConflictError';
    this.current = normalizeHistoryDocument(current);
  }
}

const handleHistoryError = (error: unknown): never => {
  const payload = (error && typeof error === 'object' ? error : null) as MindMapHistoryErrorPayload | null;
  if (payload?.history) {
    throw new MindMapHistoryConflictError(payload.history);
  }
  if (payload?.error === 'forbidden') {
    throw new Error('你没有权限读取或保存思维导图/白板撤销历史。');
  }
  if (payload?.error === 'conflict' && payload.history) {
    throw new MindMapHistoryConflictError(payload.history);
  }
  if (error instanceof Error) throw error;
  if (payload?.error) throw new Error(payload.error);
  throw new Error('撤销历史请求失败');
};

const unwrapHistory = (result: { data?: unknown }): MindMapHistoryDocument =>
  normalizeHistoryDocument(result.data as MindMapHistoryDocument);

export const mindMapHistoryService = {
  async load(
    campaignId: string,
    user: UserProfile | null
  ): Promise<MindMapHistoryDocument> {
    try {
      return unwrapHistory(await getGeneratedMindMapHistory({
        client: getGeneratedApiClient(),
        headers: buildUserHeaders(user, { campaignId }),
        path: { campaignId },
      }));
    } catch (error) {
      return handleHistoryError(error);
    }
  },

  async save(
    campaignId: string,
    user: UserProfile | null,
    histories: Record<string, MindMapHistoryState>,
    expectedVersion: number,
    keepalive = false
  ): Promise<MindMapHistoryDocument> {
    try {
      return unwrapHistory(await updateGeneratedMindMapHistory({
        client: getGeneratedApiClient(),
        headers: buildUserHeaders(user, { campaignId, includeJson: true }),
        path: { campaignId },
        body: { expectedVersion, histories },
        keepalive,
      } as never));
    } catch (error) {
      return handleHistoryError(error);
    }
  },
};
