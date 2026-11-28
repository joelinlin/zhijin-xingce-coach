import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeInkSnapshot, createInkHistory, eraseInkAt } from '../dist/ink-canvas.mjs';
const stroke = (y = .5) => ({ tool: 'pen', color: '#394657', width: 4, points: [{ x: .1, y, pressure: .5 }, { x: .9, y, pressure: .8 }] });

test('ink restore accepts valid vectors and rejects corrupt coordinates', () => {
  const snapshot = normalizeInkSnapshot({ strokes: [stroke(), { tool: 'html', points: [] }, { tool: 'pen', color: 'url(x)', points: [{ x: NaN, y: .2 }, { x: 2, y: -.1 }] }] });
  assert.equal(snapshot.strokes.length, 2);
  assert.deepEqual(snapshot.strokes[1].points, [{ x: 1, y: 0, pressure: .5 }]);
  assert.equal(snapshot.strokes[1].color, '#394657');
  assert.deepEqual(normalizeInkSnapshot(null), { version: 1, strokes: [] });
});

test('undo and redo include clear; a new stroke after undo discards only redo history', () => {
  const history = createInkHistory();
  history.replaceStrokes([stroke()]);
  history.replaceStrokes([stroke(), stroke(.7)]);
  assert.equal(history.getSnapshot().strokes.length, 2);
  history.clear(); assert.equal(history.hasInk(), false);
  history.undo(); assert.equal(history.getSnapshot().strokes.length, 2);
  history.undo(); assert.equal(history.getSnapshot().strokes.length, 1);
  history.redo(); assert.equal(history.getSnapshot().strokes.length, 2);
  history.undo(); history.replaceStrokes([stroke(), stroke(.2)]);
  assert.equal(history.canRedo(), false);
  assert.equal(history.getSnapshot().strokes[1].points[0].y, .2);
});

test('eraser detects lines between sampled points and does not remove unrelated strokes', () => {
  const result = eraseInkAt([stroke(), stroke(.8)], { x: .5, y: .5 }, 12, 1000, 700);
  assert.equal(result.length, 1);
  assert.equal(result[0].points[0].y, .8);
  const small = eraseInkAt([stroke(), stroke(.8)], { x: .5, y: .5 }, 12, 300, 210);
  assert.equal(small.length, 1);
});

test('restored vectors do not depend on view width and snapshots cannot mutate the working model', () => {
  const snapshot = { version: 1, strokes: [stroke()] };
  const history = createInkHistory(JSON.parse(JSON.stringify(snapshot)));
  const exported = history.getSnapshot(); exported.strokes[0].points[0].x = .99;
  snapshot.strokes[0].points[0].y = .99;
  assert.equal(history.getSnapshot().strokes[0].points[0].x, .1);
  assert.equal(history.getSnapshot().strokes[0].points[0].y, .5);
  assert.equal(history.canUndo(), false);
});
