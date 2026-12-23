import {
  endSessionTaskLease as endGeneratedSessionTaskLease,
  getSessionTasks as getGeneratedSessionTasks,
  refreshSessionTaskLease as refreshGeneratedSessionTaskLease,
  startSessionTaskLease as startGeneratedSessionTaskLease,
  updateSessionTasks as updateGeneratedSessionTasks,
} from '../generated/api';
import { CampaignMemberRole, SessionTask, SessionTaskBoardDocument, UserProfile } from '../types';
import { buildUserHeaders } from './apiClient';
import { callGeneratedCollaboration, type CollaborationErrorPayload } from './collaborationApi';
import { getGeneratedApiClient } from './generatedApiClient';

class SessionTaskBoardService {
  private messageFromPayload(
    payload: CollaborationErrorPayload<SessionTaskBoardDocument> | null,
    fallbackText: string,
    status: number
  ): string {
    if (!payload) return fallbackText || `HTTP ${status}`;
    if (payload.error === 'lease_conflict') {
      return `${payload.activeLease?.username || '其他人'} 正在编辑任务看板，请稍后再试`;
    }
    if (payload.error === 'lease_missing') return '当前编辑状态已失效，请重新进入编辑';
    if (payload.error === 'version_conflict') {
      return `内容已被更新，请刷新后重试（当前版本 ${payload.version ?? '未知'}）`;
    }
    if (payload.error === 'forbidden') return '你没有权限执行这个操作';
    if (payload.error === 'forbidden_delete') return '仅管理者可以删除任务';
    if (payload.error === 'forbidden_view') return 'GM 已将任务看板设置为 PL 不可查看';
    if (payload.error === 'forbidden_edit') return 'GM 已将任务看板设置为 PL 不可编辑';
    if (payload.error === 'missing_identity') return '当前用户信息缺失，请重新登录后再试';
    return payload.error?.trim() || fallbackText || `HTTP ${status}`;
  }

  private call<T>(run: () => Promise<{ data?: unknown }>, allowMissingLease = false) {
    return callGeneratedCollaboration<T, SessionTaskBoardDocument>(run, {
      remoteFieldNames: ['remoteDoc'],
      messageFromPayload: this.messageFromPayload.bind(this),
    }, allowMissingLease);
  }

  private options(user: UserProfile | null, campaignId: string, includeJson = false) {
    return {
      client: getGeneratedApiClient(),
      headers: buildUserHeaders(user, { campaignId, includeJson }),
    };
  }

  async getTaskBoard(campaignId: string, user: UserProfile | null): Promise<SessionTaskBoardDocument> {
    return this.call<SessionTaskBoardDocument>(() => getGeneratedSessionTasks({
      ...this.options(user, campaignId),
      path: { campaignId },
    }));
  }

  async saveTaskBoard(
    campaignId: string,
    user: UserProfile | null,
    payload: {
      tasks: SessionTask[];
      expectedVersion?: number;
      leaseStartedAt?: number | null;
      plCanView?: boolean;
      plCanEdit?: boolean;
    },
    keepalive = false
  ): Promise<SessionTaskBoardDocument> {
    return this.call<SessionTaskBoardDocument>(() => updateGeneratedSessionTasks({
      ...this.options(user, campaignId, true),
      path: { campaignId },
      body: payload,
      keepalive,
    } as never));
  }

  async startLease(campaignId: string, user: UserProfile | null, role: CampaignMemberRole): Promise<SessionTaskBoardDocument> {
    return this.call<SessionTaskBoardDocument>(() => startGeneratedSessionTaskLease({
      ...this.options(user, campaignId, true),
      path: { campaignId },
      body: { role },
    }));
  }

  async refreshLease(
    campaignId: string,
    user: UserProfile | null,
    role: CampaignMemberRole,
    leaseStartedAt?: number | null
  ): Promise<SessionTaskBoardDocument> {
    return this.call<SessionTaskBoardDocument>(() => refreshGeneratedSessionTaskLease({
      ...this.options(user, campaignId, true),
      path: { campaignId },
      body: { role, leaseStartedAt },
    }));
  }

  async endLease(
    campaignId: string,
    user: UserProfile | null,
    leaseStartedAt?: number | null,
    keepalive = false
  ): Promise<void> {
    await this.call<void>(() => endGeneratedSessionTaskLease({
      ...this.options(user, campaignId, true),
      path: { campaignId },
      body: { leaseStartedAt },
      keepalive,
    } as never), true);
  }
}

export const sessionTaskBoardService = new SessionTaskBoardService();
