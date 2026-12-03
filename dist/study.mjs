import { EXAMS, MODULES, todayKey, generateDailyAllocation } from './engine.mjs';

const text = value => typeof value === 'string' ? value.trim() : '';
const number = value => typeof value === 'number' && Number.isFinite(value);
const validDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value || '') && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
  && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
const validValidation = value => value && Number.isInteger(value.count) && value.count > 0
  && number(value.accuracy) && value.accuracy > 0 && value.accuracy <= 100 && number(value.minutes) && value.minutes > 0;
const sameValidation = (a, b) => validValidation(a) && validValidation(b)
  && a.count === b.count && a.accuracy === b.accuracy && a.minutes === b.minutes;
const unique = values => [...new Set(values.filter(Boolean))];
const ordered = records => [...records].sort((a, b) => String(a.date).localeCompare(String(b.date)));
const moduleAliases = { 资料: '资料分析', 言语: '言语理解', 判断: '判断推理', 数量: '数量关系', 政治: '政治理论', 常识: '常识判断', 整卷: '整卷模考', 模考: '整卷模考' };
const headers = {
  date: ['日期', '训练日期', '练习日期', 'date'], module: ['模块', '科目', '训练模块', 'module'],
  source: ['来源', '题源', '试卷', '套卷', '练习名称', 'source'], total: ['题量', '总题量', '题数', '总题数', 'total'],
  correct: ['答对', '答对数', '正确数', '正确题数', '正确题量', 'correct'], unanswered: ['未答', '未作答', '未答数', '未作答数', 'unanswered'],
  guesses: ['猜答', '猜答数', '猜题数', 'guesses'], minutes: ['分钟', '用时', '耗时', '总用时', '作答用时', '用时分钟', 'minutes'],
  familiarity: ['新旧', '熟悉度', '题目熟悉度', 'familiarity'], topic: ['考点', '题型', 'topic'],
  paperScore: ['分数', '得分', '实际分数', 'paperScore'], scoreSource: ['成绩依据', '计分来源', 'scoreSource'],
};
const headerKey = value => Object.entries(headers).find(([, aliases]) => aliases.some(alias => alias.toLowerCase() === text(value).toLowerCase().replace(/[（）()\s]/g, '')))?.[0];
const familiarityMap = {
  全部未见: 'unseen', 未见: 'unseen', 新题: 'unseen', 全新: 'unseen', unseen: 'unseen',
  熟题: 'repeat', 旧题: 'repeat', 熟题复做: 'repeat', 复做: 'repeat', repeat: 'repeat',
  混合: 'mixed', 新旧混合: 'mixed', mixed: 'mixed', 未知: 'unknown', 不详: 'unknown', unknown: 'unknown',
};

function duration(value) {
  const raw = text(value);
  let match;
  if (/^\d+(?:\.\d+)?$/.test(raw)) return Number(raw);
  if ((match = /^(\d+):(\d{2})(?::(\d{2}))?$/.exec(raw))) {
    if (Number(match[2]) >= 60 || (match[3] !== undefined && Number(match[3]) >= 60)) return null;
    return match[3] === undefined ? Number(match[1]) + Number(match[2]) / 60
      : Number(match[1]) * 60 + Number(match[2]) + Number(match[3]) / 60;
  }
  if ((match = /^(\d+(?:\.\d+)?)\s*(?:分钟|分|m)(?:\s*(\d+(?:\.\d+)?)\s*(?:秒|s))?$/i.exec(raw)))
    return Number(match[1]) + Number(match[2] || 0) / 60;
  if ((match = /^(\d+(?:\.\d+)?)\s*(?:秒|s)$/i.exec(raw))) return Number(match[1]) / 60;
  return null;
}

