import {
  createTeamNote as createGeneratedTeamNote,
  deleteTeamNote as deleteGeneratedTeamNote,
  endTeamNoteLease as endGeneratedTeamNoteLease,
  getCampaignConfig as getGeneratedCampaignConfig,
  listPublicCampaigns as listGeneratedPublicCampaigns,
  listTeamNotes as listGeneratedTeamNotes,
  refreshTeamNoteLease as refreshGeneratedTeamNoteLease,
  removeCampaignMember as removeGeneratedCampaignMember,
  reorderTeamNotes as reorderGeneratedTeamNotes,
  setTeamNoteOrderLock as setGeneratedTeamNoteOrderLock,
  startTeamNoteLease as startGeneratedTeamNoteLease,
  updateCampaignConfig as updateGeneratedCampaignConfig,
  updateCampaignMemberRole as updateGeneratedCampaignMemberRole,
  updateTeamNote as updateGeneratedTeamNote,
} from '../generated/api';
import { CampaignConfig, CampaignMemberRole, CampaignVisibility, PublicCampaignSummary, TeamNoteDocument, UserProfile } from '../types';
import { buildUserHeaders } from './apiClient';
import {
  callGeneratedCollaboration,
  type CollaborationErrorPayload,
} from './collaborationApi';
import { getGeneratedApiClient } from './generatedApiClient';

class TeamNotesService {
  private messageFromPayload(
    payload: CollaborationErrorPayload<TeamNoteDocument> | null,
    fallbackText: string,
    status: number
  ): string {
    if (!payload) return fallbackText || `HTTP ${status}`;
    if (payload.error === 'lease_conflict') {
      const username = payload.activeLease?.username || '其他人';
      return `${username} 正在编辑这条团队笔记，请稍后再试`;
    }
    if (payload.error === 'lease_missing') return '当前编辑状态已失效，请重新进入编辑';
    if (payload.error === 'version_conflict') {
      return `内容已被更新，请刷新后重试（当前版本 ${payload.version ?? '未知'}）`;
    }
    if (payload.error === 'forbidden') return '你没有权限执行这个操作';
    if (payload.error === 'join_password_required') return '进入密码错误或未提供，请重新输入。';
    if (payload.error === 'not_found') return '目标团队笔记不存在或已被删除';
    if (payload.error === 'missing_identity') return '当前用户信息缺失，请重新登录后再试';
    return payload.error?.trim() || fallbackText || `HTTP ${status}`;
  }

  private call<T>(run: () => Promise<{ data?: unknown }>, allowMissingLease = false) {
    return callGeneratedCollaboration<T, TeamNoteDocument>(run, {
      remoteFieldNames: ['remoteNote'],
      messageFromPayload: this.messageFromPayload.bind(this),
    }, allowMissingLease);
  }

  private options(user: UserProfile | null, campaignId: string, includeJson = false) {
    return {
      client: getGeneratedApiClient(),
      headers: buildUserHeaders(user, { campaignId, includeJson }),
    };
  }

  async getConfig(campaignId: string, user: UserProfile | null): Promise<CampaignConfig> {
    return this.call<CampaignConfig>(() => getGeneratedCampaignConfig({
      ...this.options(user, campaignId),
      path: { campaignId },
    }));
  }

  async updateConfig(
    campaignId: string,
    user: UserProfile | null,
    payload: {
      visibility?: CampaignVisibility;
      name?: string;
      description?: string;
      lastModified?: number;
      joinPassword?: string;
      clearJoinPassword?: boolean;
    }
  ): Promise<CampaignConfig> {
    return this.call<CampaignConfig>(() => updateGeneratedCampaignConfig({
      ...this.options(user, campaignId, true),
      path: { campaignId },
      body: payload,
    }));
  }

  async removeMember(campaignId: string, memberUserId: string, user: UserProfile | null): Promise<CampaignConfig> {
    return this.call<CampaignConfig>(() => removeGeneratedCampaignMember({
      ...this.options(user, campaignId),
      path: { campaignId, memberUserId },
    }));
  }

