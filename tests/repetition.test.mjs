import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { parseLegacy } from '../dist/legacy.mjs';
import { getReviewQueue, validateQuestionPatch, editQuestion, addQuestion, addQuestions, editQuestions, recordOriginalReview, recordRescreenReview, mergeArchives } from '../dist/repetition.mjs';

const question = (overrides = {}) => ({
  id: 'q1', module: '资料分析', point: '基期计算', paper: '练习', qno: '1', stem: '示例题干',
  options: ['甲', '乙', '丙', '丁'], correctAnswer: 'B', myAnswer: 'A', material: '示例材料',
  cause: '公式错', calcCause: '分母误用', status: '待复盘', stage: 0, nextReview: null,
  createdAt: '2026-11-01', lastReviewAt: null, notes: null, steps: null, demo: false, ...overrides,
});
const backup = (overrides = {}) => ({
  version: '3.9.0', wrongQuestions: [question()], reviewRecords: [], rescreenRecords: [],
  daily: {}, _images: {}, ...overrides,
});
const attempt = (overrides = {}) => ({
  attemptId: 'attempt-1', correct: true, independent: true, explained: true, seconds: null,
  explanation: '先确定基期，再用现期除以 1 加增长率。', date: '2026-11-28', ...overrides,
});
const q = archive => archive.wrongQuestions[0];

test('队列取最新原题日志作为日期依据，保留存档关卡与排程', () => {
  const raw = backup({
    wrongQuestions: [question({ status: '复习中', stage: 2, nextReview: '2026-11-28', lastReviewAt: '2026-11-20' })],
    reviewRecords: [
      { wqid: 'q1', date: '2026-11-20', stage: 1 },
      { wqid: 'q1', date: '2026-11-25', stage: 3, correct: true },
      { wqid: 'q1', date: '2026-11-25', stage: 3, correct: false },
      { wqid: 'q1', date: '2027-01-01', stage: 5 },
      { wqid: 'missing', date: '2026-11-28', stage: 5 },
    ],
  });
  const before = structuredClone(raw);
  const [item] = getReviewQueue(parseLegacy(raw), '2026-11-28', { status: 'due' });
  assert.equal(item.effectiveLastReviewAt, '2026-11-25');
  assert.equal(item.latestReview.correct, false);
  assert.equal(item.question.stage, 2);
  assert.equal(item.question.nextReview, '2026-11-28');
  assert.deepEqual(raw, before);
  assert.throws(() => getReviewQueue(raw, '2026-02-30'), /日期/);
});

test('队列分别筛待复盘、到期、顽固和重刷，模块考点错因可组合筛选', () => {
  const raw = backup({ wrongQuestions: [
    question(),
    question({ id: 'q2', status: '复习中', stage: 2, nextReview: '2026-11-28', stubbornCause: '分母误用' }),
    question({ id: 'q3', module: '判断推理', point: '类比', cause: '关系错', status: '复习中', stage: 3, nextReview: '2026-12-01' }),
    question({ id: 'q4', status: '已掌握', stage: 5, stubbornCause: '旧顽固错因' }),
  ] });
  const ids = filters => getReviewQueue(raw, '2026-11-28', filters).map(item => item.question.id);
  assert.deepEqual(ids({ status: 'pending' }), ['q1']);
  assert.deepEqual(ids({ status: 'due' }), ['q2']);
  assert.deepEqual(ids({ status: 'stubborn' }), ['q2']);
  assert.deepEqual(new Set(ids({ status: 'rescreen' })), new Set(['q2', 'q3', 'q4']));
  assert.deepEqual(ids({ status: 'rescreen', module: '判断推理', point: '类比', cause: '关系错' }), ['q3']);
  assert.equal(ids({ module: '数量关系' }).length, 0);
});

test('编辑保留未知字段、缺图引用及原日志，步骤局部更新不抹掉 time/subject/qtype', () => {
  const raw = backup({
    customSetting: { old: true },
    wrongQuestions: [question({
      stemImageId: 'missing', materialSuspect: true, custom: { old: true },
      steps: { time: '基期', subject: '主体', qtype: '基期计算', formula: '旧公式' },
    })],
    reviewRecords: [{ wqid: 'missing', correct: 1, date: '2026-11-01' }],
  });
  const before = structuredClone(raw);
  const result = editQuestion(parseLegacy(raw), 'q1', { stem: '修订题干', notes: ['核对分母'], steps: { time: '现期' } });
  assert.equal(q(result).stem, '修订题干');
  assert.deepEqual(q(result).steps, { time: '现期', subject: '主体', qtype: '基期计算', formula: '旧公式' });
  assert.equal(q(result).stemImageId, 'missing');
  assert.equal(q(result).materialSuspect, true);
  assert.deepEqual(q(result).custom, { old: true });
  assert.deepEqual(result.reviewRecords, raw.reviewRecords);
  assert.deepEqual(result.customSetting, raw.customSetting);
  assert.deepEqual(raw, before);
});

