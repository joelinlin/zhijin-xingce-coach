import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_PROFILE, MODULES, todayKey, validateRecord, validateProfile, assessment as assessAt, moduleAssessment, paperAssessment, weeklySummary, validateBackup, validateReview, migrateState, parseQuestionList } from '../dist/engine.mjs';

const profile = structuredClone(DEFAULT_PROFILE);
const assessment = (records, profile, exam, now = new Date('2026-11-28T04:00:00Z')) => assessAt(records, profile, exam, now);
const record = (overrides = {}) => ({
  id: 'sample-1', date: '2026-11-28', exam: 'hainan', module: '资料分析', source: '限时专项 1',
  total: 20, correct: 17, unanswered: 0, minutes: 25, difficulty: '常规', isNew: true, reason: '', note: '',
  familiarity: overrides.isNew === false ? 'repeat' : 'unseen', validity: 'valid', guesses: 0, complete: true, ruleVersion: 1,
  sourceUrl: '', mode: 'fenbi', listsConfirmed: false, wrongQuestions: '', blankQuestions: '', guessQuestions: '', slowQuestions: '',
  template: '', scoreSource: '', cardCompleted: false, cardMinutes: null,
  ...overrides,
});
const backup = (overrides = {}) => ({ version: 2, profile: structuredClone(profile), records: [record()], completed: {}, verified: {}, reviews: [], ...overrides });

test('上海日期按本地午夜切换，不随执行环境时区变化', () => {
  assert.equal(todayKey(new Date('2026-11-27T15:59:59Z')), '2026-11-27');
  assert.equal(todayKey(new Date('2026-11-27T16:00:00Z')), '2026-11-28');
});

test('合法训练记录通过；拒绝类型、日期、范围和枚举错误', () => {
  assert.deepEqual(validateRecord(record()), []);
  for (const invalid of [null, [], 'record']) assert.ok(validateRecord(invalid).length);
  for (const overrides of [
    { id: '' }, { date: '2026-02-30' }, { date: '2026-2-01' }, { exam: 'unknown' },
    { module: '未知模块' }, { source: ' ' }, { total: 0 }, { total: 1.5 }, { correct: -1 },
    { correct: '17' }, { unanswered: 0.5 }, { minutes: 0 }, { minutes: Infinity },
    { difficulty: '难' }, { isNew: 'true' }, { reason: null }, { note: {} },
  ]) assert.ok(validateRecord(record(overrides)).length, JSON.stringify(overrides));
});

test('答对与未作答互斥，未作答计入正确率分母', () => {
  assert.deepEqual(validateRecord(record({ correct: 17, unanswered: 3 })), []);
  assert.ok(validateRecord(record({ correct: 18, unanswered: 3 })).some(error => error.includes('之和')));
  assert.ok(validateRecord(record({ correct: 21 })).some(error => error.includes('之和')));
  assert.equal(assessment([record({ unanswered: 3 })], profile, 'hainan').accuracy, 85);
});

test('整卷模考必须提供对应考试分制内的实际分数', () => {
  assert.ok(MODULES.includes('整卷模考'));
  for (const [exam, fullScore] of [['hainan', 100], ['national', 100], ['career-a', 150], ['career-c', 150]]) {
    for (const paperScore of [0, 70.5, fullScore])
      assert.deepEqual(validateRecord(record({ exam, module: '整卷模考', paperScore })), []);
    for (const paperScore of [undefined, null, '70', -1, fullScore + 1, NaN, Infinity])
      assert.ok(validateRecord(record({ exam, module: '整卷模考', paperScore })).some(error => error.includes('整卷分数')));
  }
  assert.deepEqual(validateRecord(record()), []);
  const result = weeklySummary([record({ module: '整卷模考', paperScore: 70 })], 'hainan', new Date('2026-11-28T04:00:00Z'));
  assert.equal(result.modules.find(item => item.module === '整卷模考').count, 1);
  assert.equal(result.records[0].paperScore, 70);
});

test('学习档案检查有效日期、正数和分数上限，允许零分基线', () => {
  assert.deepEqual(validateProfile(profile), []);
  assert.deepEqual(validateProfile({ ...profile, baseline100: 0, baseline150: 0, baselineAccuracy: 0 }), []);
  for (const overrides of [
    { name: '' }, { dailyMinutes: 0 }, { dailyMinutes: 961 }, { dailyMinutes: '360' },
    { windowStart: '2027-02-29' }, { windowEnd: '2027-02-28' }, { targetCount: 0 },
    { targetCount: 2.5 }, { targetAccuracy: 101 }, { targetMinutes: -1 }, { baselineMinutes: 0 },
    { target100: 101 }, { target150: 151 }, { baseline100: -1 }, { baseline150: 151 },
    { baselineAccuracy: NaN },
  ]) assert.ok(validateProfile({ ...profile, ...overrides }).length, JSON.stringify(overrides));
  assert.ok(validateProfile(null).length);
});

