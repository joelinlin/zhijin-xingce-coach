import { EXAM_PROFILES } from './exam-profiles.mjs';
import { validatePaperModules } from './paper-feedback.mjs';
import { POINTS_BY_MODULE } from './import-legacy/parsers.mjs';
import { CAUSES_BY_MODULE } from './pedagogy/causes.mjs';
export const EXAMS = EXAM_PROFILES;
export const MODULES = ['资料分析', '判断推理', '言语理解', '数量关系', '政治理论', '常识判断', '政治理论与常识', '科学推理', '数量分析', '综合分析', '整卷模考'];
const FAMILIARITIES = ['unseen', 'repeat', 'mixed', 'unknown'];
const BUDGETS = [['政治理论与常识', 17], ['言语理解', 28], ['判断推理', 32], ['资料分析', 25], ['数量关系', 3], ['机动检查', 5]];
export const DEFAULT_PROFILE = {
  name: '备考同学', secondaryModule: '待诊断', dailyMinutes: 360, quantityEnabled: false,
  windowStart: '2027-03-01', windowEnd: '2027-03-15',
  targetCount: 20, targetAccuracy: 85, targetMinutes: 25, target100: 70, target150: 120,
  baseline100: 50, baseline150: 85, baselineAccuracy: 70, baselineMinutes: 30,
  examSettings: Object.fromEntries(EXAMS.map(exam => [exam.id, {
    targetScore: exam.fullScore === 100 ? 70 : 120,
    totalMinutes: exam.minutes,
    cardMinutes: 10,
    template: exam.id==='career-c'?'职测C · 90分钟（按招聘公告核对）':'', examDate: '', source: exam.source, version: 1,
    budgets: (exam.id==='career-c'?[['政治理论与常识',10],['言语理解',18],['数量分析',22],['判断推理',20],['综合分析',8],['机动检查',2]]:exam.minutes===90?[['政治理论与常识',10],['言语理解',18],['判断推理',22],['资料分析',20],['数量关系',5],['机动检查',5]]:BUDGETS).map(([module, minutes]) => ({ module, minutes })),
  }])),
  rules: Object.fromEntries(EXAMS.map(exam => [exam.id, { '资料分析': { count: 20, accuracy: 85, minutes: 25, version: 1 } }])),
};

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isText = value => typeof value === 'string' && value.trim().length > 0;
const isNumber = value => typeof value === 'number' && Number.isFinite(value);
const positive = value => isNumber(value) && value > 0;
const integer = value => Number.isInteger(value) && value >= 0;
const versionNumber = value => Number.isInteger(value) && value > 0;
const isDate = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};
const isISO = value => typeof value === 'string'
  && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
  && isDate(value.slice(0, 10)) && !Number.isNaN(Date.parse(value));
const accuracyOf = record => record.correct / record.total * 100;
const familiar = record => record.familiarity ?? (record.isNew === true ? 'unseen' : record.isNew === false ? 'repeat' : 'unknown');
const validRule = rule => isObject(rule) && Number.isInteger(rule.count) && rule.count > 0
  && positive(rule.accuracy) && rule.accuracy <= 100 && positive(rule.minutes) && versionNumber(rule.version);
const validActionValidation = value => isObject(value) && Number.isInteger(value.count) && value.count > 0
  && positive(value.accuracy) && value.accuracy <= 100 && positive(value.minutes);

