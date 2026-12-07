import { examScope } from './topic-system.mjs';
import { matchEvidenceQuestion, appendEvidence } from './evidence-import.mjs';
import { resolveQuestionContent } from './question-content.mjs';
import { MASTERY, MASTERY_LEVELS, masteryLevelOf } from './mastery.mjs';

export { MASTERY, MASTERY_LEVELS, masteryLevelOf };

/**
 * 间隔复习档位（P1-4）。默认表与迭代文档一致：1 / 3 / 7 / 15 / 30 天。
 * 默认阶梯仍为 compatible，保持既有 status / stage 数据与用例不变；
 * 需要完整 5 档递进时通过 configureRepetition({ ladder: 'five-tier' }) 开启。
 */
export const DEFAULT_REPETITION_INTERVALS = Object.freeze([1, 3, 7, 15, 30]);
export const REPETITION_LADDERS = Object.freeze(['compatible', 'five-tier']);
export const SHRINK_DAYS = 3;

let repetitionSettings = {
  intervals: [...DEFAULT_REPETITION_INTERVALS],
  ladder: REPETITION_LADDERS[0],
  shrinkDays: SHRINK_DAYS,
};

/** 返回当前档位配置的副本，调用方修改不会影响运行时设置。 */
export function repetitionConfig() {
  return { intervals: [...repetitionSettings.intervals], ladder: repetitionSettings.ladder, shrinkDays: repetitionSettings.shrinkDays };
}

/**
 * 档位配置入口。传入的参数必须是 5 个递增正整数，阶梯只能是 two 值枚举。
 * 不传参数时只返回当前配置，不产生副作用。
 */
export function configureRepetition(options = {}) {
  if (!isObject(options)) throw new TypeError('复习档位配置必须是对象');
  const intervals = options.intervals === undefined ? repetitionSettings.intervals : options.intervals;
  const ladder = options.ladder === undefined ? repetitionSettings.ladder : options.ladder;
  if (!Array.isArray(intervals) || intervals.length !== DEFAULT_REPETITION_INTERVALS.length
    || intervals.some(days => !Number.isInteger(days) || days <= 0)
    || intervals.some((days, index) => index > 0 && days <= intervals[index - 1]))
    throw new TypeError('复习档位必须是 5 个递增的正整数天数');
  if (!REPETITION_LADDERS.includes(ladder)) throw new TypeError('复习阶梯只能是 compatible 或 five-tier');
  repetitionSettings = { intervals: [...intervals], ladder, shrinkDays: SHRINK_DAYS };
  return repetitionConfig();
}

/** 恢复文档默认档位与兼容阶梯。 */
export function resetRepetition() {
  repetitionSettings = { intervals: [...DEFAULT_REPETITION_INTERVALS], ladder: REPETITION_LADDERS[0], shrinkDays: SHRINK_DAYS };
  return repetitionConfig();
}

/** 取第 order 档天数（order 从 1 开始），越界返回 null。 */
export function intervalAt(order, config = repetitionConfig()) {
  const index = Number(order) - 1;
  return Number.isInteger(index) && index >= 0 && index < config.intervals.length ? config.intervals[index] : null;
}

/**
 * 五档递进的纯函数：返回一次“通过且到期”的复习后关卡安排。
 * compatible 阶梯沿用既有 3/7 两档映射；five-tier 阶梯依次使用 1/3/7/15/30 天，
 * 第 5 次通过后进入已掌握，并保留 30 天维护日期（不是重新学习）。
 */