function delimitedRows(input, separator) {
  const rows = [], errors = [];
  let cells = [], field = '', quoted = false, line = 1, startLine = 1, start = 0;
  const source = input.replace(/\r\n?/g, '\n');
  for (let index = 0; index <= source.length; index++) {
    const char = source[index];
    if (char === '"') {
      if (quoted && source[index + 1] === '"') { field += '"'; index++; }
      else quoted = !quoted;
    } else if ((char === separator || char === '\n' || char === undefined) && !quoted) {
      cells.push(field.trim()); field = '';
      if (char !== separator) {
        if (cells.some(Boolean)) rows.push({ cells, line: startLine, raw: source.slice(start, index) });
        cells = []; start = index + 1; startLine = line + 1;
      }
    } else if (char !== undefined) field += char;
    if (char === '\n') line++;
  }
  if (quoted) errors.push('CSV 引号未闭合，请补齐后重新解析');
  return { rows, errors };
}

function candidate(fields, exam, profile, line, raw) {
  const record = { exam }, missing = [], warnings = [];
  for (const [key, input] of Object.entries(fields)) {
    const value = text(input);
    if (!value || ['—', '-', '未知', '未记录'].includes(value) && key !== 'familiarity') continue;
    if (key === 'date') {
      const match = /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?$/.exec(value);
      const parsed = match ? `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}` : value;
      if (validDate(parsed)) record.date = parsed; else warnings.push('日期无法确认，请手动补充完整年月日');
    } else if (key === 'module') {
      const parsed = moduleAliases[value] || value;
      if (MODULES.includes(parsed)) record.module = parsed; else warnings.push(`模块“${value}”未识别，请确认`);
    } else if (['total', 'correct', 'unanswered', 'guesses'].includes(key)) {
      const parsed = /^(\d+)\s*(?:题)?$/.exec(value);
      if (parsed && (key !== 'total' || Number(parsed[1]) > 0)) record[key] = Number(parsed[1]);
      else warnings.push(`${headers[key][0]}“${value}”不是明确的${key === 'total' ? '正' : '非负'}整数`);
    } else if (key === 'minutes') {
      const parsed = duration(value);
      if (parsed !== null && parsed > 0) record.minutes = parsed; else warnings.push(`用时“${value}”无法确认`);
    } else if (key === 'familiarity') {
      if (familiarityMap[value]) record.familiarity = familiarityMap[value]; else warnings.push(`新旧题口径“${value}”需确认`);
    } else if (key === 'paperScore') {
      if (/^\d+(?:\.\d+)?$/.test(value)) record.paperScore = Number(value); else warnings.push('实际分数无法确认，不能由正确率推算');
    } else record[key] = value;
  }
  for (const key of ['date', 'module', 'source', 'total', 'correct', 'unanswered', 'guesses', 'minutes', 'familiarity', 'topic'])
    if (record[key] === undefined) missing.push(key);
  if (record.minutes === undefined) record.minutes = null;
  if (record.familiarity === undefined) record.familiarity = 'unknown';
  if (number(record.total) && number(record.correct) && record.correct + (record.unanswered || 0) > record.total)
    warnings.push('答对与未答之和超过题量，必须核对');
  if (number(record.guesses) && number(record.total) && record.guesses > record.total - (record.unanswered || 0))
    warnings.push('猜答数超过已答题数，必须核对');
  if (record.module === '整卷模考') {
    for (const key of ['paperScore', 'scoreSource']) if (record[key] === undefined) missing.push(key);
    const fullScore = EXAMS.find(item => item.id === exam)?.fullScore;
    if (record.paperScore > fullScore) warnings.push('实际分数超过所选考试满分，请核对考试类型');
  }
  const rule = profile?.rules?.[exam]?.[record.module];
  if (rule && record.total !== undefined && record.total !== rule.count) warnings.push(`当前专项验收要求${rule.count}题，本组题量不同，仅保留训练记录`);
  return { record, missing, warnings, line, raw };
}

