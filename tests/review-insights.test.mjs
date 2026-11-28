import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewInsights, questionExportRows } from '../dist/review-insights.mjs';
test('原题统计按收题时间筛选且不把空样本当零正确率', () => {
  const raw = { wrongQuestions: [{ id:'a', createdAt:'2026-11-01', module:'资料分析', point:'比重', cause:'单位关', stage:5 }, { id:'b', createdAt:'2026-11-28', module:'资料分析', point:'比重', cause:'单位关', status:'待复盘', stage:0 }], reviewRecords: [{ wqid:'a', date:'2026-11-28', correct:false }], daily:{} };
  const s = reviewInsights(raw, '2026-11-28', { from:'2026-11-22' });
  assert.equal(s.questions.length, 1); assert.equal(s.closure, 0); assert.equal(s.logs.length, 0);
  assert.equal(s.previous.accuracy, null); assert.equal(s.current.accuracy, 0);
  assert.equal(reviewInsights({ wrongQuestions:[] }, '2026-11-28').closure, null);
});
test('Excel保留文本与四个选项，列数一致', () => {
  const rows = questionExportRows([{ id:'a', options:['甲'], notes:['原笔记'], stem:'=文字而非公式' }]);
  assert.equal(rows[0].length, rows[1].length); assert.equal(rows[1][5], '=文字而非公式');
});
