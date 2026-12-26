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
  private normalizeTags(tags: any): string[] {
    if (!Array.isArray(tags)) return [];
    const normalized = tags
      .filter((value) => typeof value === 'string')
      .map((value) => value.trim())
      .filter(Boolean);
    return Array.from(new Set(normalized));
  }

  // --- File System Storage ---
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
      } else {
        // Fallback for browsers not supporting File System Access API
        this.exportData(data);
        return null;
      }
    } catch (err: any) {
      if (err.name !== 'AbortError') {
        console.error('Failed to save to file system:', err);
        throw err;
      }
      return null;
    }
  }

  // --- Export/Import ---
  exportData(data: CampaignData): void {
    const hasExternalGraphImages = (data.relationGraphs || []).some((g) =>
      (g.nodes || []).some((n: any) => typeof n?.tokenImageRef === 'string' && n.tokenImageRef.trim())
    );
    if (hasExternalGraphImages) {
      alert('检测到关系图节点图片资源。当前导出的 JSON 不包含图片文件，导入后请重新上传图片。');
    }
    const file = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    downloadBlob(file, `${data.meta.projectName || 'campaign'}_${new Date().toISOString().split('T')[0]}.json`);
  }

  generateId(): string {
    return uuidv4();
  }

  createEntity<T extends BaseEntity>(data: Omit<T, 'id' | 'createdAt' | 'updatedAt'>): T {
    const normalizedTags = Array.isArray((data as any).tags)
      ? this.normalizeTags((data as any).tags)
      : [];
    return {
      ...data,
      tags: normalizedTags,
      sortOrder: typeof (data as any).sortOrder === 'number' ? (data as any).sortOrder : Date.now(),
      id: this.generateId(),
      createdAt: Date.now(),
      updatedAt: Date.now(),
    } as T;
  }
}

export const dataService = new DataService();