export function planIntervalAdvance(question, date, config = repetitionConfig()) {
  if (!isObject(question) || !validDate(date)) return null;
  // 五档阶梯中 stage=1 已是第一档在读关卡；兼容阶梯仍把 stage=1 视为首关。
  const firstGate = config.ladder === 'five-tier'
    ? question.status === '待复盘' || question.stage === 0
    : question.status === '待复盘' || question.stage === 0 || question.stage === 1;
  if (config.ladder === 'compatible') {
    if (firstGate) return { status: '复习中', stage: 2, nextReview: plusDays(date, intervalAt(2, config)) };
    if (question.stage === 2) return { status: '复习中', stage: 3, nextReview: plusDays(date, intervalAt(3, config)) };
    if (question.stage === 3) return { status: '已掌握', stage: 5, nextReview: null };
    return null;
  }
  if (firstGate) return { status: '复习中', stage: 1, nextReview: plusDays(date, intervalAt(1, config)) };
  const targetStage = Number(question.stage) + 1;
  if (!Number.isInteger(targetStage) || targetStage < 2 || targetStage > 5) return null;
  return {
    status: targetStage === 5 ? '已掌握' : '复习中',
    stage: targetStage,
    nextReview: plusDays(date, intervalAt(targetStage, config)),
  };
}

/**
 * 答错后的回退纯函数：关2（stage=2）缩回 3 天，其余关卡打回待复盘 stage=0。
 */
export function planFailureShrink(question, date, config = repetitionConfig()) {
  if (!isObject(question)) return null;
  const stage = Number.isFinite(question.stage) ? question.stage : 0;
  const firstGate = question.status === '待复盘' || stage === 0 || stage === 1;
  if (!firstGate && stage === 2) {
    return {
      status: '复习中', stage: 2, nextReview: plusDays(date, config.shrinkDays),
      note: `【${date} 关2重做做错】间隔缩回${config.shrinkDays}天，重做原题`,
    };
  }
  return {
    status: '待复盘', stage: 0, nextReview: null,
    note: `【${date} 关${stage}重做做错】打回待复盘重新走闭环`,
  };
}

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const nonempty = value => typeof value === 'string' && value.trim().length > 0;
const validDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
  && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
const independentEvidence = attempt => attempt.independent && !['remembered','guess','assisted','hinted','unfinished'].includes(attempt.recallMode);
const normalizedAnswer = value => String(value ?? '').normalize('NFKC').trim().toUpperCase().replace(/[.、]$/, '');
const hasStandardAnswer = question => question.responseType === 'number'
  ? /^[-+]?\d+(?:\.\d+)?$/.test(String(question.correctAnswer ?? '').trim())
  : /^[A-D]$/.test(normalizedAnswer(question.correctAnswer));

function rawArchive(archive) {
  const raw = isObject(archive?.raw) && Array.isArray(archive.raw.wrongQuestions) ? archive.raw : archive;
  if (!isObject(raw) || !Array.isArray(raw.wrongQuestions) || (raw.reviewRecords !== undefined && !Array.isArray(raw.reviewRecords)))
    throw new TypeError('旧复盘资料格式不正确');
  return raw;
}
function questionById(archive, id) {
  const found = archive.wrongQuestions.find(question => question.id === id);
  if (!found) throw new Error('没有找到这道原题');
  return found;
}
export function plusDays(date, days) {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}
function questionImageIds(question) {
  return [question.materialImageId, question.stemImageId, question.questionImageId, question.combinedImageId,
    ...Object.values(question.sourcePageImageIds ?? {}),
    ...Object.values(question.materialImageIds ?? {}), ...Object.values(question.stemImageIds ?? {}),
    ...Object.values(question.optionImageIds ?? {}), ...Object.values(question.noteImageIds ?? {})].filter(nonempty);
}
function mergeQuestionImages(raw, images) {
  if (!isObject(images) || Object.values(images).some(value => typeof value !== 'string' || !value.startsWith('data:image/')))
    throw new TypeError('新增图片必须是图片 data URI 映射');
  for (const [id, data] of Object.entries(images))
    if (Object.hasOwn(raw._images ?? {}, id) && raw._images[id] !== data) throw new Error(`图片编号 ${id} 已被其他内容使用`);
  return { ...(raw._images ?? {}), ...images };
}