test('收题可暂不分类，仍校验题干/图片、四选项和笔记数组', () => {
  const existing = question();
  for (const patch of [
    { stem: '' }, { id: 'changed' },
    { options: ['仅一个'] }, { options: ['A', 'B', 'C', 4] },
    { notes: '不能用单个字符串替代笔记数组' }, { notes: null }, { steps: { time: 12 } },
  ]) {
    assert.ok(validateQuestionPatch(patch, existing).length > 0);
    assert.throws(() => editQuestion(backup(), 'q1', patch), TypeError);
  }
  assert.deepEqual(validateQuestionPatch({ stem: '', stemImageId: 'image', notes: [] }, existing), []);
  assert.deepEqual(validateQuestionPatch({ stem: '', questionImageId: 'whole-image' }, existing), []);
  assert.deepEqual(validateQuestionPatch({ cause: '审题错' }, existing), []);
  assert.deepEqual(validateQuestionPatch({ module: '', point: '' }, existing), []);
  assert.throws(() => editQuestion(backup(), 'absent', { cause: '' }), /没有找到/);
});

test('记忆、猜答、提示作答即使答案正确也不能升级关卡', () => {
  for (const recallMode of ['remembered', 'guess', 'assisted']) {
    const result = recordOriginalReview(backup(), 'q1', attempt({ recallMode, preAnswerExplanation: '冻结的原始依据' }));
    assert.equal(q(result).stage, 0);
    assert.equal(result.reviewRecords[0].passed, false);
    assert.equal(result.reviewRecords[0].recallMode, recallMode);
    assert.equal(result.reviewRecords[0].preAnswerExplanation, '冻结的原始依据');
  }
});

test('正确复习不累加旧错因复发次数', () => {
  const raw = backup({ wrongQuestions: [question({ causeRepeatCount: 1, lastCause2: '截位不统一' })] });
  const result = recordOriginalReview(raw, 'q1', attempt({ calcCause: '截位不统一' }));
  assert.equal(q(result).causeRepeatCount, 1);
  assert.equal(q(result).stubbornCause, undefined);
});

test('未到间隔日期的正确重做只能练习，不能同日连闯三关', () => {
  const first = recordOriginalReview(backup(), 'q1', attempt());
  const early = recordOriginalReview(first, 'q1', attempt({ attemptId: 'early' }));
  assert.equal(q(early).stage, 2);
  assert.equal(q(early).nextReview, '2026-12-01');
  assert.equal(early.reviewRecords.at(-1).passed, true);
  assert.equal(early.reviewRecords.at(-1).intervalReady, false);
  const due = recordOriginalReview(early, 'q1', attempt({ attemptId: 'due', date: '2026-12-01' }));
  assert.equal(q(due).stage, 3);
  const retry = recordOriginalReview(due, 'q1', attempt({ attemptId: 'retry', date: '2026-12-01' }));
  assert.equal(q(retry).stage, 3);
  assert.equal(q(retry).nextReview, '2026-12-08');
});

test('文字或图片录入从待复盘开始，不凭录入增加练习数，重复ID不重复添加', () => {
  const raw = backup();
  const result = addQuestion(raw, {
    id: 'new', createdAt: '2026-11-28', module: '判断推理', point: '图形规律',
    stem: '', stemImageId: 'uploaded', correctAnswer: 'C',
    images: { uploaded: 'data:image/png;base64,AAAA' }, status: '已掌握', stage: 5,
  });
  const added = result.wrongQuestions.at(-1);
  assert.equal(added.stage, 0);
  assert.equal(added.status, '待复盘');
  assert.equal(added.nextReview, null);
  assert.deepEqual(added.options, ['', '', '', '']);
  assert.equal(result._images.uploaded, 'data:image/png;base64,AAAA');
  assert.equal(result.reviewRecords.length, 0);
  assert.deepEqual(result.daily, {});
  assert.equal(raw.wrongQuestions.length, 1);
  const again = addQuestion(result, { id: 'new' });
  assert.equal(again.wrongQuestions.length, 2);
  assert.equal(again.reviewRecords.length, 0);
  const text = addQuestion(raw, { id: 'text', createdAt: '2026-11-28', module: '常识', point: '科技', stem: '文字题' });
  assert.equal(text.wrongQuestions.at(-1).stem, '文字题');
});

