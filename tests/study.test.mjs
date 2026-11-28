import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_PROFILE, validateRecord, validateReview, validateBackup } from '../dist/engine.mjs';
import { parseBatchReport, evaluateAction, evidenceTasks, aggregateCauses } from '../dist/study.mjs';

const profile = structuredClone(DEFAULT_PROFILE);
const now = new Date('2026-11-28T04:00:00Z');
const validation = { count: 20, accuracy: 85, minutes: 25 };
const review = (overrides = {}) => ({
  id: 'action-1', exam: 'hainan', recordId: null, legacyId: null, legacyIds: [], question: '1', module: '资料分析', topic: '基期量',
  trigger: 'wrong', cause: '时间看错', evidence: '将上年识别为本年', action: '列式前圈出基期时间', condition: '20题85%且25分钟以内',
  originalMethod: '', alternativeMethod: '', createdAt: '2026-11-26', dueDate: '2026-11-28', status: 'corrected', evaluationIds: [],
  validation: { ...validation, frozenAt: '2026-11-26T04:00:00.000Z' }, ...overrides,
});
const record = (overrides = {}) => ({
  id: 'record-1', date: '2026-11-28', exam: 'hainan', module: '资料分析', source: '粉笔专项', total: 20, correct: 17,
  unanswered: 0, guesses: 0, minutes: 25, difficulty: '常规', isNew: true, familiarity: 'unseen', validity: 'valid',
  complete: true, ruleVersion: 1, reason: '', note: '', sourceUrl: '', mode: 'fenbi', listsConfirmed: false,
  wrongQuestions: '', blankQuestions: '', guessQuestions: '', slowQuestions: '',
  topic: '基期量', actionIds: ['action-1'], appliedAction: true, repeatedIssue: false,
  actionValidation: { 'action-1': { ...validation } }, ...overrides,
});

test('TSV逐行解析明示字段，日期、零值和新旧口径准确保留', () => {
  const result = parseBatchReport('日期\t模块\t来源\t题量\t答对\t未答\t猜答\t分钟\t新旧\t考点\n2026/11/28\t资料\t粉笔A\t20\t17\t0\t0\t25\t全部未见\t基期量\n2026-11-27\t言语\t粉笔B\t10\t0\t1\t2\t12.5\t熟题\t中心理解', 'hainan', profile);
  assert.deepEqual(result.errors, []);
  assert.equal(result.candidates.length, 2);
  const first = result.candidates[0];
  assert.equal(first.line, 2);
  assert.deepEqual(first.missing, []);
  assert.equal(first.record.date, '2026-11-28');
  assert.equal(first.record.unanswered, 0);
  assert.equal(first.record.guesses, 0);
  assert.equal(first.record.module, '资料分析');
  assert.equal(first.record.familiarity, 'unseen');
  assert.equal(result.candidates[1].record.correct, 0);
  assert.equal(result.candidates[1].record.familiarity, 'repeat');
  assert.equal(first.record.complete, undefined);
  assert.equal(first.record.ruleVersion, undefined);
});

test('CSV支持引号、逗号、双引号及字段内换行，不错移字段', () => {
  const result = parseBatchReport('日期,模块,来源,题量,答对,未答,猜答,用时（分钟）,新旧,考点\n2026-11-28,资料分析,"粉笔,\"\"每日\"\"\n专项",20,17,0,0,25:30,新题,基期量', 'national', profile);
  assert.deepEqual(result.errors, []);
  assert.equal(result.candidates[0].record.source, '粉笔,"每日"\n专项');
  assert.equal(result.candidates[0].record.correct, 17);
  assert.equal(result.candidates[0].record.minutes, 25.5);
  assert.ok(parseBatchReport('日期,模块,题量\n2026-11-28,"资料分析,20', 'hainan', profile).errors.length);
  assert.ok(parseBatchReport('日期,模块,题量,题量\n2026-11-28,资料分析,20,20', 'hainan', profile).errors.length);
});

