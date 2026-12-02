import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { parseLegacy, loadLegacy, saveLegacy, clearLegacy } from '../dist/legacy.mjs';
import { mergeArchives } from '../dist/repetition.mjs';

const question = (overrides = {}) => ({
  id: 'legacy-q1', module: '资料分析', point: '单一基期计算', paper: '旧练习', qno: '3',
  stem: '示例题干', options: ['A选项', 'B选项', 'C选项', 'D选项'],
  correctAnswer: 'B', myAnswer: 'A', cause: '公式错', notes: ['先确认基期'],
  steps: { time: '基期（问去年/上年）', subject: '示例主体', qtype: '基期计算' },
  material: '示例材料', materialImageId: null, demo: false, ...overrides,
});
const backup = (overrides = {}) => ({
  version: '3.9.0', wrongQuestions: [question()], reviewRecords: [], _images: {}, ...overrides,
});

test('规范展示字段，同时保留全部原始字段和复习日志', () => {
  const raw = backup({ customSetting: { retained: true }, daily: { '2026-09-03': { review: 1 } } });
  raw.wrongQuestions[0].calcCause = '截位不统一';
  raw.reviewRecords.push({ wqid: 'legacy-q1', date: '2026-09-03', correct: 1, qtype: '原题', stage: 1 });
  const parsed = parseLegacy(raw);
  assert.ok(parsed.raw === raw);
  assert.ok(parsed.questions[0].raw === raw.wrongQuestions[0]);
  assert.ok(parsed.reviewRecords === raw.reviewRecords);
  assert.ok(parsed.images === raw._images);
  assert.equal(parsed.questions[0].topic, '单一基期计算');
  assert.equal(parsed.questions[0].steps.time, '基期（问去年/上年）');
  assert.equal(parsed.raw.wrongQuestions[0].calcCause, '截位不统一');
  assert.equal(parsed.raw.customSetting.retained, true);
  for (const field of ['accuracy', 'minutes', 'isNew', 'score'])
    assert.equal(Object.hasOwn(parsed.questions[0], field), false);
});

test('拒绝不属于旧复盘格式或字段类型错误的数据', () => {
  for (const raw of [null, [], '{}', {}, { wrongQuestions: {} }, backup({ reviewRecords: 'bad' }),
    backup({ reviewRecords: [null] }), backup({ _images: [] }), backup({ _images: { a: 123 } }),
    backup({ wrongQuestions: [null] }), backup({ wrongQuestions: [question({ id: '' })] }),
    backup({ wrongQuestions: [question({ options: 'bad' })] }),
    backup({ wrongQuestions: [question({ notes: {} })] }),
    backup({ wrongQuestions: [question({ steps: [] })] }),
    backup({ wrongQuestions: [question({ module: 4 })] }),
    backup({ wrongQuestions: [question({ materialImageId: 4 })] }),
    backup({ wrongQuestions: [question({ noteImageIds: { n2: 4 } })] }),
  ]) assert.throws(() => parseLegacy(raw), TypeError);
});

test('空备份与未填写的复盘字段可导入，不补造内容', () => {
  assert.equal(parseLegacy({ wrongQuestions: [] }).summary.questionCount, 0);
  const parsed = parseLegacy(backup({ wrongQuestions: [question({ notes: null, steps: null, optionImageIds: null, noteImageIds: null })] }));
  assert.deepEqual(parsed.questions[0].notes, []);
  assert.equal(parsed.questions[0].steps, null);
  assert.deepEqual(parsed.questions[0].images, { material: null, stem: null, options: {}, notes: {} });
  assert.equal(parsed.raw.wrongQuestions[0].notes, null);
});

test('缺失图像逐个列出引用，并保留原图像ID和位置', () => {
  const raw = backup({
    wrongQuestions: [question({ materialImageId: 'present', stemImageId: 'missing-stem', optionImageIds: ['missing-option', null], noteImageIds: { n2: 'missing-note' } })],
    _images: { present: 'data:image/png;base64,AAAA' },
  });
  const parsed = parseLegacy(raw);
  assert.deepEqual(parsed.summary.missingImageReferences, [
    { questionId: 'legacy-q1', field: 'stem', imageId: 'missing-stem' },
    { questionId: 'legacy-q1', field: 'options.0', imageId: 'missing-option' },
    { questionId: 'legacy-q1', field: 'notes.n2', imageId: 'missing-note' },
  ]);
  assert.deepEqual(parsed.questions[0].flags, ['缺少题干图片', '缺少选项图片', '缺少笔记图片']);
  assert.equal(parsed.questions[0].images.notes.n2, 'missing-note');
  assert.equal(parsed.summary.imageCount, 1);
});