test('批量收题结果与逐题添加一致，归档只深拷贝一次', () => {
  const raw = backup({ _images: { old: 'data:image/png;base64,AAAA' }, _imgCount: 1 });
  const fields = [
    { id: 'n1', createdAt: '2026-11-28', stem: '批量题一', images: { i1: 'data:image/png;base64,BBBB' } },
    { id: 'n2', createdAt: '2026-11-28', stem: '批量题二', options: ['A', 'B', 'C', 'D'], images: { i2: 'data:image/png;base64,CCCC' } },
    { id: 'q1', createdAt: '2026-11-28', stem: '重复编号应跳过' },
  ];
  const expected = fields.reduce((archive, item) => addQuestion(archive, item), structuredClone(raw));
  const originalClone = globalThis.structuredClone;
  let rawClones = 0;
  globalThis.structuredClone = (value, ...args) => { if (value === raw) rawClones++; return originalClone(value, ...args); };
  let result;
  try { result = addQuestions(raw, fields); } finally { globalThis.structuredClone = originalClone; }
  assert.equal(rawClones, 1);
  assert.deepEqual(result, expected);
  assert.equal(raw.wrongQuestions.length, 1);
  assert.throws(() => addQuestions(raw, [{ id: 'bad', createdAt: '2026-11-28', stem: '' }]), /题干/);
});

test('批量补图与逐题编辑结果一致，归档只深拷贝一次', () => {
  const raw = backup({
    wrongQuestions: [question(), question({ id: 'q2', stem: '第二题', steps: { time: '现期', subject: '主体', qtype: '基期', formula: '旧公式' } })],
    _images: { old: 'data:image/png;base64,AAAA' }, _imgCount: 1,
  });
  const entries = [
    { id: 'q1', patch: { stem: '批量改一', steps: { time: '现期' } } },
    { id: 'q2', patch: { stem: '批量改二', images: { i2: 'data:image/png;base64,CCCC' } } },
  ];
  const expected = entries.reduce((archive, entry) => editQuestion(archive, entry.id, entry.patch), structuredClone(raw));
  const originalClone = globalThis.structuredClone;
  let rawClones = 0;
  globalThis.structuredClone = (value, ...args) => { if (value === raw) rawClones++; return originalClone(value, ...args); };
  let result;
  try { result = editQuestions(raw, entries); } finally { globalThis.structuredClone = originalClone; }
  assert.equal(rawClones, 1);
  assert.deepEqual(result, expected);
  assert.equal(raw.wrongQuestions[0].stem, '示例题干');
  assert.equal(result._imgCount, 2);
});

test('图片录入拒绝覆盖同名不同图片，并保留待补图片引用', () => {
  const raw = backup({ _images: { old: 'data:image/png;base64,AAAA' } });
  const fields = { id: 'new', createdAt: '2026-11-28', module: '资料分析', point: '基期', stemImageId: 'old' };
  assert.throws(() => addQuestion(raw, { ...fields, images: { old: 'data:image/png;base64,BBBB' } }), /已被其他内容/);
  assert.throws(() => addQuestion(raw, { ...fields, images: { other: 'https://example.test/image.png' } }), /data URI/);
  const result = addQuestion(raw, { ...fields, stemImageId: 'missing' });
  assert.equal(result.wrongQuestions.at(-1).stemImageId, 'missing');
  assert.equal(Object.hasOwn(result._images, 'missing'), false);
});

test('已有题补图写入图片表而非题目内，原图保留，同名冲突不覆盖', () => {
  const raw = backup({ _images: { old: 'data:image/png;base64,AAAA' }, _imgCount: 1 });
  const result = editQuestion(raw, 'q1', { stemImageId: 'new', images: { new: 'data:image/png;base64,BBBB' } });
  assert.equal(q(result).stemImageId, 'new');
  assert.equal(Object.hasOwn(q(result), 'images'), false);
  assert.equal(result._imgCount, 2);
  assert.equal(result._images.new, 'data:image/png;base64,BBBB');
  assert.equal(result._images.old, 'data:image/png;base64,AAAA');
  assert.equal(raw._imgCount, 1);
  assert.equal(Object.hasOwn(raw._images, 'new'), false);
  assert.throws(() => editQuestion(raw, 'q1', { stemImageId: 'old', images: { old: 'data:image/png;base64,BBBB' } }), /已被其他内容/);
});

test('原题三关按旧站规则推进：首关3天、二关7天、三关掌握', () => {
  const raw = backup();
  const first = recordOriginalReview(raw, 'q1', attempt());
  assert.equal(q(first).stage, 2);
  assert.equal(q(first).status, '复习中');
  assert.equal(q(first).nextReview, '2026-12-01');
  assert.equal(first.reviewRecords[0].stage, 1);
  const second = recordOriginalReview(first, 'q1', attempt({ attemptId: 'attempt-2', date: '2026-12-01', seconds: 58.3 }));
  assert.equal(q(second).stage, 3);
  assert.equal(q(second).nextReview, '2026-12-08');
  const third = recordOriginalReview(second, 'q1', attempt({ attemptId: 'attempt-3', date: '2026-12-08' }));
  assert.equal(q(third).stage, 5);
  assert.equal(q(third).status, '已掌握');
  assert.equal(q(third).nextReview, null);
  assert.ok(third.reviewRecords.every(record => record.qtype === '原题' && record.passed));
  assert.equal(third.reviewRecords[0].seconds, null);
  assert.equal(third.reviewRecords[1].seconds, 58.3);
  assert.equal(third.reviewRecords[0].explanation, attempt().explanation);
  assert.equal(raw.reviewRecords.length, 0);
  assert.equal(q(raw).stage, 0);
});