test('第二重点模块支持待诊断与有效模块，并兼容旧档案缺失该字段', () => {
  assert.equal(DEFAULT_PROFILE.secondaryModule, '待诊断');
  const legacy = { ...profile };
  delete legacy.secondaryModule;
  assert.deepEqual(validateProfile(legacy), []);
  for (const secondaryModule of ['待诊断', '判断推理', '言语理解', '数量关系', '政治理论与常识', '综合分析'])
    assert.deepEqual(validateProfile({ ...profile, secondaryModule }), []);
  for (const secondaryModule of ['', null, 1, '资料分析', '整卷模考', '未知模块'])
    assert.ok(validateProfile({ ...profile, secondaryModule }).some(error => error.includes('第二重点')));
});

test('验收排除其他考试、其他模块、熟题、不同题量和非标准难度', () => {
  const records = [
    record({ exam: 'national' }), record({ module: '判断推理' }), record({ isNew: false }),
    record({ total: 25 }), record({ difficulty: '较难' }), record({ difficulty: '较易' }),
  ];
  const empty = assessment(records, profile, 'hainan');
  assert.equal(empty.status, 'empty');
  assert.equal(empty.sampleCount, 0);
  assert.equal(empty.accuracy, null);
  assert.equal(empty.latest, null);
  assert.match(empty.advice, /基线/);
  assert.equal(assessment([...records, record()], profile, 'hainan').sampleCount, 1);
});

test('连续三组、跨两天、三组全部联合达标才通过', () => {
  const passing = [record({ date: '2026-11-26' }), record({ date: '2026-11-27' }), record()];
  const result = assessment(passing, profile, 'hainan');
  assert.equal(result.status, 'ready');
  assert.equal(result.passCount, 3);
  assert.equal(result.dayCount, 3);
  assert.equal(result.latest.date, '2026-11-28');
  assert.equal(assessment(passing.slice(0, 2), profile, 'hainan').status, 'building');
  const sameDay = assessment([record(), record(), record()], profile, 'hainan');
  assert.equal(sameDay.status, 'building');
  assert.equal(sameDay.dayCount, 1);
  assert.match(sameDay.label, /跨日/);
  assert.equal(assessment([passing[0], passing[1], record({ correct: 10, minutes: 40 })], profile, 'hainan').status, 'building');
});

test('分别平均达标不等于联合达标，建议区分四种表现', () => {
  const records = [
    record({ date: '2026-11-26', correct: 20, minutes: 30 }),
    record({ date: '2026-11-27', correct: 14, minutes: 20 }),
    record({ correct: 17, minutes: 25 }),
  ];
  const result = assessment(records, profile, 'hainan');
  assert.equal(result.status, 'building');
  assert.equal(result.passCount, 1);
  assert.match(assessment([records[0]], profile, 'hainan').advice, /正确率达标，但用时超标/);
  assert.match(assessment([records[1]], profile, 'hainan').advice, /用时达标，但正确率不足/);
  assert.match(result.advice, /联合达标/);
  assert.match(assessment([record({ correct: 14, minutes: 30 })], profile, 'hainan').advice, /均未达标/);
});

test('验收只取按日期排列的最近三组合格样本且不修改输入', () => {
  const records = [
    record({ id: 'old', date: '2026-11-20' }),
    record({ id: 'newest', correct: 10, minutes: 30 }),
    record({ id: 'middle', date: '2026-11-26', correct: 10, minutes: 30 }),
    record({ id: 'recent', date: '2026-11-27' }),
    record({ id: 'different-count', total: 10, correct: 10 }),
  ];
  const original = structuredClone(records);
  const result = assessment(records, profile, 'hainan');
  assert.equal(result.sampleCount, 3);
  assert.equal(result.passCount, 1);
  assert.equal(result.latest.id, 'newest');
  assert.equal(result.accuracy, 50);
  assert.equal(result.minutes, 30);
  assert.deepEqual(records, original);
});

