import assert from 'node:assert/strict';
import test from 'node:test';
import { starshipExample } from '../src/features/rule-library/customExample.ts';
import { parseRulePack } from '../src/features/rule-library/rulePack.ts';
import { attributeCandidates } from '../src/features/rule-library/extractAttributes.ts';
import { compilePack, recognize } from '../src/features/rule-library/recognition.ts';
import { isSheetPack, savedTemplate, templatePayload } from '../src/features/character-sheets/templates.ts';
import { quickSheet } from '../src/features/character-sheets/quickSheet.ts';
import { exportCard, readCard } from '../src/features/character-sheets/cardFile.ts';
import { sanitizeCharacterSheetPayload } from '../src/features/character-sheets/utils.ts';

const sample = () => structuredClone(starshipExample);

test('同一新系统可安装不同的纯模板，修改模板不影响已保存的卡', () => {
  const pack = parseRulePack({
    format: 'trpg-note-rules', version: 1, id: 'ghost', system: 'nightwatch', name: '夜游者', revision: '1',
    template: { bindings: {}, defaults: {}, groups: [
      { title: '印记', columns: 1, fields: [{ key: 'mark', label: '咒印', type: 'text' }] },
    ] },
  });
  const first = templatePayload(pack);
  assert.deepEqual(first.custom.extra, { mark: '' });
  first.custom.extra.mark = '残月';
  const other = parseRulePack({
    ...pack, id: 'watcher', name: '守夜人',
    template: { bindings: {}, defaults: { 'extra.ward': 3 }, groups: [
      { title: '防护', columns: 1, fields: [{ key: 'ward', label: '结界', type: 'number' }] },
    ] },
  });
  assert.deepEqual(templatePayload(other).custom.extra, { ward: 3 });
  const updated = parseRulePack({ ...pack, revision: '2', template: other.template });
  assert.deepEqual(templatePayload(updated).custom.extra, { ward: 3 });
  assert.deepEqual(first.custom.extra, { mark: '残月' });
  assert.equal(savedTemplate(first.custom, 'nightwatch').revision, '1');
});

test('星航独立建卡、识别与属性提取不引入内置系统数据', () => {
  const pack = parseRulePack(sample());
  assert.ok(isSheetPack(pack));
  const blank = templatePayload(pack);
  assert.deepEqual(Object.keys(blank).sort(), ['base', 'custom']);
  assert.deepEqual(blank.custom.extra, { role: '领航员', reflex: 2, senses: 2, tech: 1 });
  const text = pack.recognition.sample;
  assert.equal(recognize(text, compilePack(pack))[0].hint, '引航检定');
  const [{ draft }] = attributeCandidates(text, [pack]);
  assert.equal(draft.name, '林岚');
  const payload = quickSheet(pack, draft);
  assert.deepEqual(payload.custom.extra, { role: '领航员', reflex: 4, senses: 3, tech: 2 });
  assert.equal(payload.custom.sheetTemplate.system, 'starship');
  assert.equal(payload.custom.extra.response, undefined);
  const snapshot = JSON.parse(JSON.stringify(payload));
  const saved = sanitizeCharacterSheetPayload({ system: pack.system, payload: snapshot });
  assert.deepEqual(saved.payload.custom, payload.custom);
  assert.ok(savedTemplate(saved.payload.custom, 'starship'));
  assert.equal(savedTemplate(saved.payload.custom, 'other'), null);
});

test('自定义技能写入绑定字段，未映射的内容保留在备注', () => {
  const pack = sample();
  pack.template.bindings['维修'] = 'extra.tech';
  const payload = quickSheet(parseRulePack(pack), {
    fields: [], skills: '维修 5、引航 4', abilities: '零重力作业',
  });
  assert.equal(payload.custom.extra.tech, 5);
  assert.equal(payload.custom.skillTotals, undefined);
  assert.equal(payload.base.notes, '引航 4\n零重力作业');
});

test('自定义模板只接受已声明的字段和数字计算来源', () => {
  for (const invalid of [
    p => { p.system = '未知规则'; },
    p => { p.template.groups = []; },
    p => { p.template.defaults['stats.str'] = 10; },
    p => { p.template.defaults['extra.response'] = 10; },
    p => { p.template.bindings['反应'] = 'extra.unknown'; },
    p => { p.template.groups[1].fields[0].key = 'role'; },
    p => { p.template.groups[1].fields.at(-1).sum = ['extra.role']; },
    p => { p.template.groups[1].fields.at(-1).divideBy = 0; },
  ]) {
    const pack = sample();
    invalid(pack);
    assert.throws(() => parseRulePack(pack), /请检查/);
  }
  for (const id of ['base', 'custom', 'all', 'Flight-42']) {
    const pack = parseRulePack({ ...sample(), system: id });
    const payload = templatePayload(pack);
    assert.equal(payload.custom.sheetTemplate.system, id);
    assert.equal(payload.base.extra, undefined);
  }
});

test('独立角色卡跨设备往返，快照可脱离规则库，不附模板时匹配原系统和版本', async t => {
  const pack = parseRulePack(sample());
  const payload = templatePayload(pack);
  payload.custom.extra.role = '轮机长';
  payload.custom.extra.reflex = 0;
  payload.base.avatarAssetPath = 'private.png';
  payload.custom.noteSource = { label: '私有原文', href: '#trpg-pdf/private' };
  let file;
  t.mock.method(URL, 'createObjectURL', value => { file = value; return 'blob:test'; });
  globalThis.document = { createElement: () => ({ click() {} }) };
  t.after(() => { delete globalThis.document; });
  for (const include of [true, false]) {
    exportCard({ system: pack.system, name: '林岚', payload }, include);
    const raw = await file.text();
    assert.doesNotMatch(raw, /私有原文|private.png|sheetTemplate|recognition/);
    if (!include) {
      await assert.rejects(readCard(file, [{ ...pack, revision: '2' }]), /对应版本/);
      await assert.rejects(readCard(file, [{ ...pack, system: 'other' }]), /对应版本/);
    }
    const card = await readCard(file, include ? [] : [pack]);
    assert.equal(card.system, pack.system);
    assert.deepEqual(card.payload.custom.extra, payload.custom.extra);
    assert.deepEqual(card.payload.custom.sheetTemplate, payload.custom.sheetTemplate);
    for (const invalid of [
      data => { delete data.template; },
      data => { data.payload.dnd5e = {}; },
      data => { data.payload.custom.extra.reflex = '错误类型'; },
      data => { data.payload.custom.extra.response = 10; },
    ]) {
      const data = JSON.parse(raw);
      invalid(data);
      await assert.rejects(readCard(new Blob([JSON.stringify(data)]), [pack]), /模板|规则系统|字段/);
    }
  }
});