test('二关明确错答留二关3天，三关错答回待复盘，历史笔记保留', () => {
  const second = backup({ wrongQuestions: [question({ stage: 2, status: '复习中', nextReview: '2026-12-04', notes: ['原笔记'] })] });
  const failedSecond = recordOriginalReview(second, 'q1', attempt({ correct: false }));
  assert.equal(q(failedSecond).stage, 2);
  assert.equal(q(failedSecond).status, '复习中');
  assert.equal(q(failedSecond).nextReview, '2026-12-01');
  assert.equal(q(failedSecond).notes[0], '原笔记');
  assert.equal(q(failedSecond).notes.length, 2);
  const third = backup({ wrongQuestions: [question({ stage: 3, status: '复习中', nextReview: '2026-12-04' })] });
  const failedThird = recordOriginalReview(third, 'q1', attempt({ correct: false }));
  assert.equal(q(failedThird).stage, 0);
  assert.equal(q(failedThird).status, '待复盘');
  assert.equal(q(failedThird).nextReview, null);
  assert.equal(failedThird.reviewRecords[0].stage, 3);
});

test('选对但不独立、无依据或未确认解释，只记录而不升级', () => {
  for (const fields of [{ independent: false }, { explained: false }, { explanation: '' }, { explanation: '  ' }]) {
    const result = recordOriginalReview(backup(), 'q1', attempt(fields));
    assert.equal(q(result).stage, 0);
    assert.equal(q(result).nextReview, null);
    assert.equal(result.reviewRecords[0].correct, true);
    assert.equal(result.reviewRecords[0].passed, false);
  }
  const raw = backup({ wrongQuestions: [question({ stage: 3, status: '复习中', nextReview: '2026-12-04' })] });
  const result = recordOriginalReview(raw, 'q1', attempt({ independent: false, correct: false }));
  assert.equal(q(result).stage, 3);
  assert.equal(q(result).nextReview, '2026-12-04');
});

test('无标准答案不能证明通过或失败，不动排程，并标记答案待核对', () => {
  for (const answer of ['', '甲选项', 'AB']) {
    for (const correct of [true, false]) {
      const raw = backup({ wrongQuestions: [question({ correctAnswer: answer, stage: 3, status: '复习中', nextReview: '2026-12-04' })] });
      const result = recordOriginalReview(raw, 'q1', attempt({ correct }));
      assert.equal(q(result).stage, 3);
      assert.equal(q(result).nextReview, '2026-12-04');
      assert.equal(result.reviewRecords[0].passed, false);
      assert.equal(result.reviewRecords[0].answerNeedsReview, true);
    }
  }
});

test('作答编号防重复记录与每日计数，非法日期、时间、布尔值或陌生关卡拒绝', () => {
  const once = recordOriginalReview(backup({ daily: { '2026-11-28': { review: 3, find: 2 } } }), 'q1', attempt());
  const twice = recordOriginalReview(once, 'q1', attempt());
  assert.deepEqual(twice, once);
  assert.deepEqual(twice.daily['2026-11-28'], { review: 4, find: 2 });
  for (const fields of [{ seconds: undefined }, { seconds: -1 }, { seconds: Infinity }, { date: '2026-02-30' }, { correct: 1 }, { attemptId: '' }])
    assert.throws(() => recordOriginalReview(backup(), 'q1', attempt(fields)), TypeError);
  assert.throws(() => recordOriginalReview(backup({ wrongQuestions: [question({ stage: 9 })] }), 'q1', attempt()), /关卡/);
  const multiple = { ...once, wrongQuestions: [...once.wrongQuestions, question({ id: 'q2' })] };
  assert.throws(() => recordOriginalReview(multiple, 'q2', attempt()), /另一道题/);
});

