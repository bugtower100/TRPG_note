import { marked } from 'marked';
import type { CampaignData, GraphEntityType } from '../../types';

export interface PageSpan { page: number; from: number; to: number }
export type SourceFormat = 'pdf' | 'docx';
export interface DocumentSource { id: string; format: SourceFormat; spans: PageSpan[]; page?: number; filename?: string }
export interface SourceLink { label: string; href: string }

function pageSuffix(spans: PageSpan[]) {
  const pages = spans.length === 1 ? spans[0].page : spans[0].page + '–' + spans.at(-1).page;
  return ' · 第 ' + pages + ' 页';
}

export function sourceLink(id: string, name: string, spans: PageSpan[], format: SourceFormat): SourceLink | undefined {
  if (!spans.length) return;
  return {
    label: name + pageSuffix(spans),
    href: '#trpg-' + format + '/' + id + '/' + spans.map(s => [s.page, s.from, s.to].join(':')).join(','),
  };
}

// Browser selections insert line breaks that are absent in the text layer's offsets.
export function blockSource(link: SourceLink, raw: string, block: string): SourceLink {
  const source = parseSource(link.href);
  if (!source || source.spans.length !== 1) return link;
  const span = source.spans[0];
  if (span.to - span.from !== raw.length) return link;
  const text = raw.replace(/\s/g, '');
  const part = block.replace(/\s/g, '');
  const start = text.indexOf(part);
  if (!part || start < 0 || text === part || text.lastIndexOf(part) !== start) return link;
  const offsets = Array.from(raw.matchAll(/\S/g), m => m.index);
  const from = span.from + offsets[start];
  const to = span.from + offsets[start + part.length - 1] + 1;
  return { ...link, href: link.href.slice(0, link.href.lastIndexOf('/') + 1) + [span.page, from, to].join(':') };
}

// Only abbreviate generated captions. User-written link text stays as entered.
export function splitSourceLabel(href: string, label: string) {
  const source = parseSource(href);
  if (!source) return null;
  const suffix = pageSuffix(source.spans);
  if (!label.endsWith(suffix)) return null;
  const filename = label.slice(0, -suffix.length);
  if (!filename.toLowerCase().endsWith('.' + source.format)) return null;
  const stem = filename.slice(0, -source.format.length - 1);
  return stem ? { stem, filename, suffix } : null;
}

export function parseSource(href: string): DocumentSource | null {
  const match = /^#trpg-(pdf|docx)\/([\w-]{1,64})\/([\d:,]+)$/.exec(href);
  if (!match) return null;
  const spans: PageSpan[] = [];
  for (const segment of match[3].split(',')) {
    if (!/^\d{1,8}:\d{1,8}:\d{1,8}$/.test(segment)) return null;
    const [page, from, to] = segment.split(':').map(Number);
    if (page <= (spans.at(-1)?.page ?? 0) || from >= to) return null;
    spans.push({ page, from, to });
  }
  return { format: match[1] as SourceFormat, id: match[2], spans };
}