export function isRescreenEligible(question) {
  return question.status === '复习中' && [2,3,4].includes(question.stage) || question.status === '已掌握' && question.stage === 5;
}
export function reviewQueueTags(question) {
  const fields=question.workbenchReview?.fields||{};
  return {module:fields.module||question.module||'',point:fields.point||question.point||'',cause:fields.cause||question.cause||'',detail:fields.calcCause||question.calcCause||''};
}

export function getReviewQueue(archive, now, filters = {}) {
  const raw = rawArchive(archive);
  if (!validDate(now)) throw new TypeError('请提供有效的复习日期 YYYY-MM-DD');
  const latest = new Map();
  for (const record of raw.reviewRecords ?? []) {
    if (!validDate(record.date) || record.date > now) continue;
    if (!latest.has(record.wqid) || latest.get(record.wqid).date <= record.date) latest.set(record.wqid, record);
  }
  return raw.wrongQuestions.map(question => {
    const latestReview = latest.get(question.id) ?? null;
    return {
      question, latestReview, tags:reviewQueueTags(question),
      effectiveLastReviewAt: latestReview?.date ?? (validDate(question.lastReviewAt) ? question.lastReviewAt : null),
      isPending: question.status === '待复盘',
      isDue: question.status === '复习中' && validDate(question.nextReview) && question.nextReview <= now,
      isStubborn: Boolean(question.stubbornCause) && question.status !== '已掌握',
    };
  }).filter(item => {
    if (filters.exam && examScope(item.question)!==filters.exam) return false;
    if (filters.module && filters.module !== 'all' && item.tags.module !== filters.module) return false;
    if (filters.point && item.tags.point !== filters.point) return false;
    if (filters.cause && item.tags.cause !== filters.cause) return false;
    if (filters.detail && item.tags.detail !== filters.detail) return false;
    const status = filters.status ?? 'all';
    return status === 'all' || status === 'pending' && item.isPending || status === 'due' && item.isDue || status === 'stubborn' && item.isStubborn
      || status === 'rescreen' && isRescreenEligible(item.question);
  }).sort((a, b) => {
    const priority = item => item.isPending ? 0 : item.isDue ? 1 : item.isStubborn ? 2 : 3;
    return priority(a) - priority(b) || String(a.question.nextReview ?? a.question.createdAt ?? '').localeCompare(String(b.question.nextReview ?? b.question.createdAt ?? ''));
  });
}

export function validateQuestionPatch(patch, existing = {}) {
  if (!isObject(patch)) return ['题目修改内容必须是对象'];
  const question = { ...existing, ...patch };
  const errors = [];
  if (!nonempty(question.stem) && ![question.stemImageId, question.questionImageId, question.combinedImageId,
    ...Object.values(question.stemImageIds || {})].some(nonempty)) errors.push('请填写题干或提供题干图片');
  // 收题时允许分类待定，独立重做后再核对考点。
  if (existing.id && patch.id !== undefined && patch.id !== existing.id) errors.push('原题编号不可修改');
  for (const field of ['stem', 'material', 'module', 'point', 'paper', 'myAnswer', 'correctAnswer', 'cause', 'calcCause'])
    if (question[field] !== undefined && typeof question[field] !== 'string') errors.push(`${field} 必须是文本`);
  if (!Array.isArray(question.options) || question.options.length !== 4 || question.options.some(option => typeof option !== 'string'))
    errors.push('选项必须是包含4段文本的数组，图片题可保留空文本');
  if (Object.hasOwn(patch, 'notes') && (!Array.isArray(patch.notes) || patch.notes.some(note => typeof note !== 'string')))
    errors.push('复盘笔记必须是文本数组');
  if (question.steps !== undefined && question.steps !== null) {
    if (!isObject(question.steps)) errors.push('复盘步骤必须是对象');
    else for (const field of ['time', 'subject', 'qtype'])
      if (question.steps[field] !== undefined && typeof question.steps[field] !== 'string') errors.push(`复盘步骤 ${field} 必须是文本`);
  }
  return errors;
}