export function todayKey(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const part = type => parts.find(item => item.type === type).value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

export function parseQuestionList(value, total) {
  if (typeof value !== 'string') return { numbers: [], errors: ['题号清单必须是文本'] };
  const tokens = value.trim() ? value.trim().split(/[\s,，、;；]+/).filter(Boolean) : [];
  const numbers = tokens.map(Number);
  const errors = [];
  if (tokens.some((token, index) => !/^\d+$/.test(token) || !Number.isInteger(numbers[index]) || numbers[index] < 1 || numbers[index] > total))
    errors.push(`题号须为 1 至 ${total} 的整数，用逗号或空格分隔`);
  if (new Set(numbers).size !== numbers.length) errors.push('同一题号清单不能包含重复题号');
  return { numbers, errors };
}

export function validateRecord(record, { legacy = false } = {}) {
  if (!isObject(record)) return ['训练记录必须是对象'];
  const errors = [], exam = EXAMS.find(item => item.id === record.exam);
  if (!isText(record.id)) errors.push('训练记录编号不能为空');
  if (!isDate(record.date)) errors.push('训练日期必须是有效的 YYYY-MM-DD 日期');
  if (!exam) errors.push('请选择有效的考试类型');
  if (!MODULES.includes(record.module)) errors.push('请选择有效的训练模块');
  if (!isText(record.source)) errors.push('请填写题目来源');
  if (!Number.isInteger(record.total) || record.total <= 0) errors.push('题量必须是正整数');
  if (!integer(record.correct)) errors.push('答对数必须是非负整数');
  if (!integer(record.unanswered)) errors.push('未作答数必须是非负整数');
  if (integer(record.correct) && integer(record.unanswered) && record.correct + record.unanswered > record.total)
    errors.push('答对数与未作答数之和不能超过题量');
  if (record.minutes !== null && !(legacy && record.minutes === undefined) && !positive(record.minutes)) errors.push('用时必须是大于零的分钟数，未知时填 null');
  if (!['常规', '较难', '较易'].includes(record.difficulty)) errors.push('请选择有效的题目难度');
  if (record.isNew !== undefined && typeof record.isNew !== 'boolean') errors.push('新题兼容标记必须是布尔值');
  if (typeof record.reason !== 'string' || typeof record.note !== 'string') errors.push('错因与备注必须是文本');
  if (record.module === '整卷模考' && (!isNumber(record.paperScore) || record.paperScore < 0 || (exam && record.paperScore > exam.fullScore)))
    errors.push(`整卷分数必须是 0 至 ${exam?.fullScore ?? '对应考试满分'} 之间的数值`);
  if (legacy) return errors;
  if (!FAMILIARITIES.includes(record.familiarity)) errors.push('请选择有效的题目熟悉度');
  if (!['valid', 'invalid'].includes(record.validity)) errors.push('请选择有效的作答状态');
  if (!integer(record.guesses) || record.guesses > record.total - record.unanswered) errors.push('猜答题数必须为非负整数，且不超过已答题数');
  if (typeof record.complete !== 'boolean') errors.push('完整题组确认必须是布尔值');
  if (record.ruleVersion !== null && !versionNumber(record.ruleVersion)) errors.push('验收规则版本必须是正整数，未事先确认时填 null');
  if (!['fenbi', 'paper'].includes(record.mode)) errors.push('请选择粉笔或纸卷作答方式');
  if (typeof record.sourceUrl !== 'string') errors.push('题源链接必须是文本');
  else if (record.sourceUrl) {
    try { if (!['http:', 'https:'].includes(new URL(record.sourceUrl).protocol)) errors.push('题源链接仅支持 HTTP 或 HTTPS'); }
    catch { errors.push('题源链接格式无效'); }
  }
  if (record.module === '整卷模考') {
    if (typeof record.template !== 'string' || typeof record.scoreSource !== 'string') errors.push('卷型模板与成绩依据必须是文本');
    errors.push(...validatePaperModules(record));
    if (typeof record.cardCompleted !== 'boolean') errors.push('涂卡完成状态必须是布尔值');
    if (record.cardMinutes !== null && !positive(record.cardMinutes)) errors.push('实际涂卡用时必须大于零，未知时填 null');
  }
  if (typeof record.listsConfirmed !== 'boolean') errors.push('题号清单完整确认必须是布尔值');
  const lists = {};
  for (const [key, label] of [['wrongQuestions', '错题'], ['blankQuestions', '未答'], ['guessQuestions', '猜答'], ['slowQuestions', '慢题']]) {
    const parsed = parseQuestionList(record[key], record.total);
    lists[key] = parsed.numbers;
    errors.push(...parsed.errors.map(error => `${label}清单：${error}`));
  }
  if (lists.wrongQuestions.some(number => lists.blankQuestions.includes(number))) errors.push('错题与未答题号不能重叠');
  if (lists.guessQuestions.some(number => lists.blankQuestions.includes(number))) errors.push('猜答与未答题号不能重叠');
  if (record.listsConfirmed) {
    if (lists.wrongQuestions.length !== record.total - record.correct - record.unanswered) errors.push('已确认完整的错题清单数量与整组结果不符');
    if (lists.blankQuestions.length !== record.unanswered) errors.push('已确认完整的未答清单数量与未答数不符');
    if (lists.guessQuestions.length !== record.guesses) errors.push('已确认完整的猜答清单数量与猜答数不符');
  }
  if (record.topic !== undefined && typeof record.topic !== 'string') errors.push('训练考点必须是文本');
  if (record.actionIds !== undefined && (!Array.isArray(record.actionIds) || record.actionIds.length > 1 || record.actionIds.some(id => !isText(id))))
    errors.push('一组训练至多关联一个改进动作，编号必须是非空文本');
  for (const key of ['appliedAction', 'repeatedIssue'])
    if (record[key] !== undefined && record[key] !== null && typeof record[key] !== 'boolean') errors.push(`${key} 必须是布尔值或 null`);
  if (record.actionValidation !== undefined) {
    if (!isObject(record.actionValidation)) errors.push('动作验证条件快照必须是对象');
    else for (const [id, validation] of Object.entries(record.actionValidation))
      if (!Array.isArray(record.actionIds) || !record.actionIds.includes(id) || !validActionValidation(validation))
        errors.push('动作验证快照必须对应本组动作，并包含有效的题量、正确率及用时');
  }
  return errors;
}

export function validateProfile(profile, { legacy = false } = {}) {
  if (!isObject(profile)) return ['学习档案必须是对象'];
  const errors = [];
  if (!isText(profile.name)) errors.push('称呼不能为空');
  if (profile.secondaryModule !== undefined && !['待诊断', ...MODULES.filter(module => !['资料分析', '整卷模考'].includes(module))].includes(profile.secondaryModule))
    errors.push('请选择有效的第二重点模块');
  if (!positive(profile.dailyMinutes) || profile.dailyMinutes > 960) errors.push('每日可用时间必须大于零且不超过 960 分钟');
  if (!isDate(profile.windowStart)) errors.push('考试窗口开始日期无效');
  if (!isDate(profile.windowEnd)) errors.push('考试窗口结束日期无效');
  if (isDate(profile.windowStart) && isDate(profile.windowEnd) && profile.windowStart > profile.windowEnd) errors.push('考试窗口结束日期不能早于开始日期');
  if (!Number.isInteger(profile.targetCount) || profile.targetCount <= 0) errors.push('目标题量必须是正整数');
  if (!positive(profile.targetAccuracy) || profile.targetAccuracy > 100) errors.push('目标正确率必须大于零且不超过 100%');
  if (!isNumber(profile.baselineAccuracy) || profile.baselineAccuracy < 0 || profile.baselineAccuracy > 100) errors.push('基线正确率必须介于 0% 至 100%');
  if (!positive(profile.targetMinutes) || !positive(profile.baselineMinutes)) errors.push('目标及基线用时必须大于零');
  for (const [key, maximum, zero] of [['target100', 100, false], ['target150', 150, false], ['baseline100', 100, true], ['baseline150', 150, true]])
    if (!isNumber(profile[key]) || (zero ? profile[key] < 0 : profile[key] <= 0) || profile[key] > maximum) errors.push(`${key} 分数必须${zero ? '不小于零' : '大于零'}且不超过 ${maximum}`);
  if (legacy) return errors;
  if (typeof profile.quantityEnabled !== 'boolean') errors.push('数量专项启用状态必须是布尔值');
  for (const key of ['dayModes', 'weeklyFocus']) if (profile[key] !== undefined && !isObject(profile[key])) errors.push(`${key} 必须是对象`);
  if (!isObject(profile.examSettings)) errors.push('考试档案必须是对象');
  else for (const exam of EXAMS) {
    const setting = profile.examSettings[exam.id];
    if (setting === undefined && exam.addedIn) continue;
    if (!isObject(setting)) { errors.push(`${exam.label} 缺少独立考试档案`); continue; }
    if (!positive(setting.targetScore) || setting.targetScore > exam.fullScore) errors.push(`${exam.label} 目标分数超出范围`);
    if (setting.totalMinutes !== null && !positive(setting.totalMinutes)) errors.push(`${exam.label} 总时限必须大于零或待确认`);
    if (setting.cardMinutes !== null && (!isNumber(setting.cardMinutes) || setting.cardMinutes < 0)) errors.push(`${exam.label} 涂卡预算必须非负或待确认`);
    if (positive(setting.totalMinutes) && isNumber(setting.cardMinutes) && setting.cardMinutes >= setting.totalMinutes) errors.push(`${exam.label} 涂卡预算必须小于总时限`);
    if (typeof setting.template !== 'string') errors.push(`${exam.label} 卷型模板必须是文本`);
    if (setting.examDate !== '' && setting.examDate !== null && !isDate(setting.examDate)) errors.push(`${exam.label} 考试日期无效`);
    if (!versionNumber(setting.version)) errors.push(`${exam.label} 配置版本必须是正整数`);
    if (setting.source !== undefined && typeof setting.source !== 'string') errors.push(`${exam.label} 时限来源必须是文本`);
    if (!Array.isArray(setting.budgets)) errors.push(`${exam.label} 模块预算必须是数组`);
    else {
      if (setting.budgets.some(budget => !isObject(budget) || !isText(budget.module) || !isNumber(budget.minutes) || budget.minutes < 0)) errors.push(`${exam.label} 模块预算内容无效`);
      else if (positive(setting.totalMinutes) && isNumber(setting.cardMinutes) && setting.budgets.reduce((sum, budget) => sum + budget.minutes, 0) > setting.totalMinutes - setting.cardMinutes + 1e-9)
        errors.push(`${exam.label} 模块预算合计超过作答时限`);
    }
  }
  if (!isObject(profile.rules)) errors.push('专项规则必须是对象');
  else for (const exam of EXAMS) {
    const rules = profile.rules[exam.id];
    if (rules === undefined && exam.addedIn) continue;
    if (!isObject(rules)) { errors.push(`${exam.label} 专项规则必须是对象`); continue; }
    for (const [module, rule] of Object.entries(rules))
      if (!MODULES.includes(module) || module === '整卷模考' || (rule !== null && !validRule(rule))) errors.push(`${exam.label} ${module} 专项规则的题量、正确率、用时或版本无效`);
  }
  return errors;
}

function emptyAssessment(advice, configured = true) {
  return { status: 'empty', label: configured ? '尚未建立验收基线' : '先确认验收标准', configured,
    passCount: 0, sampleCount: 0, dayCount: 0, latest: null, samples: [], advice, accuracy: null, minutes: null };
}

function summarizeAssessment(samples, passes, advice) {
  const passCount = samples.filter(passes).length, dayCount = new Set(samples.map(record => record.date)).size;
  const ready = samples.length === 3 && passCount === 3 && dayCount >= 2;
  const latest = { ...samples.at(-1), accuracy: accuracyOf(samples.at(-1)) };
  return { status: ready ? 'ready' : 'building', configured: true,
    label: ready ? '已通过阶段验收' : samples.length < 3 ? '继续积累验收样本' : dayCount < 2 ? '需要跨日复测' : '继续针对性训练',
    passCount, sampleCount: samples.length, dayCount, latest, samples, advice, accuracy: latest.accuracy, minutes: latest.minutes };
}

export function moduleAssessment(records, profile, exam, module, now = new Date()) {
  const rule = profile.rules?.[exam]?.[module];
  if (!validRule(rule)) return emptyAssessment(`先为${module}确认题量、正确率和用时标准，再开始未见题验收。`, false);
  const today = todayKey(now);
  const samples = records.filter(record => record.exam === exam && record.module === module && record.familiarity === 'unseen'
    && record.validity === 'valid' && record.complete === true && positive(record.minutes) && record.total === rule.count
    && record.difficulty === '常规' && record.ruleVersion === rule.version && record.date <= today)
    .sort((a, b) => a.date.localeCompare(b.date)).slice(-3);
  if (!samples.length) return emptyAssessment(`先完成一组${rule.count}题的常规难度未见题，确认完整题组、事先约定标准并记录真实用时，建立基线。`);
  const last = samples.at(-1), accurate = accuracyOf(last) >= rule.accuracy, fast = last.minutes <= rule.minutes;
  const advice = accurate && fast ? '本组正确率与用时联合达标；跨至少两天连续三组达标后，继续在整卷中验证。'
    : accurate ? '正确率达标，但用时超标：比较定位、判断、列式或计算过程，优先练习最慢的环节。'
      : fast ? '用时达标，但正确率不足：先核对具体错因和改进动作，再用同类未见题复测。'
        : '正确率与用时均未达标：先修复反复出现的错因，分组练熟方法，同时记录真实用时。';
  return summarizeAssessment(samples, record => accuracyOf(record) >= rule.accuracy && record.minutes <= rule.minutes, advice);
}

export function assessment(records, profile, exam, now = new Date()) {
  return moduleAssessment(records, profile, exam, '资料分析', now);
}

export function paperAssessment(records, profile, exam, now = new Date()) {
  const setting = profile.examSettings?.[exam];
  if (!isObject(setting) || !isText(setting.template) || !positive(setting.totalMinutes) || !isNumber(setting.cardMinutes)
    || setting.cardMinutes < 0 || setting.cardMinutes >= setting.totalMinutes || !positive(setting.targetScore) || !versionNumber(setting.version))
    return emptyAssessment('先确认当前考试的卷型模板、目标分数、总时限及涂卡预算，其他考试的标准不能直接套用。', false);
  const today = todayKey(now), answerMinutes = setting.totalMinutes - setting.cardMinutes;
  const samples = records.filter(record => record.exam === exam && record.module === '整卷模考'
    && record.familiarity === 'unseen' && record.validity === 'valid' && record.complete === true
    && record.template === setting.template && record.ruleVersion === setting.version && record.date <= today
    && isNumber(record.paperScore) && isText(record.scoreSource) && positive(record.minutes))
    .sort((a, b) => a.date.localeCompare(b.date)).slice(-3);
  if (!samples.length) return emptyAssessment('先记录同模板完整未见卷、真实成绩来源及作答和涂卡用时，建立整卷基线。');
  const passes = record => record.paperScore >= setting.targetScore && record.minutes <= answerMinutes
    && record.cardCompleted === true && positive(record.cardMinutes) && record.minutes + record.cardMinutes <= setting.totalMinutes;
  const last = samples.at(-1), issues = [];
  if (last.paperScore < setting.targetScore) issues.push('实际分数尚未达到目标');
  if (last.minutes > answerMinutes) issues.push('作答用时超过预留涂卡后的预算');
  if (!last.cardCompleted || !positive(last.cardMinutes)) issues.push('还缺实际完成涂卡核对及其用时证据');
  else if (last.minutes + last.cardMinutes > setting.totalMinutes) issues.push('作答与涂卡合计超过总时限');
  const advice = issues.length ? `${issues.join('；')}。保留本次结果，调整后用新卷验证。`
    : '本卷分数、作答与涂卡联合达标；跨至少两天连续三份同模板未见卷通过后，标记整卷阶段达标，不保证真实考试成绩。';
  return { ...summarizeAssessment(samples, passes, advice), targetScore: setting.targetScore, answerMinutes, totalMinutes: setting.totalMinutes };
}

export function weeklySummary(records, exam, now = new Date()) {
  const end = todayKey(now), startDate = new Date(`${end}T00:00:00Z`);
  startDate.setUTCDate(startDate.getUTCDate() - 6);
  const start = startDate.toISOString().slice(0, 10);
  const selected = records.filter(record => record.exam === exam && record.date >= start && record.date <= end).sort((a, b) => b.date.localeCompare(a.date));
  const summarize = items => {
    const valid = items.filter(record => record.validity !== 'invalid');
    const total = valid.reduce((sum, record) => sum + record.total, 0), correct = valid.reduce((sum, record) => sum + record.correct, 0);
    const timed = items.filter(record => positive(record.minutes)), knownMinutes = timed.reduce((sum, record) => sum + record.minutes, 0);
    return { count: items.length, validCount: valid.length, invalidCount: items.length - valid.length, total, correct,
      accuracy: total ? correct / total * 100 : null, minutes: items.length && !timed.length ? null : knownMinutes,
      knownMinutes, unknownMinutesCount: items.length - timed.length };
  };
  return { records: selected, ...summarize(selected), newCount: selected.filter(record => familiar(record) === 'unseen' && record.validity !== 'invalid').length,
    days: new Set(selected.map(record => record.date)).size,
    modules: MODULES.map(module => ({ module, ...summarize(selected.filter(record => record.module === module)) })),
    byFamiliarity: Object.fromEntries(FAMILIARITIES.map(value => [value, summarize(selected.filter(record => familiar(record) === value))])),
  };
}

export function validateReview(review, records = []) {
  if (!isObject(review)) return ['复盘动作必须是对象'];
  const errors = [];
  if (!isText(review.id)) errors.push('复盘动作编号不能为空');
  if (!EXAMS.some(exam => exam.id === review.exam)) errors.push('复盘考试类型无效');
  if (!MODULES.includes(review.module) || review.module === '整卷模考') errors.push('请选择具体复盘模块');
  for (const key of ['question', 'topic', 'cause', 'evidence', 'action', 'condition', 'originalMethod', 'alternativeMethod'])
    if (typeof review[key] !== 'string') errors.push(`复盘 ${key} 必须是文本`);
  if (!['wrong', 'slow', 'guess', 'uncertain', 'fluent'].includes(review.trigger)) errors.push('复盘触发原因无效');
  if (!['diagnose', 'corrected', 'original-pass'].includes(review.status)) errors.push('原题复盘状态无效');
  if (!isDate(review.createdAt) || !isDate(review.dueDate)) errors.push('复盘创建日期与复测日期必须有效');
  if (review.legacyId !== null && !isText(review.legacyId)) errors.push('旧题关联编号必须为非空文本或 null');
  if (review.recordId !== null) {
    const record = records.find(item => item.id === review.recordId);
    if (!isText(review.recordId) || !record || record.exam !== review.exam) errors.push('关联训练记录不存在或不属于同一考试');
  }
  if (!Array.isArray(review.evaluationIds)) errors.push('复测关联必须是编号数组');
  else {
    if (new Set(review.evaluationIds).size !== review.evaluationIds.length) errors.push('复测关联编号不能重复');
    if (review.evaluationIds.some(id => !isText(id) || !records.some(record => record.id === id && record.exam === review.exam && record.module === review.module)))
      errors.push('复测记录必须存在，且属于相同考试和模块');
  }
  if (review.legacyIds !== undefined && (!Array.isArray(review.legacyIds) || review.legacyIds.some(id => !isText(id))
    || new Set(review.legacyIds).size !== review.legacyIds.length)) errors.push('关联旧题编号必须是无重复的文本数组');
  if (review.validation !== undefined && review.validation !== null
    && (!validActionValidation(review.validation) || review.validation.frozenAt !== undefined && !isISO(review.validation.frozenAt)))
    errors.push('动作验证条件的题量、正确率、用时或冻结时间无效');
  return errors;
}

export function migrateState(data) {
  if (!isObject(data) || ![1, 2].includes(data.version)) throw new Error('仅支持 v1 或 v2 学习备份');
  const state = structuredClone(data);
  // 新增字段的默认值对 v1/v2 一律兜底：老 v2 备份可能早于这些字段诞生，缺失时直接读写会崩。
  const defaults = { historyRemoved: state.historyRemoved ?? {}, verified: state.verified ?? {}, completed: state.completed ?? {}, reviews: state.reviews ?? [], reviewDrafts: state.reviewDrafts ?? {} };
  if (state.version === 2) return { ...state, ...defaults, profile:{...state.profile,examSettings:{...structuredClone(DEFAULT_PROFILE.examSettings),...state.profile?.examSettings},rules:{...structuredClone(DEFAULT_PROFILE.rules),...state.profile?.rules}} };
  const old = state.profile || {}, profile = { ...structuredClone(DEFAULT_PROFILE), ...old };
  profile.examSettings = Object.fromEntries(EXAMS.map(exam => [exam.id, {
    ...structuredClone(DEFAULT_PROFILE.examSettings[exam.id]),
    targetScore: exam.fullScore === 100 ? old.target100 ?? 70 : old.target150 ?? 120,
    ...old.examSettings?.[exam.id],
  }]));
  profile.rules = old.rules ? structuredClone(old.rules) : Object.fromEntries(EXAMS.map(exam => [exam.id, {
    '资料分析': { count: old.targetCount ?? 20, accuracy: old.targetAccuracy ?? 85, minutes: old.targetMinutes ?? 25, version: 1 },
  }]));
  return { ...state, version: 2, profile, ...defaults, records: (state.records || []).map(record => ({
    ...record, familiarity: familiar(record), minutes: record.minutes ?? null, guesses: record.guesses ?? 0,
    validity: record.validity ?? 'valid', complete: record.complete ?? false, ruleVersion: record.ruleVersion ?? null,
    template: record.template ?? '', scoreSource: record.scoreSource ?? '', cardCompleted: record.cardCompleted ?? false,
    cardMinutes: record.cardMinutes ?? null, sourceUrl: record.sourceUrl ?? '', mode: record.mode ?? 'fenbi',
    wrongQuestions: record.wrongQuestions ?? '', blankQuestions: record.blankQuestions ?? '', guessQuestions: record.guessQuestions ?? '',
    slowQuestions: record.slowQuestions ?? '', listsConfirmed: record.listsConfirmed ?? false,
  })) };
}

export function validateBackup(data) {
  if (!isObject(data)) return ['备份必须是对象'];
  if (![1, 2].includes(data.version)) return ['备份版本不受支持，需要 version: 1 或 2'];
  const legacy = data.version === 1, errors = validateProfile(data.profile, { legacy });
  if (!Array.isArray(data.records)) errors.push('备份中的 records 必须是数组');
  else {
    const ids = new Set();
    data.records.forEach((record, index) => {
      errors.push(...validateRecord(record, { legacy }).map(error => `第 ${index + 1} 条训练记录：${error}`));
      if (isText(record?.id)) {
        if (ids.has(record.id)) errors.push(`训练记录编号重复：${record.id}`);
        ids.add(record.id);
      }
    });
  }
  // 老备份可能早于这些字段诞生：缺失视为可迁移（migrateState 会补默认值），存在才校验类型。
  if (data.completed !== undefined && !isObject(data.completed)) errors.push('备份中的 completed 必须是对象');
  else if (isObject(data.completed) && Object.values(data.completed).some(value => typeof value !== 'boolean')) errors.push('任务完成状态必须是布尔值');
  if (data.verified !== undefined && !isObject(data.verified)) errors.push('备份中的 verified 必须是对象');
  else if (isObject(data.verified)) for (const [key, entry] of Object.entries(data.verified)) {
    if (!isObject(entry) || !MODULES.includes(entry.module) || !isText(entry.topic) || !isText(entry.source)
      || typeof entry.note !== 'string' || !isISO(entry.verifiedAt)) errors.push(`错题核对记录 ${key} 内容无效`);
  }
  if (data.historyRemoved !== undefined && !isObject(data.historyRemoved)) errors.push('备份中的 historyRemoved 必须是对象');
  if (data.reviewDrafts !== undefined && !isObject(data.reviewDrafts)) errors.push('备份中的 reviewDrafts 必须是对象');
  if (data.reviews !== undefined) {
    if (!Array.isArray(data.reviews)) errors.push('备份中的 reviews 必须是数组');
    else {
      const ids = new Set(), records = Array.isArray(data.records) ? data.records.filter(isObject) : [];
      data.reviews.forEach((review, index) => {
        errors.push(...validateReview(review, records).map(error => `第 ${index + 1} 条复盘动作：${error}`));
        if (isText(review?.id)) {
          if (ids.has(review.id)) errors.push(`复盘动作编号重复：${review.id}`);
          ids.add(review.id);
        }
      });
    }
  }
  if (legacy && !errors.length) errors.push(...validateBackup(migrateState(data)));
  return errors;
}

/* ---------- P2-4：旧版归集口径移植 + 错因密度驱动配比 ---------- */

/** 旧版 statsEligible：疑似误标未处理的判断推理题不进入统计，防脏标污染基线。 */
export function statsEligible(question) {
  return !(question && (question.module === '判断推理' || question.module === '图形推理') && question.suspect === 'pending');
}

/**
 * 考点聚合（移植旧版 aggregateByPoint，输出序列逐项一致）。
 * 仅统计指定模块；考点未命中枚举归「其他」；只输出 count > 0 的项，其他排最后。
 *
 * @param {Array} wq 原题数组
 * @param {string} mod 模块名
 * @param {{points?: string[], eligible?: Function}} options 可注入枚举与准入判据
 * @returns {Array<{point: string, count: number}>}
 */
export function aggregateByPoint(wq, mod, options = {}) {
  const points = options.points ?? POINTS_BY_MODULE[mod] ?? [];
  const eligible = options.eligible ?? statsEligible;
  const counts = {};
  (wq || []).forEach(question => {
    if (!question || (question.module || '') !== mod || !eligible(question)) return;
    const point = question.point && points.indexOf(question.point) >= 0 ? question.point : '其他';
    counts[point] = (counts[point] || 0) + 1;
  });
  const out = points.filter(point => counts[point]).map(point => ({ point, count: counts[point] }));
  if (counts['其他']) out.push({ point: '其他', count: counts['其他'] });
  return out;
}

/**
 * 错因聚合（移植旧版 aggregateByCause，输出序列逐项一致）。
 * 仅统计指定模块；字典内按 CAUSES_BY_MODULE 顺序在前，字典外按数量降序、同数按中文名排序。
 * 资料分析按 w.cause || '待补填'；其他模块把「计算错 / calcCause」统一归并为「计算错」。
 *
 * @param {Array} wq 原题数组
 * @param {string} mod 模块名
 * @param {{causes?: {causes: string[]}, eligible?: Function}} options 可注入字典与准入判据
 * @returns {Array<{cause: string, count: number}>}
 */
export function aggregateByCause(wq, mod, options = {}) {
  const config = options.causes ?? CAUSES_BY_MODULE[mod] ?? { causes: [] };
  const eligible = options.eligible ?? statsEligible;
  const counts = {};
  (wq || []).forEach(question => {
    if (!question || (question.module || '') !== mod || !eligible(question)) return;
    const cause = mod === '资料分析' ? (question.cause || '待补填')
      : ((question.cause || '') === '计算错' || (!question.cause && !!question.calcCause) ? '计算错' : (question.cause || '未填错因'));
    counts[cause] = (counts[cause] || 0) + 1;
  });
  const out = [];
  config.causes.forEach(cause => {
    if (counts[cause]) { out.push({ cause, count: counts[cause] }); delete counts[cause]; }
  });
  Object.entries(counts)
    .sort((a, b) => (b[1] - a[1]) || String(a[0]).localeCompare(String(b[0]), 'zh'))
    .forEach(([cause, count]) => out.push({ cause, count }));
  return out;
}

const WEIGHT_SOURCES = Object.freeze(['错因数', '失败次数', '到期动作数']);

/**
 * 以错因数 / 失败次数 / 到期动作数为权重生成当日配比。
 * 每项配比都附带 causes / points 的逐项计数，可追溯到具体错因；
 * 只按当天可用分钟数分配，不自动堆积欠账，时间投入仍由用户确认。
 *
 * @param {{questions?: Array, reviewRecords?: Array, dueActions?: Array, module?: string, minutes?: number, now?: string}} input
 * @returns {Array<{module: string, weightSource: string, weight: number, minutes: number, causeCount: number, failureCount: number, dueActionCount: number, causes: Array, points: Array}>}
 */
export function generateDailyAllocation(input = {}) {
  const { questions = [], reviewRecords = [], dueActions = [], module = '', minutes = 360, now = '' } = input;
  const budget = positive(minutes) ? minutes : 360;
  const modules = module ? (MODULES.includes(module) ? [module] : []) : MODULES.filter(item => item !== '整卷模考');
  const items = [];
  for (const name of modules) {
    const causes = aggregateByCause(questions, name);
    const points = aggregateByPoint(questions, name);
    const ids = new Set((questions || []).filter(question => question && question.module === name).map(question => question.id));
    const causeCount = causes.reduce((sum, item) => sum + item.count, 0);
    const failureCount = (reviewRecords || []).filter(record => record && ids.has(record.wqid) && record.correct === false).length;
    const dueActionCount = (dueActions || []).filter(action => action && action.module === name
      && (!now || !action.dueDate || action.dueDate <= now)).length;
    const weights = WEIGHT_SOURCES.map(source => ({ source, value: source === '错因数' ? causeCount : source === '失败次数' ? failureCount : dueActionCount }));
    const primary = weights.reduce((best, current) => current.value > best.value ? current : best, weights[0]);
    if (!primary.value) continue;
    items.push({ module: name, weightSource: primary.source, weight: primary.value, minutes: 0,
      causeCount, failureCount, dueActionCount, causes, points, weights });
  }
  items.sort((a, b) => b.weight - a.weight || a.module.localeCompare(b.module, 'zh'));
  const total = items.reduce((sum, item) => sum + item.weight, 0);
  let allocated = 0;
  items.forEach((item, index) => {
    item.minutes = index === items.length - 1 ? budget - allocated : Math.floor(budget * item.weight / total);
    allocated += item.minutes;
  });
  return items;
}
