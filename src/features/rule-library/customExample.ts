import type { RulePack } from './rulePack';

export const starshipExample = {
  format: 'trpg-note-rules',
  version: 1,
  id: 'starship-demo',
  system: 'starship',
  name: '星航船员示例',
  revision: '1.0',
  recognition: {
    sample: '林岚\n反应 4 观察 3 技术 2\n穿过碎星带，进行一次领航检定。',
    terms: { skill: ['引航|领航', '维修'] },
    categories: [{
      id: 'flight', name: '星航技能', enabled: true, color: '#487AB5',
      rules: [{ patterns: ['{skill}检定'], hint: '{skill}检定' }],
    }],
  },
  attributes: { fields: ['反应|REF', '观察|OBS', '技术|TEC'], skillTerms: 'skill' },
  template: {
    bindings: { 反应: 'extra.reflex', 观察: 'extra.senses', 技术: 'extra.tech' },
    defaults: { 'extra.role': '领航员', 'extra.reflex': 2, 'extra.senses': 2, 'extra.tech': 1 },
    groups: [
      { title: '船上职务', columns: 1, fields: [{ key: 'role', label: '职务', type: 'text' }] },
      { title: '行动能力', columns: 2, fields: [
        { key: 'reflex', label: '反应', type: 'number' },
        { key: 'senses', label: '观察', type: 'number' },
        { key: 'tech', label: '技术', type: 'number' },
        { key: 'response', label: '应变', type: 'calculated', sum: ['extra.reflex', 'extra.senses'] },
      ] },
    ],
  },
} satisfies RulePack;
