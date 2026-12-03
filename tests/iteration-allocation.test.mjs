import test from 'node:test';
import assert from 'node:assert/strict';
import { aggregateByPoint, aggregateByCause, generateDailyAllocation, statsEligible } from '../dist/engine.mjs';
import { dailyStudyAllocation } from '../dist/study.mjs';
import { POINTS_BY_MODULE } from '../dist/import-legacy/parsers.mjs';
import { CAUSES_BY_MODULE } from '../dist/pedagogy/causes.mjs';

/* 旧版口径逐字移植（xingceOld/recovered-app/assets/app.js:4941-4970 / :717-719），仅用于对照断言。 */
function oldStatsEligible(w) {
  return !(w && (w.module === '判断推理' || w.module === '图形推理') && w.suspect === 'pending');
}
function oldAggregateByPoint(wq, mod) {
  const pts = POINTS_BY_MODULE[mod] || [];
  const counts = {};
  (wq || []).forEach(w => {
    if (!w || (w.module || '') !== mod || !oldStatsEligible(w)) return;
    const p = (w.point && pts.indexOf(w.point) >= 0) ? w.point : '其他';
    counts[p] = (counts[p] || 0) + 1;
  });
  const out = pts.filter(p => counts[p]).map(p => ({ point: p, count: counts[p] }));
  if (counts['其他']) out.push({ point: '其他', count: counts['其他'] });
  return out;
}
function oldAggregateByCause(wq, mod) {
  const cfg = CAUSES_BY_MODULE[mod] || { causes: [] };
  const counts = {};
  (wq || []).forEach(w => {
    if (!w || (w.module || '') !== mod || !oldStatsEligible(w)) return;
    const c = (mod === '资料分析') ? (w.cause || '待补填')
      : (((w.cause || '') === '计算错' || (!w.cause && !!w.calcCause)) ? '计算错' : (w.cause || '未填错因'));
    counts[c] = (counts[c] || 0) + 1;
  });
  const out = [];
  cfg.causes.forEach(c => { if (counts[c]) { out.push({ cause: c, count: counts[c] }); delete counts[c]; } });
  Object.entries(counts)
    .sort((a, b) => (b[1] - a[1]) || String(a[0]).localeCompare(String(b[0]), 'zh'))
    .forEach(([c, n]) => out.push({ cause: c, count: n }));
  return out;
}

const history = [
  { id: 'z1', module: '资料分析', point: '基期量计算', cause: '计算关', suspect: null },
  { id: 'z2', module: '资料分析', point: '比重计算', cause: '单位关' },
  { id: 'z3', module: '资料分析', point: '未登记考点', cause: '' },
  { id: 'z4', module: '资料分析', point: '基期量计算', cause: '计算关' },
  { id: 'z5', module: '资料分析', point: '倍数', cause: '字典外错因乙' },
  { id: 'z6', module: '资料分析', point: '倍数', cause: '字典外错因甲' },
  { id: 'p1', module: '判断推理', point: '图形推理', cause: '规律识别错', suspect: 'pending' },
  { id: 'p2', module: '判断推理', point: '逻辑判断-加强', cause: '计算错' },
  { id: 'p3', module: '判断推理', point: '未登记考点', calcCause: '符号搞反' },
  { id: 'p4', module: '判断推理', point: '定义判断', cause: '方向搞反（加强削弱选反）' },
  { id: 'y1', module: '言语理解', point: '逻辑填空-成语', cause: '积累不足' },
  { id: 'n1', module: '数量关系', point: '工程问题', cause: '公式错' },
  null,
];

test('旧版 aggregateByPoint / aggregateByCause 的输出序列逐项一致', () => {
  for (const module of ['资料分析', '判断推理', '言语理解', '数量关系', '常识判断']) {
    assert.deepEqual(aggregateByPoint(history, module), oldAggregateByPoint(history, module), `${module} 考点序列`);
    assert.deepEqual(aggregateByCause(history, module), oldAggregateByCause(history, module), `${module} 错因序列`);
  }
  assert.deepEqual(aggregateByPoint(history, '资料分析').at(-1), { point: '其他', count: 1 });
  assert.deepEqual(aggregateByCause(history, '资料分析').slice(0, 2), [{ cause: '计算关', count: 2 }, { cause: '单位关', count: 1 }]);
  assert.deepEqual(new Set(aggregateByCause(history, '资料分析').slice(2).map(item => item.cause)), new Set(['待补填', '字典外错因甲', '字典外错因乙']));
  assert.deepEqual(statsEligible(history[6]), false);
});

test('当日配比按错因密度/失败次数/到期动作数生成，每项可追溯到具体错因计数', () => {
  const reviewRecords = [
    { wqid: 'z1', date: '2026-01-01', correct: false },
    { wqid: 'z1', date: '2026-01-02', correct: false },
    { wqid: 'z4', date: '2026-01-03', correct: false },
    { wqid: 'p2', date: '2026-01-01', correct: false },
    { wqid: 'y1', date: '2026-01-01', correct: true },
  ];
  const dueActions = [
    { id: 'a1', module: '资料分析', dueDate: '2026-01-05' },
    { id: 'a2', module: '资料分析', dueDate: '2026-01-05' },
    { id: 'a3', module: '言语理解', dueDate: '2026-01-20' },
  ];
  const allocation = generateDailyAllocation({ questions: history, reviewRecords, dueActions, minutes: 360, now: '2026-01-05' });
  assert.ok(allocation.length >= 2);
  for (const item of allocation) {
    assert.ok(['错因数', '失败次数', '到期动作数'].includes(item.weightSource), item.module);
    assert.ok(item.weight > 0);
    assert.deepEqual(item.causes, aggregateByCause(history, item.module));
    assert.deepEqual(item.points, aggregateByPoint(history, item.module));
    assert.equal(item.causeCount, item.causes.reduce((sum, cause) => sum + cause.count, 0));
    assert.ok(item.weights.some(weight => weight.source === item.weightSource && weight.value === item.weight));
  }
  const zl = allocation.find(item => item.module === '资料分析');
  assert.equal(zl.causeCount, 6);
  assert.equal(zl.failureCount, 3);
  assert.equal(zl.dueActionCount, 2);
  assert.equal(zl.weightSource, '错因数');
  assert.equal(allocation.reduce((sum, item) => sum + item.minutes, 0), 360);
});

test('study 层只新增配比入口，透传到期动作与预算且不改既有函数', () => {
  const dueActions = [
    { id: 'a1', module: '数量关系', dueDate: '2026-01-01' },
    { id: 'a2', module: '数量关系', dueDate: '2026-01-01' },
  ];
  const allocation = dailyStudyAllocation({
    archive: { wrongQuestions: history }, reviews: [], dueActions, module: '数量关系',
    minutes: 120, now: '2026-01-05', exam: 'hainan',
  });
  assert.equal(allocation.length, 1);
  assert.equal(allocation[0].module, '数量关系');
  assert.deepEqual(allocation[0].causes, oldAggregateByCause(history, '数量关系'));
  assert.equal(allocation[0].weightSource, '到期动作数');
  assert.equal(allocation[0].minutes, 120);
});