test('未来日期不参与验收，同日记录保持插入顺序', () => {
  const records = [record({ date: '2026-11-26' }), record({ date: '2026-11-27' }), record()];
  const beforeMidnight = assessment(records, profile, 'hainan', new Date('2026-11-27T15:59:59Z'));
  assert.equal(beforeMidnight.sampleCount, 2);
  assert.equal(beforeMidnight.status, 'building');
  const afterMidnight = assessment(records, profile, 'hainan', new Date('2026-11-27T16:00:00Z'));
  assert.equal(afterMidnight.sampleCount, 3);
  assert.equal(afterMidnight.status, 'ready');
  assert.equal(assessment([record({ date: '2026-11-29' })], profile, 'hainan').status, 'empty');
  const sameDay = assessment([
    record({ id: 'first' }), record({ id: 'second' }), record({ id: 'third' }),
    record({ id: 'last', correct: 10 }),
  ], profile, 'hainan');
  assert.equal(sameDay.latest.id, 'last');
  assert.equal(sameDay.sampleCount, 3);
  assert.equal(sameDay.passCount, 2);
});

test('周报取上海最近七自然天，排除未来和其他考试，并按题量计算正确率', () => {
  const records = [
    record({ date: '2026-11-21' }),
    record({ date: '2026-11-22', total: 10, correct: 5, minutes: 10 }),
    record({ date: '2026-11-28', correct: 20, isNew: false, minutes: 20, module: '判断推理' }),
    record({ date: '2026-11-29' }),
    record({ exam: 'national' }),
  ];
  const result = weeklySummary(records, 'hainan', new Date('2026-11-27T16:00:00Z'));
  assert.equal(result.count, 2);
  assert.equal(result.total, 30);
  assert.equal(result.correct, 25);
  assert.equal(result.accuracy, 25 / 30 * 100);
  assert.equal(result.minutes, 30);
  assert.equal(result.newCount, 1);
  assert.equal(result.days, 2);
  assert.deepEqual(result.records.map(item => item.date), ['2026-11-28', '2026-11-22']);
  assert.equal(result.modules.find(item => item.module === '判断推理').accuracy, 100);
  assert.equal(result.modules.find(item => item.module === '综合分析').accuracy, null);
  assert.equal(result.modules.length, MODULES.length);
});

test('周报跨年边界正确，没有数据时正确率为空', () => {
  const result = weeklySummary([
    record({ date: '2026-12-27' }), record({ date: '2026-12-28' }), record({ date: '2027-01-03' }),
  ], 'hainan', new Date('2027-01-03T04:00:00Z'));
  assert.equal(result.count, 2);
  const empty = weeklySummary([], 'hainan', new Date('2027-01-03T04:00:00Z'));
  assert.equal(empty.accuracy, null);
  assert.equal(empty.minutes, 0);
  assert.equal(empty.days, 0);
});

test('备份校验嵌套记录、档案和状态类型，核对记录必须有完整依据', () => {
  const verified = { q1: { module: '资料分析', topic: '基期量', source: '原卷第 100 题', note: '', verifiedAt: '2026-11-28T04:00:00.000Z' } };
  assert.deepEqual(validateBackup(backup({ completed: { task1: true, task2: false }, verified })), []);
  for (const invalid of [null, [], 1]) assert.ok(validateBackup(invalid).length);
  for (const overrides of [
    { version: 3 }, { profile: null }, { records: {} }, { records: [record({ total: -1 })] },
    { completed: null }, { completed: [] }, { completed: { task1: 'true' } },
    { verified: [] }, { verified: { q1: true } },
    { verified: { q1: { ...verified.q1, source: '' } } },
    { verified: { q1: { ...verified.q1, module: '未知模块' } } },
    { verified: { q1: { ...verified.q1, verifiedAt: '2026-02-30T04:00:00.000Z' } } },
    { verified: { q1: { ...verified.q1, verifiedAt: '2026-11-28' } } },
  ]) assert.ok(validateBackup(backup(overrides)).length, JSON.stringify(overrides));
});

test('备份拒绝重复训练编号，避免导入后删除或编辑错位', () => {
  assert.deepEqual(validateBackup(backup({ records: [record({ id: 'one' }), record({ id: 'two' })] })), []);
  assert.ok(validateBackup(backup({ records: [record(), record({ date: '2026-11-27' })] }))
    .some(error => error.includes('重复')));
  assert.ok(validateBackup(backup({ records: [null, record()] })).length);
});

