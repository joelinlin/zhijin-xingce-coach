import { addQuestion } from './repetition.mjs';

export function returnTrainingMistakes(archive, session, date, uid) {
  let result = structuredClone(archive), added = 0;
  const ids = [];
  for (const outcome of session.results.filter(r => !r.correct)) {
    const item = session.items[outcome.index];
    if (!item) continue;
    const find = session.type === 'find';
    const fingerprint = JSON.stringify(['basic-drill', session.type, item.q || item.prompt, item.material || '', item.options || [], item.answer]);
    const previous = result.wrongQuestions.find(q => q.trainingFingerprint === fingerprint);
    if (previous) { ids.push(previous.id); continue; }
    const id = uid();
    result = addQuestion(result, { id, createdAt: date, module: '资料分析', point: find ? '找数定位' : `计算基本功 · ${({add:'加法',subtract:'减法',multiply:'乘法',divide:'除法',percent:'百分数'})[session.kind] || session.kind || '计算'}`,
      paper: find ? '个人找数训练' : '个人计算基本功', qno: String(outcome.index + 1),
      stem: item.q || `计算：${item.prompt}`, material: item.material || '', materialRequired: find,
      options: find ? [...item.options] : ['', '', '', ''], responseType: find ? 'choice' : 'number',
      myAnswer: find ? outcome.answer == null ? '' : 'ABCD'[Number(outcome.answer)] || '' : String(outcome.answer ?? ''),
      correctAnswer: find ? 'ABCD'[item.answer] : String(item.answer),
      sourceExplanation: item.explain || item.explanation || '', trainingFingerprint: fingerprint,
      basicDrill: true, sourceTrainingId: session.id, contentConfirmed: true,
      notes: [outcome.timedOut ? '训练本题超时，回到独立重做核对过程。' : '训练本题答错，回到独立重做核对过程。'],
    });
    ids.push(id); added++;
  }
  return { archive: result, ids, added };
}


export function findTrainingQuestion(archive, recordId, questionNo) {
  return (archive.wrongQuestions || []).find(q => (q.sourceTrainingId === recordId && String(q.sourceTrainingQuestion) === String(questionNo)) || (q.trainingLinks || []).some(link => link.recordId === recordId && String(link.question) === String(questionNo)));
}

export function linkTrainingQuestion(archive, questionId, recordId, questionNo) {
  if (!recordId || !Number.isInteger(Number(questionNo)) || Number(questionNo) < 1) throw Error('请确认训练记录和原题号');
  const result = structuredClone(archive), question = result.wrongQuestions.find(q => q.id === questionId);
  if (!question) throw Error('未找到要关联的原题，请先补齐题面');
  const linked = findTrainingQuestion(result, recordId, questionNo);
  if (linked && linked.id !== questionId) throw Error('这道训练题已关联另一道原题，请从回流清单继续');
  question.trainingLinks ||= [];
  if (!linked) question.trainingLinks.push({ recordId, question: Number(questionNo) });
  return result;
}