  async updateMemberRole(
    campaignId: string,
    memberUserId: string,
    role: CampaignMemberRole,
    user: UserProfile | null
  ): Promise<CampaignConfig> {
    return this.call<CampaignConfig>(() => updateGeneratedCampaignMemberRole({
      ...this.options(user, campaignId, true),
      path: { campaignId, memberUserId },
      body: { role },
    }));
  }

  async listTeamNotes(campaignId: string, user: UserProfile | null): Promise<TeamNoteDocument[]> {
    return this.call<TeamNoteDocument[]>(() => listGeneratedTeamNotes({
      ...this.options(user, campaignId),
      path: { campaignId },
    }));
  }

  async createTeamNote(campaignId: string, user: UserProfile | null, title: string): Promise<TeamNoteDocument> {
    return this.call<TeamNoteDocument>(() => createGeneratedTeamNote({
      ...this.options(user, campaignId, true),
      path: { campaignId },
      body: { title },
    }));
  }

  async saveTeamNote(
    campaignId: string,
    noteId: string,
    user: UserProfile | null,
    payload: { title: string; content: string; expectedVersion?: number; leaseStartedAt?: number | null },
    keepalive = false
  ): Promise<TeamNoteDocument> {
    return this.call<TeamNoteDocument>(() => updateGeneratedTeamNote({
      ...this.options(user, campaignId, true),
      path: { campaignId, noteId },
      body: payload,
      keepalive,
    } as never));
  }

  async setTeamNoteOrderLock(
    campaignId: string,
    noteId: string,
    user: UserProfile | null,
    locked: boolean
  ): Promise<TeamNoteDocument> {
    return this.call<TeamNoteDocument>(() => setGeneratedTeamNoteOrderLock({
      ...this.options(user, campaignId, true),
      path: { campaignId, noteId },
      body: { locked },
    }));
  }

  async reorderTeamNotes(
    campaignId: string,
    user: UserProfile | null,
    orderedIds: string[]
  ): Promise<TeamNoteDocument[]> {
    return this.call<TeamNoteDocument[]>(() => reorderGeneratedTeamNotes({
      ...this.options(user, campaignId, true),
      path: { campaignId },
      body: { orderedIds },
    }));
  }

  async startLease(campaignId: string, noteId: string, user: UserProfile | null, role: CampaignMemberRole): Promise<TeamNoteDocument> {
    return this.call<TeamNoteDocument>(() => startGeneratedTeamNoteLease({
      ...this.options(user, campaignId, true),
      path: { campaignId, noteId },
      body: { role },
    }));
  }

  async refreshLease(
    campaignId: string,
    noteId: string,
    user: UserProfile | null,
    role: CampaignMemberRole,
    leaseStartedAt?: number | null
  ): Promise<TeamNoteDocument> {
    return this.call<TeamNoteDocument>(() => refreshGeneratedTeamNoteLease({
      ...this.options(user, campaignId, true),
      path: { campaignId, noteId },
      body: { role, leaseStartedAt },
    }));
  }

  async endLease(
    campaignId: string,
    noteId: string,
    user: UserProfile | null,
    leaseStartedAt?: number | null,
    keepalive = false
  ): Promise<void> {
    await this.call<void>(() => endGeneratedTeamNoteLease({
      ...this.options(user, campaignId, true),
      path: { campaignId, noteId },
      body: { leaseStartedAt },
      keepalive,
    } as never), true);
  }

  async deleteTeamNote(campaignId: string, noteId: string, user: UserProfile | null): Promise<void> {
    await this.call<void>(() => deleteGeneratedTeamNote({
      ...this.options(user, campaignId),
      path: { campaignId, noteId },
    }));
  }

  async listPublicCampaigns(user: UserProfile | null): Promise<PublicCampaignSummary[]> {
    return this.call<PublicCampaignSummary[]>(() => listGeneratedPublicCampaigns({
      client: getGeneratedApiClient(),
      headers: buildUserHeaders(user),
    }));
  }
}

export const teamNotesService = new TeamNotesService();
