import { addQuestions } from './repetition.mjs';

/**
 * 在已克隆的归档上原地写入训练题关联。
 * returnTrainingMistakes 持有的 result 本身就是全新副本，不再为每条错题重复结构化克隆整个归档。
 * 校验与导出的 linkTrainingQuestion 保持一致，错误文案不变。
 */
function applyTrainingLink(archive, questionId, recordId, questionNo) {
  if (!recordId || !Number.isInteger(Number(questionNo)) || Number(questionNo) < 1) throw Error('请确认训练记录和原题号');
  const question = archive.wrongQuestions.find(q => q.id === questionId);
  if (!question) throw Error('未找到要关联的原题，请先补齐题面');
  const linked = findTrainingQuestion(archive, recordId, questionNo);
  if (linked && linked.id !== questionId) throw Error('这道训练题已关联另一道原题，请从回流清单继续');
  question.trainingLinks ||= [];
  if (!linked) question.trainingLinks.push({ recordId, question: Number(questionNo) });
}

export function returnTrainingMistakes(archive, session, date, uid) {
  let result = structuredClone(archive), added = 0, changed = false;
  const ids = [], pending = [];
  // 逐题查指纹与“本轮已关联题号”原本依赖逐条写回后的归档；延后批量新增时用轻量索引保持同一判定。
  const fingerprints = new Map();
  for (const q of result.wrongQuestions)
    if (q.trainingFingerprint && !fingerprints.has(q.trainingFingerprint)) fingerprints.set(q.trainingFingerprint, q.id);
  const staged = new Map();
  const stagedIds = new Set();
  // 本轮新建题尚未写入 result，重复指纹题对它的关联必须等 addQuestions 写回后再执行。
  const deferredLinks = [];
  const linkedInSession = questionNo => Boolean(findTrainingQuestion(result, session.id, questionNo)) || staged.has(questionNo);
  for (const outcome of session.results.filter(r => !r.correct || r.qualified === false)) {
    const item = session.items[outcome.index];
    if (!item) continue;
    const find = session.type === 'find', choice = find || item.responseType === 'choice';
    if (item.sourceQuestionId && result.wrongQuestions.some(q => q.id === item.sourceQuestionId)) {
      if (!linkedInSession(outcome.index + 1)) changed = true;
      applyTrainingLink(result, item.sourceQuestionId, session.id, outcome.index + 1);
      ids.push(item.sourceQuestionId);
      continue;
    }
    const fingerprint = JSON.stringify(['basic-drill', session.type, item.q || item.prompt, item.material || '', item.options || [], item.answer]);
    const previousId = fingerprints.get(fingerprint);
    if (previousId) {
      if (!linkedInSession(outcome.index + 1)) changed = true;
      if (stagedIds.has(previousId)) deferredLinks.push({ questionId: previousId, recordId: session.id, questionNo: outcome.index + 1, own: false });
      else applyTrainingLink(result, previousId, session.id, outcome.index + 1);
      ids.push(previousId);
      continue;
    }
    const id = uid();
    pending.push({ id, createdAt: date, module: '资料分析', point: find ? '找数定位' : item.topic || `计算基本功 · ${({ add: '加法', subtract: '减法', multiply: '乘法', divide: '除法', percent: '百分数' })[session.kind] || session.kind || '计算'}`,
      paper: find ? '个人找数训练' : '个人计算基本功', qno: String(outcome.index + 1),
      stem: item.q || `计算：${item.prompt}`, material: item.material || '', materialRequired: find || Boolean(item.material),
      options: choice ? [...item.options] : ['', '', '', ''], responseType: choice ? 'choice' : 'number',
      myAnswer: choice ? outcome.answer == null ? '' : 'ABCD'[Number(outcome.answer)] || '' : String(outcome.answer ?? ''),
      correctAnswer: choice ? 'ABCD'[item.answer] : String(item.answer),
      sourceKind: item.sourceKind || 'legacy-basic', familiarity: item.familiarity || 'unknown', sourceExplanation: item.explain || item.explanation || '', trainingFingerprint: fingerprint,
      basicDrill: true, sourceTrainingId: session.id, sourceTrainingQuestion: outcome.index + 1, contentConfirmed: true,
      notes: [outcome.timedOut ? '训练本题超时，回到独立重做核对过程。' : outcome.correct ? '本题答案正确但未达到独立、定位或用时要求；重新核对具体过程。' : '训练本题答错，回到独立重做核对过程。'],
    });
    if (!fingerprints.has(fingerprint)) fingerprints.set(fingerprint, id);
    staged.set(outcome.index + 1, id);
    stagedIds.add(id);
    ids.push(id); added++; changed = true;
  }
  // 新增题一次性写回：原来每道错题都 addQuestion（整档克隆）+ 每条关联再克隆一次。
  if (pending.length) result = addQuestions(result, pending);
  for (const link of deferredLinks) {
    applyTrainingLink(result, link.questionId, link.recordId, link.questionNo);
    // 同轮重复指纹与新建题共用一条原题时，首个训练题号也补记进 trainingLinks，两个题号各一条。
    const question = result.wrongQuestions.find(q => q.id === link.questionId);
    const ownNo = Number(question?.sourceTrainingQuestion);
    if (question && Number.isInteger(ownNo) && ownNo >= 1) {
      question.trainingLinks ||= [];
      if (!question.trainingLinks.some(item => item.recordId === link.recordId && Number(item.question) === ownNo))
        question.trainingLinks.push({ recordId: link.recordId, question: ownNo });
    }
  }
  return { archive: result, ids, added, changed };
}

export function findTrainingQuestion(archive, recordId, questionNo) {
  return (archive.wrongQuestions || []).find(q => (q.sourceTrainingId === recordId && String(q.sourceTrainingQuestion) === String(questionNo)) || (q.trainingLinks || []).some(link => link.recordId === recordId && String(link.question) === String(questionNo)));
}

export function linkTrainingQuestion(archive, questionId, recordId, questionNo) {
  const result = structuredClone(archive);
  applyTrainingLink(result, questionId, recordId, questionNo);
  return result;
}
