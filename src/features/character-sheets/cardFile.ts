import type { CharacterSheetDocument, CharacterSheetPayload } from '../../generated/api';
import { downloadJson, parseRulePack, type RulePack } from '../rule-library/rulePack';
import {
  createDefaultSystemPayload, DND_SKILL_DEFINITIONS, getRecord, isBuiltinSystem,
  isRecord, isValidSystemId, sheetDataKey, type CharacterSheetSystem,
} from './utils';
import { isSheetPack, savedTemplate, templatePayload, templateSnapshot, type TemplateSnapshot } from './templates';

export interface CardData {
  name: string;
  system: CharacterSheetSystem;
  summary: string;
  payload: CharacterSheetPayload;
}

function check(valid: unknown, message: string): asserts valid {
  if (!valid) throw new Error(message);
}

// Use only editable values. Never copy a document ID, access settings, links or local asset paths.
function copyValues(target: Record<string, unknown>, source: Record<string, unknown>, skip?: string) {
  for (const [key, initial] of Object.entries(target)) {
    if (key === skip || Array.isArray(initial)) continue;
    const value = source[key];
    if (value === undefined) continue;
    if (isRecord(initial)) {
      check(isRecord(value), '无效的角色卡字段 ' + key);
      copyValues(initial, value);
    } else {
      check(typeof value === typeof initial && (typeof value === 'string' || Number.isFinite(value)), '无效的角色卡字段 ' + key);
      target[key] = value;
    }
  }
}

function portablePayload(system: CharacterSheetSystem, source: CharacterSheetPayload, snapshot?: TemplateSnapshot) {
  const key = sheetDataKey(system);
  const input = source?.[key];
  check(isRecord(input) && isRecord(source.base), '缺少角色信息或卡片系统不一致。');
  check(isBuiltinSystem(system) || snapshot, '自定义角色卡需要对应的模板，请附带模板重新导出。');
  check(['coc7', 'dnd5e', 'custom'].every(k => k === key || !Object.prototype.hasOwnProperty.call(source, k)),
    '角色卡不能混用多个规则系统。');
  const payload: CharacterSheetPayload = snapshot ? templatePayload(snapshot) : createDefaultSystemPayload(system);
  const data = payload[key]!;
  const fields = getRecord(data.extra);
  check(Object.keys(getRecord(input.extra)).every(key => Object.prototype.hasOwnProperty.call(fields, key)),
    '卡片含有模板未定义的扩展字段，请使用建卡时的原模板。');
  copyValues(getRecord(payload.base), getRecord(source.base), 'avatarAssetPath');
  delete payload.base.avatarAssetPath;
  const tags = source.base.tags ?? [];
  check(Array.isArray(tags) && tags.every(t => typeof t === 'string'), '角色卡标签格式错误。');
  payload.base.tags = tags;
  copyValues(data, input, 'sheetTemplate');
  if (system === 'coc7') {
    const skills = input.skills ?? [];
    check(Array.isArray(skills), 'COC 技能格式错误。');
    data.skills = skills.map(skill => {
      check(typeof skill?.name === 'string' && Number.isFinite(skill.value), 'COC 技能名称或数值格式错误。');
      return { name: skill.name, value: skill.value };
    });
  } else if (system === 'dnd5e' && isRecord(input.skillTotals)) {
    const totals: Record<string, number> = {};
    for (const [key] of DND_SKILL_DEFINITIONS) {
      const value = input.skillTotals[key];
      if (value === undefined || value === '') continue;
      check(typeof value === 'number' && Number.isFinite(value), 'DND 技能加值格式错误。');
      totals[key] = value;
    }
    data.skillTotals = totals;
  }
  return payload;
}

export function exportCard(sheet: CharacterSheetDocument, includeTemplate: boolean) {
  const system = sheet.system;
  check(isValidSystemId(system), '角色卡规则系统标识无效。');
  const key = sheetDataKey(system);
  const data = getRecord(sheet.payload[key]);
  const snapshot = savedTemplate(data, system);
  check(!data.sheetTemplate || snapshot, '模板损坏，无法完整导出角色卡。');
  const payload = portablePayload(system, sheet.payload, snapshot);
  delete payload[key]!.sheetTemplate;
  const template = snapshot ? { ...templateSnapshot(snapshot), template: includeTemplate ? snapshot.template : undefined } : undefined;
  downloadJson(sheet.name.replace(/[\\/:*?"<>|]/g, '_').slice(0, 80) + '.card.json', {
    format: 'trpg-note-card', version: 1, name: sheet.name, summary: sheet.summary || '', system, payload, template,
  });
}

export async function readCard(file: File, packs: RulePack[]): Promise<CardData> {
  check(file.size <= 2 * 1024 * 1024, '角色卡文件不可超过 2 MB。');
  const raw = await file.text();
  let input;
  try {
    input = JSON.parse(raw.replace(/^\uFEFF/, ''));
  } catch {
    throw new Error('角色卡 JSON 格式错误。');
  }
  check(input?.format === 'trpg-note-card' && input.version === 1, '请选择 .card.json 角色卡文件。规则包请在设置中导入。');
  const { system, name, summary = '', payload, template: ref } = input;
  check(isValidSystemId(system), '角色卡规则系统标识无效。');
  check(typeof name === 'string' && name.trim() && typeof summary === 'string', '卡名或摘要格式错误。');
  let snapshot: TemplateSnapshot | undefined;
  if (ref) {
    check(ref.system === system, '模板与卡片规则不一致。');
    if (ref.template) {
      const pack = parseRulePack({ format: 'trpg-note-rules', version: 1, id: ref.id, name: ref.name,
        revision: ref.revision, system, template: ref.template });
      check(isSheetPack(pack), '附带的模板无效。');
      snapshot = templateSnapshot(pack);
    } else {
      const local = packs.find(pack => pack.id === ref.id && pack.system === system && pack.revision === ref.revision);
      check(local && isSheetPack(local), '本机缺少对应版本的模板，请先导入规则包，或让对方导出时附带模板。');
      snapshot = templateSnapshot(local);
    }
  }
  return { name: name.trim(), summary, system, payload: portablePayload(system, payload, snapshot) };
}
