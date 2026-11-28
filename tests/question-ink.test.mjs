import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeQuestionInkSnapshot } from '../dist/question-ink.mjs';

const stroke = { tool: 'pen', color: '#394657', width: 4, points: [{ x: .2, y: .3, pressure: .8 }] };
test('question annotation restores its paper dimensions and independent vectors', () => {
  const original = { layoutWidth: 573.5, layoutHeight: 2097, strokes: [stroke] };
  const restored = normalizeQuestionInkSnapshot(original);
  assert.equal(restored.layoutWidth, 573.5);
  assert.equal(restored.layoutHeight, 2097);
  assert.deepEqual(restored.strokes, original.strokes);
  restored.strokes[0].points[0].x = .9;
  assert.equal(original.strokes[0].points[0].x, .2);
});
test('annotation without a valid paper layout cannot become floating evidence', () => {
  for (const value of [null, { strokes: [stroke] }, { layoutWidth: -1, layoutHeight: 100, strokes: [stroke] }, { layoutWidth: 500, layoutHeight: Infinity, strokes: [stroke] }]) {
    assert.deepEqual(normalizeQuestionInkSnapshot(value).strokes, []);
  }
});
