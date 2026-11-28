import test from 'node:test';
import assert from 'node:assert/strict';
import { linkReviewAction } from '../dist/coaching-link.mjs';
import { validateReview } from '../dist/engine.mjs';
const fixture = () => ({ exam: 'hainan', reviews: [], records: [] });
const payload = { question: { id: 'q1', qno: 12, module: '言语理解与表达', point: '中心理解' }, attempt: { attemptId: 'a1', correct: false, explanation: '主体扩大' }, review: { action: '先核对原文主体再排除范围扩大项' } };
test('一次归因直接形成待验证动作；不自动添加练题结果或掌握状态', () => {
  const state = fixture(), result = linkReviewAction(state, payload, 'r1');
  assert.deepEqual(validateReview(result), []);
  assert.equal(result.module, '言语理解'); assert.equal(result.status, 'corrected');
  assert.equal(result.validation, undefined); assert.equal(state.records.length, 0);
  linkReviewAction(state, payload, 'r2'); assert.equal(state.reviews.length, 1);
});
test('已被新题验证引用的动作保留，后续复盘另建动作', () => {
  const state = fixture(); linkReviewAction(state, payload, 'r1');
  state.records.push({ actionValidation: { r1: { count: 10 } } });
  linkReviewAction(state, { ...payload, attempt: { ...payload.attempt, attemptId: 'a2' } }, 'r2');
  assert.deepEqual(state.reviews.map(r => r.id), ['r2', 'r1']);
});
test('流畅正确未留改进动作时无需重复造表单', () => {
  const state = fixture(); assert.equal(linkReviewAction(state, { ...payload, review: {} }, 'r1'), null);
  assert.equal(state.reviews.length, 0);
});
