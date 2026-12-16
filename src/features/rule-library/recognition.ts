import { allowedCommand, compact, placeholders, type RulePack } from './rulePack';
import { dicePattern } from './dice';

export interface Recognition {
  start: number;
  end: number;
  label: string;
  hint: string;
  command?: string;
  dice?: string;
  color: string;
}

const escape = (word: string) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The file supplies literal text and vocabulary, never executable expressions.
// Match the longest spelling once per token, even for overlapping aliases.
export function compilePack(pack: RulePack, disabled: string[] = []) {
  if (!pack.recognition) return [];
  const { terms, categories } = pack.recognition;
  const vocabulary = new Map<string, { source: string; meanings?: Map<string, string> }>([
    ['number', { source: '\\d{1,5}' }], ['dice', { source: dicePattern }],
  ]);
  for (const [key, entries] of Object.entries(terms)) {
    const meanings = new Map<string, string>();
    for (const entry of entries) {
      const names = entry.split('|').map(compact);
      for (const name of names) meanings.set(name.toLowerCase(), names[0]);
    }
    const source = [...meanings.keys()].sort((a, b) => b.length - a.length).map(escape).join('|');
    vocabulary.set(key, { source, meanings });
  }

  return categories.filter(category => !disabled.includes(category.id)).flatMap(category =>
    category.rules.flatMap(rule => rule.patterns.map(raw => {
      const keys: string[] = [];
      const pattern = compact(raw);
      const pieces = pattern.split(placeholders);
      const expression = pieces.map((piece, index) => {
        if (index % 2 === 0) return escape(piece);
        keys.push(piece);
        return `(?=(${vocabulary.get(piece)!.source}))(?:\\${keys.length})`;
      }).join('');
      const regex = new RegExp(expression, 'gi');

      function describe(match: RegExpExecArray) {
        const fill = (template: string) => {
          const used = new Map<string, number>();
          return template.replace(placeholders, (_, key: string) => {
            if (key === 'match') return match[0];
            const i = keys.indexOf(key, used.get(key) ?? 0);
            used.set(key, i + 1);
            const value = match[(i < 0 ? keys.indexOf(key) : i) + 1];
            return vocabulary.get(key)?.meanings?.get(value.toLowerCase()) ?? value;
          });
        };
        const command = rule.command && fill(rule.command);
        // A check may suggest a command, but only dice printed in the note are rollable.
        const die = keys.indexOf('dice');
        return {
          label: pack.name + ' · ' + category.name, color: category.color, hint: fill(rule.hint),
          command: command && allowedCommand(command) ? command : undefined,
          dice: die >= 0 && die === keys.lastIndexOf('dice') && !command?.startsWith('.sc ') ? match[die + 1] : undefined,
        };
      }
      return { regex, describe, startsWithDice: pattern.startsWith('{dice}'), endsWithDice: pattern.endsWith('{dice}') };
    })));
}

export type CompiledRules = ReturnType<typeof compilePack>;

export function recognize(original: string, rules: CompiledRules): Recognition[] {
  if (!rules.length || !original.trim()) return [];
  // The printed average after "(8d6)*5 140" is a separate column.
  const separated = original.replace(/([0-9０-９])[\s\u200b\u00ad](?=[\s\u200b\u00ad]*[0-9０-９])/g, '$1|');
  const text = compact(separated);
  const positions: number[] = [];
  if (text.length !== original.length) {
    for (let i = 0; i < original.length; i++) {
      if (!/[\s\u200b\u00ad]/.test(separated[i])) positions.push(i);
    }
  }
  const candidates = new Map<number, Recognition>();
  for (const { regex, describe, startsWithDice, endsWithDice } of rules) {
    regex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(text))) {
      const start = positions[match.index] ?? match.index;
      const end = (positions[regex.lastIndex - 1] ?? (regex.lastIndex - 1)) + 1;
      if (startsWithDice && /[a-zA-Z0-9_]/.test(original[start - 1] || '')) continue;
      if (endsWithDice && /[a-zA-Z0-9_]/.test(original[end] || '')) continue;
      const previous = candidates.get(start);
      if (previous && previous.end > end) continue;
      const hit = { start, end, ...describe(match) };
      if (previous?.end === end) {
        // A bare ability check may belong to several systems. Never guess a dice command.
        if (previous.command !== hit.command) {
          previous.label = '多条规则匹配';
          previous.hint = '请在规则库中为当前模组选择适用的规则。';
          previous.command = undefined;
          previous.dice = undefined;
        }
        continue;
      }
      candidates.set(start, hit);
    }
  }
  // One shared check or a fixed value with a dice alternative takes precedence over its parts.
  let cursor = 0;
  return [...candidates.values()].sort((a, b) => a.start - b.start).filter(hit => {
    if (hit.start < cursor) return false;
    cursor = hit.end;
    return true;
  });
}
