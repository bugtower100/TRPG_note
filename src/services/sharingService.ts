import {
  type SharedEntitySnapshot,
  createCampaignShare as createGeneratedCampaignShare,
  deleteCampaignShare as deleteGeneratedCampaignShare,
  endCampaignShareLease as endGeneratedCampaignShareLease,
  getCampaignConfig as getGeneratedCampaignConfig,
  listCampaignShares as listGeneratedCampaignShares,
  refreshCampaignShareLease as refreshGeneratedCampaignShareLease,
  startCampaignShareLease as startGeneratedCampaignShareLease,
  updateCampaignShareContent as updateGeneratedCampaignShareContent,
} from '../generated/api';
import { CampaignConfig, GraphEntityType, SharedEntityRecord, SharedPermission, ShareScope, UserProfile } from '../types';
import { buildUserHeaders } from './apiClient';
import { callGeneratedCollaboration, type CollaborationErrorPayload } from './collaborationApi';
import { getGeneratedApiClient } from './generatedApiClient';

class SharingService {
  private messageFromPayload(
    payload: CollaborationErrorPayload<SharedEntityRecord> | null,
    fallbackText: string,
    status: number
  ): string {
    if (!payload) return fallbackText || `HTTP ${status}`;
    if (payload.error === 'lease_conflict') {
      return `${payload.activeLease?.username || '其他人'} 正在编辑这条共享内容，请稍后再试`;
    }
    if (payload.error === 'lease_missing') return '当前共享编辑状态已失效，请重新进入编辑';
    if (payload.error === 'version_conflict') {
      return `共享内容已更新，请刷新后重试（当前版本 ${payload.version ?? '未知'}）`;
    }
    if (payload.error === 'unsupported_scope') return '当前共享内容暂不支持协作编辑';
    return payload.error?.trim() || fallbackText || `HTTP ${status}`;
  }

  private call<T>(run: () => Promise<{ data?: unknown }>, allowMissingLease = false) {
    return callGeneratedCollaboration<T, SharedEntityRecord>(run, {
      remoteFieldNames: ['remoteShare'],
      messageFromPayload: this.messageFromPayload.bind(this),
    }, allowMissingLease);
  }

  private options(user: UserProfile | null, campaignId: string, includeJson = false) {
    return {
      client: getGeneratedApiClient(),
      headers: buildUserHeaders(user, { campaignId, includeJson }),
    };
  }

  async listReceivedShares(campaignId: string, user: UserProfile | null): Promise<SharedEntityRecord[]> {
    return (await this.call<SharedEntityRecord[]>(() => listGeneratedCampaignShares({
      ...this.options(user, campaignId),
      path: { campaignId },
      query: { view: 'received' },
    }))) ?? [];
  }

  async listManagedShares(campaignId: string, user: UserProfile | null): Promise<SharedEntityRecord[]> {
    return (await this.call<SharedEntityRecord[]>(() => listGeneratedCampaignShares({
      ...this.options(user, campaignId),
      path: { campaignId },
      query: { view: 'managed' },
    }))) ?? [];
  }

  async createShare(
    campaignId: string,
    user: UserProfile | null,
    payload: {
      entityType: GraphEntityType;
      entityId: string;
      entityName: string;
      scope: ShareScope;
      scopeId?: string;
      permission: SharedPermission;
      targetUserIds: string[];
      snapshot: SharedEntitySnapshot;
    }
  ): Promise<SharedEntityRecord[]> {
    return this.call<SharedEntityRecord[]>(() => createGeneratedCampaignShare({
      ...this.options(user, campaignId, true),
      path: { campaignId },
      body: payload,
    }));
  }

  async revokeShare(campaignId: string, shareId: string, user: UserProfile | null): Promise<void> {
    await this.call<void>(() => deleteGeneratedCampaignShare({
      ...this.options(user, campaignId),
      path: { campaignId, shareId },
    }));
  }

  async getCampaignConfig(campaignId: string, user: UserProfile | null): Promise<CampaignConfig> {
    return this.call<CampaignConfig>(() => getGeneratedCampaignConfig({
      ...this.options(user, campaignId),
      path: { campaignId },
    }));
  }

  async startShareLease(campaignId: string, shareId: string, user: UserProfile | null): Promise<SharedEntityRecord> {
    return this.call<SharedEntityRecord>(() => startGeneratedCampaignShareLease({
      ...this.options(user, campaignId),
      path: { campaignId, shareId },
    }));
  }

  async refreshShareLease(
    campaignId: string,
    shareId: string,
    user: UserProfile | null,
    leaseStartedAt?: number | null
  ): Promise<SharedEntityRecord> {
    return this.call<SharedEntityRecord>(() => refreshGeneratedCampaignShareLease({
      ...this.options(user, campaignId, true),
      path: { campaignId, shareId },
      body: { leaseStartedAt },
    }));
  }

  async endShareLease(
    campaignId: string,
    shareId: string,
    user: UserProfile | null,
    leaseStartedAt?: number | null,
    keepalive = false
  ): Promise<void> {
    await this.call<void>(() => endGeneratedCampaignShareLease({
      ...this.options(user, campaignId, true),
      path: { campaignId, shareId },
      body: { leaseStartedAt },
      keepalive,
    }), true);
  }

  async saveShareContent(
    campaignId: string,
    shareId: string,
    user: UserProfile | null,
    payload: {
      content?: string;
      sectionItems?: Array<Record<string, unknown>>;
      subItem?: Record<string, unknown> | null;
      details?: string;
      timelineEvents?: Array<Record<string, unknown>>;
      allSections?: Array<Record<string, unknown>>;
      expectedVersion?: number;
      leaseStartedAt?: number | null;
    },
    keepalive = false
  ): Promise<SharedEntityRecord> {
    return this.call<SharedEntityRecord>(() => updateGeneratedCampaignShareContent({
      ...this.options(user, campaignId, true),
      path: { campaignId, shareId },
      body: payload,
      keepalive,
    }));
  }
}

export const sharingService = new SharingService();