export function parseBatchReport(input, exam, profile) {
  if (typeof input !== 'string' || !input.trim()) return { candidates: [], errors: ['请先粘贴文本报告'] };
  if (!EXAMS.some(item => item.id === exam)) return { candidates: [], errors: ['请先选择考试类型'] };
  const first = input.trimStart().split(/\r?\n/)[0], separator = first.includes('\t') ? '\t' : first.includes(',') ? ',' : first.includes('，') ? '，' : null;
  if (separator) {
    const table = delimitedRows(input, separator), keys = table.rows[0]?.cells.map(headerKey) || [];
    if (keys.filter(Boolean).length >= 3 && keys.some(key => ['total', 'correct', 'module'].includes(key))) {
      const duplicate = keys.filter((key, index) => key && keys.indexOf(key) !== index);
      if (duplicate.length) return { candidates: [], errors: [`表头字段重复：${unique(duplicate).join('、')}`] };
      if (table.errors.length) return { candidates: [], errors: table.errors };
      const candidates = table.rows.slice(1).map(row => {
        const fields = Object.fromEntries(keys.map((key, index) => [key, row.cells[index] || '']).filter(([key]) => key));
        const parsed = candidate(fields, exam, profile, row.line, row.raw);
        if (row.cells.length !== keys.length) parsed.warnings.push('本行列数与表头不一致，请核对字段位置');
        return parsed;
      });
      return { candidates, errors: candidates.length ? [] : ['只有表头，没有训练记录'] };
    }
  }
  const candidates = [], errors = [];
  const lines = input.split(/\r?\n/);
  const keyValues = lines.map(raw => {
    const match = /^\s*([^:：=]+)\s*[:：=]\s*(.*?)\s*$/.exec(raw);
    return match && headerKey(match[1]) ? { key: headerKey(match[1]), value: match[2] } : null;
  });
  if (keyValues.filter(Boolean).length >= 2 && lines.every((line, index) => !line.trim() || keyValues[index])) {
    let fields = {}, start = 0, rawLines = [];
    const flush = () => {
      if (rawLines.length) candidates.push(candidate(fields, exam, profile, start + 1, rawLines.join('\n')));
      fields = {}; rawLines = [];
    };
    lines.forEach((raw, index) => {
      const entry = keyValues[index];
      if (!entry) { flush(); return; }
      if (Object.hasOwn(fields, entry.key)) flush();
      if (!rawLines.length) start = index;
      fields[entry.key] = entry.value; rawLines.push(raw);
    });
    flush();
    return { candidates, errors };
  }
  const modulePattern = [...MODULES, ...Object.keys(moduleAliases)].sort((a, b) => b.length - a.length).join('|');
  lines.forEach((raw, index) => {
    const line = raw.trim();
    if (!line) return;
    const fields = {}, labels = [...line.matchAll(/(日期|模块|来源|题源|考点|题型|题量|总题数|答对|未答|未作答|猜答|用时|耗时|新旧|熟悉度|分数|成绩依据)\s*[:：=]\s*/g)];
    labels.forEach((match, offset) => {
      const key = headerKey(match[1]);
      if (key) fields[key] = line.slice(match.index + match[0].length, labels[offset + 1]?.index ?? line.length).replace(/[\s;；|,，]+$/, '');
    });
    if (!fields.date) fields.date = line.match(/\d{4}[-/.年]\d{1,2}[-/.月]\d{1,2}日?/)?.[0];
    const moduleMatch = new RegExp(`(?:^|[\\s,，;；])(${modulePattern})(?=\\s|\\d|[，,;；]|$)`).exec(line);
    if (!fields.module && moduleMatch) fields.module = moduleMatch[1];
    if (!fields.total && moduleMatch) fields.total = /^\s*(\d+)\s*题/.exec(line.slice(moduleMatch.index + moduleMatch[0].length))?.[1];
    if (!fields.total) fields.total = /(?:总题量|总题数|题量)\s*[:：=]?\s*(\d+)/.exec(line)?.[1];
    for (const [key, names] of [['correct', '答对|正确|对'], ['unanswered', '未答|未作答'], ['guesses', '猜答']])
      if (!fields[key]) fields[key] = new RegExp(`(?:^|[\\s,，;；])(?:${names})\\s*[:：=]?\\s*(\\d+)`).exec(line)?.[1];
    const fraction = /(?:答对|正确)\s*[:：=]?\s*(\d+)\s*\/\s*(\d+)/.exec(line);
    if (fraction) { if (!fields.correct) fields.correct = fraction[1]; if (!fields.total) fields.total = fraction[2]; }
    if (!fields.minutes) fields.minutes = /(?:用时|耗时)\s*[:：=]?\s*(\d{1,3}:\d{2}(?::\d{2})?|\d+(?:\.\d+)?\s*(?:分钟|分)(?:\s*\d+(?:\.\d+)?秒)?)/.exec(line)?.[1];
    if (!fields.familiarity) fields.familiarity = /(?:^|[\s,，;；])(全部未见|新题|熟题复做|熟题|旧题|新旧混合|混合|未知)(?=$|[\s,，;；])/.exec(line)?.[1];
    if (!fields.module && !fields.total && !fields.correct) { errors.push(`第${index + 1}行未识别为训练组，请使用表头或明确题量、答对数`); return; }
    candidates.push(candidate(fields, exam, profile, index + 1, raw));
  });
  return { candidates, errors };
}

