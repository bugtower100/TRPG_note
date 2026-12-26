import type { CharacterSheetPayload } from '../../generated/api';
import type { RulePack } from '../rule-library/rulePack';
import { createDefaultSystemPayload, getRecord, isBuiltinSystem, isRecord, isValidSystemId, sheetDataKey, type BuiltinSheetSystem } from './utils';

type Value = number | string;
export interface TemplateField {
  key: string;
  label: string;
  type: 'text' | 'number' | 'calculated';
  sum?: string[];
  offset?: number;
  divideBy?: number;
}

export interface SheetTemplate {
  bindings: Record<string, string>;
  defaults: Record<string, Value>;
  groups: { title: string; columns: number; fields: TemplateField[] }[];
}

export type SheetPack = RulePack & { template: SheetTemplate };
export type TemplateSnapshot = Pick<SheetPack, 'id' | 'name' | 'system' | 'revision' | 'template'>;

export const isSheetPack = (pack: RulePack): pack is SheetPack =>
  !!pack.template && isValidSystemId(pack.system);

export const templateSnapshot = ({ id, name, system, revision, template }: TemplateSnapshot): TemplateSnapshot =>
  ({ id, name, system, revision, template });

const common = { 力量: 'stats.str', 体质: 'stats.con', 敏捷: 'stats.dex', 智力: 'stats.int', 生命值: 'derived.hp.current' };

export function builtinTemplate(system: BuiltinSheetSystem): SheetTemplate {
  const data = getRecord(createDefaultSystemPayload(system)[system]);
  const defaults: Record<string, Value> = {};
  function collect(values: Record<string, unknown>, prefix: string) {
    for (const [key, value] of Object.entries(values)) {
      if (isRecord(value)) collect(value, prefix + key + '.');
      else if (typeof value === 'number' || typeof value === 'string') defaults[prefix + key] = value;
    }
  }
  collect(getRecord(data.stats), 'stats.');
  collect(getRecord(data.derived), 'derived.');
  if (system === 'coc7') return {
    bindings: { ...common, 体型: 'stats.siz', 外貌: 'stats.app', 意志: 'stats.pow', 教育: 'stats.edu',
      幸运: 'derived.luck', 理智: 'derived.san.current', 魔法值: 'derived.mp.current', 移动力: 'derived.mov',
      伤害加值: 'derived.damageBonus', 体格: 'derived.build', 护甲: 'extra.armor' },
    defaults: { ...defaults, 'extra.armor': '' },
    groups: [{ title: '补充属性', columns: 2, fields: [{ key: 'armor', label: '护甲', type: 'text' }] }],
  };
  return {
    bindings: { ...common, 感知: 'stats.wis', 魅力: 'stats.cha', 护甲等级: 'derived.ac', 速度: 'derived.speed',
      被动察觉: 'derived.passivePerception', 熟练加值: 'proficiencyBonus', 挑战等级: 'extra.challenge' },
    defaults: { ...defaults, level: 1, proficiencyBonus: 2, 'extra.challenge': '' },
    groups: [{ title: '补充属性', columns: 2, fields: [{ key: 'challenge', label: '挑战等级', type: 'text' }] }],
  };
}

function requireValid(test: unknown, key: string): asserts test {
  if (!test) throw new Error('角色卡模板配置有误，请检查 ' + key + '。');
}
const title = (value: unknown) => typeof value === 'string' && value.trim() && value.length <= 64;
const validNumber = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 1e9;

// Only known scalar paths and explicitly declared extension fields are writable.
export function validateTemplate(system: string, template: SheetTemplate) {
  requireValid(isValidSystemId(system), 'system（规则系统标识）');
  requireValid(isRecord(template?.bindings) && isRecord(template.defaults), 'bindings 和 defaults');
  requireValid(Array.isArray(template.groups) && template.groups.length <= 12, 'groups');
  const builtin = isBuiltinSystem(system);
  requireValid(builtin || template.groups.length > 0, 'groups（自定义系统至少需要一个分组）');
  const paths = new Map<string, Value>(builtin
    ? Object.entries(builtinTemplate(system).defaults).filter(([key]) => !key.startsWith('extra.'))
    : []);
  const keys = new Set<string>();
  const formulas: TemplateField[] = [];
  for (const group of template.groups) {
    requireValid(title(group?.title) && [1, 2, 3, 4].includes(group.columns) && Array.isArray(group.fields)
      && group.fields.length > 0 && group.fields.length <= 32, '分组标题、列数或字段列表');
    for (const field of group.fields) {
      requireValid(title(field?.key) && /^[a-zA-Z][a-zA-Z0-9_]*$/.test(field.key) && !(field.key in Object.prototype)
        && !keys.has(field.key) && title(field.label), '字段标识或名称');
      keys.add(field.key);
      requireValid(['text', 'number', 'calculated'].includes(field.type), field.key + '.type');
      if (field.type === 'calculated') formulas.push(field);
      else paths.set('extra.' + field.key, field.type === 'number' ? 0 : '');
    }
  }
  for (const field of formulas) {
    requireValid(Array.isArray(field.sum) && field.sum.length > 0 && field.sum.length <= 32
      && field.sum.every(key => typeof paths.get(key) === 'number')
      && (field.offset === undefined || validNumber(field.offset))
      && (field.divideBy === undefined || (validNumber(field.divideBy) && field.divideBy >= 1)), field.key + ' 计算规则');
  }
  for (const [name, path] of Object.entries(template.bindings)) {
    requireValid(title(name) && paths.has(path), 'bindings.' + name);
  }
  for (const [path, value] of Object.entries(template.defaults)) {
    requireValid(typeof paths.get(path) === typeof value && (validNumber(value) ||
      (typeof value === 'string' && value.length <= 500)), 'defaults.' + path);
  }
}

export function readField(data: Record<string, unknown>, path: string) {
  return path.split('.').reduce<unknown>((parent, key) => getRecord(parent)[key], data);
}

export function writeField(data: Record<string, unknown>, path: string, value: Value) {
  const parts = path.split('.');
  const key = parts.pop()!;
  const parent = parts.reduce((obj, part) => getRecord(obj[part]), data);
  parent[key] = value;
}

export function templatePayload(pack: TemplateSnapshot): CharacterSheetPayload {
  const payload: CharacterSheetPayload = createDefaultSystemPayload(pack.system);
  const data = payload[sheetDataKey(pack.system)]!;
  const extra: Record<string, Value> = {};
  for (const group of pack.template.groups) {
    for (const field of group.fields) {
      if (field.type !== 'calculated') extra[field.key] = field.type === 'number' ? 0 : '';
    }
  }
  data.extra = extra;
  data.sheetTemplate = templateSnapshot(pack);
  for (const [path, value] of Object.entries(pack.template.defaults)) writeField(data, path, value);
  return payload;
}

export function savedTemplate(data: Record<string, unknown>, system: string) {
  const snapshot = data.sheetTemplate as TemplateSnapshot;
  if (!snapshot || snapshot.system !== system || !title(snapshot.name)) return null;
  if (!isBuiltinSystem(system) && (!isValidSystemId(snapshot.id) || !title(snapshot.revision) || snapshot.revision.length > 32)) return null;
  try {
    validateTemplate(system, snapshot.template);
    return snapshot;
  } catch {
    return null;
  }
}
