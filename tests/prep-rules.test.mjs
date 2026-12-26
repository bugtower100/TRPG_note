import test from 'node:test';
import assert from 'node:assert/strict';
import { builtins } from '../src/features/rule-library/builtinRules.ts';
import { parseRulePack, categoriesFor } from '../src/features/rule-library/rulePack.ts';
import { compilePack, recognize } from '../src/features/rule-library/recognition.ts';
import { attributeBlocks, attributeCandidates, extractAttributes, rollAttributes } from '../src/features/rule-library/extractAttributes.ts';
import { rollDice } from '../src/features/rule-library/dice.ts';
import { quickSheet } from '../src/features/character-sheets/quickSheet.ts';
import { templatePayload } from '../src/features/character-sheets/templates.ts';
import { readCard, exportCard } from '../src/features/character-sheets/cardFile.ts';

const samples = {
  coc7: '调查员甲\n力量 60 体质 50 敏捷 45 智力 75 意志 55 HP 11 MP 8\n侦查 70%，聆听 40%',
  dnd5e: '测试生物\n护甲等级 15 生命值 17 速度 30\n力量 敏捷 体质 智力 感知 魅力\n12 (+1) 14 (+2) 13 (+1) 10 (+0) 11 (+0) 9 (-1)\n察觉 +4',
};

test('带乘数的属性公式按括号运算，保留平均值之外的完整骰式', () => {
  const raw = '冷蛛，巨网织造者\n能力值 掷骰 平均值\n力量：（8d6）*5 140\n体质：(5d6)×5 85~90\n敏捷：(3d6 + 6) * 5 80 ~ 85\n移动：6\n体格：+3\n平均伤害加权：+3d6';
  assert.deepEqual(attributeBlocks(raw), [raw]);
  const draft = extractAttributes(raw, builtins[0]);
  assert.equal(draft.name, '冷蛛');
  assert.deepEqual(draft.fields.filter(f => f.formula).map(f => f.formula), ['(8d6)*5', '(5d6)×5', '(3d6+6)*5']);
  const rolled = rollAttributes(draft);
  const strength = Number(rolled.fields.find(f => f.name === '力量').value);
  assert.ok(strength >= 40 && strength <= 240 && strength % 5 === 0);
  assert.equal(rolled.fields.find(f => f.name === '伤害加值').value, '+3d6');
  assert.equal(rollDice('(3d6+6)×5', () => 0), 45);
  assert.equal(rollDice('（3D6＋6）*5', () => 0.999), 120);
  assert.equal(rollDice('2d8-1d4', () => 0), 1);
  for (const bad of ['1d0', '0d6', '99999d6', 'd6*0', '1d6;alert(1)']) assert.equal(rollDice(bad), undefined);
});

test('快速建卡将生命、魔法值识别为 HP 和 MP，保留当前值和上限', () => {
  const [coc, dnd] = builtins;
  const draft = extractAttributes('体质 60 生命 7/12 魔法值 4/9 侦查 70', coc);
  const { derived, skills } = quickSheet(coc, draft).coc7;
  assert.deepEqual(derived.hp, { current: 7, max: 12 });
  assert.deepEqual(derived.mp, { current: 4, max: 9 });
  assert.deepEqual(skills, [{ name: '侦查', value: 70 }]);

  const monster = extractAttributes('护甲等级 15 生命 8/17 速度 30', dnd);
  assert.equal(monster.fields.find(f => f.name === '生命值').value, '8/17');
});

test('相邻 DND 资料各自提取，护甲与生命值不串行', () => {
  const raw = '青铜龙雏龙 Bronze Dragon Wyrmling中型龙类，守序善良\n护甲等级：17\n生命值：32（5d8+10）\n速度：30 尺\n力量17（+3） 敏捷10（+0） 体质15（+2）\n火蛇 Fire Snake\n小型元素生物，中立邪恶\n护甲等级：14\n生命值：22（5d8）\n速度：30 尺';
  const choices = attributeBlocks(raw).flatMap(block => attributeCandidates(block, builtins));
  assert.deepEqual(choices.map(c => c.system), ['dnd5e', 'dnd5e']);
  const drafts = choices.map(c => c.draft);
  assert.deepEqual(drafts.map(d => d.name), ['青铜龙雏龙', '火蛇']);
  assert.deepEqual(drafts.map(d => d.fields.find(f => f.name === '护甲等级').value), ['17', '14']);
  assert.deepEqual(drafts.map(d => d.fields.find(f => f.name === '生命值').formula), ['5d8+10', '5d8']);
});