export function evaluateAction(review, records) {
  const result = (status, label, why, samples = [], passCount = 0) => ({ status, label, why,
    recordIds: samples.map(record => record.id), matchedCount: samples.length, passCount, samples });
  if (!text(review?.topic)) return result('pending', '先确认具体考点', '模块名称不能代替考点；先为动作指定明确考点。');
  if (!validValidation(review.validation)) return result('pending', '先确定验证条件', '训练前确认题量、正确率和用时；不能根据结果事后降低标准。');
  const linked = ordered(records.filter(record => record.exam === review.exam && record.module === review.module
    && text(record.topic) === text(review.topic) && Array.isArray(record.actionIds) && record.actionIds.length === 1
    && record.actionIds[0] === review.id && record.date >= review.createdAt));
  if (!linked.length) return result('pending', '尚无对应验证记录', '需要同考试、同模块、同考点，且明确关联该动作的新题结果。');
  const check = record => {
    if (record.familiarity !== 'unseen') return '熟题、混合题或熟悉度未知不能验证新题迁移';
    if (record.validity !== 'valid' || record.complete !== true) return '需要有效作答且确认完整的题组';
    if (record.appliedAction !== true) return record.appliedAction === false ? '本组未执行该改进动作，不能判断动作效果' : '尚未说明是否执行该改进动作';
    if (record.repeatedIssue !== true && record.repeatedIssue !== false) return '尚未说明原问题是否再次发生';
    if (!sameValidation(record.actionValidation?.[review.id], review.validation)) return '缺少训练前确认的条件快照，或与当前条件不同';
    if (record.total !== review.validation.count) return '题量与事先约定的验证条件不同';
    if (!number(record.minutes) || record.minutes <= 0) return '缺少可靠作答用时，不能通过限时验证';
    return '';
  };
  const passes = record => !check(record) && record.repeatedIssue === false
    && record.correct / record.total * 100 >= review.validation.accuracy && record.minutes <= review.validation.minutes;
  const last = linked.at(-1), limitation = check(last), passCount = linked.filter(passes).length;
  if (limitation) return result('evidence', '已有记录，证据待补', limitation, linked, passCount);
  if (!passes(last)) {
    const issues = [];
    if (last.repeatedIssue) issues.push('已执行动作，但原问题仍复发');
    if (last.correct / last.total * 100 < review.validation.accuracy) issues.push('正确率未达到事先标准');
    if (last.minutes > review.validation.minutes) issues.push('用时超过事先标准');
    return result('fail', '本组验证未通过', `${issues.join('；')}。复原过程后调整下一次训练。`, linked, passCount);
  }
  return result('pass', '本组动作验证通过', '最新完整未见题组中已执行动作、原问题未复发，且正确率与用时同时达标；仍需后续保持及整卷验证。', linked, passCount);
}

function legacyData(legacy) {
  const questions = legacy?.questions || legacy?.wrongQuestions || [];
  return { questions: questions.map(question => ({ ...question, raw: question.raw || question,
    topic: question.topic ?? question.point ?? '', cause: question.cause ?? '', calcCause: question.calcCause ?? question.raw?.calcCause ?? '' })),
    reviews: legacy?.reviewRecords || [] };
}

