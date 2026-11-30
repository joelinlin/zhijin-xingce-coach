const todayKey = now => new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);

const number = value => typeof value === 'number' && Number.isFinite(value);
const count = value => number(value) && Number.isInteger(value) && value >= 0;
const blank = value => value == null || typeof value === 'string' && value.trim() === '';
const name = value => typeof value === 'string' ? value.trim() : '';
const validDate = value => { const date = new Date(`${value}T00:00:00Z`); return /^\d{4}-\d{2}-\d{2}$/.test(value || '') && !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value; };
const difference = (before, after) => number(before) && number(after) ? Math.round((after - before) * 1e8) / 1e8 : null;

export function mockDayTasks(capacity, totalMinutes, cardMinutes) {
  const unavailable = warning => ({ tasks: [], warning, canStart: false, requiredMinutes: number(totalMinutes) && totalMinutes > 0 ? totalMinutes : null, totalPlannedMinutes: 0 });
  if (!number(totalMinutes) || totalMinutes <= 0) return unavailable('先确认本卷总时限，再安排完整整卷；职测A／C不默认按120分钟。');
  if (!number(cardMinutes) || cardMinutes < 0 || cardMinutes >= totalMinutes) return unavailable('请确认涂卡核对预算，且小于整卷总时限。');
  if (!number(capacity) || capacity <= 0) return unavailable('请填写当天可用学习时间。');
  if (capacity < totalMinutes) return unavailable(`当天容量${capacity}分钟，不足完整整卷所需${totalMinutes}分钟；请另留完整时间，不能压缩考试时限。`);
  const rest = capacity - totalMinutes, weights = [90, 60, 45, 30, 15], portions = weights.map(weight => Math.floor(rest * weight / 240));
  portions[4] += rest - portions.reduce((sum, value) => sum + value, 0);
  const specifications = [
    ['paper','整卷模考','同卷型限时整卷',totalMinutes,`作答与检查${totalMinutes-cardMinutes}分钟，另留${cardMinutes}分钟涂卡核对。`,'完整未见卷，记录实际分数、作答与涂卡用时。'],
    ['paper-review','复测与总结','整卷重点复盘',portions[0],'核对漏答、猜答和慢题，先独立重做再定位具体断点。','只处理最值得修正的问题，保留本轮依据与下次动作。'],
    ['paper-focus','重点问题练习','最大可纠正问题',portions[1],'从本场证据选择一个问题，安排短组练习。','记录动作是否执行、同类错误是否再现。'],
    ['paper-knowledge','政治理论与常识','知识回忆与保分',portions[2],'短时主动回忆，保留相对强项的混合练习。','知识卡先回忆再核对，不把记住原题当新题掌握。'],
    ['paper-due','到期复习','到期原题复习',portions[3],'处理小批到期题，继续原题间隔流程。','不要求当天清空全部到期题。'],
    ['paper-organize','整理','记录与下次安排',portions[4],'补齐真实报告、题源和下一次安排。','整理时间算在当天容量内，不额外叠加。'],
  ];
  return { tasks: specifications.map(([id,module,title,minutes,detail,accept]) => ({id,module,title,minutes,detail,reason:detail,accept})),
    warning: rest === 0 ? '当天容量仅够完整整卷，其余复盘与练习另安排时间。' : '', canStart: true, requiredMinutes: totalMinutes, totalPlannedMinutes: capacity };
}

export function validatePaperModules(record) {
  if (record?.paperModules == null) return [];
  if (!Array.isArray(record.paperModules)) return ['整卷模块明细必须是数组'];
  const errors = [], modules = new Set();
  let total = 0, correct = 0, minutes = 0;
  for (const [index, row] of record.paperModules.entries()) {
    const label = `第${index + 1}个模块`;
    if (!row || typeof row !== 'object' || Array.isArray(row)) { errors.push(`${label}明细格式不正确`); continue; }
    const module = name(row.module);
    if (!module) errors.push(`${label}名称不能为空`);
    else if (modules.has(module)) errors.push(`整卷模块“${module}”重复`);
    else modules.add(module);
    for (const [key, title] of [['total','题量'],['correct','答对数']])
      if (!blank(row[key]) && !count(row[key])) errors.push(`${label}${title}必须是非负整数，未知留空`);
    if (!blank(row.minutes) && (!number(row.minutes) || row.minutes < 0)) errors.push(`${label}用时必须是非负分钟数，未知留空`);
    if (count(row.total) && count(row.correct) && row.correct > row.total) errors.push(`${label}答对数不能超过题量`);
    if (count(row.total)) total += row.total;
    if (count(row.correct)) correct += row.correct;
    if (number(row.minutes) && row.minutes >= 0) minutes += row.minutes;
  }
  if (count(record.total) && total > record.total) errors.push('已填模块题量合计不能超过整卷题量');
  if (count(record.correct) && correct > record.correct) errors.push('已填模块答对数合计不能超过整卷答对数');
  const tolerance = 1e-7 * Math.max(1, Math.abs(record.minutes || 0));
  if (number(record.minutes) && minutes - record.minutes > tolerance) errors.push('已填模块用时合计不能超过整卷作答用时（不含涂卡）');
  return errors;
}