test('限定明文报告只提取明确结果，不补造日期、来源、零猜答或新题状态', () => {
  const result = parseBatchReport('资料分析 20题 对17 用时25分钟\n2026-11-28 言语理解 正确8/10 用时12分30秒 新题', 'hainan', profile);
  assert.deepEqual(result.errors, []);
  const first = result.candidates[0];
  assert.equal(first.record.total, 20);
  assert.equal(first.record.correct, 17);
  assert.equal(first.record.minutes, 25);
  assert.equal(first.record.date, undefined);
  assert.equal(first.record.guesses, undefined);
  assert.equal(first.record.unanswered, undefined);
  assert.equal(first.record.familiarity, 'unknown');
  assert.ok(first.missing.includes('familiarity'));
  assert.ok(first.missing.includes('source'));
  assert.equal(result.candidates[1].record.total, 10);
  assert.equal(result.candidates[1].record.correct, 8);
  assert.equal(result.candidates[1].record.minutes, 12.5);
});

test('逐行键值报告合并为一组，空行分组，不把题量与答对拆成独立训练', () => {
  const input = '日期：2026-11-28\n模块：资料分析\n来源：粉笔专项\n题量：20\n答对：17\n未答：0\n猜答：0\n用时：25分钟\n新旧：全部未见\n考点：基期量\n\n日期：2026-11-27\n模块：言语理解\n题量：10\n答对：8';
  const result = parseBatchReport(input, 'hainan', profile);
  assert.deepEqual(result.errors, []);
  assert.equal(result.candidates.length, 2);
  assert.equal(result.candidates[0].record.total, 20);
  assert.equal(result.candidates[0].record.correct, 17);
  assert.deepEqual(result.candidates[0].missing, []);
  assert.equal(result.candidates[1].record.module, '言语理解');
  assert.equal(result.candidates[1].record.minutes, null);
});

test('无法确认的日期、用时、正确率和整卷分数都保留需补', () => {
  const parsed = parseBatchReport('日期,模块,题量,答对,用时,新旧\n2026-02-30,资料分析,20,85%,—,未知\n2026-11-28,整卷,130,100,102:59,新题', 'national', profile);
  assert.equal(parsed.candidates[0].record.date, undefined);
  assert.equal(parsed.candidates[0].record.correct, undefined);
  assert.equal(parsed.candidates[0].record.minutes, null);
  assert.ok(parsed.candidates[0].warnings.length >= 2);
  assert.equal(parsed.candidates[1].record.paperScore, undefined);
  assert.ok(parsed.candidates[1].missing.includes('paperScore'));
  assert.ok(parsed.candidates[1].missing.includes('scoreSource'));
  assert.equal(parseBatchReport('资料分析 20题 正确率85%', 'hainan', profile).candidates[0].record.correct, undefined);
  assert.ok(parseBatchReport('本周有进步', 'hainan', profile).errors.length);
  assert.ok(parseBatchReport('', 'hainan', profile).errors.length);
  assert.ok(parseBatchReport('资料分析 20题 对17', 'unknown', profile).errors.length);
});

test('明显数量矛盾和列错位产生警告，不自动修正为可导入记录', () => {
  const result = parseBatchReport('模块,题量,答对,未答,猜答\n资料分析,20,18,3,19\n判断推理,10,7', 'hainan', profile);
  assert.ok(result.candidates[0].warnings.some(message => message.includes('超过题量')));
  assert.ok(result.candidates[0].warnings.some(message => message.includes('超过已答')));
  assert.ok(result.candidates[1].warnings.some(message => message.includes('列数')));
  assert.equal(result.candidates[1].record.unanswered, undefined);
});