export function aggregateCauses(legacy) {
  const { questions, reviews } = legacyData(legacy), groups = new Map();
  for (const question of questions) {
    const cause = text(question.cause) || '待确认', calcCause = text(question.calcCause), key = JSON.stringify([cause, calcCause]);
    if (!groups.has(key)) groups.set(key, { cause, calcCause, count: 0, repeatQuestionCount: 0, reviewFailureCount: 0,
      recentFailureCount: 0, latestFailureDate: null, legacyIds: [] });
    const group = groups.get(key), logs = ordered(reviews.filter(review => review.wqid === question.id && typeof review.correct === 'boolean'));
    group.count++; group.legacyIds.push(question.id);
    if (logs.length >= 2) group.repeatQuestionCount++;
    if (logs.at(-1)?.correct === false) group.recentFailureCount++;
    for (const review of logs.filter(item => item.correct === false)) {
      group.reviewFailureCount++;
      if (validDate(review.date) && (!group.latestFailureDate || review.date > group.latestFailureDate)) group.latestFailureDate = review.date;
    }
  }
  return { total: questions.length, groups: [...groups.values()].map(group => ({ ...group, legacyIds: unique(group.legacyIds) }))
    .sort((a, b) => b.recentFailureCount - a.recentFailureCount || b.reviewFailureCount - a.reviewFailureCount || b.count - a.count) };
}

export function evidenceTasks(records, reviews, legacy, profile, exam, now = new Date()) {
  const today = todayKey(now), tasks = [];
  const allowed = module => module !== '整卷模考' && (module !== '数量关系' || profile.quantityEnabled === true);
  for (const review of reviews.filter(item => item.exam === exam && item.createdAt <= today && allowed(item.module))) {
    const evaluation = evaluateAction(review, records.filter(record => record.date <= today));
    if (evaluation.status === 'pass' || (review.dueDate > today && review.status !== 'diagnose')) continue;
    const due = review.dueDate <= today;
    tasks.push({ id: `action:${review.id}`, priority: evaluation.status === 'fail' ? 0 : due ? 1 : 2,
      module: review.module, topic: text(review.topic) || '考点待确认',
      why: `${due ? '该动作已到复测日期。' : '该动作仍待诊断。'}${evaluation.why}`,
      recordIds: unique([review.recordId, ...evaluation.recordIds]), legacyIds: unique([review.legacyId, ...(review.legacyIds || [])]), actionIds: [review.id],
      nextAction: text(review.action) ? `执行“${review.action}”，按事先条件完成一组同考点未见题，记录是否执行及问题是否复发。` : '先复原原题过程，写出一个具体改进动作和下一次验证条件。',
      evidenceLevel: evaluation.status === 'fail' ? 'observed' : 'diagnose' });
  }
  const topicGroups = new Map();
  for (const record of records.filter(item => item.exam === exam && item.date <= today && item.familiarity === 'unseen'
    && item.validity === 'valid' && item.complete === true && allowed(item.module) && text(item.topic))) {
    const key = JSON.stringify([record.module, text(record.topic)]);
    if (!topicGroups.has(key)) topicGroups.set(key, []);
    topicGroups.get(key).push(record);
  }
  for (const [key, group] of topicGroups) {
    const recent = ordered(group).slice(-3), latest = recent.at(-1), rule = profile.rules?.[exam]?.[latest.module];
    const accuracy = latest.correct / latest.total * 100;
    const comparable = validValidation(rule) && latest.total === rule.count && latest.ruleVersion === rule.version && latest.difficulty === '常规';
    const accurate = comparable && accuracy >= rule.accuracy;
    const fast = comparable && number(latest.minutes) && latest.minutes > 0 && latest.minutes <= rule.minutes;
    if (accurate && fast && !(latest.guesses > 0)) continue;
    const existing = tasks.find(task => task.module === latest.module && task.topic === text(latest.topic));
    const why = `最近记录答对${latest.correct}/${latest.total}，${number(latest.minutes) ? `用时${latest.minutes}分钟` : '用时未知'}。`
      + (comparable ? accurate ? '正确率达到标准，需核对耗时或猜答依据。' : '正确率尚未达到事先标准。' : '缺少同口径预设标准，先确认诊断条件。')
      + (recent.length < 3 ? `目前仅${recent.length}组新题，属于诊断线索。` : '结果仅用于当前考点的训练安排。');
    if (existing) { existing.recordIds = unique([...existing.recordIds, ...recent.map(record => record.id)]); existing.why += why; continue; }
    tasks.push({ id: `topic:${key}`, priority: comparable ? 2 : 3, module: latest.module, topic: text(latest.topic), why,
      recordIds: recent.map(record => record.id), legacyIds: [], actionIds: [],
      nextAction: `回看“${latest.topic}”这组错题、慢题或猜答，明确最早出错的一步；确定一个改进动作，再做同考点未见题验证。`,
      evidenceLevel: recent.length >= 3 && comparable ? 'observed' : 'diagnose' });
  }
  const archive = legacyData(legacy);
  for (const question of archive.questions) {
    const due = question.raw.nextReview;
    if (!validDate(due) || due > today || !allowed(question.module) || question.raw.demo === true
      || question.raw.exam && question.raw.exam !== exam || tasks.some(task => task.legacyIds.includes(question.id))) continue;
    const topic = text(question.topic) || '考点待确认';
    const last = ordered(archive.reviews.filter(review => review.wqid === question.id && review.date <= today && typeof review.correct === 'boolean')).at(-1);
    const questionable = question.raw.materialMismatch === true || question.raw.materialSuspect === true || question.flags?.some(flag => flag.includes('缺少') || flag.includes('疑点') || flag.includes('不符'));
    tasks.push({ id: `legacy:${question.id}`, priority: last?.correct === false ? 2 : 4, module: question.module, topic,
      why: `旧题已到${due}的复习日期${last?.correct === false ? '，最近一次复习仍答错' : ''}。${question.raw.exam ? '' : '考试归属未确认，仅安排原题保持复习。'}`,
      recordIds: [], legacyIds: [question.id], actionIds: [],
      nextAction: questionable ? '先核对材料或图片疑点，再决定是否用于练习；不据此生成确定错因。'
        : '隐藏答案独立重做，说明关键依据；若问题复发，补充改进动作。原题通过不等于新题掌握。', evidenceLevel: 'diagnose' });
  }
  return tasks.sort((a, b) => a.priority - b.priority).slice(0, 3);
}