test('重复计算错因累计提示，改原因不清除已有顽固提示，日志保存先前错因', () => {
  const once = recordOriginalReview(backup(), 'q1', attempt({ correct: false, cause: '计算错', calcCause: '截位不统一' }));
  assert.equal(q(once).causeRepeatCount, 1);
  assert.equal(q(once).stubbornCause, undefined);
  const twice = recordOriginalReview(once, 'q1', attempt({ attemptId: 'attempt-2', correct: false, calcCause: '截位不统一' }));
  assert.equal(q(twice).causeRepeatCount, 2);
  assert.equal(q(twice).stubbornCause, '截位不统一');
  const changed = recordOriginalReview(twice, 'q1', attempt({ attemptId: 'attempt-3', correct: false, calcCause: '除法不熟' }));
  assert.equal(q(changed).causeRepeatCount, 1);
  assert.equal(q(changed).lastCause2, '除法不熟');
  assert.equal(q(changed).stubbornCause, '截位不统一');
  assert.equal(changed.reviewRecords[0].previousCause, '公式错');
  assert.equal(changed.reviewRecords[0].previousCalcCause, '分母误用');
  assert.equal(changed.reviewRecords[2].previousCalcCause, '截位不统一');
});

test('重刷成功只记重刷日志与独立计数，不推进关卡，重复提交不新增', () => {
  const raw = backup({ wrongQuestions: [question({ stage: 3, status: '复习中', nextReview: '2026-12-04', lastReviewAt: '2026-11-20' })] });
  const result = recordRescreenReview(raw, 'q1', attempt());
  assert.equal(q(result).stage, 3);
  assert.equal(q(result).nextReview, '2026-12-04');
  assert.equal(q(result).lastReviewAt, '2026-11-20');
  assert.equal(result.reviewRecords.length, 0);
  assert.equal(result.rescreenRecords.length, 1);
  assert.equal(result.rescreenRecords[0].passed, true);
  assert.deepEqual(result.daily['2026-11-28'], { rescreen: 1 });
  assert.deepEqual(recordRescreenReview(result, 'q1', attempt()), result);
});

test('重刷明确错答回待复盘；不独立、未解释的正确作答与答案未知不改原状态', () => {
  const raw = backup({ wrongQuestions: [question({ stage: 5, status: '已掌握', nextReview: null })] });
  const failed = recordRescreenReview(raw, 'q1', attempt({ correct: false }));
  assert.equal(q(failed).stage, 0);
  assert.equal(q(failed).status, '待复盘');
  for (const fields of [{ correct: true, independent: false }, { explained: false }, { explanation: '' }]) {
    const result = recordRescreenReview(raw, 'q1', attempt(fields));
    assert.equal(q(result).stage, 5);
    assert.equal(result.rescreenRecords[0].passed, false);
  }
  const unknown = recordRescreenReview(backup({ wrongQuestions: [question({ correctAnswer: '', stage: 3, status: '复习中' })] }), 'q1', attempt({ correct: false }));
  assert.equal(q(unknown).stage, 3);
  assert.equal(unknown.rescreenRecords[0].answerNeedsReview, true);
});

test('合并保留同ID本机更新，新增缺失题，旧与新孤立日志均保留', () => {
  const local = backup({
    customSetting: { keep: true },
    wrongQuestions: [question({ stage: 3, status: '复习中', notes: ['本机更新'], nextReview: '2026-12-04' })],
    reviewRecords: [{ wqid: 'old-orphan', date: '2026-10-01', correct: 0 }],
  });
  const incoming = backup({
    customSetting: { keep: false }, newUnknown: { imported: true },
    wrongQuestions: [question(), question({ id: 'q2' })],
    reviewRecords: [{ wqid: 'new-orphan', date: '2026-10-02', correct: 1 }, { wqid: 'q2', date: '2026-10-03', correct: 1 }],
  });
  const { archive, summary } = mergeArchives(local, incoming);
  assert.equal(archive.wrongQuestions.length, 2);
  assert.equal(q(archive).stage, 3);
  assert.equal(q(archive).nextReview, '2026-12-04');
  assert.deepEqual(q(archive).notes, ['本机更新']);
  assert.equal(archive.reviewRecords.length, 3);
  assert.equal(summary.addedQuestions, 1);
  assert.equal(summary.retainedQuestions, 1);
  assert.equal(summary.addedReviews, 2);
  assert.deepEqual(archive.customSetting, { keep: true });
  assert.deepEqual(archive.newUnknown, { imported: true });
  assert.equal(local.wrongQuestions.length, 1);
  assert.equal(incoming.wrongQuestions[0].stage, 0);
  assert.equal(mergeArchives(archive, incoming).summary.addedReviews, 0);
});

test('日志按全字段签名多重集合最大次数合并，既不删旧重复也不增重复导入', () => {
  const entry = { wqid: 'q1', date: '2026-11-01', correct: 1, extra: { b: 2, a: 1 } };
  const equivalent = { extra: { a: 1, b: 2 }, correct: 1, date: '2026-11-01', wqid: 'q1' };
  const local = backup({ reviewRecords: [entry, structuredClone(entry)] });
  const incoming = backup({ reviewRecords: [equivalent, structuredClone(entry), structuredClone(entry)] });
  const merged = mergeArchives(local, incoming);
  assert.equal(merged.archive.reviewRecords.length, 3);
  assert.equal(merged.summary.addedReviews, 1);
  assert.equal(mergeArchives(merged.archive, incoming).archive.reviewRecords.length, 3);
  assert.equal(mergeArchives(local, backup({ reviewRecords: [entry] })).archive.reviewRecords.length, 2);
});