export function editQuestion(archive, id, patch) {
  const raw = rawArchive(archive);
  const existing = questionById(raw, id);
  const errors = validateQuestionPatch(patch, existing);
  if (errors.length) throw new TypeError(errors.join('；'));
  const { images, ...fields } = patch;
  const imageMap = images === undefined ? null : mergeQuestionImages(raw, images);
  const result = structuredClone(raw);
  const target = questionById(result, id);
  Object.assign(target, structuredClone(fields));
  if (isObject(patch.steps)) target.steps = { time: '', subject: '', qtype: '', ...(existing.steps ?? {}), ...patch.steps };
  if (imageMap) {
    result._images = imageMap;
    if (Object.hasOwn(result, '_imgCount')) result._imgCount = Object.keys(imageMap).length;
  }
  return result;
}

export function addQuestion(archive, fields) {
  const raw = rawArchive(archive);
  if (!isObject(fields) || !nonempty(fields.id)) throw new TypeError('新增原题需要唯一编号');
  if (raw.wrongQuestions.some(question => question.id === fields.id)) return structuredClone(raw);
  if (!validDate(fields.createdAt)) throw new TypeError('新增原题需要有效的创建日期');
  const { images = {}, ...values } = fields;
  const imageMap = mergeQuestionImages(raw, images);
  const question = {
    qtype: '单题', paper: '手动录入', qno: '', material: '', options: ['', '', '', ''],
    myAnswer: '', correctAnswer: '', cause: '', calcCause: '', trap: '', notes: [],
    steps: { time: '', subject: '', qtype: '' }, materialImageId: null, stemImageId: null,
    ...structuredClone(values), status: '待复盘', stage: 0, nextReview: null, lastReviewAt: null, demo: false,
  };
  const errors = validateQuestionPatch(question);
  if (errors.length) throw new TypeError(errors.join('；'));
  const result = structuredClone(raw);
  result.wrongQuestions.push(question);
  result._images = imageMap;
  if (Object.hasOwn(result, '_imgCount')) result._imgCount = Object.keys(result._images).length;
  return result;
}

// 批量收题只深拷贝一次归档：原来每加一道题都克隆全部原题与图片，批越大越慢。
export function addQuestions(archive, fieldsList) {
  const raw = rawArchive(archive);
  if (!Array.isArray(fieldsList) || !fieldsList.length) return structuredClone(raw);
  const images = { ...(raw._images ?? {}) };
  const seen = new Set(raw.wrongQuestions.map(question => question.id));
  const prepared = [];
  for (const fields of fieldsList) {
    if (!isObject(fields) || !nonempty(fields.id)) throw new TypeError('新增原题需要唯一编号');
    if (seen.has(fields.id)) continue;
    if (!validDate(fields.createdAt)) throw new TypeError('新增原题需要有效的创建日期');
    const { images: incoming = {}, ...values } = fields;
    if (!isObject(incoming) || Object.values(incoming).some(value => typeof value !== 'string' || !value.startsWith('data:image/')))
      throw new TypeError('新增图片必须是图片 data URI 映射');
    for (const [id, data] of Object.entries(incoming)) {
      if (Object.hasOwn(images, id) && images[id] !== data) throw new Error(`图片编号 ${id} 已被其他内容使用`);
      images[id] = data;
    }
    const question = {
      qtype: '单题', paper: '手动录入', qno: '', material: '', options: ['', '', '', ''],
      myAnswer: '', correctAnswer: '', cause: '', calcCause: '', trap: '', notes: [],
      steps: { time: '', subject: '', qtype: '' }, materialImageId: null, stemImageId: null,
      ...structuredClone(values), status: '待复盘', stage: 0, nextReview: null, lastReviewAt: null, demo: false,
    };
    const errors = validateQuestionPatch(question);
    if (errors.length) throw new TypeError(errors.join('；'));
    seen.add(fields.id);
    prepared.push(question);
  }
  if (!prepared.length) return structuredClone(raw);
  const result = structuredClone(raw);
  result.wrongQuestions.push(...prepared);
  result._images = images;
  if (Object.hasOwn(result, '_imgCount')) result._imgCount = Object.keys(result._images).length;
  return result;
}