test('未知耗时可以保存，但熟题、混合、未知熟悉度、不完整和未确认版本不参与验收', () => {
  assert.deepEqual(validateRecord(record({ minutes: null })), []);
  for (const overrides of [
    { minutes: null }, { familiarity: 'repeat', isNew: true }, { familiarity: 'mixed' }, { familiarity: 'unknown' },
    { validity: 'invalid' }, { complete: false }, { ruleVersion: null }, { ruleVersion: 2 },
  ]) assert.equal(assessment([record(overrides)], profile, 'hainan').sampleCount, 0, JSON.stringify(overrides));
  assert.ok(validateRecord(record({ guesses: 21 })).length);
  assert.ok(validateRecord(record({ unanswered: 3, guesses: 18 })).length);
  assert.ok(validateRecord(record({ familiarity: 'new' })).length);
  assert.ok(validateRecord(record({ complete: 'true' })).length);
  assert.ok(validateRecord(record({ sourceUrl: 'javascript:alert(1)' })).length);
  assert.deepEqual(validateRecord(record({ sourceUrl: 'https://example.com/questions', guesses: 3 })), []);
});

test('言语判断须先确认独立标准，改版本不追认旧成绩', () => {
  const data = [record({ module: '言语理解' })];
  const unset = moduleAssessment(data, profile, 'hainan', '言语理解', new Date('2026-11-28T04:00:00Z'));
  assert.equal(unset.configured, false);
  assert.equal(unset.status, 'empty');
  const configured = structuredClone(profile);
  configured.rules.hainan['言语理解'] = { count: 20, accuracy: 80, minutes: 25, version: 1 };
  assert.equal(moduleAssessment(data, configured, 'hainan', '言语理解').passCount, 1);
  configured.rules.hainan['言语理解'].version = 2;
  assert.equal(moduleAssessment(data, configured, 'hainan', '言语理解').sampleCount, 0);
  assert.equal(moduleAssessment(data, configured, 'national', '言语理解').configured, false);
});

test('完整题号清单检查范围、重复、重叠及整组数量，部分清单不推断余题', () => {
  assert.deepEqual(parseQuestionList('1，2 3、4;5；6\n7', 20), { numbers: [1, 2, 3, 4, 5, 6, 7], errors: [] });
  for (const text of ['0', '21', '1,1', '1-3', '2.5', 'a']) assert.ok(parseQuestionList(text, 20).errors.length, text);
  const full = record({ correct: 16, unanswered: 1, guesses: 2, listsConfirmed: true,
    wrongQuestions: '1,2,3', blankQuestions: '4', guessQuestions: '2,5', slowQuestions: '3,6' });
  assert.deepEqual(validateRecord(full), []);
  assert.ok(validateRecord({ ...full, wrongQuestions: '1,2' }).some(error => error.includes('数量')));
  assert.ok(validateRecord({ ...full, blankQuestions: '3' }).some(error => error.includes('重叠')));
  assert.ok(validateRecord({ ...full, guessQuestions: '4,5' }).some(error => error.includes('重叠')));
  assert.ok(validateRecord({ ...full, guessQuestions: '2' }).some(error => error.includes('数量')));
  assert.deepEqual(validateRecord({ ...full, wrongQuestions: '1', blankQuestions: '', guessQuestions: '', listsConfirmed: false }), []);
});

const paperProfile = () => {
  const p = structuredClone(profile);
  p.examSettings.hainan.template = '测试卷型';
  return p;
};
const paper = (overrides = {}) => record({ module: '整卷模考', total: 110, correct: 80, minutes: 110,
  paperScore: 70, template: '测试卷型', scoreSource: '该卷实际报告', mode: 'paper', cardCompleted: true, cardMinutes: 10, ...overrides });
const paperResult = (records, p = paperProfile(), exam = 'hainan') => paperAssessment(records, p, exam, new Date('2026-11-28T04:00:00Z'));

test('整卷须同模板、配置版本、完整未见、有效分数来源且跨日连续三份达标', () => {
  const records = [paper({ date: '2026-11-26' }), paper({ date: '2026-11-27' }), paper()];
  assert.equal(paperResult(records).status, 'ready');
  assert.equal(paperResult(records).samples.length, 3);
  assert.equal(paperResult([paper(), paper(), paper()]).status, 'building');
  for (const overrides of [{ exam: 'national' }, { template: '另一卷型' }, { ruleVersion: null }, { ruleVersion: 2 },
    { familiarity: 'mixed' }, { complete: false }, { validity: 'invalid' }, { scoreSource: '' }, { minutes: null }, { date: '2026-11-29' }])
    assert.equal(paperResult([paper(overrides)]).sampleCount, 0, JSON.stringify(overrides));
  assert.equal(paperResult([records[0], records[1], paper({ paperScore: 69.9 })]).status, 'building');
  assert.equal(paperResult([paper()], profile).configured, false);
});