/**
 * P2-4：当日配比的入口。到期动作默认取 evidenceTasks 的结果；
 * 传入 dueActions 时直接按给定的动作计数，便于纯函数单测。
 * 只新增逻辑，不改动既有 evidenceTasks / aggregateCauses 的调用方与返回值。
 */
export function dailyStudyAllocation({
  archive = null, records = [], reviews = [], legacy = null, profile = {}, exam = '', now = new Date(),
  module = '', minutes = 0, dueActions = null,
} = {}) {
  const moment = typeof now === 'string' ? new Date(`${now}T04:00:00Z`) : now;
  const today = todayKey(moment);
  const actions = dueActions === null ? evidenceTasks(records, reviews, legacy, profile, exam, moment) : dueActions;
  const questions = Array.isArray(archive) ? archive : (archive?.wrongQuestions ?? []);
  return generateDailyAllocation({
    questions,
    reviewRecords: reviews,
    dueActions: actions,
    module,
    minutes: minutes || profile.dailyMinutes || 360,
    now: today,
  });
}

// Hints only: imported labels and repeated failures never certify a cause.
export function diagnosticClues(raw){
 const groups=new Map();for(const q of raw.wrongQuestions||[]){const key=JSON.stringify([q.module||'待分类',q.point||'待核对']);const g=groups.get(key)||{module:q.module||'待分类',point:q.point||'待核对',ids:[],unconfirmed:0,repeated:0};g.ids.push(q.id);if(!q.contentConfirmed||!q.cause)g.unconfirmed++;const failures=(raw.reviewRecords||[]).filter(r=>r.wqid===q.id&&(r.correct===false||r.correct===0));if(failures.length>=2)g.repeated++;groups.set(key,g);}
 return [...groups.values()].sort((a,b)=>b.repeated-a.repeated||b.unconfirmed-a.unconfirmed).map(g=>({...g,smallSample:g.ids.length<20,reason:g.repeated?`${g.repeated}道原题有至少两次复习答错记录`:`${g.unconfirmed}道题尚缺题面确认或具体错因`,next:'先独立重做代表题，核对分类与步骤；再用同类未见题验证。'}));
}
