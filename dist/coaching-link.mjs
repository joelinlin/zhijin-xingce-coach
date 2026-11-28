import { MODULES, todayKey } from './engine.mjs';

const aliases = { '言语理解与表达': '言语理解', '常识': '常识判断', '政治': '政治理论' };

// 原题复盘与新题验证共用一次归因，避免另填一张重复表单。
export function linkReviewAction(state, { question, attempt, review = {} }, id) {
  const module = aliases[question.module] || question.module;
  if (!MODULES.includes(module) || module === '整卷模考' || !review.action?.trim()) return null;
  const previous = state.reviews.find(r => r.sourceAttemptId === attempt.attemptId);
  if (previous) return previous;
  const topic = review.topic || question.point || '';
  const reusable = state.reviews.find(r => r.exam === state.exam && r.legacyId === question.id
    && r.topic === topic && r.action === review.action && !state.records.some(t => t.actionValidation?.[r.id]));
  const result = {
    id: reusable?.id || id, exam: state.exam, recordId: null, legacyId: question.id,
    question: String(question.qno || ''), module, topic,
    trigger: ['wrong', 'slow', 'guess', 'uncertain', 'fluent'].includes(review.trigger) ? review.trigger : attempt.correct ? 'uncertain' : 'wrong',
    cause: review.cause || attempt.calcCause || attempt.cause || '',
    evidence: review.evidence || attempt.preAnswerExplanation || attempt.explanation || '',
    action: review.action.trim(), condition: reusable?.condition || '',
    originalMethod: review.originalMethod || '', alternativeMethod: review.alternativeMethod || '',
    createdAt: reusable?.createdAt || todayKey(), dueDate: todayKey(),
    status: 'corrected', evaluationIds: reusable?.evaluationIds || [],
    ...(reusable?.validation ? { validation: reusable.validation } : {}),
    sourceAttemptId: attempt.attemptId,
  };
  if (reusable) state.reviews[state.reviews.indexOf(reusable)] = result;
  else state.reviews.unshift(result);
  return result;
}
