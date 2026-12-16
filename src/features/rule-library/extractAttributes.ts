import type { RulePack } from './rulePack';
import { dicePattern, rollDice } from './dice';

export interface AttributeDraft {
  name: string;
  fields: { name: string; value: string; formula?: string }[];
  skills: string;
  abilities: string;
}

export const mayHaveAttributes = (text: string) =>
  text.length <= 16000 && (text.match(/[0-9０-９]+/g)?.length ?? 0) >= 3;

export function selectedAttributes(host: Element | null) {
  const selection = host?.ownerDocument.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed ||
    !host.contains(selection.anchorNode) || !host.contains(selection.focusNode)) return;
  const text = selection.toString().trim();
  if (!mayHaveAttributes(text)) return;
  const range = selection.getRangeAt(0);
  const links = Array.from(host.querySelectorAll<HTMLAnchorElement>('a[href^="#trpg-"]')).filter(a => range.intersectsNode(a));
  const link = links.length === 1 ? links[0] : null;
  return { text, source: link ? { label: link.title || link.textContent, href: link.getAttribute('href') } : undefined };
}

const normalize = (text: string) => text.normalize('NFKC').replace(/[−–]/g, '-').replace(/[\u200b\ufeff\u00ad]/g, '');
const fold = (text: string) => normalize(text).replace(/\s+/g, '').toLowerCase();
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const separator = /^[\s|:、,;=【】[\]·]*$/;
const score = /^[\s|:、,;=【】[\]·]*([+-]?\s*(?:\d{1,3}d\d{1,3}(?:[+-]\d+)?|\d{1,5}(?:\/\d{1,4}){0,2})(?:\s*(?:%|英尺|尺|米|ft\.?))?)(?:\s*\(\s*[+-]?\d+\s*\))?/i;
const rolledScore = new RegExp(String.raw`^[\s|:、,;=【】[\]·]*(${dicePattern})(?![\d*×])`, 'i');
const hitDice = new RegExp(String.raw`^\s*\((${dicePattern})\)`, 'i');

export function rollAttributes(draft: AttributeDraft): AttributeDraft {
  return { ...draft, fields: draft.fields.map(field => field.formula
    ? { ...field, value: String(rollDice(field.formula) ?? field.value) } : field) };
}

// A selection may span two adjacent stat blocks. Keep each heading with its own scores.
export function attributeBlocks(text: string) {
  return text.split(/\r?\n/).map(line => line.trim()).filter(Boolean).join('\n')
    .split(/\n(?!(?:超巨|巨|大|中|小|微)型|能力值)(?=[^\n:：。]{1,85}\n(?:(?:(?:超巨|巨|大|中|小|微)型|能力值)[^\n]*\n)?(?:护甲等级|Armor Class|AC\b|力量\s*[:：]))/i);
}

export function attributeCandidates(block: string, packs: RulePack[]) {
  // Strength, dexterity and constitution alone can match either system.
  const preferred = /护甲等级|挑战等级|熟练加值|Armor Class/i.test(block) ? 'dnd5e'
    : /体格|体型|伤害加(?:值|权)|理智值|魔法值/.test(block) ? 'coc7' : '';
  return packs.flatMap(pack => {
    if (preferred && ['coc7', 'dnd5e'].includes(pack.system) && pack.system !== preferred) return [];
    const draft = extractAttributes(block, pack);
    return draft ? [{ block, id: pack.id, name: pack.name, system: pack.system, draft }] : [];
  }).sort((a, b) => b.draft.fields.length - a.draft.fields.length);
}