test('动作验证同时要求明确考点、动作关联、执行情况、复发情况和事先快照', () => {
  const result = evaluateAction(review(), [record()]);
  assert.equal(result.status, 'pass');
  assert.equal(result.passCount, 1);
  assert.deepEqual(result.recordIds, ['record-1']);
  assert.match(result.label, /本组/);
  assert.equal(evaluateAction(review({ validation: undefined }), [record()]).status, 'pending');
  for (const overrides of [{ module: '言语理解' }, { exam: 'national' }, { topic: '现期比重' }, { actionIds: [] }, { actionIds: ['another'] }, { date: '2026-11-25' }])
    assert.equal(evaluateAction(review(), [record(overrides)]).status, 'pending', JSON.stringify(overrides));
  for (const overrides of [{ familiarity: 'repeat' }, { familiarity: 'mixed' }, { familiarity: 'unknown' },
    { minutes: null }, { complete: false }, { validity: 'invalid' }, { appliedAction: null }, { appliedAction: false },
    { repeatedIssue: null }, { actionValidation: {} }, { total: 10, correct: 9 },
    { actionValidation: { 'action-1': { ...validation, accuracy: 80 } } }])
    assert.equal(evaluateAction(review(), [record(overrides)]).status, 'evidence', JSON.stringify(overrides));
});

test('已执行但原问题复发或联合指标未达标，不能宣布动作有效', () => {
  for (const overrides of [{ repeatedIssue: true, correct: 20 }, { correct: 16 }, { minutes: 26 }])
    assert.equal(evaluateAction(review(), [record(overrides)]).status, 'fail');
  assert.equal(evaluateAction(review({ status: 'original-pass' }), []).status, 'pending');
  const result = evaluateAction(review(), [record({ id: 'old', date: '2026-11-27' }), record({ id: 'new', correct: 10 })]);
  assert.equal(result.status, 'fail');
  assert.equal(result.passCount, 1);
  const next = evaluateAction(review(), [record({ id: 'old', date: '2026-11-27' }), record({ id: 'new', minutes: null })]);
  assert.equal(next.status, 'evidence');
});

test('改低验证标准后，旧快照不能追认通过', () => {
  const original = record({ correct: 15 });
  assert.equal(evaluateAction(review(), [original]).status, 'fail');
  assert.equal(evaluateAction(review({ validation: { ...validation, accuracy: 70 } }), [original]).status, 'evidence');
});

test('真实薄弱考点产生有来源的任务，小样本只给诊断线索，整卷总分不拆模块', () => {
  const data = [record({ id: 'weak', correct: 12, actionIds: [] })];
  const snapshot = structuredClone(data);
  const tasks = evidenceTasks(data, [], null, profile, 'hainan', now);
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].module, '资料分析');
  assert.equal(tasks[0].topic, '基期量');
  assert.deepEqual(tasks[0].recordIds, ['weak']);
  assert.equal(tasks[0].evidenceLevel, 'diagnose');
  assert.match(tasks[0].why, /仅1组/);
  assert.deepEqual(data, snapshot);
  assert.deepEqual(evidenceTasks([record({ module: '整卷模考', paperScore: 30 })], [], null, profile, 'hainan', now), []);
  assert.deepEqual(evidenceTasks([record({ topic: '' })], [], null, profile, 'hainan', now), []);
});

test('未解决动作优先，合并同考点证据，已验证动作和未来复测不反复推送', () => {
  const action = review({ legacyId: 'old-1', legacyIds: ['old-1', 'old-2'] });
  const tasks = evidenceTasks([record({ correct: 12 })], [action], null, profile, 'hainan', now);
  assert.equal(tasks.length, 1);
  assert.deepEqual(tasks[0].actionIds, ['action-1']);
  assert.deepEqual(tasks[0].legacyIds, ['old-1', 'old-2']);
  assert.match(tasks[0].nextAction, /列式前圈出基期时间/);
  assert.deepEqual(evidenceTasks([record()], [action], null, profile, 'hainan', now), []);
  assert.deepEqual(evidenceTasks([], [review({ dueDate: '2026-12-01' })], null, profile, 'hainan', now), []);
});

test('优先任务最多三个，数量关闭、其他考试、熟题与未来记录不生成新题弱项', () => {
  const data = ['基期量', '两期比重', '年均增长率', '平均数'].map((topic, index) => record({ id: `weak-${index}`, topic, correct: 12, actionIds: [] }));
  assert.equal(evidenceTasks(data, [], null, profile, 'hainan', now).length, 3);
  for (const overrides of [{ module: '数量关系' }, { exam: 'national' }, { familiarity: 'repeat' }, { validity: 'invalid' }, { date: '2026-11-29' }])
    assert.deepEqual(evidenceTasks([record({ correct: 12, ...overrides })], [], null, profile, 'hainan', now), []);
  assert.equal(evidenceTasks([record({ module: '数量关系' })], [], null, { ...profile, quantityEnabled: true }, 'hainan', now).length, 1);
});