function moduleSnapshot(row) {
  if (!row) return null;
  const total = count(row.total) ? row.total : null, correct = count(row.correct) ? row.correct : null;
  return { total, correct, minutes: number(row.minutes) && row.minutes >= 0 ? row.minutes : null,
    accuracy: total > 0 && correct != null && correct <= total ? correct / total * 100 : null };
}

export function comparePaperModules(records, exam, template, now = new Date()) {
  const notice = '前后成绩、模块正确率与用时仅并列比较；不代表变化存在因果关系，也不能据此把总分变化归因到某个模块。';
  const eligible = (Array.isArray(records) ? records : []).filter(record => record?.exam === exam && record.module === '整卷模考'
    && record.template === template && name(template) && record.validity === 'valid' && record.complete === true
    && record.familiarity === 'unseen' && validDate(record.date) && record.date <= todayKey(now))
    .sort((a, b) => a.date.localeCompare(b.date));
  const current = eligible.at(-1) || null;
  const limited = why => ({ previous: null, current, modules: [], scoreDelta: null, limited: true, why, notice });
  if (!current) return limited('还没有当前考试、当前模板的有效完整未见卷。');
  if (!Number.isInteger(current.ruleVersion) || current.ruleVersion <= 0 || !['常规','较难','较易'].includes(current.difficulty))
    return limited('最近整卷缺少明确规则版本或难度，暂不能作可比前后对照。');
  const previous = eligible.slice(0, -1).filter(record => record.ruleVersion === current.ruleVersion && record.difficulty === current.difficulty).at(-1);
  if (!previous) return limited('需要另一份同考试、同模板、同规则版本且同难度的有效完整未见卷。');
  const invalid = validatePaperModules(previous).length || validatePaperModules(current).length;
  const rows = record => new Map((Array.isArray(record.paperModules) ? record.paperModules : []).map(row => [name(row?.module), row]));
  const before = invalid ? new Map() : rows(previous), after = invalid ? new Map() : rows(current);
  const modules = [...new Set([...before.keys(), ...after.keys()])].filter(Boolean).map(module => {
    const p = moduleSnapshot(before.get(module)), c = moduleSnapshot(after.get(module));
    return { module, previous: p, current: c, accuracyDelta: difference(p?.accuracy,c?.accuracy), minutesDelta: difference(p?.minutes,c?.minutes), correctDelta: difference(p?.correct,c?.correct),
      questionCountChanged: p?.total != null && c?.total != null ? p.total !== c.total : null };
  });
  const scoreDelta = number(previous.paperScore) && previous.paperScore >= 0 && number(current.paperScore) && current.paperScore >= 0 ? difference(previous.paperScore,current.paperScore) : null;
  const reasons = [];
  if (invalid) reasons.push('模块明细存在校验问题，暂不展示模块差值');
  else if (!modules.length) reasons.push('两场尚未填写模块明细');
  else {
    if (modules.some(row => !row.previous || !row.current || row.accuracyDelta === null || row.minutesDelta === null)) reasons.push('部分模块数据未知，相关差值留空');
    if (modules.some(row => row.questionCountChanged)) reasons.push('部分模块题量不同，已标记，不能视为完全同口径');
  }
  if (scoreDelta === null) reasons.push('实际总分有缺失，未由正确率推算');
  return { previous, current, modules, scoreDelta, limited: reasons.length > 0, why: reasons.join('；'), notice };
}