test('只掷正文写明的骰式，不把平均值、DC 和技能检定当作骰子', () => {
  const rules = builtins.flatMap(pack => compilePack(pack));
  const raw = '（8d6）*5 140，32（5d8+10），DC14 感知（察觉）检定，DC12 体质豁免，侦查检定，1d20。';
  const hits = recognize(raw, rules);
  assert.equal(hits.length, 6);
  assert.deepEqual(hits.map(hit => hit.dice), ['(8d6)*5', '5d8+10', undefined, undefined, undefined, '1d20']);
  assert.equal(raw.slice(hits[0].start, hits[0].end), '（8d6）*5');
  assert.equal(hits[2].command, undefined);
});

test('手册示例让搜寻沿用侦查检定，并区分决心默认值和提取值', () => {
  const pack = structuredClone(builtins.find(item => item.system === 'coc7'));
  const terms = pack.recognition.terms.trait;
  terms[terms.indexOf('侦查|侦察')] = '侦查|侦察|搜寻';
  pack.template.groups.push({
    title: '意志资源', columns: 2, fields: [{ key: 'resolve', label: '决心', type: 'number' }],
  });
  pack.template.defaults['extra.resolve'] = 3;
  pack.template.bindings['决心'] = 'extra.resolve';
  pack.attributes.fields.push('决心|RES');

  const rules = compilePack(parseRulePack(pack));
  assert.equal(recognize('困难搜寻检定', rules)[0].hint, '困难检定 · 侦查');
  assert.deepEqual(recognize('搜寻房间', rules), []);
  assert.equal(templatePayload(pack).coc7.extra.resolve, 3);
  const draft = extractAttributes('力量 55 敏捷 60 决心 5', pack);
  assert.equal(quickSheet(pack, draft).coc7.extra.resolve, 5);
});

for (const builtin of builtins) {
  const pack = parseRulePack(JSON.parse(JSON.stringify(builtin)));
  test(pack.name + ' 导入后按规则内容显示分类，关闭分类后停止匹配', () => {
    const text = pack.recognition.sample;
    const ids = categoriesFor(pack).map(c => c.id);
    assert.ok(ids.includes('$attributes'));
    assert.ok(recognize(text, compilePack(pack)).length >= 2);
    assert.deepEqual(recognize(text, compilePack(pack, ids)), []);
    const custom = structuredClone(pack);
    custom.id = 'custom';
    custom.recognition.categories[0].name = '自定义分类';
    assert.equal(categoriesFor(parseRulePack(custom))[0].name, '自定义分类');
  });

  test(pack.name + ' 属性提取与快速建卡，独立分享时不传递原文链接', async t => {
    const system = pack.system;
    const draft = extractAttributes(samples[system], pack);
    const payload = quickSheet(pack, draft, { label: '私有原文', href: '#trpg-pdf/test/1:1:5' });
    if (system === 'coc7') {
      assert.equal(payload.coc7.stats.str, 60);
      assert.deepEqual(payload.coc7.skills[0], { name: '侦查', value: 70 });
    } else {
      assert.deepEqual(payload.dnd5e.stats, { str: 12, dex: 14, con: 13, int: 10, wis: 11, cha: 9 });
      assert.equal(payload.dnd5e.skillTotals['察觉'], 4);
    }
    let blob;
    t.mock.method(URL, 'createObjectURL', value => { blob = value; return 'blob:test'; });
    globalThis.document = { createElement: () => ({ click() {} }) };
    t.after(() => { delete globalThis.document; });
    for (const includeTemplate of [true, false]) {
      exportCard({ name: draft.name, system, payload }, includeTemplate);
      assert.ok(!(await blob.text()).includes('#trpg-'));
      if (!includeTemplate) await assert.rejects(readCard(blob, []), /模板/);
      const restored = await readCard(blob, includeTemplate ? [] : [pack]);
      assert.deepEqual(restored.payload[system].stats, payload[system].stats);
    }
  });
}
