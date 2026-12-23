export function recentReferences(userId: string, campaignId: string, storage?: Pick<Storage, 'getItem' | 'setItem'>) {
  const key = 'trpg:recent:' + JSON.stringify([userId, campaignId]);
  const listeners = new Set<() => void>();
  let ids: string[] = [];
  try {
    const saved = JSON.parse((storage ?? localStorage).getItem(key));
    if (Array.isArray(saved)) ids = saved.filter(id => typeof id === 'string').slice(0, 40);
  } catch { /* Local storage is optional. */ }
  return {
    getSnapshot: () => ids,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    record(id: string) {
      if (ids[0] === id) return;
      ids = [id, ...ids.filter(item => item !== id)].slice(0, 40);
      try { (storage ?? localStorage).setItem(key, JSON.stringify(ids)); }
      catch { /* Keep this session's history in memory. */ }
      listeners.forEach(listener => listener());
    },
  };
}

export function matchReferences<T extends { id: string; entityType: string; name: string; content: string }>(
  entries: T[], keyword: string, type: string, recent?: string[],
) {
  const matches = entries.filter(entry => (!type || entry.entityType === type) && entry.content.includes(keyword));
  if (recent) {
    const accessible = new Map(matches.map(entry => [entry.entityType + ':' + entry.id, entry]));
    return recent.flatMap(id => accessible.get(id) ?? []);
  }
  if (!keyword) return matches;
  const byName = (entry: T) => Number(entry.name.toLowerCase().includes(keyword));
  return matches.sort((a, b) => byName(b) - byName(a));
}