// 批量补图/改题同样只克隆一次，逐题校验与单题接口保持一致。
export function editQuestions(archive, entries) {
  const raw = rawArchive(archive);
  if (!Array.isArray(entries) || !entries.length) return structuredClone(raw);
  const images = { ...(raw._images ?? {}) };
  let hasImages = false;
  const prepared = [];
  for (const entry of entries) {
    const existing = questionById(raw, entry?.id);
    const patch = entry?.patch;
    const errors = validateQuestionPatch(patch, existing);
    if (errors.length) throw new TypeError(errors.join('；'));
    const { images: incoming = {}, ...fields } = patch;
    if (Object.hasOwn(patch, 'images')) hasImages = true;
    if (!isObject(incoming) || Object.values(incoming).some(value => typeof value !== 'string' || !value.startsWith('data:image/')))
      throw new TypeError('新增图片必须是图片 data URI 映射');
    for (const [id, data] of Object.entries(incoming)) {
      if (Object.hasOwn(images, id) && images[id] !== data) throw new Error(`图片编号 ${id} 已被其他内容使用`);
      images[id] = data;
    }
    prepared.push({ id: entry.id, fields: structuredClone(fields), previousSteps: existing.steps ?? {}, steps: isObject(patch.steps) ? structuredClone(patch.steps) : null });
  }
  const result = structuredClone(raw);
  for (const item of prepared) {
    const target = questionById(result, item.id);
    Object.assign(target, item.fields);
    if (item.steps) target.steps = { time: '', subject: '', qtype: '', ...item.previousSteps, ...item.steps };
  }
  if (hasImages) {
    result._images = images;
    if (Object.hasOwn(result, '_imgCount')) result._imgCount = Object.keys(result._images).length;
  }
  return result;
}

function validateAttempt(raw, id, attempt, records) {
  const original = questionById(raw, id);
  if (!isObject(attempt) || !nonempty(attempt.attemptId)) throw new TypeError('原题复习需要唯一作答编号');
  const other=records==='rescreenRecords'?'reviewRecords':'rescreenRecords';
  if((raw[other]??[]).some(record=>record.attemptId===attempt.attemptId))throw new Error('该作答编号已用于另一种复习流程，不能重复记账');
  const prior = (raw[records] ?? []).find(record => record.attemptId === attempt.attemptId);
  if (prior) {
    if (prior.wqid !== id) throw new Error('该作答编号已用于另一道题');
    return true;
  }
  if (!validDate(attempt.date)) throw new TypeError('复习日期必须是有效的 YYYY-MM-DD');
  for (const field of ['correct', 'independent', 'explained'])
    if (typeof attempt[field] !== 'boolean') throw new TypeError(`${field} 必须是明确的是或否`);
  if (attempt.seconds !== null && (typeof attempt.seconds !== 'number' || !Number.isFinite(attempt.seconds) || attempt.seconds < 0))
    throw new TypeError('用时必须是不小于零的秒数，未计时请使用 null');
  if (attempt.explanation !== undefined && typeof attempt.explanation !== 'string') throw new TypeError('关键依据必须是文本');
  for (const field of ['cause', 'calcCause'])
    if (attempt[field] !== undefined && typeof attempt[field] !== 'string') throw new TypeError('错因必须是文本');
  // stage 4 仅出现在五档递进阶梯中，兼容既有档位的同时允许其继续作答。
  if (![0, 1, 2, 3, 4, 5].includes(original.stage)) throw new Error('原关卡无法识别，请先核对，未改动原记录');
  return false;
}