test('到期旧题只用于保持或核对疑点，原题通过不解释为新题掌握', () => {
  const legacy = { wrongQuestions: [{ id: 'old-1', module: '资料分析', point: '比重', cause: '找错数据', nextReview: '2026-11-27', materialSuspect: true }],
    reviewRecords: [{ wqid: 'old-1', date: '2026-11-26', correct: false }] };
  const tasks = evidenceTasks([], [], legacy, profile, 'hainan', now);
  assert.equal(tasks.length, 1);
  assert.deepEqual(tasks[0].legacyIds, ['old-1']);
  assert.match(tasks[0].why, /最近一次复习仍答错/);
  assert.match(tasks[0].why, /考试归属未确认/);
  assert.match(tasks[0].nextAction, /核对材料/);
  legacy.wrongQuestions[0].nextReview = '2026-12-01';
  assert.deepEqual(evidenceTasks([], [], legacy, profile, 'hainan', now), []);
});

test('错因汇总按具体计算原因区分，显示题数与复习失败次数而非错误率', () => {
  const legacy = { wrongQuestions: [
    { id: 'a', cause: '计算错', calcCause: '数位不对齐' },
    { id: 'b', cause: '计算错', calcCause: '数位不对齐' },
    { id: 'c', cause: '计算错', calcCause: '符号搞反' },
  ], reviewRecords: [
    { wqid: 'a', date: '2026-11-20', correct: false }, { wqid: 'a', date: '2026-11-21', correct: true },
    { wqid: 'b', date: '2026-11-22', correct: false }, { wqid: 'b', date: '2026-11-23', correct: false },
    { wqid: 'orphan', date: '2026-11-24', correct: false },
  ] };
  const result = aggregateCauses(legacy), group = result.groups.find(item => item.calcCause === '数位不对齐');
  assert.equal(result.total, 3);
  assert.equal(result.groups.length, 2);
  assert.equal(group.count, 2);
  assert.equal(group.repeatQuestionCount, 2);
  assert.equal(group.reviewFailureCount, 3);
  assert.equal(group.recentFailureCount, 1);
  assert.equal(group.latestFailureDate, '2026-11-23');
  assert.equal(group.accuracy, undefined);
  assert.deepEqual(aggregateCauses(null), { total: 0, groups: [] });
  const parsed = { questions: legacy.wrongQuestions.map(question => ({ id: question.id, cause: question.cause, raw: question })), reviewRecords: legacy.reviewRecords };
  assert.deepEqual(aggregateCauses(parsed), result);
});

test('新增动作字段保持v2兼容，错误类型、多个动作及无效条件会被拒绝', () => {
  assert.deepEqual(validateRecord(record()), []);
  assert.deepEqual(validateReview(review(), []), []);
  const original = record();
  for (const key of ['topic', 'actionIds', 'actionValidation', 'appliedAction', 'repeatedIssue']) delete original[key];
  assert.deepEqual(validateRecord(original), []);
  assert.deepEqual(validateRecord(record({ appliedAction: null, repeatedIssue: null })), []);
  for (const overrides of [{ topic: 1 }, { actionIds: ['one', 'two'] }, { actionIds: [1] }, { appliedAction: 'true' },
    { repeatedIssue: 'unknown' }, { actionValidation: [] }, { actionValidation: { other: validation } },
    { actionValidation: { 'action-1': { ...validation, minutes: 0 } } }]) assert.ok(validateRecord(record(overrides)).length);
  for (const overrides of [{ legacyIds: ['old', 'old'] }, { legacyIds: [1] }, { validation: {} },
    { validation: { ...validation, accuracy: 101 } }, { validation: { ...validation, frozenAt: 'yesterday' } }]) assert.ok(validateReview(review(overrides), []).length);
  assert.deepEqual(validateBackup({ version: 2, profile, records: [record()], reviews: [review()], completed: {}, verified: {} }), []);
});