test('孤立复习日志与重复日志原样保留，不转换为新题成绩', () => {
  const record = { wqid: 'missing-question', date: '2026-09-03', correct: true, qtype: '原题' };
  const raw = backup({ reviewRecords: [record, { ...record }, { ...record, wqid: 'legacy-q1' }] });
  const parsed = parseLegacy(raw);
  assert.equal(parsed.summary.reviewCount, 3);
  assert.equal(parsed.summary.orphanReviewCount, 2);
  assert.deepEqual(parsed.reviewRecords, raw.reviewRecords);
});

test('附加材料图和题干图保留主图、校验引用并参与缺图摘要和导入冲突检测', () => {
  const raw = backup({
    wrongQuestions: [question({
      materialImageId: 'main', stemImageId: 'main',
      materialImageIds: ['extra-material', 'missing-material'],
      stemImageIds: ['extra-stem', 'missing-stem'],
    })],
    _images: { main: 'data:image/png;base64,AAAA', 'extra-material': 'data:image/png;base64,BBBB', 'extra-stem': 'data:image/png;base64,CCCC' },
  });
  const parsed = parseLegacy(raw);
  assert.equal(parsed.questions[0].images.material, 'main');
  assert.equal(parsed.questions[0].images.stem, 'main');
  assert.deepEqual(parsed.questions[0].images.materialExtra, { 0: 'extra-material', 1: 'missing-material' });
  assert.deepEqual(parsed.questions[0].images.stemExtra, { 0: 'extra-stem', 1: 'missing-stem' });
  assert.deepEqual(parsed.summary.missingImageReferences, [
    { questionId: 'legacy-q1', field: 'materialExtra.1', imageId: 'missing-material' },
    { questionId: 'legacy-q1', field: 'stemExtra.1', imageId: 'missing-stem' },
  ]);
  assert.deepEqual(parsed.questions[0].flags, ['缺少材料图片', '缺少题干图片']);
  assert.ok(parsed.raw === raw);
  for (const field of ['materialImageIds', 'stemImageIds'])
    for (const invalid of ['not-an-array', { 0: 'image' }, [5]])
      assert.throws(() => parseLegacy(backup({ wrongQuestions: [question({ [field]: invalid })] })), /附加图片引用/);
  const existing = backup({ wrongQuestions: [], _images: { 'extra-material': 'existing-material', 'extra-stem': 'existing-stem' } });
  const merged = mergeArchives(existing, raw);
  assert.equal(merged.archive.wrongQuestions.length, 0);
  assert.equal(merged.summary.skippedQuestions, 1);
  assert.deepEqual(merged.summary.conflicts.find(item => item.type === 'question').imageIds, ['extra-material', 'extra-stem']);
  assert.equal(merged.archive._images['extra-material'], 'existing-material');
  assert.equal(merged.archive._images['extra-stem'], 'existing-stem');
});

test('材料疑点和示例标记只作提示，不重分类或丢弃题目', () => {
  const raw = backup({ wrongQuestions: [question({ demo: true, materialSuspect: true, materialMismatch: true })] });
  const parsed = parseLegacy(raw);
  assert.deepEqual(parsed.questions[0].flags, ['示例题', '材料可能有疑点', '材料与题目可能不符']);
  assert.equal(parsed.questions[0].module, '资料分析');
  assert.equal(parsed.summary.materialSuspectCount, 1);
  assert.equal(parsed.summary.materialMismatchCount, 1);
});

const realSource = process.env.LEGACY_BACKUP_1026 || '/Users/jens/Documents/行测/错题复盘备份_2026-10-26.json';
test('真实备份摘要符合独立核对结果，完整资料仅从用户本地文件读取', { skip: !existsSync(realSource) }, async () => {
  const raw = JSON.parse(await readFile(realSource, 'utf8'));
  const parsed = parseLegacy(raw);
  assert.equal(parsed.summary.questionCount, 70);
  assert.equal(parsed.summary.reviewCount, 69);
  assert.equal(parsed.summary.imageCount, 30);
  assert.equal(parsed.summary.missingImageReferences.length, 8);
  assert.equal(parsed.summary.orphanReviewCount, 1);
  assert.equal(parsed.summary.materialSuspectCount, 2);
  assert.equal(parsed.summary.materialMismatchCount, 1);
  assert.equal(parsed.questions.filter(item => item.module === '资料分析').length, 48);
  assert.ok(parsed.raw === raw);
  assert.ok(parsed.images === raw._images);
  assert.ok(parsed.reviewRecords === raw.reviewRecords);
});

test('没有IndexedDB时明确拒绝保存，不回退到localStorage', async () => {
  if (globalThis.indexedDB) return;
  await assert.rejects(loadLegacy(), /IndexedDB/);
  await assert.rejects(saveLegacy(parseLegacy(backup())), /IndexedDB/);
  const parsed = parseLegacy(backup());
  parsed.raw.wrongQuestions[0].stem = 123; // 校验已在 parseLegacy 完成；保存不应再次全量解析
  await assert.rejects(saveLegacy(parsed), /IndexedDB/);
  await assert.rejects(clearLegacy(), /IndexedDB/);
});
