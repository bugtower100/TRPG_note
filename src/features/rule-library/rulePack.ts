import { validateTemplate, type SheetTemplate } from '../character-sheets/templates';

export interface MatchRule {
  patterns: string[];
  hint: string;
  command?: string;
}

export interface RuleCategory {
  id: string;
  name: string;
  enabled: boolean;
  color: string;
  rules: MatchRule[];
}

// Keep recognition self-contained so later packages can carry other modules independently.
export interface RulePack {
  format: 'trpg-note-rules';
  version: 1;
  id: string;
  system: string;
  name: string;
  revision: string;
  author?: string;
  description?: string;
  attributes?: {
    fields: string[];
    skillTerms: string;
  };
  template?: SheetTemplate;
  recognition?: {
    sample: string;
    terms: Record<string, string[]>;
    categories: RuleCategory[];
  };
}

// A reserved key keeps the extraction preference separate from check categories in v1 files.
export const attributeKey = '$attributes';
export function categoriesFor(pack: RulePack) {
  const checks = pack.recognition?.categories ?? [];
  return pack.attributes ? [...checks, { id: attributeKey, name: '属性提取', enabled: true }] : checks;
}

export const placeholders = /\{([a-zA-Z][a-zA-Z0-9_]*)\}/g;
const identifier = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
const commandPattern = /^\.(?:r|ra|rc|sc) [^.\p{Cc}\p{Cf}\u2028\u2029]{1,100}$/iu;
export const allowedCommand = (command: string) => commandPattern.test(command);

function requireField(valid: unknown, path: string): asserts valid {
  if (!valid) throw new Error(`请检查 ${path}。`);
}

const isText = (s: unknown, max = 64): s is string =>
  typeof s === 'string' && !!s.trim() && s.length <= max && !/\p{Cc}/u.test(s);
const isId = (s: unknown) => isText(s) && identifier.test(s) && !(s in Object.prototype);
const list = (items: unknown, max: number) => Array.isArray(items) && items.length > 0 && items.length <= max;

export function parseRulePack(input: unknown): RulePack {
  const pack = input as RulePack;
  requireField(pack?.format === 'trpg-note-rules' && pack.version === 1, '规则包格式和版本（trpg-note-rules v1）');
  requireField(isId(pack.id) && isId(pack.system), 'id 和 system，仅支持英文、数字、短横线及下划线');
  requireField(isText(pack.name) && isText(pack.revision, 32), 'name 和 revision');
  if (pack.author !== undefined) requireField(isText(pack.author), 'author');
  if (pack.description !== undefined) requireField(isText(pack.description, 512), 'description');
  const data = pack.recognition;
  if (pack.template !== undefined) validateTemplate(pack.system, pack.template);
  if (data === undefined && pack.template && !pack.attributes) return pack;
  requireField(typeof data?.sample === 'string' && data.sample.length <= 500, 'recognition.sample');
  requireField(data.terms && typeof data.terms === 'object' && !Array.isArray(data.terms), 'recognition.terms');
  const tokens = new Set(['number', 'dice']);
  for (const [key, entries] of Object.entries(data.terms)) {
    const path = 'recognition.terms.' + key;
    requireField(/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/.test(key) && key !== 'match' && !tokens.has(key), path + ' 词表名称');
    requireField(list(entries, 512), path + ' 词表');
    const seen = new Set<string>();
    entries.forEach((entry, i) => {
      const location = `${path}[${i}]`;
      requireField(isText(entry, 128), location);
      for (const spelling of entry.split('|')) {
        const word = compact(spelling).toLowerCase();
        requireField(word && !seen.has(word) && !/[{}]/.test(word), location + ' 中的空白、重复词或花括号');
        seen.add(word);
      }
    });
    tokens.add(key);
  }
  if (pack.attributes !== undefined) {
    const config = pack.attributes;
    requireField(list(config?.fields, 64), 'attributes.fields，需要 1 至 64 个属性');
    const aliases = new Set<string>();
    config.fields.forEach((field, index) => {
      requireField(isText(field, 96), 'attributes.fields[' + index + ']');
      for (const word of field.split('|')) {
        const key = compact(word).toLowerCase();
        requireField(key && !aliases.has(key), 'attributes.fields[' + index + '] 的空白或重复别名');
        aliases.add(key);
      }
    });
    requireField(isText(config.skillTerms) && Object.prototype.hasOwnProperty.call(data.terms, config.skillTerms),
      'attributes.skillTerms 对应的技能词表');
  }
  requireField(list(data.categories, 48), 'recognition.categories，需要 1 至 48 个分类');
  const ids = new Set<string>();
  let patterns = 0;
  let size = 0;
  data.categories.forEach((category, i) => {
    const path = `recognition.categories[${i}]`;
    requireField(isId(category?.id) && !ids.has(category.id), path + '.id，分类标识须唯一');
    ids.add(category.id);
    requireField(isText(category.name) && typeof category.enabled === 'boolean', path + '.name 或 enabled');
    requireField(isText(category.color, 7) && /^#[0-9a-f]{6}$/i.test(category.color), path + '.color，应为六位十六进制颜色');
    requireField(list(category.rules, 64), path + '.rules，分类至少需要一条匹配规则');
    category.rules.forEach((rule, j) => {
      const field = `${path}.rules[${j}]`;
      requireField(isText(rule?.hint, 180) && list(rule.patterns, 96), field + ' 的 hint 和 patterns');
      if (rule.command !== undefined) requireField(isText(rule.command, 104) && allowedCommand(rule.command), field + '.command，仅支持 .r、.ra、.rc 和 .sc');
      const templates = rule.hint + (rule.command ?? '');
      requireField(!/[{}]/.test(templates.replace(placeholders, '')), field + ' 说明或骰令中的占位符');
      for (const pattern of rule.patterns) {
        requireField(isText(pattern, 160), field + ' 匹配写法');
        const normalized = compact(pattern);
        requireField(normalized && !/[{}]/.test(normalized.replace(placeholders, '')), field + ' 匹配写法');
        const names = Array.from(normalized.matchAll(placeholders), m => m[1]);
        requireField(names.length <= 10, field + ' 占位符过多');
        for (const name of names) {
          requireField(tokens.has(name), field + ' 未定义的词表 ' + name);
          size += data.terms[name]?.join('').length || 0;
        }
        for (const [, name] of templates.matchAll(placeholders)) {
          requireField(name === 'match' || names.includes(name), field + ' 引用了匹配写法里没有的 ' + name);
        }
        requireField(++patterns <= 256 && size <= 150000, '规则包过大，请减少匹配写法或拆分词表');
      }
    });
  });
  return pack;
}

// Keep punctuation and spacing in the document. Only compare the folded text.
export function compact(value: string): string {
  return value.replace(/[\s\u200b\u00ad]/g, '').replace(/[！-～]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
}

export async function readRuleFile(file: File) {
  if (file.size > 256 * 1024) throw new Error('规则文件不能超过 256 KB。');
  const text = await file.text();
  try {
    return parseRulePack(JSON.parse(text.replace(/^\uFEFF/, '')));
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error('JSON 格式错误，' + error.message);
    throw error;
  }
}

export function downloadJson(filename: string, data: unknown) {
  const file = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