function applyReviewCause(question, attempt, contentComplete = true) {
  const previousCause = question.cause ?? '';
  const previousCalcCause = question.calcCause ?? '';
  for (const field of ['cause', 'calcCause']) if (attempt[field] !== undefined) question[field] = attempt[field];
  if (contentComplete && !attempt.correct && independentEvidence(attempt) && hasStandardAnswer(question) && nonempty(attempt.calcCause)) {
    if (question.lastCause2 === attempt.calcCause) question.causeRepeatCount = (question.causeRepeatCount || 0) + 1;
    else { question.lastCause2 = attempt.calcCause; question.causeRepeatCount = 1; }
    if (question.causeRepeatCount >= 2) question.stubbornCause = attempt.calcCause;
  }
  return { previousCause, previousCalcCause };
}

function reviewEvidence(question, attempt, raw) {
  const explanation = (attempt.explanation ?? '').trim();
  const answerNeedsReview = !hasStandardAnswer(question);
  const content = resolveQuestionContent(raw, question);
  const contentComplete = content.complete && attempt.contentComplete !== false;
  const passed = contentComplete && attempt.correct && independentEvidence(attempt) && attempt.explained && Boolean(explanation) && !answerNeedsReview
    && !['remembered', 'guess', 'assisted'].includes(attempt.recallMode);
  return { explanation, answerNeedsReview, passed, contentComplete, missingContent: content.missing };
}

export function recordOriginalReview(archive, id, attempt) {
  const raw = rawArchive(archive);
  if (validateAttempt(raw, id, attempt, 'reviewRecords')) return structuredClone(raw);
  const result = structuredClone(raw);
  const question = questionById(result, id);
  const { explanation, answerNeedsReview, passed, contentComplete, missingContent } = reviewEvidence(question, attempt, result);
  const firstGate = question.status === '待复盘' || question.stage === 0 || question.stage === 1;
  const stage = firstGate ? 1 : question.stage;
  const intervalReady = firstGate || validDate(question.nextReview) && attempt.date >= question.nextReview;
  const { previousCause, previousCalcCause } = applyReviewCause(question, attempt, contentComplete);
  question.lastReviewAt = attempt.date;
  // P1-4：档位从配置读取；默认表 {1,3,7,15,30}，兼容阶梯保持既有 3/7 映射。
  // 未到期（intervalReady=false）时不会进入升关分支，正确重做只记录练习。
  const settings = repetitionConfig();
  if (passed && intervalReady) {
    const plan = planIntervalAdvance(question, attempt.date, settings);
    if (plan) { question.status = plan.status; question.stage = plan.stage; question.nextReview = plan.nextReview; }
  } else if (passed && !validDate(question.nextReview) && question.status === '复习中') {
    // 老数据缺少间隔日期时，先以本次练习建立下一次日期，不直接判掌握。
    question.nextReview = plusDays(attempt.date, intervalAt(question.stage === 2 ? 2 : 3, settings));
  } else if (contentComplete && !attempt.correct && independentEvidence(attempt) && !answerNeedsReview) {
    const plan = planFailureShrink({ ...question, stage }, attempt.date, settings);
    question.notes = [...(question.notes ?? []), plan.note];
    question.status = plan.status;
    question.stage = plan.stage;
    question.nextReview = plan.nextReview;
  }
  result.reviewRecords ??= [];
  result.reviewRecords.push({
    wqid: id, date: attempt.date, correct: attempt.correct, stage, qtype: '原题',
    attemptId: attempt.attemptId, seconds: attempt.seconds, independent: attempt.independent,
    explained: attempt.explained, explanation, passed, answerNeedsReview, intervalReady, contentComplete, missingContent,
    ...(attempt.recallMode ? { recallMode: attempt.recallMode } : {}),
    ...(typeof attempt.preAnswerExplanation === 'string' ? { preAnswerExplanation: attempt.preAnswerExplanation } : {}),
    cause: question.cause ?? '', calcCause: question.calcCause ?? '', previousCause, previousCalcCause,
  });
  result.daily ??= {};
  result.daily[attempt.date] = { ...(result.daily[attempt.date] ?? {}), review: (result.daily[attempt.date]?.review ?? 0) + 1 };
  return result;
}

