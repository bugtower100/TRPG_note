import { create } from 'zustand';
import { builtins } from './builtinRules';
import { categoriesFor, parseRulePack, type RulePack } from './rulePack';
import { compilePack } from './recognition';

const storageKey = 'trpg_rule_library_v1';
interface Library {
  enabled: boolean;
  highlight: boolean;
  custom: RulePack[];
  active: string[];
  disabled: Record<string, string[]>;
  campaigns: Record<string, string>;
}

const defaults: Library = {
  enabled: true, highlight: true, custom: [], active: builtins.map(pack => pack.id), disabled: {}, campaigns: {},
};

export const defaultDisabled = (pack: RulePack) => categoriesFor(pack).filter(c => !c.enabled).map(c => c.id);
export const isBuiltin = (id: string) => builtins.some(pack => pack.id === id);

function prepare(settings: Library, error = '') {
  const packs = [...builtins, ...settings.custom];
  const active = packs.filter(pack => pack.recognition && settings.active.includes(pack.id));
  const compiled = active.map(pack => ({
    system: pack.system,
    rules: settings.enabled ? compilePack(pack, settings.disabled[pack.id] ?? defaultDisabled(pack)) : [],
  }));
  return { settings, packs, active, compiled, error };
}

function readLibrary() {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return prepare(defaults);
    const data: Library = JSON.parse(raw);
    return prepare({ ...defaults, ...data, custom: data.custom.map(parseRulePack) });
  } catch {
    return prepare(defaults, '无法读取本机规则库，已临时使用内置规则。');
  }
}

export const useRuleLibrary = create(() => readLibrary());

if (typeof window !== 'undefined') {
  window.addEventListener('storage', event => {
    if (!event.key || event.key === storageKey) useRuleLibrary.setState(readLibrary());
  });
}

export function saveLibrary(patch: Partial<Library>) {
  try {
    const next = prepare({ ...useRuleLibrary.getState().settings, ...patch });
    localStorage.setItem(storageKey, JSON.stringify(next.settings));
    useRuleLibrary.setState(next);
    return true;
  } catch {
    useRuleLibrary.setState({ error: '规则库未保存，请检查浏览器是否允许本地存储或空间是否充足。' });
    return false;
  }
}

export function setActive(pack: RulePack, enabled: boolean) {
  const { active } = useRuleLibrary.getState();
  const ids = active.filter(item => item.system !== pack.system).map(item => item.id);
  if (enabled) ids.push(pack.id);
  return saveLibrary({ active: ids });
}

export function importedDisabled(pack: RulePack, existing: RulePack | undefined, settings: Library) {
  if (!existing) return defaultDisabled(pack);
  const previous = settings.disabled[existing.id] ?? defaultDisabled(existing);
  return categoriesFor(pack).filter(category =>
    categoriesFor(existing).some(c => c.id === category.id)
      ? previous.includes(category.id) : !category.enabled
  ).map(c => c.id);
}

export function installPack(pack: RulePack, enable: boolean) {
  if (isBuiltin(pack.id)) return false;
  const { settings, active } = useRuleLibrary.getState();
  const existing = settings.custom.find(item => item.id === pack.id);
  const custom = [...settings.custom.filter(item => item.id !== pack.id), pack];
  const disabled = importedDisabled(pack, existing, settings);
  const ids = active.filter(item => item.id !== pack.id && (!enable || item.system !== pack.system)).map(item => item.id);
  if (enable) ids.push(pack.id);
  return saveLibrary({ custom, active: ids, disabled: { ...settings.disabled, [pack.id]: disabled } });
}

export function removePack(pack: RulePack) {
  if (isBuiltin(pack.id)) return;
  const { settings, packs } = useRuleLibrary.getState();
  const disabled = { ...settings.disabled };
  delete disabled[pack.id];
  const custom = settings.custom.filter(item => item.id !== pack.id);
  const active = settings.active.filter(id => id !== pack.id);
  const campaigns = { ...settings.campaigns };
  if (!packs.some(item => item.id !== pack.id && item.system === pack.system && item.recognition)) {
    for (const [id, system] of Object.entries(campaigns)) {
      if (system === pack.system) delete campaigns[id];
    }
  }
  saveLibrary({ custom, active, disabled, campaigns });
}
