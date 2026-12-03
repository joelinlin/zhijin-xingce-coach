import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { matchReportToOriginals, confirmReportMatches } from '../dist/import-legacy/parsers.mjs';

const originals = [
  { id: 'L1', paper: '2025国考行测', qno: '61', module: '资料分析' },
  { id: 'L2', paper: '2025国考行测', qno: '62', module: '判断推理' },
  { id: 'L3', paper: '2024省考行测', qno: '63', module: '言语理解' },
  { id: 'L4', paper: '2025国考行测', qno: '64', module: '数量关系' },
  { id: 'L5', paper: '2025国考行测', qno: '64', module: '数量关系' }, // 同套卷同题号多候选
];
const report = [
  { id: 'r1', paper: '2025国考行测', qno: '61' },
  { id: 'r2', paper: '2025国考行测', qno: '62' },
  { id: 'r3', paper: '2025国考行测', qno: '64' },
  { id: 'r4', paper: '2026国考行测', qno: '63' }, // 仅题号命中，套卷不一致
  { id: 'r5', paper: '2026国考行测', qno: '99' }, // 无任何候选
];

test('匹配数 + 待确认数 + 待补数 = 报告总题数', () => {
  const result = matchReportToOriginals(report, originals);
  assert.equal(result.summary.total, 5);
  assert.equal(result.summary.matched, 2);
  assert.equal(result.summary.pending, 2);
  assert.equal(result.summary.missing, 1);
  assert.equal(result.matched.length + result.pending.length + result.missing.length, result.summary.total);
  assert.equal(result.matched[0].originalId, 'L1');
  assert.deepEqual(result.pending.find(item => item.reportId === 'r3').candidates, ['L4', 'L5']);
  assert.equal(result.missing[0].reportId, 'r5');
  assert.deepEqual(matchReportToOriginals([], originals).summary, { total: 0, matched: 0, pending: 0, missing: 0, matchedRate: null });
});

test('一键批量确认后关联数 = 匹配数 + 人工确认数，操作次数不超过 1', () => {
  const result = matchReportToOriginals(report, originals);
  const one = confirmReportMatches(result, ['r3']);
  assert.equal(one.matchedCount, 2);
  assert.equal(one.manualConfirmedCount, 1);
  assert.equal(one.totalLinked, 3);
  assert.equal(one.confirmOperations, 1);
  assert.ok(one.confirmOperations <= 1);
  const all = confirmReportMatches(result, ['r3', 'r4', '不存在']);
  assert.equal(all.totalLinked, 4);
  assert.equal(all.confirmOperations, 1);
  assert.ok(all.confirmOperations <= 1);
  assert.equal(result.pending.length, 2); // 确认不改动原结果
});

test('匹配逻辑只依赖本地已收录原题，不抓取外部题源或反查答案', () => {
  const source = readFileSync(new URL('../web/import-legacy/parsers.mjs', import.meta.url), 'utf8');
  const added = source.slice(source.indexOf('P1-5：训练报告'));
  assert.ok(added.length > 0);
  assert.doesNotMatch(added, /fetch\s*\(|XMLHttpRequest|https?:\/\//);
  const result = matchReportToOriginals(report, []);
  assert.equal(result.summary.matched, 0);
  assert.equal(result.summary.pending, 0);
  assert.equal(result.summary.missing, 5);
});
