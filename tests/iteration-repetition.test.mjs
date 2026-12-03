import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_REPETITION_INTERVALS, REPETITION_LADDERS, SHRINK_DAYS, configureRepetition, resetRepetition,
  repetitionConfig, intervalAt, plusDays, planIntervalAdvance, planFailureShrink, recordOriginalReview,
} from '../dist/repetition.mjs';
import { MASTERY, MASTERY_LEVELS, STAGE_BY_MASTERY, masteryLevelOf, stageForMastery, isMasteryLevel } from '../dist/mastery.mjs';

const question = (overrides = {}) => ({
  id: 'q1', module: '资料分析', point: '基期量计算', paper: '练习', qno: '1', stem: '示例题干',
  material: '示例材料', options: ['甲', '乙', '丙', '丁'], correctAnswer: 'B', myAnswer: 'A',
  cause: '公式错', calcCause: '分母误用', status: '待复盘', stage: 0, nextReview: null,
  createdAt: '2026-01-01', lastReviewAt: null, notes: [], steps: null, demo: false, ...overrides,
});
const backup = (overrides = {}) => ({ version: '3.9.0', wrongQuestions: [question()], reviewRecords: [], rescreenRecords: [], daily: {}, _images: {}, ...overrides });
const attempt = (overrides = {}) => ({
  attemptId: 'a1', correct: true, independent: true, explained: true, seconds: null,
  explanation: '先定位现期与增长率，再按基期公式计算。', date: '2026-01-01', ...overrides,
});
const target = archive => archive.wrongQuestions[0];

test('档位默认与文档一致，并可通过配置入口切换与复原', () => {
  resetRepetition();
  assert.deepEqual(repetitionConfig().intervals, [1, 3, 7, 15, 30]);
  assert.deepEqual([...DEFAULT_REPETITION_INTERVALS], [1, 3, 7, 15, 30]);
  assert.equal(SHRINK_DAYS, 3);
  assert.deepEqual([...REPETITION_LADDERS], ['compatible', 'five-tier']);
  assert.equal(intervalAt(1), 1);
  assert.equal(intervalAt(5), 30);
  assert.equal(intervalAt(6), null);
  const changed = configureRepetition({ intervals: [2, 4, 8, 16, 32], ladder: 'five-tier' });
  assert.deepEqual(changed.intervals, [2, 4, 8, 16, 32]);
  assert.equal(changed.ladder, 'five-tier');
  assert.throws(() => configureRepetition({ intervals: [1, 3, 7] }), /5 个递增/);
  assert.throws(() => configureRepetition({ ladder: 'unknown' }), /阶梯/);
  assert.deepEqual(resetRepetition().intervals, [1, 3, 7, 15, 30]);
});

test('五档递进依次使用 1/3/7/15/30 天，第 5 次通过后进入已掌握', () => {
  resetRepetition();
  configureRepetition({ ladder: 'five-tier' });
  try {
    let current = question();
    const dates = ['2026-01-01', '2026-01-02', '2026-01-05', '2026-01-12', '2026-01-27'];
    const stages = [1, 2, 3, 4, 5];
    const intervals = [1, 3, 7, 15, 30];
    stages.forEach((stage, index) => {
      const plan = planIntervalAdvance(current, dates[index]);
      assert.equal(plan.stage, stage);
      assert.equal(plan.nextReview, plusDays(dates[index], intervals[index]));
      assert.equal(plan.status, stage === 5 ? '已掌握' : '复习中');
      current = { ...current, ...plan };
    });
    assert.equal(planIntervalAdvance(current, dates[4]), null);
  } finally {
    resetRepetition();
  }
});