export function relinkDocument(data: CampaignData, source: DocumentSource, id: string): CampaignData {
  const prefix = '#trpg-' + source.format + '/';
  const before = prefix + source.id + '/';
  const after = prefix + id + '/';
  const update = (value: unknown): unknown => {
    if (typeof value === 'string') {
      if (!value.includes(before)) return value;
      return value.replace(/\]\((#trpg-(?:pdf|docx)\/[\w-]+\/[\d:,]+)\)/g, (match, href) =>
        href.startsWith(before) && parseSource(href) ? match.replace(before, after) : match);
    }
    if (!value || typeof value !== 'object') return value;
    if ('entityType' in value && value.entityType === 'documents' && 'entityId' in value && value.entityId === source.id
      && 'format' in value && value.format === source.format) {
      return { ...value, entityId: id };
    }
    let copy: Record<string, unknown> | undefined;
    for (const [key, child] of Object.entries(value)) {
      const next = update(child);
      if (child === next) continue;
      copy ??= (Array.isArray(value) ? [...value] : { ...value }) as Record<string, unknown>;
      copy[key] = next;
    }
    return copy ?? value;
  };
  return update(data) as CampaignData;
}

// DOCX offsets refer to the whole text because page boundaries can change between devices.
export function wordPageSpans(spans: PageSpan[], pages: PageSpan[]) {
  const start = spans[0].from;
  const end = spans.at(-1).to;
  return pages.flatMap(({ page, from, to }) => {
    if (from === to || start >= to || end <= from) return [];
    return [{ page, from: Math.max(0, start - from), to: Math.min(end, to) - from }];
  });
}

export function selectionSpans(host: HTMLElement, range: Range) {
  const spans: PageSpan[] = [];
  for (const layer of host.querySelectorAll<HTMLElement>('.page .textLayer, [data-word-page]')) {
    if (!range.intersectsNode(layer)) continue;
    const page = Number(layer.dataset.wordPage ?? layer.closest<HTMLElement>('.page')?.dataset.pageNumber);
    const base = Number(layer.dataset.wordStart ?? 0);
    const prefix = host.ownerDocument.createRange();
    prefix.selectNodeContents(layer);
    function offset(node: Node, position: number, fallback: number) {
      if (!layer.contains(node)) return fallback;
      prefix.setEnd(node, position);
      return prefix.toString().length;
    }
    const from = offset(range.startContainer, range.startOffset, 0);
    const to = offset(range.endContainer, range.endOffset, layer.textContent.length);
    if (page && from < to) spans.push({ page, from: base + from, to: base + to });
  }
  return spans;
}

export function sourceRange(layer: Element, { from, to }: PageSpan) {
  const walker = layer.ownerDocument.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
  const range = layer.ownerDocument.createRange();
  let offset = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const end = offset + node.textContent.length;
    if (offset <= from && from < end) range.setStart(node, from - offset);
    if (to <= end) {
      range.setEnd(node, to - offset);
      return range;
    }
    offset = end;
  }
  return null;
}

interface Backlink {
  type: GraphEntityType;
  id: string;
  name: string;
  section: string;
  itemId?: string;
  title: string;
}

export function indexSources(data: CampaignData, documentId: string, wordPages?: PageSpan[]) {
  const pages = new Map<number, Backlink[]>();
  const format = wordPages ? 'docx' : 'pdf';
  function add(content: string, link: Backlink) {
    if (!content?.includes('#trpg-' + format + '/' + documentId + '/')) return;
    const cited = new Set<number>();
    marked.walkTokens(marked.lexer(content), token => {
      if (token.type !== 'link') return;
      const source = parseSource(token.href);
      if (source?.id !== documentId || source.format !== format) return;
      const spans = wordPages ? wordPageSpans(source.spans, wordPages) : source.spans;
      spans.forEach(span => cited.add(span.page));
    });
    for (const page of cited) {
      if (!pages.has(page)) pages.set(page, []);
      pages.get(page).push(link);
    }
  }
  const types: GraphEntityType[] = ['characters', 'monsters', 'locations', 'organizations', 'events', 'clues', 'timelines'];
  for (const type of types) {
    for (const entity of data[type]) {
      const base = { type, id: entity.id, name: entity.name };
      for (const [section, items] of Object.entries(entity.sectionSubItems ?? {})) {
        if (entity.sectionVisibility?.[section] === false) continue;
        for (const item of items) {
          add(item.content, { ...base, section, itemId: item.id, title: item.title });
        }
      }
      if ('timelineEvents' in entity) {
        add(entity.details, { ...base, section: 'intro', title: entity.sectionTitles?.intro || '简介' });
        for (const event of entity.timelineEvents) {
          add(event.content, { ...base, section: 'events', itemId: event.id, title: event.title || event.time });
        }
      }
    }
  }
  return pages;
}