test('各类历史日志分别增量合并，重复导入不额外增加重刷、专项或词语练习', () => {
  const keys = ['reviewRecords', 'rescreenRecords', 'findRecords', 'trainRecords', 'wordReviews'];
  const local = backup();
  const incoming = backup();
  for (const key of keys) {
    local[key] = [{ wqid: 'q1', date: '2026-11-01', kind: key }];
    incoming[key] = [{ wqid: 'q1', date: '2026-11-01', kind: key }, { wqid: 'orphan', date: '2026-11-02', kind: key }];
  }
  const once = mergeArchives(local, incoming);
  const twice = mergeArchives(once.archive, incoming);
  for (const key of keys) {
    assert.equal(once.archive[key].length, 2);
    assert.equal(once.summary.addedLogs[key], 1);
    assert.equal(twice.archive[key].length, 2);
    assert.equal(twice.summary.addedLogs[key], 0);
  }
  assert.equal(once.summary.addedReviews, 1);
  assert.throws(() => mergeArchives(local, { ...incoming, rescreenRecords: {} }), /日志格式/);
});

test('同名不同图片不覆盖，冲突新题及其日志暂不合入，其余题正常合并', () => {
  const local = backup({ _images: { shared: 'data:image/png;base64,AAAA' }, _imgCount: 1 });
  const incoming = backup({
    wrongQuestions: [question({ id: 'conflict', stemImageId: 'shared' }), question({ id: 'safe', noteImageIds: { n2: 'missing' } })],
    reviewRecords: [{ wqid: 'conflict', date: '2026-11-01' }, { wqid: 'safe', date: '2026-11-01' }, { wqid: 'orphan', date: '2026-11-01' }],
    _images: { shared: 'data:image/png;base64,BBBB', new: 'data:image/png;base64,CCCC' },
  });
  const { archive, summary } = mergeArchives(local, incoming);
  assert.equal(archive._images.shared, local._images.shared);
  assert.equal(archive._images.new, incoming._images.new);
  assert.equal(archive._imgCount, 2);
  assert.deepEqual(archive.wrongQuestions.map(item => item.id), ['q1', 'safe']);
  assert.equal(archive.wrongQuestions[1].noteImageIds.n2, 'missing');
  assert.deepEqual(archive.reviewRecords.map(item => item.wqid), ['safe', 'orphan']);
  assert.equal(summary.skippedQuestions, 1);
  assert.equal(summary.addedImages, 1);
  assert.deepEqual(summary.conflicts.map(item => item.type), ['image', 'question']);
});