test('兼容阶梯保持既有 3/7 两档与关卡字符串，实测 recordOriginalReview 不回归', () => {
  resetRepetition();
  const first = recordOriginalReview(backup(), 'q1', attempt());
  assert.equal(target(first).stage, 2);
  assert.equal(target(first).nextReview, '2026-01-04');
  const second = recordOriginalReview(first, 'q1', attempt({ attemptId: 'a2', date: '2026-01-04' }));
  assert.equal(target(second).stage, 3);
  assert.equal(target(second).nextReview, '2026-01-11');
  const third = recordOriginalReview(second, 'q1', attempt({ attemptId: 'a3', date: '2026-01-11' }));
  assert.equal(target(third).status, '已掌握');
  assert.equal(target(third).stage, 5);
  assert.equal(target(third).nextReview, null);
});

test('关2答错缩回3天，关3答错回炉 stage=0', () => {
  resetRepetition();
  const second = planFailureShrink(question({ status: '复习中', stage: 2, nextReview: '2026-01-10' }), '2026-01-05');
  assert.equal(second.status, '复习中');
  assert.equal(second.stage, 2);
  assert.equal(second.nextReview, '2026-01-08');
  assert.match(second.note, /关2重做做错.*缩回3天/);
  const third = planFailureShrink(question({ status: '复习中', stage: 3, nextReview: '2026-01-10' }), '2026-01-05');
  assert.deepEqual({ status: third.status, stage: third.stage, nextReview: third.nextReview }, { status: '待复盘', stage: 0, nextReview: null });
  const archived = backup({ wrongQuestions: [question({ status: '复习中', stage: 2, nextReview: '2026-01-10' })] });
  const result = recordOriginalReview(archived, 'q1', attempt({ correct: false, explained: false, explanation: '', date: '2026-01-05' }));
  assert.equal(target(result).stage, 2);
  assert.equal(target(result).nextReview, '2026-01-08');
});

test('intervalReady=false 的提前重做不升级关卡，也不改写间隔日期', () => {
  resetRepetition();
  const due = question({ status: '复习中', stage: 2, nextReview: '2026-02-01' });
  // planIntervalAdvance 只负责“通过且到期”后的安排；未到期由 intervalReady 在调用层拦截。
  const raw = backup({ wrongQuestions: [due] });
  const result = recordOriginalReview(raw, 'q1', attempt({ date: '2026-01-01' }));
  assert.equal(target(result).stage, 2);
  assert.equal(target(result).nextReview, '2026-02-01');
  assert.equal(result.reviewRecords.at(-1).intervalReady, false);
  assert.equal(result.reviewRecords.at(-1).passed, true);
});

test('4 级掌握定义单一来源，映射到既有 stage 且运行时字符串保持兼容', () => {
  assert.equal(MASTERY_LEVELS.length, 4);
  assert.deepEqual([...MASTERY_LEVELS], ['未掌握', '部分掌握', '基本掌握', '已掌握']);
  assert.equal(masteryLevelOf(question({ status: '待复盘', stage: 0 })), MASTERY.UNMASTERED);
  assert.equal(masteryLevelOf(question({ status: '复习中', stage: 1 })), MASTERY.UNMASTERED);
  assert.equal(masteryLevelOf(question({ status: '复习中', stage: 2 })), MASTERY.PARTIAL);
  assert.equal(masteryLevelOf(question({ status: '复习中', stage: 3 })), MASTERY.BASIC);
  assert.equal(masteryLevelOf(question({ status: '已掌握', stage: 5 })), MASTERY.MASTERED);
  assert.equal(masteryLevelOf(null), MASTERY.UNMASTERED);
  assert.equal(stageForMastery(MASTERY.PARTIAL), STAGE_BY_MASTERY[MASTERY.PARTIAL]);
  assert.equal(stageForMastery('未知'), 0);
  assert.ok(isMasteryLevel(MASTERY.BASIC) && !isMasteryLevel('复习中'));
  resetRepetition();
  const stored = recordOriginalReview(backup(), 'q1', attempt());
  assert.equal(target(stored).status, '复习中');
  assert.equal(masteryLevelOf(target(stored)), MASTERY.PARTIAL);
});
