import test from 'node:test';
import assert from 'node:assert/strict';
import { CAUSES_BY_MODULE, suggestCauses, rankPointsByCauseDensity, recordConsistencySample, consistencyBaseline } from '../dist/pedagogy/causes.mjs';

const questions = [
  { id: '1', module: '资料分析', point: '基期量计算', cause: '计算关' },
  { id: '2', module: '资料分析', point: '基期量计算', cause: '计算关' },
  { id: '3', module: '资料分析', point: '基期量计算', cause: '单位关' },
  { id: '4', module: '资料分析', point: '比重计算', cause: '方向关' },
  { id: '5', module: '资料分析', point: '比重计算', cause: '方向关' },
  { id: '6', module: '资料分析', point: '比重计算', cause: '方向关' },
  { id: '7', module: '判断推理', point: '定义判断', cause: '要件找漏找错', suspect: 'pending' },
];

test('同一考点给出 Top-N ≥ 3 的候选错因，且必须人工确认', () => {
  const suggestion = suggestCauses({ questions, module: '资料分析', point: '基期量计算', topN: 3 });
  assert.ok(suggestion.candidates.length >= 3);
  assert.equal(suggestion.topN, 3);
  assert.deepEqual(suggestion.candidates.slice(0, 2), [{ cause: '计算关', count: 2, source: '历史分布' }, { cause: '单位关', count: 1, source: '历史分布' }]);
  assert.equal(suggestion.needsConfirmation, true);
  assert.equal(suggestion.confirmed, false);
  const five = suggestCauses({ questions: [], module: '资料分析', point: '', topN: 2 });
  assert.ok(five.candidates.length >= 3);
  assert.equal(five.candidates.length, Math.min(3, CAUSES_BY_MODULE['资料分析'].causes.length));
  assert.ok(five.candidates.every(item => item.source === '模块字典' && item.count === 0));
});

test('按错因密度排优先处理考点，疑似误标不进入统计', () => {
  const ranked = rankPointsByCauseDensity({ questions, module: '资料分析' });
  assert.equal(ranked[0].point, '比重计算');
  assert.equal(ranked[0].density, 1);
  assert.equal(ranked[1].point, '基期量计算');
  assert.ok(!ranked.some(item => item.point === '定义判断'));
});

test('抽查一致率有记录，2 周下降指标明确列为遗留项', () => {
  const suggestion = suggestCauses({ questions, module: '资料分析', point: '基期量计算', topN: 3 });
  const samples = Array.from({ length: 22 }, (_, index) => recordConsistencySample(suggestion, index % 3 === 0 ? '单位关' : '计算关', { sampleId: `s${index}` }));
  const baseline = consistencyBaseline(samples);
  assert.equal(baseline.sampleCount, 20);
  assert.equal(baseline.hitCount, 20);
  assert.equal(baseline.rate, 1);
  assert.equal(baseline.samples.length, 20);
  assert.match(baseline.pending, /遗留/);
  assert.deepEqual(consistencyBaseline([], { limit: 20 }).rate, null);
});