export function recordRescreenReview(archive, id, attempt) {
  const raw = rawArchive(archive);
  if (raw.rescreenRecords !== undefined && !Array.isArray(raw.rescreenRecords)) throw new TypeError('旧重刷记录格式不正确');
  if (validateAttempt(raw, id, attempt, 'rescreenRecords')) return structuredClone(raw);
  if(!isRescreenEligible(questionById(raw,id)))throw new Error('本题尚未进入有效闭环，请先完成待复盘，不计重刷');
  const result = structuredClone(raw);
  const question = questionById(result, id);
  const { explanation, answerNeedsReview, passed, contentComplete, missingContent } = reviewEvidence(question, attempt, result);
  const answered=attempt.answered!==false&&attempt.recallMode!=='unfinished';
  const judged=answered&&contentComplete&&!answerNeedsReview;
  const stage = question.stage, beforeStatus=question.status, beforeNextReview=question.nextReview;
  const { previousCause, previousCalcCause } = applyReviewCause(question, attempt, contentComplete);
  const resetReason=judged?(!attempt.correct?'wrong':['guess','remembered'].includes(attempt.recallMode)?attempt.recallMode:null):null;
  if (resetReason) {
    question.status = '待复盘'; question.stage = 0; question.nextReview = null;
    question.notes=[...(question.notes||[]),`【${attempt.date} ${resetReason==='wrong'?'重刷答错':resetReason==='guess'?'重刷猜对':'重刷记忆答对'}】从第${stage}关打回待复盘，重新走闭环。`];
  }
  result.rescreenRecords ??= [];
  result.rescreenRecords.push({
    result:resetReason?'reset':judged&&passed?'passed':'unverified',resetReason,beforeStatus,beforeStage:stage,beforeNextReview,afterStatus:question.status,afterStage:question.stage,afterNextReview:question.nextReview,
    wqid: id, date: attempt.date, correct: judged?attempt.correct:null, answered, stage, qtype: '原题',
    attemptId: attempt.attemptId, seconds: attempt.seconds, independent: attempt.independent,
    explained: attempt.explained, explanation, passed:judged&&passed, answerNeedsReview, contentComplete, missingContent,
    ...(attempt.recallMode ? { recallMode: attempt.recallMode } : {}),
    ...(typeof attempt.preAnswerExplanation === 'string' ? { preAnswerExplanation: attempt.preAnswerExplanation } : {}),
    cause: question.cause ?? '', calcCause: question.calcCause ?? '', previousCause, previousCalcCause,
  });
  result.daily ??= {};
  result.daily[attempt.date] = { ...(result.daily[attempt.date] ?? {}), rescreen: (result.daily[attempt.date]?.rescreen ?? 0) + 1 };
  return result;
}

