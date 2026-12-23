import type { BaseEntity, CampaignData } from '../types';
import { downloadBlob } from '../utils/fileDownload';
import { v4 as uuidv4 } from 'uuid';

export const DEFAULT_CAMPAIGN_DATA: CampaignData = {
  meta: {
    formatVersion: '1.0',
    schemaVersion: 2,
    projectName: '新模组',
    lastModified: Date.now(),
    description: '这是一个新的模组。',
  },
  notes: '',
  characters: [],
  locations: [],
  organizations: [],
  events: [],
  clues: [],
  timelines: [],
  monsters: [],
  sessionTasks: [],
  gameSessions: [],
  relationGraphs: [],
  mindMaps: [],
};

class DataService {
  generateId(): string {
    return uuidv4();
  }

  createEntity<T extends BaseEntity>(data: Omit<T, 'id' | 'createdAt' | 'updatedAt'>): T {
    const now = Date.now();
    return {
      ...(data as object),
      id: this.generateId(),
      createdAt: now,
      updatedAt: now,
    } as T;
  }

  exportData(data: CampaignData): void {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const fileName = `${data.meta.projectName || 'campaign'}.json`;
    downloadBlob(blob, fileName);
  }

  async saveToFileSystem(data: CampaignData, existingHandle?: any): Promise<any> {
    try {
      // @ts-ignore
      if (window.showSaveFilePicker || existingHandle) {
        let handle = existingHandle;
        if (!handle) {
          // @ts-ignore
          handle = await window.showSaveFilePicker({
            suggestedName: `${data.meta.projectName || 'campaign'}.json`,
            types: [{
              description: 'JSON File',
              accept: { 'application/json': ['.json'] },
            }],
          });
        }
        const writable = await handle.createWritable();
        await writable.write(JSON.stringify(data, null, 2));
        await writable.close();
        return handle;
      }
      this.exportData(data);
      return null;
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        throw err;
      }
      return null;
    }
  }
}

export const dataService = new DataService();
