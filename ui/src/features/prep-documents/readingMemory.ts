interface ReadingPosition {
  page: number;
  offset: number;
  left: number;
  scale?: number; // Undefined keeps fit-to-width across different window sizes.
}

export function createReadingMemory(userId: string, campaignId: string) {
  const key = 'trpg:reading:' + JSON.stringify([userId, campaignId]);
  let selected = '';
  let tabs: string[] = [];
  const positions = new Map<string, ReadingPosition>();
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    if (Array.isArray(saved?.tabs)) {
      tabs = [...new Set<string>(saved.tabs.filter(id => typeof id === 'string' && id))];
      selected = tabs.includes(saved.selected) ? saved.selected : tabs.at(-1) ?? '';
      for (const id of tabs) {
        const pos = saved.positions?.[id];
        if (Number.isSafeInteger(pos?.page) && pos.page > 0 && Number.isFinite(pos.offset) && Number.isFinite(pos.left)) {
          positions.set(id, {
            page: pos.page, offset: pos.offset, left: pos.left,
            scale: Number.isFinite(pos.scale) && pos.scale >= 0.1 && pos.scale <= 10 ? pos.scale : undefined,
          });
        }
      }
    }
  } catch { /* Reading remains available without browser storage. */ }

  let timer: ReturnType<typeof setTimeout>;
  function save() {
    clearTimeout(timer);
    timer = undefined;
    try {
      if (!tabs.length) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify({ selected, tabs, positions: Object.fromEntries(positions) }));
    } catch { /* Keep the session in memory if storage is unavailable. */ }
  }

  return {
    get tabs() { return tabs; },
    get selected() { return selected; },
    position: (id: string) => positions.get(id),
    setTabs(ids: string[], current: string) {
      tabs = ids;
      selected = current;
      for (const id of positions.keys()) if (!ids.includes(id)) positions.delete(id);
      save();
    },
    remember(id: string, page: number, host: HTMLElement, sheet: HTMLElement, scale?: number) {
      if (!tabs.includes(id) || !host.clientWidth || !sheet) return;
      const bounds = sheet.getBoundingClientRect();
      if (!bounds.height) return;
      const offset = (host.getBoundingClientRect().top - bounds.top) / bounds.height;
      const left = host.scrollLeft / (host.scrollWidth - host.clientWidth || 1);
      positions.set(id, { page, offset, left, scale });
      timer ??= setTimeout(save, 300);
    },
    flush() {
      if (timer !== undefined) save();
    },
  };
}

export type ReadingMemory = ReturnType<typeof createReadingMemory>;

export function restoreScroll(host: HTMLElement, sheet: HTMLElement, position: ReadingPosition) {
  const bounds = sheet.getBoundingClientRect();
  host.scrollTop += bounds.top - host.getBoundingClientRect().top + position.offset * bounds.height;
  host.scrollLeft = position.left * (host.scrollWidth - host.clientWidth);
}
