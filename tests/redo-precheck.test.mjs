import test from 'node:test';
import assert from 'node:assert/strict';
import { precheckQuestionContent, resolveQuestionContent } from '../dist/question-content.mjs';

const pixel = 'data:image/png;base64,iVBORw0KGgo=';
const textQuestion = {
  module: '资料分析', materialRequired: false,
  stem: '验收构造题：一组数据的总量是120，分为6组，每组平均为多少？',
  options: ['20', '24', '30', '36'], correctAnswer: 'A',
};

test('文字题无实体缺失时直接放行，旧题 contentConfirmed=false 不再制造待补齐提示', () => {
  const q = { ...textQuestion, contentConfirmed: false, regionReviewRequired: false };
  const strict = resolveQuestionContent({}, q);
  const pre = precheckQuestionContent({}, q);
  assert.equal(strict.complete, false, '旧判定仍把未勾选确认视为缺失');
  assert.equal(pre.complete, true);
  assert.equal(pre.needsAttention, false);
  assert.deepEqual(pre.gaps, []);
  assert.equal(pre.contentComplete, true);
});

test('整题图存在即视为承载题干与选项，不要求逐项勾选确认', () => {
  const image = { module: '资料分析', questionImageId: 'whole', options: ['', '', '', ''] };
  const raw = { _images: { whole: pixel } };
  assert.equal(resolveQuestionContent(raw, image).complete, false);
  const pre = precheckQuestionContent(raw, image);
  assert.equal(pre.complete, true);
  assert.equal(pre.needsAttention, false);
  assert.equal(pre.gaps.length, 0);
});

test('整页兜底样张的 regionReviewRequired 只影响证据严谨性，不拦截重做', () => {
  const q = { module: '资料分析', questionImageId: 'whole', regionReviewRequired: true, options: ['', '', '', ''] };
  const pre = precheckQuestionContent({ _images: { whole: pixel } }, q);
  assert.equal(pre.complete, true);
  assert.equal(pre.needsAttention, false);
  assert.equal(pre.contentComplete, true);
  assert.deepEqual(pre.confirmationOnly, ['请核对题面完整且题图不含答案标记']);
});

test('数字题无选项不算缺失；文本、题干图与整题图全无才算题干缺失', () => {
  const numeric = { responseType: 'number', stem: '25 ÷ 2', options: ['', '', '', ''] };
  assert.equal(precheckQuestionContent({}, numeric).complete, true);
  const q = { ...textQuestion, stem: '', stemImageId: 'gone' };
  assert.deepEqual(precheckQuestionContent({}, q).gaps, ['缺少完整题干文字或题干图']);
});

test('选项文字与选项图都缺失时只给出轻量提示，不阻止提交', () => {
  const q = { ...textQuestion, options: ['20', '', '30', '36'] };
  const pre = precheckQuestionContent({}, q);
  assert.equal(pre.needsAttention, true);
  assert.deepEqual(pre.gaps, ['缺少选项 B 的文字或图片']);
  assert.equal(pre.contentComplete, false);
});

test('材料判定兼容旧数据：只有明确 required 或确有材料引用时才提示', () => {
  const legacy = { module: '资料分析', stem: '根据材料，下列正确的是？', options: ['甲', '乙', '丙', '丁'] };
  assert.equal(precheckQuestionContent({}, legacy).complete, true);
  assert.deepEqual(precheckQuestionContent({}, { ...textQuestion, materialRequired: true }).gaps,
    ['缺少本题需要的材料文字或材料图']);
  assert.deepEqual(precheckQuestionContent({}, { ...textQuestion, materialRequired: true, materialRef: 'missing' }).gaps,
    ['关联材料未找到，请重新选择或补充材料']);
  assert.equal(precheckQuestionContent({ _images: { whole: pixel } },
    { ...textQuestion, materialRequired: true, questionImageId: 'whole' }).complete, true);
});

test('答案标记与材料归属疑点在提交后降级证据，但保持可提交', () => {
  const unsafe = precheckQuestionContent({}, { ...textQuestion, imageAnswerSafe: false });
  assert.equal(unsafe.complete, true);
  assert.equal(unsafe.contentComplete, false);
  const suspect = precheckQuestionContent({}, { ...textQuestion, materialSuspect: true });
  assert.equal(suspect.needsAttention, true);
  assert.deepEqual(suspect.gaps, ['材料归属有疑点，请对照原题核对']);
  assert.equal(suspect.contentComplete, false);
});
