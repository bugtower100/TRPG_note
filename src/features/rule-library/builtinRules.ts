import { DND_SKILL_DEFINITIONS } from '../character-sheets/utils';
import { builtinTemplate } from '../character-sheets/templates';
import type { MatchRule, RuleCategory, RulePack } from './rulePack';

const gold = '#e7ae2d';
const orange = '#eb8642';
const green = '#38b68b';

const rule = (patterns: string[], hint: string, command?: string): MatchRule =>
  command ? { patterns, hint, command } : { patterns, hint };

const category = (id: string, name: string, color: string, ...rules: MatchRule[]): RuleCategory =>
  ({ id, name, enabled: true, color, rules });

const dice = rule(['{dice}'], '掷骰 · {dice}', '.r {dice}');

const coc: RulePack = {
  format: 'trpg-note-rules', version: 1, id: 'coc7', system: 'coc7', name: 'COC 7 版', revision: '1.2',
  template: builtinTemplate('coc7'),
  attributes: {
    fields: [
      '力量|STR', '体质|CON', '体型|SIZ|体形', '敏捷|DEX', '外貌|APP', '智力|INT|灵感', '意志|POW',
      '教育|EDU|知识', '幸运|LUCK|运气', '生命值|生命|HP|耐久值|耐久|体力', '魔法值|MP|魔法', '理智|SAN|理智值|SAN值',
      '移动力|移动|MOV', '伤害加值|DB|伤害加成|伤害加权|平均伤害加权|平均伤害加值', '体格|BUILD', '护甲|装甲',
    ],
    skillTerms: 'trait',
  },
  recognition: {
    sample: '进行一次困难侦查检定。看到异常景象时，理智损失 0/1D3。也可以尝试幸运和图书馆使用组合检定。',
    terms: {
      trait: [
        '力量|STR', '体质|CON', '体型|SIZ', '敏捷|DEX', '外貌|APP', '智力|INT|灵感', '意志|POW',
        '教育|EDU|知识', '幸运|运气|LUCK', '理智|理智值|SAN|SAN值', '侦查|侦察', '聆听', '图书馆使用|图书馆',
        '会计', '人类学', '估价', '考古学', '取悦|魅惑', '攀爬', '计算机使用|计算机|电脑', '信用评级|信誉|信用',
        '克苏鲁神话|克苏鲁', '乔装', '闪避', '汽车驾驶|驾驶', '电气维修', '电子学', '话术', '斗殴', '格斗',
        '射击', '急救', '历史', '恐吓', '跳跃', '母语', '外语', '语言', '法律', '开锁|撬锁|锁匠', '机械维修',
        '医学', '博物学|自然学', '领航|导航', '神秘学', '操作重型机械|重型机械', '说服', '精神分析', '心理学',
        '骑术', '妙手', '潜行', '生存', '游泳', '投掷', '追踪', '动物驯养', '潜水', '爆破', '读唇', '催眠',
        '炮术', '地质学', '艺术与手艺|艺术|手艺', '科学', '生物学', '化学', '物理学', '天文学', '数学', '药学', '摄影',
      ],
      difficulty: ['困难', '极难', '普通', '常规'],
      check: ['检定|鉴定|判定|检验'],
      option: ['或|或者|或是|/'],
      joint: ['与|和|及|、'],
      opposed: ['对抗|对抗性'],
      modifier: ['奖励骰|奖励骰子|奖励骰数', '惩罚骰|惩罚骰子|罚骰'],
      loss: ['SAN损失|理智损失|理智值损失|损失理智|损失SAN'],
    },
    categories: [
      category('check', '属性与技能', gold,
        rule(['{difficulty}{trait}{check}', '{difficulty}的{trait}{check}', '{difficulty}难度的{trait}{check}',
          '{difficulty}【{trait}】{check}', '【{difficulty}{trait}】{check}', '{trait}({difficulty}){check}'],
        '{difficulty}检定 · {trait}', '.ra {difficulty}{trait}'),
        rule(['{trait}{check}', '【{trait}】{check}', '「{trait}」{check}', '“{trait}”{check}', '{trait}技能{check}'],
          '{trait}检定', '.ra {trait}')),
      category('combined', '组合与对抗', gold,
        rule(['{trait}{option}{trait}{check}'], '二选一 · {trait} 或 {trait}'),
        rule(['{trait}{joint}{trait}组合{check}', '{trait}{joint}{trait}联合{check}', '{trait}{joint}{trait}{check}'],
          '组合检定 · {trait} 与 {trait}'),
        rule(['{trait}{opposed}{trait}{check}', '{trait}{joint}{trait}的{opposed}{check}'], '对抗检定 · {trait} 与 {trait}'),
        rule(['{trait}{opposed}{check}', '{opposed}{trait}{check}'], '对抗检定 · {trait}')),
      category('modifier', '奖惩骰', orange, rule(['{modifier}'], '{modifier} · 按检定要求调整十位骰')),
      category('san', '理智损失', green,
        rule(['{number}/{dice}', '{dice}/{dice}'], '理智损失 · 成功 / 失败', '.sc {match}'),
        rule(['{loss}{number}/{number}', '{loss}:{number}/{number}', '{number}/{number}点理智'],
          '理智损失 · 成功 / 失败', '.sc {number}/{number}')),
      category('dice', '骰式', green, dice),
    ],
  },
};