test('整卷验收同时检查答题预算、真实涂卡和总限时，不筛掉已知失败场次', () => {
  for (const overrides of [{ minutes: 111, cardMinutes: 5 }, { cardCompleted: false }, { cardMinutes: null }, { cardMinutes: 11 }]) {
    const result = paperResult([paper(overrides)]);
    assert.equal(result.sampleCount, 1);
    assert.equal(result.passCount, 0, JSON.stringify(overrides));
  }
  assert.equal(paperResult([paper({ minutes: 108, cardMinutes: 12 })]).passCount, 1);
  const records = [paper({ date: '2026-11-24' }), paper({ date: '2026-11-25' }), paper({ date: '2026-11-26' }), paper({ cardCompleted: false })];
  assert.equal(paperResult(records).status, 'building');
  assert.equal(paperResult(records).passCount, 2);
});

test('职测A/C独立配置目标与时限，未确认不能套用110分钟方案', () => {
  assert.equal(profile.examSettings['career-a'].totalMinutes, null);
  assert.equal(profile.examSettings['career-a'].targetScore, 120);
  assert.equal(profile.examSettings['career-a'].budgets.length, 6);
  assert.equal(profile.examSettings['career-a'].budgets.reduce((sum, item) => sum + item.minutes, 0), 0);
  assert.equal(paperResult([], profile, 'career-a').configured, false);
  const configured = structuredClone(profile);
  Object.assign(configured.examSettings['career-a'], { template: '职测测试卷', totalMinutes: 90, cardMinutes: 5 });
  const r = paper({ exam: 'career-a', template: '职测测试卷', paperScore: 120, minutes: 85, cardMinutes: 5 });
  assert.equal(paperResult([r], configured, 'career-a').passCount, 1);
  assert.equal(paperResult([r], configured, 'career-c').sampleCount, 0);
  assert.equal(paperResult([{ ...r, paperScore: 119 }], configured, 'career-a').passCount, 0);
});

test('独立档案校验预算、规则版本和未知时限，保留可选计划对象', () => {
  assert.deepEqual(validateProfile({ ...profile, dayModes: {}, weeklyFocus: {} }), []);
  for (const change of [
    p => { p.quantityEnabled = 'false'; }, p => { p.rules.hainan['言语理解'] = {}; },
    p => { p.examSettings.hainan.cardMinutes = 120; }, p => { p.examSettings.hainan.targetScore = 101; },
    p => { p.examSettings.hainan.budgets[0].minutes = 200; }, p => { p.examSettings.hainan.version = 0; },
    p => { p.examSettings.hainan.examDate = '2027-02-30'; }, p => { p.rules.hainan['资料分析'].version = 0; },
  ]) {
    const p = structuredClone(profile); change(p); assert.ok(validateProfile(p).length);
  }
});

test('周报分开四种熟悉度，保留真实零分，排除无效场次能力统计且未知用时不记零', () => {
  const records = [record({ id: 'unseen', correct: 0, minutes: null }),
    record({ id: 'repeat', familiarity: 'repeat', correct: 10 }),
    record({ id: 'mixed', familiarity: 'mixed', correct: 15 }),
    record({ id: 'unknown', familiarity: 'unknown', correct: 5, minutes: null }),
    record({ id: 'invalid', validity: 'invalid', correct: 0 })];
  const result = weeklySummary(records, 'hainan', new Date('2026-11-28T04:00:00Z'));
  assert.equal(result.count, 5);
  assert.equal(result.validCount, 4);
  assert.equal(result.invalidCount, 1);
  assert.equal(result.total, 80);
  assert.equal(result.correct, 30);
  assert.equal(result.accuracy, 37.5);
  assert.equal(result.newCount, 1);
  assert.equal(result.byFamiliarity.unseen.accuracy, 0);
  assert.equal(result.byFamiliarity.repeat.accuracy, 50);
  assert.equal(result.unknownMinutesCount, 2);
  assert.equal(result.knownMinutes, 75);
  assert.equal(weeklySummary([record({ minutes: null })], 'hainan', new Date('2026-11-28T04:00:00Z')).minutes, null);
});