function signature(value) {
  if (Array.isArray(value)) return `[${value.map(signature).join(',')}]`;
  if (isObject(value)) return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${signature(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
}
function mergeLogs(existing, incoming) {
  const counts = new Map();
  for (const item of existing) { const key = signature(item); counts.set(key, (counts.get(key) ?? 0) + 1); }
  const encountered = new Map();
  const result = structuredClone(existing);
  for (const item of incoming) {
    const key = signature(item);
    const occurrence = (encountered.get(key) ?? 0) + 1;
    encountered.set(key, occurrence);
    if (occurrence > (counts.get(key) ?? 0)) result.push(structuredClone(item));
  }
  return result;
}

export function mergeArchives(existingArchive, incomingArchive, { resolveImage } = {}) {
  const existing = rawArchive(existingArchive);
  const incoming = rawArchive(incomingArchive);
  const archive = structuredClone(existing);
  const summary = { addedQuestions: 0, retainedQuestions: 0, addedReviews: 0, addedLogs: {}, addedImages: 0, skippedQuestions: 0, conflicts: [], questionIds: [] };
  const imageConflicts = new Set();
  archive._images ??= {};
  for (const [id, image] of Object.entries(incoming._images ?? {})) {
    if (!Object.hasOwn(archive._images, id)) { archive._images[id] = image; summary.addedImages += 1; }
    else if (archive._images[id] !== image && resolveImage?.(id) !== image) { imageConflicts.add(id); summary.conflicts.push({ type: 'image', id, message: '同名图片内容不同，保留本机图片' }); }
  }
  const ids = new Set(archive.wrongQuestions.map(question => question.id));
  const skipped = new Set();
  const evidenceImport = incoming.kind === 'zhijin-evidence-import';
  if (evidenceImport) { summary.addedSourceAttempts = 0; summary.pendingClassification = 0; }
  for (const question of incoming.wrongQuestions) {
    if (evidenceImport) {
      const matched = matchEvidenceQuestion(archive.wrongQuestions, question);
      if (matched.conflict) { skipped.add(question.id); summary.skippedQuestions++; summary.conflicts.push({type:'source',id:question.id,message:matched.conflict}); continue; }
      if (matched.question) {
        const merged = appendEvidence(matched.question, question);
        archive.wrongQuestions[archive.wrongQuestions.indexOf(matched.question)] = merged.question;
        summary.retainedQuestions++; summary.questionIds.push(matched.question.id); summary.addedSourceAttempts += merged.added;
        for (const id of merged.conflicts) summary.conflicts.push({type:'attempt',id,message:'同一历史作答编号内容冲突，保留本机原值'});
        continue;
      }
    }
    if (ids.has(question.id)) { summary.retainedQuestions += 1; summary.questionIds.push(question.id); continue; }
    const images = questionImageIds(question).filter(id => imageConflicts.has(id));
    if (images.length) {
      skipped.add(question.id); summary.skippedQuestions += 1;
      summary.conflicts.push({ type: 'question', id: question.id, imageIds: images, message: '新增题引用冲突图片，暂未合入' });
      continue;
    }
    if (evidenceImport) {
      const checked = appendEvidence({...question,sourceAttempts:[]}, question);
      summary.addedSourceAttempts += checked.added;
      if (!question.classificationConfirmed) summary.pendingClassification++;
    }
    archive.wrongQuestions.push(structuredClone(question)); ids.add(question.id); summary.addedQuestions += 1; summary.questionIds.push(question.id);
  }
  for (const key of ['reviewRecords', 'rescreenRecords', 'findRecords', 'trainRecords', 'wordReviews', 'wordNoteReviews', 'knowledgeCardReviews']) {
    if (existing[key] === undefined && incoming[key] === undefined) continue;
    if (existing[key] !== undefined && !Array.isArray(existing[key]) || incoming[key] !== undefined && !Array.isArray(incoming[key]))
      throw new TypeError(`${key} 日志格式不正确`);
    const before = (existing[key] ?? []).length;
    archive[key] = mergeLogs(existing[key] ?? [], (incoming[key] ?? []).filter(record => !skipped.has(record.wqid)));
    summary.addedLogs[key] = archive[key].length - before;
  }
  for (const key of ['wordNotes', 'knowledgeCards']) {
    if (existing[key] === undefined && incoming[key] === undefined) continue;
    if (existing[key] !== undefined && !Array.isArray(existing[key]) || incoming[key] !== undefined && !Array.isArray(incoming[key])) throw new TypeError(`${key} 格式不正确`);
    const cards = structuredClone(existing[key] || []), known = new Set(cards.map(card => card.id));
    for (const card of incoming[key] || []) if (!known.has(card.id)) { cards.push(structuredClone(card)); known.add(card.id); }
    archive[key] = cards;
  }
  summary.addedReviews = summary.addedLogs.reviewRecords ?? 0;
  for (const [key, value] of Object.entries(incoming))
    if (!Object.hasOwn(archive, key)) archive[key] = structuredClone(value);
  if (Object.hasOwn(archive, '_imgCount')) archive._imgCount = Object.keys(archive._images).length;
  return { archive, summary };
}
