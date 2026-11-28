export function createReviewDraftBridge({ getState, saveState, notify = () => {} }, delay = 800) {
  let timer = null;
  const signatures = new Map(), completed = new Set();
  const flush = () => { if (!timer) return true; clearTimeout(timer); timer = null; return saveState(); };
  function changed(payload) {
    if (!payload?.questionId || !payload.draft?.attemptId || completed.has(payload.draft.attemptId)) return;
    const signature = JSON.stringify({ questionId: payload.questionId, kind: payload.kind,
      draft: { ...payload.draft, elapsedMs: 0, updatedAt: null }, ink: payload.ink, questionInk: payload.questionInk });
    const state = getState();
    state.reviewDrafts ??= {};
    state.reviewDrafts[payload.questionId] = { ...structuredClone(payload), updatedAt: new Date().toISOString() };
    if (signatures.get(payload.questionId) === signature) return;
    signatures.set(payload.questionId, signature);
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { if (flush() === false) notify('草稿暂未同步，请先导出备份或检查存储状态。'); }, delay);
  }
  function clear(questionId, attemptId) {
    if (attemptId) completed.add(attemptId);
    if (getState().reviewDrafts) delete getState().reviewDrafts[questionId];
    signatures.delete(questionId); if(timer)clearTimeout(timer);timer=null;saveState();
  }
  function load(questionId) {
    const payload = getState().reviewDrafts?.[questionId];
    return payload?.draft?.attemptId && !completed.has(payload.draft.attemptId) ? structuredClone(payload) : null;
  }
  return { changed, clear, load, flush };
}