function guessName(prefix: string) {
  const first = prefix.trim().split(/[\n,，、|]/)[0].replace(/^(?:姓名|名称|名字|NPC|怪物名|Name)\s*[:：]\s*/i, '')
    .replace(/(?:超巨|巨|大|中|小|微)型(?:龙类|元素|类人|野兽|异怪|怪兽|不死|构装|天界|邪魔|精类|巨人|软泥|植物).*$/, '')
    .replace(/^([\p{Script=Han}·]+)\s*[A-Z][A-Za-z '’-]+$/u, '$1')
    .replace(/^[#*·\s]+|[*:\s]+$/g, '');
  return first.length <= 40 && !/[。!?！？:：]/.test(first) && /\p{L}/u.test(first) ? first : '';
}

// Read only the inserted block, before smart paste has joined table rows or prose.
export function extractAttributes(raw: string, pack: RulePack): AttributeDraft | null {
  const config = pack.attributes;
  if (!config || raw.length > 16000) return null;
  const text = normalize(raw).replace(/\r\n?/g, '\n')
    .replace(/\(\s*\d+\s*d\s*\d+(?:\s*[+-]\s*\d+)?\s*\)(?:\s*[*×x]\s*\d+)?/gi, s => s.replace(/\s/g, ''));
  const labels = new Map<string, { name: string; skill: boolean }>();
  function register(entries: string[], skill: boolean) {
    for (const entry of entries) {
      const words = entry.split('|');
      for (const word of words) labels.set(fold(word), { name: words[0].trim(), skill });
    }
  }
  register(pack.recognition.terms[config.skillTerms], true);
  register(config.fields, false);
  const terms = [...labels.keys()].sort((a, b) => b.length - a.length).map(key =>
    escape(key).replace(/([a-z\u3400-\u9fff])(?=[a-z\u3400-\u9fff])/g, '$1[ \\t]*'));
  const pattern = new RegExp('(' + terms.join('|') + ')', 'gi');
  const matches = [...text.matchAll(pattern)];
  const stats = new Map<string, string>();
  const formulas = new Map<string, string>();
  const skills = new Map<string, string>();
  const row: { name: string; skill: boolean }[] = [];
  let start = -1;
  let rowStart = 0;
  for (const [index, match] of matches.entries()) {
    const label = labels.get(fold(match[0]));
    if (!label) continue;
    if (!row.length) rowStart = match.index;
    if (row.at(-1)?.name !== label.name) row.push(label);
    let tail = text.slice(match.index + match[0].length, matches[index + 1]?.index);
    if (separator.test(tail)) continue;

    // Some documents put all six headings above the values. Consume modifiers
    // such as (+2) with their score, never as the following ability.
    const keys = row.splice(0);
    const values: string[] = [];
    for (let i = 0; i < keys.length; i++) {
      const rolled = rolledScore.exec(tail);
      if (rolled) {
        values.push(rolled[1]);
        tail = tail.slice(rolled[0].length);
        continue;
      }
      const value = score.exec(tail);
      if (!value) break;
      values.push(value[1].replace(/\s/g, ''));
      tail = tail.slice(value[0].length);
    }
    if (!values.length) continue;
    if (values.length !== keys.length) {
      if (keys.length > 2) continue;
      keys.shift();
    }
    if (start < 0) start = rowStart;
    keys.forEach(({ name, skill }, i) => {
      const output = skill ? skills : stats;
      if (output.has(name)) return;
      output.set(name, values[i]);
      if (!skill && name !== '伤害加值') {
        const formula = rolledScore.exec(values[i])?.[1] ?? (name === '生命值' && keys.length === 1 ? hitDice.exec(tail)?.[1] : undefined);
        if (formula) formulas.set(name, formula);
      }
    });
  }

  if (stats.size < 2 || stats.size + skills.size < 3) return null;
  const fields = config.fields.flatMap(entry => {
    const name = entry.split('|')[0].trim();
    return stats.has(name) ? [{ name, value: stats.get(name)!, formula: formulas.get(name) }] : [];
  });
  const abilities = text.slice(start).split('\n').map(line => line.trim())
    .filter(line => /^(?:特殊能力|能力|特性|特质|特技|Traits?)\s*[:：]\s*.+/i.test(line)
      || /^[\p{Script=Han}]{2,10}。.{4,}/u.test(line))
    .map(line => line.replace(/^(?:特殊能力|能力|特性|特质|特技|Traits?)\s*[:：]\s*/i, '')).join('\n');
  return {
    name: guessName(text.slice(0, start)), fields,
    skills: [...skills].map(([name, value]) => name + ' ' + value).join('、'),
    abilities,
  };
}
