export const queryKeys = {
  campaigns: {
    byId: (campaignId: string) => ['campaigns', campaignId] as const,
    v2List: (userId?: string) => ['campaigns', 'v2-list', userId ?? 'anonymous'] as const,
    publicList: (userId?: string) => ['campaigns', 'public', userId ?? 'anonymous'] as const,
    config: (campaignId: string, userId?: string) => ['campaigns', campaignId, 'config', userId ?? 'anonymous'] as const,
    attachments: (campaignId: string, userId: string) => ['campaigns', campaignId, 'attachments', userId] as const,
    teamNotes: (campaignId: string, userId?: string) => ['campaigns', campaignId, 'team-notes', userId ?? 'anonymous'] as const,
    shares: (campaignId: string, view: 'received' | 'managed', userId?: string) =>
      ['campaigns', campaignId, 'shares', view, userId ?? 'anonymous'] as const,
    sessionTasks: (campaignId: string, userId?: string) =>
      ['campaigns', campaignId, 'session-tasks', userId ?? 'anonymous'] as const,
    locationMaps: (campaignId: string, userId?: string) =>
      ['campaigns', campaignId, 'location-maps', userId ?? 'anonymous'] as const,
    locationMapDrawing: (campaignId: string, mapId: string, userId?: string) =>
      ['campaigns', campaignId, 'location-maps', mapId, 'drawing', userId ?? 'anonymous'] as const,
    bundle: (campaignId: string, userId?: string) => ['campaigns', campaignId, 'bundle', userId ?? 'anonymous'] as const,
    characterSheets: (campaignId: string, userId?: string) =>
      ['campaigns', campaignId, 'character-sheets', userId ?? 'anonymous'] as const,
    characterSheetDetail: (campaignId: string, sheetId: string, userId?: string) =>
      ['campaigns', campaignId, 'character-sheets', sheetId, userId ?? 'anonymous'] as const,
    recycleBin: (campaignId: string, userId?: string) =>
      ['campaigns', campaignId, 'recycle-bin', userId ?? 'anonymous'] as const,
  },
  resources: ['resources', 'library'] as const,
};