const realSource = process.env.LEGACY_BACKUP_1026 || '/Users/jens/Documents/行测/错题复盘备份_2026-10-26.json';
test('真实70题/69日志/30图片保留关联与缺图字段，重复导入不增加题目或练习数', { skip: !existsSync(realSource) }, async () => {
  const raw = JSON.parse(await readFile(realSource, 'utf8'));
  const parsed = parseLegacy(raw);
  const queue = getReviewQueue(parsed, '2026-11-28');
  assert.equal(queue.length, 70);
  assert.equal(getReviewQueue(raw, '2026-11-28', { status: 'pending' }).length, 26);
  assert.equal(getReviewQueue(raw, '2026-11-28', { status: 'due' }).length, 44);
  assert.equal(getReviewQueue(raw, '2026-11-28', { status: 'stubborn' }).length, 1);
  assert.equal(getReviewQueue(raw, '2026-11-28', { status: 'rescreen' }).length, 44);
  assert.equal(getReviewQueue(raw, '2026-11-28', { module: '资料分析' }).length, 48);
  assert.equal(queue.filter(item => item.latestReview && item.effectiveLastReviewAt !== item.question.lastReviewAt).length, 20);
  const merged = mergeArchives(raw, parsed);
  assert.equal(merged.archive.wrongQuestions.length, 70);
  assert.equal(merged.archive.reviewRecords.length, 69);
  assert.equal(Object.keys(merged.archive._images).length, 30);
  assert.equal(merged.summary.addedQuestions, 0);
  assert.equal(merged.summary.addedReviews, 0);
  assert.equal(merged.summary.addedImages, 0);
  const after = parseLegacy(merged.archive);
  assert.equal(after.summary.missingImageReferences.length, 8);
  assert.equal(after.summary.orphanReviewCount, 1);
  assert.equal(after.summary.materialSuspectCount, 2);
  assert.equal(after.summary.materialMismatchCount, 1);
  assert.deepEqual(merged.archive.daily, raw.daily);
  const edited = editQuestion(raw, raw.wrongQuestions[0].id, { notes: ['测试笔记'] });
  assert.equal(edited.wrongQuestions.length, 70);
  assert.equal(edited.reviewRecords.length, 69);
  const reviewed = recordOriginalReview(edited, raw.wrongQuestions[0].id, attempt());
  assert.equal(reviewed.reviewRecords.length, 70);
  assert.deepEqual(reviewed.reviewRecords.slice(0, 69), raw.reviewRecords);
  assert.equal(reviewed.reviewRecords.at(-1).qtype, '原题');
  assert.equal(reviewed.reviewRecords.at(-1).seconds, null);
  assert.equal(raw.reviewRecords.length, 69);
  assert.equal(parseLegacy(reviewed).summary.missingImageReferences.length, 8);
});
test('新积累卡及回忆日志增量合并，整题原图冲突不偷换题面',()=>{
  const local={wrongQuestions:[],reviewRecords:[],_images:{image:'data:image/png;base64,AAAA'},wordNotes:[{id:'w1',term:'本机修订'}],knowledgeCards:[],wordNoteReviews:[{id:'l1'}]};
  const incoming={wrongQuestions:[{id:'conflict',questionImageId:'image'}],reviewRecords:[],_images:{image:'data:image/png;base64,BBBB'},wordNotes:[{id:'w1',term:'旧值'},{id:'w2',term:'新增'}],knowledgeCards:[{id:'k1'}],wordNoteReviews:[{id:'l1'},{id:'l2'}],knowledgeCardReviews:[{id:'klog'}]};
  const once=mergeArchives(local,incoming),twice=mergeArchives(once.archive,incoming);
  assert.equal(once.summary.skippedQuestions,1);
  assert.deepEqual(twice.archive.wordNotes,[{id:'w1',term:'本机修订'},{id:'w2',term:'新增'}]);
  assert.equal(twice.archive.knowledgeCards.length,1);
  assert.equal(twice.archive.wordNoteReviews.length,2);
  assert.equal(twice.archive.knowledgeCardReviews.length,1);
});


test('重刷只收已进入有效闭环的题，未知或矛盾状态不凭阶段数字放行',()=>{
 for(const changes of [{stage:0,status:'待复盘'},{stage:2,status:'待复盘'},{stage:5,status:'复习中'},{stage:2,status:''},{stage:2,status:'未知'}]){
  const raw=backup({wrongQuestions:[question(changes)]});assert.equal(getReviewQueue(raw,'2026-11-28',{status:'rescreen'}).length,0);assert.throws(()=>recordRescreenReview(raw,'q1',attempt()),/有效闭环/);
 }
});
test('重刷用最新复盘分类并联动一级二级错因，答对保留排程，答错记录状态迁移',()=>{
 const original=question({stage:3,status:'复习中',nextReview:'2026-12-05',workbenchReview:{fields:{module:'资料分析',point:'基期比重',cause:'审题关',calcCause:'时间取错'}}}),raw=backup({wrongQuestions:[original]});
 assert.equal(getReviewQueue(raw,'2026-11-28',{status:'rescreen',module:'资料分析',point:'基期比重',cause:'审题关',detail:'时间取错'}).length,1);assert.equal(getReviewQueue(raw,'2026-11-28',{status:'rescreen',cause:'公式错'}).length,0);
 const success=recordRescreenReview(raw,'q1',attempt());assert.equal(q(success).nextReview,'2026-12-05');assert.equal(success.rescreenRecords[0].result,'passed');assert.equal(success.rescreenRecords[0].beforeStage,3);assert.equal(success.rescreenRecords[0].afterStage,3);
 const failed=recordRescreenReview(raw,'q1',attempt({correct:false}));assert.equal(failed.rescreenRecords[0].result,'reset');assert.equal(failed.rescreenRecords[0].afterStage,0);assert.equal(failed.rescreenRecords[0].afterNextReview,null);assert.match(q(failed).notes.at(-1),/重刷答错/);assert.deepEqual(recordRescreenReview(failed,'q1',attempt({correct:false})),failed);assert.throws(()=>recordRescreenReview(failed,'q1',attempt({attemptId:'next'})),/有效闭环/);
});
test('同轮编号不可跨重刷和三关重复记账；非独立命中不通过，明确错答仍打回',()=>{
 const raw=backup({wrongQuestions:[question({stage:2,status:'复习中',nextReview:'2026-12-01'})]});const screened=recordRescreenReview(raw,'q1',attempt());assert.throws(()=>recordOriginalReview(screened,'q1',attempt()),/另一种复习流程/);
 const reviewed=recordOriginalReview(raw,'q1',attempt());assert.throws(()=>recordRescreenReview(reviewed,'q1',attempt()),/另一种复习流程/);
 for(const recallMode of ['remembered','guess','hinted','assisted','unfinished'])for(const correct of [true,false]){const result=recordRescreenReview(raw,'q1',attempt({recallMode,correct}));assert.equal(result.rescreenRecords[0].passed,false);assert.equal(result.rescreenRecords[0].result,recallMode!=='unfinished'&&(!correct||['guess','remembered'].includes(recallMode))?'reset':'unverified');assert.equal(q(result).stage,recallMode!=='unfinished'&&(!correct||['guess','remembered'].includes(recallMode))?0:2);}
});

