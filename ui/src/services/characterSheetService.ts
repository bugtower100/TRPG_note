import {
  createCharacterSheet as createGeneratedCharacterSheet,
  deleteCharacterSheet as deleteGeneratedCharacterSheet,
  getCharacterSheet as getGeneratedCharacterSheet,
  listCharacterSheets as listGeneratedCharacterSheets,
  previewCharacterSheetImport as previewGeneratedCharacterSheetImport,
  updateCharacterSheet as updateGeneratedCharacterSheet,
} from '../generated/api';
import type {
  CharacterSheetCreateRequest,
  CharacterSheetDocument,
  CharacterSheetImportPreview,
  CharacterSheetImportPreviewRequest,
  CharacterSheetSummary,
} from '../generated/api';
import type { UserProfile } from '../types';
import { buildUserHeaders } from './apiClient';
import { getGeneratedApiClient } from './generatedApiClient';

const mapSheetError = (payload: { error?: string; sheet?: CharacterSheetDocument } | null, status: number) => {
  switch (payload?.error) {
    case 'missing_identity':
      return '当前用户信息缺失，请重新登录后再试。';
    case 'forbidden':
      return '你没有权限访问或修改这张角色卡。';
    case 'not_found':
      return '角色卡不存在或已被删除。';
    case 'conflict':
      return '角色卡已被其他会话更新，请刷新后重试。';
    case 'database_error':
      return '后端数据处理失败，请稍后重试。';
    case 'empty_text':
      return '请先输入要识别的角色卡文本。';
    default:
      return payload?.error || `HTTP ${status}`;
  }
};

const unwrapGeneratedResponse = <T>(result: { data?: T; error?: unknown }): T => {
  if (result.error) {
    const payload = result.error as { error?: string; sheet?: CharacterSheetDocument; status?: number } | null;
    const status = typeof payload?.status === 'number' ? payload.status : 500;
    throw new Error(mapSheetError(payload, status));
  }
  return result.data as T;
};


export const characterSheetService = {
  async list(campaignId: string, user: UserProfile | null): Promise<CharacterSheetSummary[]> {
    return (unwrapGeneratedResponse(await listGeneratedCharacterSheets({
      client: getGeneratedApiClient(),
      headers: buildUserHeaders(user, { campaignId }),
      path: { campaignId },
    })) ?? []) as CharacterSheetSummary[];
  },

  async get(campaignId: string, sheetId: string, user: UserProfile | null): Promise<CharacterSheetDocument> {
    return unwrapGeneratedResponse(await getGeneratedCharacterSheet({
      client: getGeneratedApiClient(),
      headers: buildUserHeaders(user, { campaignId }),
      path: { campaignId, sheetId },
    })) as CharacterSheetDocument;
  },

  async create(
    campaignId: string,
    payload: CharacterSheetCreateRequest,
    user: UserProfile | null
  ): Promise<CharacterSheetDocument> {
    return unwrapGeneratedResponse(await createGeneratedCharacterSheet({
      client: getGeneratedApiClient(),
      headers: buildUserHeaders(user, { campaignId, includeJson: true }),
      path: { campaignId },
      body: payload,
    })) as CharacterSheetDocument;
  },

  async previewImport(
    campaignId: string,
    payload: CharacterSheetImportPreviewRequest,
    user: UserProfile | null
  ): Promise<CharacterSheetImportPreview> {
    try {
      return unwrapGeneratedResponse(await previewGeneratedCharacterSheetImport({
        client: getGeneratedApiClient(),
        headers: buildUserHeaders(user, { campaignId, includeJson: true }),
        path: { campaignId },
        body: payload,
      })) as CharacterSheetImportPreview;
    } catch (error) {
      const payload = (error && typeof error === 'object' ? error : null) as { error?: string; sheet?: CharacterSheetDocument; status?: number } | null;
      const status = typeof payload?.status === 'number' ? payload.status : 500;
      throw new Error(mapSheetError(payload, status));
    }
  },

  async update(
    campaignId: string,
    sheet: CharacterSheetDocument,
    user: UserProfile | null
  ): Promise<CharacterSheetDocument> {
    return unwrapGeneratedResponse(await updateGeneratedCharacterSheet({
      client: getGeneratedApiClient(),
      headers: buildUserHeaders(user, { campaignId, includeJson: true }),
      path: { campaignId, sheetId: sheet.id },
      body: {
        expectedVersion: sheet.version,
        sheet,
      },
    })) as CharacterSheetDocument;
  },

  async remove(campaignId: string, sheetId: string, user: UserProfile | null): Promise<void> {
    unwrapGeneratedResponse(await deleteGeneratedCharacterSheet({
      client: getGeneratedApiClient(),
      headers: buildUserHeaders(user, { campaignId }),
      path: { campaignId, sheetId },
    }));
  },
};
