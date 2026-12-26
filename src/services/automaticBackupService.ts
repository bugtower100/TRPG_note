import { getAutomaticBackupStatus, updateAutomaticBackupSettings, runAutomaticBackupNow } from '../generated/api';
import { getGeneratedApiClient } from './generatedApiClient';
import type { UserProfile } from '../types';
import { buildUserHeaders } from './apiClient';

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

const options = (user: UserProfile) => ({
  client: getGeneratedApiClient(),
  headers: buildUserHeaders(user),
});

export const automaticBackupService = {
  async getStatus(user: UserProfile): Promise<AutomaticBackupStatus> {
    return (await getAutomaticBackupStatus(options(user))).data;
  },
  async updateSettings(user: UserProfile, settings: AutomaticBackupSettings): Promise<AutomaticBackupStatus> {
    return (await updateAutomaticBackupSettings({ ...options(user), body: settings })).data;
  },
  async runNow(user: UserProfile): Promise<AutomaticBackupFile> {
    return (await runAutomaticBackupNow(options(user))).data;
  },
};
