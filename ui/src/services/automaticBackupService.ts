import {
  getAutomaticBackupStatus as getGeneratedAutomaticBackupStatus,
  runAutomaticBackupNow as runGeneratedAutomaticBackupNow,
  updateAutomaticBackupSettings as updateGeneratedAutomaticBackupSettings,
} from '../generated/api';
import type { UserProfile } from '../types';
import { buildUserHeaders } from './apiClient';
import { getGeneratedApiClient } from './generatedApiClient';

export interface AutomaticBackupSettings {
  enabled: boolean;
  intervalMinutes: number;
  retentionDays: number;
  maxBackups: number;
}

export interface AutomaticBackupFile {
  name: string;
  sizeBytes: number;
  createdAt: number;
}

export interface AutomaticBackupStatus {
  settings: AutomaticBackupSettings;
  backupDir: string;
  files: AutomaticBackupFile[];
  lastBackupAt?: number;
  nextBackupAt?: number;
  lastError?: string;
}

const unwrap = <T>(result: { data?: unknown }, fallback: string): T => {
  if (result.data && typeof result.data === 'object') {
    return result.data as T;
  }
  return result.data as T;
};

const rethrow = (error: unknown, fallback: string): never => {
  const payload = (error && typeof error === 'object' ? error : null) as { error?: string } | null;
  throw new Error(payload?.error || (error instanceof Error ? error.message : fallback));
};

const options = (user: UserProfile, includeJson = false) => ({
  client: getGeneratedApiClient(),
  headers: buildUserHeaders(user, { includeJson }),
});

export const automaticBackupService = {
  async getStatus(user: UserProfile): Promise<AutomaticBackupStatus> {
    try {
      return unwrap<AutomaticBackupStatus>(await getGeneratedAutomaticBackupStatus(options(user)), '自动备份请求失败');
    } catch (error) {
      return rethrow(error, '自动备份请求失败');
    }
  },
  async updateSettings(user: UserProfile, settings: AutomaticBackupSettings): Promise<AutomaticBackupStatus> {
    try {
      return unwrap<AutomaticBackupStatus>(await updateGeneratedAutomaticBackupSettings({
        ...options(user, true),
        body: { ...settings },
      }), '自动备份请求失败');
    } catch (error) {
      return rethrow(error, '自动备份请求失败');
    }
  },
  async runNow(user: UserProfile): Promise<AutomaticBackupFile> {
    try {
      return unwrap<AutomaticBackupFile>(await runGeneratedAutomaticBackupNow(options(user)), '自动备份请求失败');
    } catch (error) {
      return rethrow(error, '自动备份请求失败');
    }
  },
};
