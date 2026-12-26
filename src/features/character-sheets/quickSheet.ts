import type { AttributeDraft } from '../rule-library/extractAttributes';
import type { SourceLink } from '../prep-documents/documentSources';
import { DND_SKILL_DEFINITIONS, sheetDataKey } from './utils';
import { readField, templatePayload, writeField, type SheetPack } from './templates';

const resource = /^derived\.(hp|san|mp)\.current$/;
const signed = /^[+-]?\d{1,7}$/;

// Use the reviewed values, never the original clipboard contents.
export function quickSheet(pack: SheetPack, draft: AttributeDraft, source?: SourceLink) {
  const payload = templatePayload(pack);
  const key = sheetDataKey(pack.system);
  const data = payload[key]!;
  const notes: string[] = [];
  const assigned = new Set<string>();
  for (const { name, value } of draft.fields) {
    const raw = value.trim();
    if (!raw) continue;
    const path = pack.template.bindings[name];
    if (typeof path !== 'string' || assigned.has(path)) {
      notes.push(name + ' ' + raw);
      continue;
    }
    const parts = raw.normalize('NFKC').split('/');
    const current = parts[0].replace(/%$/, '');
    const isResource = resource.test(path);
    if (typeof readField(data, path) === 'string') {
      writeField(data, path, raw);
    } else if (signed.test(current) && (parts.length === 1 || (isResource && parts.length === 2 && signed.test(parts[1]))
      || (pack.system === 'coc7' && path.startsWith('stats.') && parts.length === 3 && parts.every(n => signed.test(n))))) {
      writeField(data, path, Number(current));
      if (isResource && (parts[1] || path !== 'derived.san.current')) {
        writeField(data, path.replace(/current$/, 'max'), Number(parts[1] ?? current));
      }
    } else {
      notes.push(name + ' ' + raw);
      continue;
    }
    assigned.add(path);
  }

  const skills = new Map<string, number>();
  for (const item of draft.skills.split(/[、,，;；\n]+/).map(s => s.trim()).filter(Boolean)) {
    const match = /^(.+?)\s*([+-]?\d{1,5})%?$/.exec(item.normalize('NFKC'));
    const name = match?.[1].trim();
    if (!name || skills.has(name) || (pack.system === 'dnd5e' && !DND_SKILL_DEFINITIONS.some(([key]) => key === name))) {
      notes.push(item);
    } else if (key === 'custom') {
      const path = pack.template.bindings[name];
      if (typeof path === 'string' && !assigned.has(path)) {
        writeField(data, path, typeof readField(data, path) === 'number' ? Number(match[2]) : match[2]);
        assigned.add(path);
      } else {
        notes.push(item);
      }
    } else {
      skills.set(name, Number(match![2]));
    }
  }
  if (pack.system === 'coc7') {
    data.skills = [...skills].map(([name, value]) => ({ name, value }));
  } else if (pack.system === 'dnd5e' && skills.size) {
    // Printed modifiers are totals. A total does not uniquely determine proficiency.
    data.skillTotals = Object.fromEntries(skills);
  }
  if (draft.abilities.trim()) notes.push(draft.abilities.trim());
  payload.base.notes = notes.join('\n');
  if (source) data.noteSource = source;
  return payload;
}
