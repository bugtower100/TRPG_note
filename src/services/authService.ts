import {
  getAuthStatus,
  importLegacyUsers,
  login,
  logout,
  register,
  updateAuthMode,
  updateAuthPassword,
  type GetAuthStatusResponse,
  type LoginResponse,
} from '../generated/api';
import type { UserProfile } from '../types';
import { getGeneratedApiClient } from './generatedApiClient';
import { buildUserHeaders } from './apiClient';

export type AuthMode = 'local' | 'shared';

const authErrors: Record<string, string> = {
  invalid_credentials: '用户名或密码不正确。',
  username_exists: '这个用户名已被使用，请直接登录或更换用户名。',
  invalid_username: '用户名应为 1 到 50 个字符。',
  weak_password: '密码至少需要 4 个字符，最多 72 个 UTF-8 字节。',
  password_required: '共享模式需要密码。旧免密档案请在服务器本机或使用管理密钥设置密码。',
  unauthorized: '登录状态已失效，请重新登录。',
  rate_limited: '尝试次数过多，请稍后再试。',
  cross_site_request: '请求来源校验失败，请检查访问地址。',
  session_changed: '当前账号已在其他页面切换，请刷新页面。',
  invalid_admin_token: '服务器管理密钥不正确。',
  admin_required: '请从服务器本机操作或提供管理密钥。',
  local_mode_only: '请在服务器本机操作。',
  legacy_conflict: '旧档案与服务器账号冲突，请核对账号和模组归属。',
  invalid_legacy_user: '旧档案格式无效，请检查浏览器中的旧账号记录。',
};

export const authError = (error: unknown, fallback: string) => {
  const code = (error as { error?: string } | null)?.error;
  return (code && authErrors[code]) || (error instanceof Error && error.message) || fallback;
};

export const userProfile = (user: LoginResponse): UserProfile => ({
  id: user.id,
  username: user.username,
  role: 'GM',
  lastActive: user.lastActive,
  passwordConfigured: user.passwordConfigured,
  canManageBackups: user.canManageBackups,
});

const options = () => ({ client: getGeneratedApiClient(), throwOnError: true as const });

export async function importLegacyProfiles(adminToken?: string) {
  const raw = localStorage.getItem('trpg_users');
  if (raw === null) return false;
  let records;
  try {
    records = JSON.parse(raw);
  } catch {
    throw new Error(authErrors.invalid_legacy_user);
  }
  if (!Array.isArray(records)) throw new Error(authErrors.invalid_legacy_user);
  if (records.length === 0) return false;
  const users = records.map((record) => {
    if (typeof record?.id !== 'string' || !record.id || typeof record.username !== 'string' || !record.username.trim()
      || (record.loginPasswordHash != null && typeof record.loginPasswordHash !== 'string')) {
      throw new Error(authErrors.invalid_legacy_user);
    }
    return { id: record.id, username: record.username, passwordHash: record.loginPasswordHash || '' };
  });
  const { data } = await importLegacyUsers({ ...options(), body: { users, adminToken } });
  if (data.imported !== users.length) throw new Error('服务器未确认全部旧档案，请重试。');
  // A second tab may have added a profile while this request was in progress.
  if (localStorage.getItem('trpg_users') === raw) {
    localStorage.removeItem('trpg_users');
    localStorage.removeItem('trpg_current_user');
  }
  return true;
}

export const authService = {
  async status(): Promise<GetAuthStatusResponse> {
    const { data } = await getAuthStatus({ ...options(), cache: 'no-store' });
    return data;
  },

  async login(username: string, password: string, createAccount = false, adminToken?: string) {
    if (adminToken) await importLegacyProfiles(adminToken);
    const authenticate = createAccount ? register : login;
    const { data } = await authenticate({ ...options(), body: { username, password, adminToken } });
    return userProfile(data);
  },

  async logout(user: UserProfile) {
    await logout({ ...options(), headers: buildUserHeaders(user) });
  },

  async updatePassword(user: UserProfile, password: string) {
    const { data } = await updateAuthPassword({ ...options(), headers: buildUserHeaders(user), body: { password } });
    return userProfile(data);
  },

  async updateMode(user: UserProfile, mode: AuthMode) {
    const { data } = await updateAuthMode({ ...options(), headers: buildUserHeaders(user), body: { mode } });
    return data;
  },
};
