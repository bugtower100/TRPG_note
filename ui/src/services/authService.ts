import {
  getAuthMe as getGeneratedAuthMe,
  getAuthStatus as getGeneratedAuthStatus,
  importLegacyUsers as importGeneratedLegacyUsers,
  login as generatedLogin,
  logout as generatedLogout,
  register as generatedRegister,
  updateAuthPassword as updateGeneratedAuthPassword,
} from '../generated/api';
import type { UserProfile } from '../types';
import { getGeneratedApiClient } from './generatedApiClient';

export type AuthMode = 'local' | 'shared';

export interface AuthProfile {
  id: string;
  username: string;
  hasPassword: boolean;
}

export interface AuthStatus {
  mode: AuthMode;
  profiles: AuthProfile[];
  user?: UserProfile | null;
}

export interface LegacyUserRecord {
  id?: string;
  username: string;
  loginPasswordHash?: string;
}

const errorMessage = (error: unknown, fallback: string): string => {
  const payload = (error && typeof error === 'object' ? error : null) as { error?: string } | null;
  switch (payload?.error) {
    case 'invalid_credentials':
      return '用户名或密码不正确。';
    case 'username_exists':
      return '这个用户名已经被使用。';
    case 'weak_password':
      return '密码至少需要 4 位。';
    case 'invalid_username':
      return '请输入 1 到 50 个字符的用户名。';
    case 'invalid_payload':
      return '提交的登录信息不完整。';
    case 'rate_limited':
      return '尝试次数过多，请稍后再试。';
    case 'unauthorized':
      return '登录状态已失效，请重新登录。';
    case 'cross_site_request':
      return '请求来源校验失败，请刷新页面后重试。';
    case 'local_mode_only':
      return '只有本机模式可以导入旧账号。';
    default:
      return payload?.error || (error instanceof Error && error.message) || fallback;
  }
};

const toUserProfile = (user: {
  id: string;
  username: string;
  role?: string;
  lastActive?: number;
  passwordConfigured?: boolean;
}): UserProfile => ({
  id: user.id,
  username: user.username,
  role: 'GM',
  lastActive: typeof user.lastActive === 'number' ? user.lastActive : Date.now(),
  passwordConfigured: Boolean(user.passwordConfigured),
});

const unwrapUser = (result: { data?: unknown }, fallback: string): UserProfile => {
  const data = result.data as {
    id?: string; username?: string; role?: string; lastActive?: number; passwordConfigured?: boolean;
  } | undefined;
  if (!data?.id || !data?.username) {
    throw new Error(fallback);
  }
  return toUserProfile({ ...data, id: data.id, username: data.username });
};

export const authService = {
  async status(): Promise<AuthStatus> {
    try {
      const result = await getGeneratedAuthStatus({ client: getGeneratedApiClient() });
      const data = (result.data ?? { mode: 'local', profiles: [] }) as unknown as {
        mode?: AuthMode;
        profiles?: AuthProfile[];
        user?: { id?: string; username?: string; passwordConfigured?: boolean; lastActive?: number } | null;
      };
      return {
        mode: data.mode === 'shared' ? 'shared' : 'local',
        profiles: Array.isArray(data.profiles) ? data.profiles : [],
        user: data.user?.id && data.user?.username ? toUserProfile({ ...data.user, id: data.user.id, username: data.user.username }) : null,
      };
    } catch (error) {
      throw new Error(errorMessage(error, '无法读取登录状态。'));
    }
  },

  async me(): Promise<UserProfile | null> {
    try {
      const result = await getGeneratedAuthMe({ client: getGeneratedApiClient() });
      return unwrapUser(result, '登录状态已失效');
    } catch (error) {
      const payload = (error && typeof error === 'object' ? error : null) as { error?: string } | null;
      if (payload?.error === 'unauthorized') return null;
      return null;
    }
  },

  async login(username: string, password = ''): Promise<UserProfile> {
    try {
      const result = await generatedLogin({
        client: getGeneratedApiClient(),
        body: { username, password },
      });
      return unwrapUser(result, '登录失败');
    } catch (error) {
      throw new Error(errorMessage(error, '登录失败，请稍后重试。'));
    }
  },

  async register(username: string, password: string): Promise<UserProfile> {
    try {
      const result = await generatedRegister({
        client: getGeneratedApiClient(),
        body: { username, password },
      });
      return unwrapUser(result, '注册失败');
    } catch (error) {
      throw new Error(errorMessage(error, '注册失败，请稍后重试。'));
    }
  },

  async logout(): Promise<void> {
    try {
      await generatedLogout({ client: getGeneratedApiClient() });
    } catch {
      /* Cookie/session may already be gone. */
    }
  },

  async updatePassword(password: string): Promise<UserProfile> {
    try {
      const result = await updateGeneratedAuthPassword({
        client: getGeneratedApiClient(),
        body: { password },
      });
      return unwrapUser(result, '密码保存失败');
    } catch (error) {
      throw new Error(errorMessage(error, '密码保存失败，请重新登录后再试。'));
    }
  },

  async importLegacy(users: LegacyUserRecord[]): Promise<number> {
    try {
      const result = await importGeneratedLegacyUsers({
        client: getGeneratedApiClient(),
        body: {
          users: users.map((user) => ({
            id: user.id || '',
            username: user.username,
            passwordHash: user.loginPasswordHash || '',
          })),
        },
      });
      return Number((result.data as { imported?: number } | undefined)?.imported ?? 0);
    } catch {
      return 0;
    }
  },
};