const aliases: Record<string, string> = {
  威吓: '恐吓', 洞悉: '洞察', 体操: '杂技', 游说: '说服', 医药: '医疗', 欺瞒: '欺骗',
};
const check = (patterns: string[], hint: string) => rule(patterns, hint + ' · 另计角色加值');
const dcChecks = (hint: string, ...suffixes: string[]) => [
  check(suffixes.flatMap(suffix => ['DC{number}' + suffix, 'DC{number}的' + suffix, 'DC为{number}的' + suffix]),
    'DC {number} · ' + hint),
  check(suffixes.map(suffix => 'DC为{number}+{scale}的' + suffix), 'DC {number} + {scale} · ' + hint),
];

const dnd: RulePack = {
  format: 'trpg-note-rules', version: 1, id: 'dnd5e', system: 'dnd5e', name: 'DND 5e', revision: '1.2',
  template: builtinTemplate('dnd5e'),
  attributes: {
    fields: [
      '护甲等级|AC|护甲|Armor Class', '生命值|生命|HP|生命骰总值|Hit Points', '速度|Speed|移动速度',
      '力量|STR', '敏捷|DEX', '体质|CON', '智力|INT', '感知|WIS', '魅力|CHA',
      '挑战等级|挑战|CR|Challenge', '熟练加值|PB', '被动察觉|被动感知(察觉)|Passive Perception',
    ],
    skillTerms: 'skill',
  },
  recognition: {
    sample: '通过 DC12 智力（自然）或者感知（求生）检定。若 DC11 的体质豁免失败，受到 3（1d6）毒素伤害。',
    terms: {
      ability: ['力量|STR', '敏捷|DEX', '体质|CON', '智力|INT', '感知|WIS', '魅力|CHA'],
      skill: DND_SKILL_DEFINITIONS.map(([name]) => aliases[name] ? name + '|' + aliases[name] : name),
      check: ['检定|判定|检验'],
      save: ['豁免|豁免检定|豁免判定'],
      scale: ['法术环阶', '所受伤害值', '法术等级', '法术环级'],
      option: ['或|或者|或是|/'],
      modifier: ['优势', '劣势'],
      passive: ['被动察觉|被动感知(察觉)|被动感知'],
    },
    categories: [
      category('ability', '属性检定', gold,
        ...dcChecks('{ability}检定', '{ability}{check}'),
        check(['{ability}{check}'], '{ability}检定')),
      category('skill', '技能检定', gold,
        ...dcChecks('技能检定 · {skill}', '{ability}({skill}){check}', '{skill}{check}'),
        check(['{ability}({skill}){check}', '{skill}{check}'], '技能检定 · {skill}'),
        ...dcChecks('二选一 · {skill} 或 {skill}', '{ability}({skill}){option}{ability}({skill}){check}',
          '{skill}{option}{skill}{check}'),
        rule(['{passive}{number}', '{passive}为{number}'], '被动察觉 · {number}，无需掷骰')),
      category('save', '豁免', gold,
        ...dcChecks('{ability}豁免', '{ability}{save}'),
        check(['{ability}{save}'], '{ability}豁免')),
      category('modifier', '优势与劣势', orange,
        rule(['具有{modifier}', '获得{modifier}', '拥有{modifier}', '处于{modifier}', '有{modifier}', '带有{modifier}',
          '以{modifier}', '承受{modifier}', '受到{modifier}', '具{modifier}'], '{modifier} · 掷两枚 d20，优势取高、劣势取低')),
      category('dice', '骰式', green,
        rule(['{number}({dice})'], '固定值 {number} 或掷 {dice}，二选一', '.r {dice}'), dice),
    ],
  },
};

export const builtins = [coc, dnd];