const review = (overrides = {}) => ({ id: 'review-1', exam: 'hainan', recordId: null, legacyId: null, question: '1', module: '资料分析',
  topic: '基期量', trigger: 'wrong', cause: '时间看错', evidence: '将上年识别为本年', action: '先圈时间', condition: '同类未见题复测',
  originalMethod: '', alternativeMethod: '', createdAt: '2026-11-26', dueDate: '2026-11-28', status: 'diagnose', evaluationIds: [], ...overrides });

test('复盘关联须存在且同考试，复测还须同模块；原题状态不能自行升级新题能力', () => {
  const records = [record({ id: 'current' }), record({ id: 'other-exam', exam: 'national' }), record({ id: 'other-module', module: '言语理解' })];
  assert.deepEqual(validateReview(review({ recordId: 'current', evaluationIds: ['current'] }), records), []);
  assert.deepEqual(validateReview(review({ legacyId: 'old-database-id', status: 'original-pass' }), records), []);
  for (const overrides of [{ recordId: 'missing' }, { recordId: 'other-exam' }, { evaluationIds: ['missing'] },
    { evaluationIds: ['other-exam'] }, { evaluationIds: ['other-module'] }, { evaluationIds: ['current', 'current'] },
    { status: 'ready' }, { dueDate: '2026-02-30' }, { action: null }]) assert.ok(validateReview(review(overrides), records).length);
  assert.equal(assessment([], profile, 'hainan').status, 'empty');
  assert.deepEqual(validateBackup(backup({ records, reviews: [review({ recordId: 'current', evaluationIds: ['current'] })] })), []);
  assert.ok(validateBackup(backup({ reviews: [review(), review()] })).some(error => error.includes('重复')));
});

test('v1迁移保留原数据与附加字段，不补造耗时或完整组确认，不追认规则', () => {
  const oldProfile = structuredClone(profile);
  delete oldProfile.examSettings; delete oldProfile.rules; delete oldProfile.quantityEnabled;
  const oldRecord = { id: 'old', date: '2026-11-28', exam: 'hainan', module: '资料分析', source: '旧练习',
    total: 20, correct: 20, unanswered: 0, difficulty: '常规', isNew: true, reason: '', note: '保留笔记' };
  const original = { version: 1, profile: oldProfile, records: [oldRecord], completed: {}, verified: {}, customData: { preserved: true } };
  const snapshot = structuredClone(original), result = migrateState(original);
  assert.deepEqual(original, snapshot);
  assert.equal(result.version, 2);
  assert.equal(result.records[0].minutes, null);
  assert.equal(result.records[0].familiarity, 'unseen');
  assert.equal(result.records[0].ruleVersion, null);
  assert.equal(result.records[0].complete, false);
  assert.equal(result.records[0].note, '保留笔记');
  assert.deepEqual(result.reviews, []);
  assert.equal(result.customData.preserved, true);
  assert.equal(assessment(result.records, result.profile, 'hainan').sampleCount, 0);
  assert.deepEqual(validateBackup(original), []);
  assert.deepEqual(validateBackup(result), []);
  assert.deepEqual(migrateState(result), result);
});

test('老v2备份缺失新增字段时迁移兜底，避免运行时裸读写崩溃', () => {
  const oldV2 = { version: 2, profile: structuredClone(profile), records: [], exam: 'hainan' };
  const result = migrateState(oldV2);
  assert.deepEqual(result.historyRemoved, {});
  assert.deepEqual(result.verified, {});
  assert.deepEqual(result.completed, {});
  assert.deepEqual(result.reviews, []);
  assert.deepEqual(result.reviewDrafts, {});
  assert.deepEqual(validateBackup(result), []);
  assert.deepEqual(migrateState(result), result);
  // 复现线上崩溃场景：无守卫写入 historyRemoved 与 verified 不再抛错
  result.historyRemoved['r1'] = new Date().toISOString();
  result.verified['r1'] = { module: '政治理论' };
  result.completed['t1'] = true;
  assert.ok(result.historyRemoved['r1']);
});

test('v2备份不能把缺失标准、非法复盘关联或错误记录类型悄悄补成可验收证据', () => {
  for (const overrides of [{ reviews: null }, { reviews: [review({ recordId: 'missing' })] },
    { records: [record({ ruleVersion: undefined })] }, { records: [record({ complete: undefined })] },
    { records: [record({ familiarity: undefined })] }, { records: [record({ minutes: undefined })] }])
    assert.ok(validateBackup(backup(overrides)).length);
});