test('重刷未作答与题面答案待核对不判错不打回，猜错或记忆错误只打回一次',()=>{
 const raw=backup({wrongQuestions:[question({stage:3,status:'复习中',nextReview:'2026-12-01'})]});
 for(const fields of [{answered:false},{recallMode:'unfinished'},{contentComplete:false}]){const next=recordRescreenReview(raw,'q1',attempt({correct:false,...fields}));assert.equal(q(next).stage,3);assert.equal(next.rescreenRecords[0].correct,null);assert.equal(next.rescreenRecords[0].passed,false);}
 const unknown=recordRescreenReview(backup({wrongQuestions:[question({stage:3,status:'复习中',correctAnswer:''})]}),'q1',attempt({correct:false}));assert.equal(unknown.rescreenRecords[0].correct,null);assert.equal(q(unknown).stage,3);
 for(const recallMode of ['guess','remembered','assisted']){const next=recordRescreenReview(raw,'q1',attempt({correct:false,independent:false,recallMode}));assert.equal(q(next).stage,0);assert.equal(next.rescreenRecords[0].independent,false);assert.equal(next.rescreenRecords[0].passed,false);assert.deepEqual(recordRescreenReview(next,'q1',attempt({correct:false,independent:false,recallMode})),next);}
});

 test('猜对与记忆答对打回待复盘，保留答对事实、历史三关和笔记，重复提交幂等',()=>{
 const raw=backup({wrongQuestions:[question({stage:3,status:'复习中',nextReview:'2026-12-20',notes:['原笔记']})],reviewRecords:[{wqid:'q1',stage:3,date:'2026-11-20'}]});
 for(const recallMode of ['guess','remembered']) {
  const evidence=attempt({correct:true,independent:false,recallMode});
  const next=recordRescreenReview(raw,'q1',evidence),log=next.rescreenRecords[0];
  assert.equal(q(next).stage,0);assert.equal(q(next).status,'待复盘');assert.equal(q(next).nextReview,null);
  assert.equal(log.correct,true);assert.equal(log.passed,false);assert.equal(log.result,'reset');assert.equal(log.resetReason,recallMode);
  assert.equal(log.beforeStage,3);assert.deepEqual(next.reviewRecords,raw.reviewRecords);assert.equal(q(next).notes[0],'原笔记');
  assert.doesNotMatch(q(next).notes.at(-1),/答错/);assert.deepEqual(recordRescreenReview(JSON.parse(JSON.stringify(next)),'q1',evidence),next);
 }
});

test('批量合并返回真实题目ID，新题、同ID与不同ID来源关联均可接回复盘',()=>{
 const base=backup({wrongQuestions:[question({id:'local',sourceQuestionKey:'hash:1'})]});
 const source=backup({wrongQuestions:[question({id:'remote',sourceQuestionKey:'hash:1'}),question({id:'new',sourceQuestionKey:'hash:2',qno:2})]});source.kind='zhijin-evidence-import';
 const merged=mergeArchives(base,source);assert.deepEqual(merged.summary.questionIds,['local','new']);
 const again=mergeArchives(merged.archive,source);assert.deepEqual(again.summary.questionIds,['local','new']);assert.equal(again.summary.addedQuestions,0);
});

test('同图外置引用与原图数据比较不产生假冲突，不同图片仍保留冲突',()=>{
 const original=question({questionImageId:'picture'}),local=backup({wrongQuestions:[original],_images:{picture:'img-saved'}}),incoming=backup({wrongQuestions:[original],_images:{picture:'data:image/png;base64,original'}});
 const same=mergeArchives(local,incoming,{resolveImage:id=>id==='picture'?'data:image/png;base64,original':''});
 assert.equal(same.summary.conflicts.length,0);assert.equal(same.archive._images.picture,'img-saved');
 const changed=mergeArchives(local,incoming,{resolveImage:()=> 'data:image/png;base64,different'});assert.equal(changed.summary.conflicts[0].type,'image');
 const missing=mergeArchives(local,incoming,{resolveImage:()=>''});assert.equal(missing.summary.conflicts[0].type,'image');
});
