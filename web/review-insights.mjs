import { responseType } from './question-response.mjs';
import { EXAM_SCOPES } from './exam-profiles.mjs';
import { examScope } from './topic-system.mjs';
import { collectionPage, normalizePageSize, pageSizeSelect } from './collection-filters.mjs';
import { normalizeInsightQuestion, insightModule, INSIGHT_MODULES, buildModuleStats, CORRECTION_LABELS, uniqueInsightLogs, attemptIndependence } from './module-insights.mjs';
import { todayKey } from './engine.mjs';
import { resolveQuestionContent } from './question-content.mjs';
import { STUDY_FILE_DEPENDENCIES } from './import-files.mjs';

const shift = (date, n) => { const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const within = (date, from, to) => typeof date === 'string' && date >= from && date <= to;
const mastered = q => q.stage >= 5 || q.status === '已掌握';
export function reviewInsights(raw, today, { from = '', to = today, exam = '', module = '', status = '', point = '', cause = '' } = {}, learning = {}) {
  const all = (raw.wrongQuestions || []).filter(q=>!exam||examScope(q)===exam).map(normalizeInsightQuestion), questions = all.filter(q => (!module || q.module === insightModule(module)) && (!status || q.status===status) && (!point || (q.point||'').includes(point)) && (!cause || [q.cause,q.calcCause].join(' ').includes(cause)) && (!from || within(q.createdAt, from, to)) && (!q.createdAt || q.createdAt <= to));
  const ids = new Set(questions.map(q => q.id));
  const deduplicated = uniqueInsightLogs([...(raw.reviewRecords || []).map(r=>({...r,logType:'间隔复习'})),...(raw.rescreenRecords || []).map(r=>({...r,logType:'错题重刷'}))].filter(r => ids.has(r.wqid) && within(r.date, from, to))),logs=deduplicated.logs;
  const groups = new Map();
  for (const q of questions) {
    const fields = [q.module || '模块待确认', q.point || '考点待确认', q.cause || '错因待诊断', q.calcCause || ''];
    const key = JSON.stringify(fields), group = groups.get(key) || { fields, ids: [], failures: 0 };
    group.ids.push(q.id); groups.set(key, group);
  }
  for (const g of groups.values()) g.failures = logs.filter(r => g.ids.includes(r.wqid) && (r.correct === false || r.correct === 0)).length;
  const week = (start, end) => {
    const attempts = (raw.reviewRecords || []).filter(r => (!exam||all.some(q=>q.id===r.wqid)) && within(r.date, start, end));
    const marked = attempts.filter(r => [true, false, 0, 1].includes(r.correct));
    return {
      reviews: exam ? attempts.length : Object.entries(raw.daily || {}).filter(([d]) => within(d, start, end)).reduce((n, [, v]) => n + (Number(v.review) || 0), 0),
      accuracy: marked.length ? marked.filter(r => r.correct === true || r.correct === 1).length / marked.length * 100 : null,
      added: all.filter(q => within(q.createdAt, start, end)).length,
      mastered: all.filter(q => mastered(q) && within(q.lastReviewAt, start, end)).length,
      attempts: attempts.length,
    };
  };
  return { exam, ...buildModuleStats(questions, logs, {...learning,records:(learning.records||[]).filter(r=>(!exam||examScope(r)===exam)&&(!module||insightModule(r.module)===insightModule(module))&&(!point||String(r.topic||'').includes(point)))}, to, from), questions, logs,duplicateLogs:deduplicated.duplicateCount, groups: [...groups.values()].sort((a, b) => b.ids.length - a.ids.length),
    closure: questions.length ? questions.filter(mastered).length / questions.length * 100 : null,
    pending: questions.filter(q => q.status === '待复盘').length,
    reviewing: questions.filter(q => q.status === '复习中').length,
    mastered: questions.filter(mastered).length,
    current: week(shift(today, -6), today), previous: week(shift(today, -13), shift(today, -7)) };
}
export function questionExportRows(questions) {
  const headers = ['编号', '模块', '考点', '来源', '题号', '题干', '材料', 'A', 'B', 'C', 'D', '正确答案', '我的答案', '错因', '细分错因', '笔记', '原题关卡', '状态', '下次复习', '最新具体断点', '下次动作', '原解法', '对比解法', '作答类型', '考试档案', '原卷模块'];
  return [headers, ...questions.map(q => [q.id, q.module, q.point, q.paper, q.qno, q.stem, q.material, ...Array.from({ length: 4 }, (_, i) => q.options?.[i] || ''), q.correctAnswer, q.myAnswer, q.cause, q.calcCause, (q.notes || []).join('\n'), q.stage, q.status, q.nextReview, ...['fault','nextAction','originalMethod','alternativeMethod'].map(k => q.workbenchReview?.fields?.[k]),responseType(q),examScope(q),q.originalModule].map(x => x ?? ''))];
}
const evidenceHeaders=['独立作答次数','非独立作答次数','作答方式未知次数','题面或答案待核对次数','独立已判分次数','独立涉及原题数','独立原题正确率%','已计时次数','计时缺失次数','已记录总秒数','全部计时中位秒数','独立计时次数','独立中位秒数','独立超90秒次数（仅资料）','样本提示'];
const evidenceRows=e=>[e.independent,e.nonIndependent,e.unknown,e.unverified,e.scoredIndependent,e.distinctIndependent,e.accuracy??'',e.timed,e.timingMissing,e.seconds,e.medianSeconds??'',e.independentTimed,e.independentMedianSeconds??'',e.slowIndependent??'',e.smallSample?'少量独立原题线索':'仍为原题证据，不能代表新题能力'];
export function reviewExportRows(shown){
 const sheets={'原题复盘':questionExportRows(shown.questions),
 '模块汇总':[['模块','收题数','考点数','待复盘','复习中或待核对','原题关卡通过','归因待核对',...evidenceHeaders],...shown.modules.map(m=>[m.module,m.count,m.points.length,m.pending,m.reviewing,m.mastered,m.unconfirmed,...evidenceRows(m.evidence)])],
 '考点汇总':[['模块','考点','题数','错因组合数','归因待核对',...evidenceHeaders],...shown.modules.flatMap(m=>m.points.map(p=>[m.module,p.point,p.ids.length,p.causes.length,p.causes.reduce((n,c)=>n+c.unconfirmed,0),...evidenceRows(p.evidence)]))],
 '考点错因':[['模块','考点','一级错因','二级错因','题数','关联题期内答错次数','明确相同错因失败','独立相同错因失败','独立同题同错因重复题数',...evidenceHeaders,'建议训练','本组新题验证通过题数'],...shown.modules.flatMap(m=>m.points.flatMap(p=>p.causes.map(c=>[m.module,p.point,c.cause,c.detail,c.ids.length,c.failures,c.exactFailures,c.independentFailures,c.repeatIds.length,...evidenceRows(c.evidence),c.suggestion,c.validation.passed])))],
 '做题习惯':[['模块','习惯核对线索','关联题数','归因待核对','明确同类错因的失败次数','同题同类错因重复失败题数','建议纠正动作',...evidenceHeaders],...shown.habits.map(h=>[h.module,h.label,h.ids.length,h.unconfirmed,h.failures,h.repeatIds.length,h.suggestion,...evidenceRows(h.evidence)])],
 '纠正进展':[['编号','模块','考点','具体错因','细分错因','核对线索','已记录动作','进展','验证说明','事先验证题量','事先正确率%','事先分钟','关联验证组数','合格组数'],...shown.corrections.map(c=>[c.id,c.module,c.point,c.cause,c.detail,c.habit,c.action,c.label,c.why,c.validation?.count??'',c.validation?.accuracy??'',c.validation?.minutes??'',c.validationRecords.length,c.passedGroups])],
 '复习日志':[['日期','记录类型','原题编号','本次答案','答对','作答方式','用时秒','具体断点','下次动作','证据类别','作答编号'],...shown.logs.map(r=>[r.date,r.logType,r.wqid,r.answer,r.correct,r.answerMode,r.seconds,r.process?.fault,r.process?.nextAction,({independent:'独立原题',nonIndependent:'记忆/提示/猜答等非独立',unverified:'题面或答案待核对',unknown:'方式未知'})[attemptIndependence(r)],r.attemptId].map(v=>v??''))],
 '训练证据':[['模块','考点','考试','记录组数','有效完整且自报未见组数','其他或待核对组数','未见题题量','答对数','正确率%','有可靠用时的组数','这些组总分钟','样本提示'],...shown.modules.flatMap(m=>m.points.filter(p=>p.training.groups).flatMap(p=>p.trainingByExam.map(t=>[m.module,p.point,t.exam,t.groups,t.unseenGroups,t.otherGroups,t.total,t.correct,t.accuracy??'',t.timedGroups,t.minutes,t.smallSample?'少量题组，先做同口径复测':'不同卷型/难度不能直接比较，正式验证按动作条件'])))],
 '新题验证明细':[['原题编号','动作编号','验证记录编号','日期','考试','模块','考点','题量','答对','分钟','熟悉度','有效性','完整作答','执行动作','原问题复发','动作当前进展'],...shown.corrections.flatMap(c=>c.validationRecords.map(r=>[c.id,c.actionId,r.id,r.date,r.exam,r.module,r.topic,r.total,r.correct,r.minutes,r.familiarity,r.validity,r.complete,r.appliedAction,r.repeatedIssue,c.label]))],
 '统计口径':[['项目','说明'],['考试范围',shown.exam||'全部考试（合并收题，不代表同卷能力）'],['错空题库分母','收录的错题和空答不是完整试卷样本，不能据此计算全卷正确率；原题独立重做与完整新题训练分别统计。'],['重复作答编号排除',shown.duplicateLogs||0],['原题证据','独立正确率仅计明确独立且题面/答案未标为待核对的已判分作答；不等于新题正确率'],['少量原题线索','独立已判分不足5次或涉及原题不足3道时提醒，不是统计显著性结论'],['耗时','未知、0秒和无效用时不参与中位数；资料90秒仅提醒，不作为所有模块统一及格线'],['相同错因复发','同一原题、相同当前考点和一级/二级原因，至少2次明确独立失败；历史未写考点时只按已关联原题归组'],['日期及分类','题目按收题日期，日志与训练按作答日期；训练按模块/考点筛选，独立于原题状态与错因筛选'],['新题验证','使用事先约定的题量、正确率、时间及动作执行/复发记录；原题重做不代替迁移验证']]};
 shown.modules.filter(m=>m.count||m.training.groups).forEach((m,i)=>{sheets[`${i+1}_${m.module.replace(/[\\/?*:[\]]/g,'_').slice(0,24)}`]=[['考点','一级错因','二级错因','题数','归因待核对','关联题期内答错次数','明确相同错因失败','独立同错因失败','独立复发题数',...evidenceHeaders,'训练建议'],...m.points.flatMap(p=>p.causes.map(c=>[p.point,c.cause,c.detail,c.ids.length,c.unconfirmed,c.failures,c.exactFailures,c.independentFailures,c.repeatIds.length,...evidenceRows(c.evidence),c.suggestion]))];});
 return sheets;
}

export function learningExportRows(raw){return {'个人词语':[['词语','释义','语境','易混','来源','核对日期','下次复习'],...(raw.wordNotes||[]).map(c=>[c.term,c.meaning,c.context,c.contrast,c.source,c.sourceDate,c.nextReview])], '知识问答':[['问题','答案','语境','易混','来源','核对日期','下次复习'],...(raw.knowledgeCards||[]).map(c=>[c.prompt,c.answer,c.context,c.contrast,c.source,c.sourceDate,c.nextReview])], '旧词汇摘录':[['日期','类别','原文'],...(raw.idioms||[]).map(c=>[c.date,c.kind,c.text])]};}
export function createReviewInsights(ctx) {
  const { esc, openModal, notify } = ctx;
  const correctionFilter={query:'',status:'all',page:1,size:10};
  let filter = { from: '', to: todayKey(), module: '',exam:'',status:'',point:'',cause:'' }, shown = null;
  // 所有统计操作都使用真实 button，补 aria-label 保证读屏与键盘可达。
  const btn = (text, action, attrs = '') => `<button type="button" class="btn secondary" data-insight="${action}" aria-label="${esc(String(text).replace(/<[^>]*>/g, ''))}" ${attrs}>${text}</button>`;
  const fmt = n => n == null ? '—' : Math.round(n * 10) / 10;
  const get = () => reviewInsights(ctx.getArchive(), todayKey(), filter, ctx.getState?.() || {});
  function weekPanel() {
    const s = reviewInsights(ctx.getArchive(), todayKey());
    return `<section class="card"><div class="card-header"><h2>原题复盘 · 近7天与前7天</h2>${btn('查看统计与导出', 'open')}</div><div class="card-body"><div class="table-wrap"><table><thead><tr><th>指标</th><th>近7天</th><th>前7天</th></tr></thead><tbody>${[['reviews','复盘次数（原每日计数）'],['accuracy','原题作答正确率 %'],['added','新增收题'],['mastered','期内复习且当前关卡通过']].map(([key,label]) => `<tr><td>${label}</td><td>${fmt(s.current[key])}</td><td>${fmt(s.previous[key])}</td></tr>`).join('')}</tbody></table></div><p class="hint">保留旧版四指标口径；原题正确率包含记忆与猜答，不能视为新题能力。最后一项为当前状态快照，不能还原首次掌握日期。新题和整卷验收见下方独立报告。</p></div></section>`;
  }
  function open() {
    shown = get(); const all = ctx.getArchive().wrongQuestions || [];
    openModal('统计与导出', `<div class="library-intro"><small>复盘证据</small><h3>把问题归类，把进步分开看。</h3><p>原题复习、未见题成绩、词语记忆各有口径，不混算为提分。</p></div><nav class="insight-tabs" role="tablist" aria-label="统计分区"><button type="button" role="tab" data-insight="section" data-section="insight-overview" aria-label="跳到原题概览">原题概览</button><button type="button" role="tab" data-insight="section" data-section="insight-causes" aria-label="跳到分模块统计">分模块统计</button><button type="button" role="tab" data-insight="section" data-section="insight-habits" aria-label="跳到习惯与纠正">习惯与纠正</button><button type="button" role="tab" data-insight="section" data-section="insight-exports" aria-label="跳到分类导出">分类导出</button><button type="button" role="tab" data-insight="report" aria-label="跳到新题与整卷周报">新题与整卷周报</button></nav><form id="insight-filter"><div class="form-grid"><label class="field"><span>考试档案</span><select name="exam"><option value="">全部考试</option>${EXAM_SCOPES.map(v=>`<option ${filter.exam===v?"selected":""}>${v}</option>`).join("")}</select></label><label class="field"><span>收题起始日期</span><input name="from" type="date" value="${esc(filter.from)}"></label><label class="field"><span>收题截止日期</span><input name="to" type="date" value="${esc(filter.to)}"></label><label class="field"><span>模块</span><select name="module"><option value="">全部</option>${[...new Set(INSIGHT_MODULES.concat(all.map(q => insightModule(q.module))))].map(m => `<option ${m === filter.module ? 'selected' : ''}>${esc(m)}</option>`).join('')}</select></label><label class="field"><span>原题状态</span><select name="status"><option value="">全部状态</option>${['待复盘','复习中','已掌握'].map(v=>`<option ${filter.status===v?'selected':''}>${v}</option>`).join('')}</select></label><label class="field"><span>考点包含</span><input name="point" value="${esc(filter.point)}" placeholder="如：基期"></label><label class="field"><span>一级／二级错因包含</span><input name="cause" value="${esc(filter.cause)}" placeholder="如：单位"></label></div><button class="btn primary" type="submit">筛选统计</button><p class="form-error" role="alert"></p></form>
      <div id="insight-overview" class="metric-grid"><div class="metric"><span>所选收题</span><strong class="metric-value">${shown.questions.length}</strong></div><div class="metric"><span>原题闭环率</span><strong class="metric-value">${fmt(shown.closure)}${shown.closure == null ? '' : '%'}</strong></div><div class="metric"><span>原题日志</span><strong class="metric-value">${shown.logs.length}</strong></div></div>
      <p class="notice">待复盘 ${shown.pending} → 复习中 ${shown.reviewing} → 原题关卡通过 ${shown.mastered}。这是所选题目的当前状态分布，不代表各阶段转化率，也不代表新题掌握率。</p>
      ${modulePanel()}${habitPanel()}
      <section id="insight-exports" class="export-center"><h3>分类导出</h3><p class="hint">当前题目范围 ${shown.questions.length} 道 · ${filter.exam||'全部考试'} · ${filter.module||'全部模块'} · ${filter.status||'全部状态'}。日志含这些题在所选日期内的间隔复习与错题重刷，导出标明记录类型。</p><div class="export-grid"><article><b>学习分析表</b><p>按模块分表，含全部已收录考点、错因、习惯线索与纠正进展。</p>${btn('导出 Excel','xlsx')}${btn('题目 CSV','csv')}</article><article><b>打印复盘</b><p>当前筛选题目、材料图片与复盘笔记。</p>${btn('打印题目与复盘','print')}</article><article><b>个人积累</b><p>全量词语、知识卡、旧词汇摘录，独立于题目筛选。</p>${btn('积累本 Excel','cards')}</article><article><b>迁移与恢复</b><p>复盘 JSON 含全部原图和原题日志；完整备份另含成绩与计划。</p>${btn('复盘 JSON','json')}<button class="btn secondary" data-action="backup">完整应用备份</button></article></div></section>
`);
    renderCorrections();
  }
  const evidenceText=e=>`独立 ${e.independent} 次 / ${e.distinctIndependent} 道原题 · 非独立 ${e.nonIndependent} · 方式未知 ${e.unknown} · 题面或答案待核对 ${e.unverified}。独立已判分 ${e.scoredIndependent} 次，正确率 ${fmt(e.accuracy)}%；独立计时 ${e.independentTimed} 次，中位 ${fmt(e.independentMedianSeconds)} 秒；未计时 ${e.timingMissing} 次。${e.smallSample?'少量独立原题线索，先核对再复测。':'仍为原题证据，不代表新题能力。'}${e.slowIndependent!=null?` 独立超过90秒提醒线 ${e.slowIndependent} 次（仅资料分析）。`:''}`;
  const trainingText=t=>`训练 ${t.groups} 组：有效完整且自报未见 ${t.unseenGroups} 组 / ${t.total} 题，正确率 ${fmt(t.accuracy)}%；其他或待核对 ${t.otherGroups} 组。有可靠用时 ${t.timedGroups} 组，共 ${fmt(t.minutes)} 分钟。${t.mixedExam?'跨考试汇总，不合算正确率；导出按考试分行。':t.smallSample?'少量题组，不能判断稳定提升。':'需同卷型、相近难度对照。'}`;
  function modulePanel(){return `<section id="insight-causes" class="insight-section"><h3>按模块，看清失分线索</h3><p class="hint">展示当前范围内全部已收录考点，保留自定义分类。错空题库不是全卷样本，不能用收录题数推算整卷正确率。原题重做以独立且可判分作答为分母；新题训练单独统计。没有题目的模块不计算错误率；最新已提交归因优先，旧标签仍需核对。</p><div class="insight-module-grid">${shown.modules.map(m=>`<button type="button" class="insight-module" data-insight="module" data-module="${esc(m.module)}" aria-pressed="${filter.module===m.module}"><b>${esc(m.module)}</b><strong>${m.count}<small> 道</small></strong><span>${m.points.length} 个考点 · ${m.unconfirmed} 道归因待核对</span></button>`).join('')}</div>${filter.module?btn('查看全部模块','module'):''}${shown.modules.filter(m=>m.count||m.training.groups).map(m=>`<details class="insight-module-detail" ${m.module===(filter.module||shown.modules.find(v=>v.count||v.training.groups)?.module)?'open':''}><summary>${esc(m.module)} <span>${m.points.length} 个考点 · ${m.count} 道题</span></summary><p class="hint">${evidenceText(m.evidence)}</p><p class="hint">${trainingText(m.training)}</p>${m.points.map((p,pi)=>`<details class="insight-point" ${pi===0?'open':''}><summary>${esc(p.point)} <span>${p.ids.length} 道 · ${p.causes.length} 类错因组合</span></summary>${btn('查看考点路径与纠正动作','topic',`data-module="${esc(m.module)}" data-point="${esc(p.point)}"`)}<p class="hint">${evidenceText(p.evidence)}</p>${p.training.groups?`<p class="notice">${trainingText(p.training)}</p>`:''}<div class="table-wrap"><table><thead><tr><th>一级 / 二级错因</th><th>题数</th><th>归因待核对</th><th>关联题期内答错</th><th>同错因与独立复发</th><th></th></tr></thead><tbody>${p.causes.map(c=>{const index=shown.groups.findIndex(g=>g.fields[0]===m.module&&g.fields[1]===p.point&&g.fields[2]===c.cause&&g.fields[3]===c.detail);return `<tr><td>${esc(c.cause)}${c.detail?`<br><small>${esc(c.detail)}</small>`:''}</td><td>${c.ids.length}</td><td>${c.unconfirmed}</td><td>${c.failures}</td><td>明确同错因 ${c.exactFailures} 次<br>其中独立 ${c.independentFailures} 次<br>独立复发 ${c.repeatIds.length} 道</td><td>${btn('查看原题','group',`data-index="${index}"`)}</td></tr>`;}).join('')}</tbody></table></div>${p.causes.map(c=>`<details class="insight-cause-evidence"><summary>${esc(c.cause)}${c.detail?' · '+esc(c.detail):''}：证据与训练建议</summary><p>${evidenceText(c.evidence)}</p><p>${esc(c.suggestion)}</p><p>本组新题验证通过 ${c.validation.passed} 道 · 待验证 ${c.validation.awaiting} 道 · 验证未通过 ${c.validation.failed} 道</p></details>`).join('')}</details>`).join('')}</details>`).join('')||'<p class="notice">当前范围还没有题目。导入或调整筛选后，自动按模块和考点归类。</p>'}<p class="hint">“关联题期内答错”包含其他历史原因；“明确同错因”要求日志写明相同一级与二级原因，独立复发要求同题至少两次独立失败。训练按日期、模块与考点筛选，独立于原题状态和错因。重复作答编号已排除 ${shown.duplicateLogs} 条。</p></section>`;}
  function habitPanel(){return `<section id="insight-habits" class="insight-section"><h3>做题习惯 · 从线索到纠正</h3><p class="hint">以下按模块和具体错因归类，只提供核对线索。同类失败保留历史记录，但非独立和方式未知只能作线索；独立同错因复发见分模块明细。不会用旧标签自动确认错因。</p><div class="insight-habit-grid">${shown.habits.map((h,i)=>`<article class="insight-habit"><small>${esc(h.module)}</small><h4>${esc(h.label)}</h4><p>${h.ids.length} 道关联题 · ${h.unconfirmed} 道归因待核对</p><p class="${h.repeatIds.length?'habit-repeat':'hint'}">${h.failures} 次明确同类失败 · ${h.repeatIds.length} 道题重复出现</p><p class="hint">${evidenceText(h.evidence)}</p><p><b>建议训练</b><br>${esc(h.suggestion)}</p>${btn('核对这些题','habit',`data-index="${i}"`)}</article>`).join('')}</div><h3>纠正进展</h3><div class="correction-counts">${Object.entries(CORRECTION_LABELS).map(([key,label])=>`<div><strong>${shown.corrections.filter(c=>c.status===key).length}</strong><span>${label}</span></div>`).join('')}</div><p class="hint">写下动作、原题答对不等于纠正成功。“通过”仅指符合事先条件的本组新题验证，不推断长期稳定掌握。</p><details class="insight-module-detail"><summary>逐题查看动作与验证 <span>${shown.corrections.length} 道</span></summary><div class="filters"><input data-correction-query value="${esc(correctionFilter.query)}" aria-label="搜索纠正进展" placeholder="搜索考点、错因、动作"><select data-correction-status aria-label="纠正进展状态"><option value="all">全部进展</option>${Object.entries(CORRECTION_LABELS).map(([key,label])=>`<option value="${key}" ${key===correctionFilter.status?'selected':''}>${label}</option>`).join('')}</select>${btn('重置明细筛选','correction-reset')}</div><p class="hint">以下筛选只影响逐题明细；汇总及分类导出仍使用上方统计范围。</p><div data-correction-results></div></details></section>`;}
  function renderCorrections(){
    const panel=document.querySelector('[data-correction-results]');if(!panel||!shown)return;
    const query=correctionFilter.query.trim().toLowerCase(),result=collectionPage(shown.corrections.filter(c=>(correctionFilter.status==='all'||c.status===correctionFilter.status)&&[c.module,c.point,c.cause,c.detail,c.action,c.why].join(' ').toLowerCase().includes(query)),correctionFilter.page,correctionFilter.size);correctionFilter.page=result.page;
    panel.innerHTML=result.items.map(c=>`<article class="correction-row"><small>${esc(c.module)} · ${esc(c.point)}</small><h4>${esc(c.label)}</h4><p>${esc(c.action||'尚未记录纠正动作')}</p><p class="hint">${esc(c.why)}</p>${c.validation?`<p>事先条件：${c.validation.count}题 · ${c.validation.accuracy}% · ${c.validation.minutes}分钟；关联 ${c.validationRecords.length} 组，合格 ${c.passedGroups} 组。</p><details><summary>查看关联验证记录</summary>${c.validationRecords.map(r=>`<p>${esc(r.date)} · ${esc(r.source||r.id)} · ${r.correct}/${r.total}题 · ${r.minutes==null?'用时未知':esc(r.minutes)+'分钟'} · ${esc(({unseen:'自报未见',repeat:'重复题',mixed:'混合题',unknown:'熟悉度未知'})[r.familiarity]||'熟悉度待核对')} · ${r.appliedAction===true?'已执行动作':'动作执行待核对'} · ${r.repeatedIssue===true?'原问题复发':r.repeatedIssue===false?'未记录复发':'复发情况待核对'}</p>`).join('')||'<p>暂无对应验证记录。</p>'}</details>`:''}${c.actionId?btn('查看动作与新题验证','action',`data-id="${esc(c.actionId)}"`):btn('独立重做后归因','redo',`data-id="${esc(c.id)}"`)}</article>`).join('')||'<p class="notice">没有符合条件的纠正进展，请调整或重置明细筛选。</p>';
    panel.insertAdjacentHTML('beforeend',`<div class="pagination">${btn('上一页','correction-page',`data-page="${result.page-1}" ${result.page===1?'disabled':''}`)}<span>第 ${result.page} / ${result.pages} 页 · 共 ${result.total} 道</span>${btn('下一页','correction-page',`data-page="${result.page+1}" ${result.page===result.pages?'disabled':''}`)}${pageSizeSelect('data-correction-page-size',correctionFilter.size)}</div>`);
  }
  document.addEventListener('input',event=>{if(event.target.matches('[data-correction-query]')){correctionFilter.query=event.target.value;correctionFilter.page=1;renderCorrections();}});
  document.addEventListener('change',event=>{if(event.target.matches('[data-correction-status]')){correctionFilter.status=event.target.value;correctionFilter.page=1;renderCorrections();}if(event.target.matches('[data-correction-page-size]')){correctionFilter.size=normalizePageSize(event.target.value);correctionFilter.page=1;renderCorrections();}});
  function download(blob, name) { const url = URL.createObjectURL(blob), a = document.createElement('a'); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
  async function exportXlsx(cards=false) {
    if (!globalThis.XLSX) await new Promise((resolve, reject) => { const s = document.createElement('script'); s.src = STUDY_FILE_DEPENDENCIES.xlsx; s.onload = resolve; s.onerror = () => { s.remove(); reject(Error('Excel组件下载失败，可先导出完整JSON')); }; document.head.append(s); });
    const x = globalThis.XLSX, book = x.utils.book_new(),raw=ctx.getArchive();
    const sheets=cards?learningExportRows(raw):reviewExportRows(shown);
    for(const [name,rows]of Object.entries(sheets))x.utils.book_append_sheet(book,x.utils.aoa_to_sheet(rows),name);
    x.writeFile(book, `知进${cards?'个人积累':'复盘分类'}_${todayKey()}.xlsx`);
  }
  function print() {
    const printWindow = window.open('', '_blank'); if (!printWindow) { notify('请允许打开打印窗口后重试'); return; }
    const questions = shown.questions;
    printWindow.document.write(`<!doctype html><meta charset="utf-8"><title>知进原题复盘</title><style>body{font:15px/1.8 serif;margin:24px;color:#172b33}article{break-inside:avoid;border-bottom:1px solid #ddd;margin-bottom:24px;padding-bottom:16px}img{max-width:100%;max-height:600px}pre{white-space:pre-wrap}button{padding:12px}@media print{button{display:none}}</style><button type="button" onclick="window.print()" aria-label="打印或保存 PDF">打印／保存 PDF</button><h1>知进原题复盘</h1>${questions.map(q => {const content=resolveQuestionContent(ctx.getArchive(),q),images=(ids,label)=>ids.map(id=>ctx.imageMarkup(id,label)).join('');return `<article><h2>${esc(q.paper)} · ${esc(q.qno)} · ${esc(q.point)}</h2><h3>材料</h3><pre>${esc(content.material.text)}</pre>${images(content.material.imageIds,'材料')}<h3>题干</h3><pre>${esc(content.stem.text)}</pre>${images(content.stem.imageIds,'题干图')}${images(content.wholeImageIds,'整题图')}<h3>${q.responseType==='number'?'数值作答':'选项'}</h3>${q.responseType==='number'?'':content.options.map(o=>`<p>${o.letter}. ${esc(o.text)}</p>${images(o.imageIds,`选项${o.letter}`)}`).join('')}<p>答案 ${esc(q.correctAnswer)} · ${esc(q.cause)} / ${esc(q.calcCause)}</p><pre>${esc((q.notes || []).join('\n'))}</pre>${Object.values(q.noteImageIds || {}).map(id => ctx.imageMarkup(id, '笔记')).join('')}${q.workbenchReview?.fields?`<h3>本轮复盘</h3><pre>${['fault','nextAction','originalMethod','alternativeMethod'].map(k=>esc(q.workbenchReview.fields[k]||'')).filter(Boolean).join('\n')}</pre>`:''}</article>`;}).join('')}`);
    printWindow.document.close();
  }
  document.addEventListener('submit', event => {
    if (event.target.id !== 'insight-filter') return; event.preventDefault();
    const next = Object.fromEntries(new FormData(event.target)); if (next.from && next.to && next.from > next.to) { event.target.querySelector('.form-error').textContent = '起始日期不能晚于截止日期'; return; }
    filter = { ...next, to: next.to || todayKey() }; open();
  });
  document.addEventListener('click', event => {
    const b = event.target.closest('[data-insight]'); if (!b||b.disabled) return;
    const action = b.dataset.insight;
    if(action==='correction-page'){correctionFilter.page=Number(b.dataset.page);renderCorrections();document.querySelector('[data-correction-results]')?.scrollIntoView({block:'start'});}
    if(action==='correction-reset'){Object.assign(correctionFilter,{query:'',status:'all',page:1});document.querySelector('[data-correction-query]').value='';document.querySelector('[data-correction-status]').value='all';renderCorrections();}
    if(action==='section')document.getElementById(b.dataset.section)?.scrollIntoView({block:'start',behavior:'smooth'});
    if(action==='report'){document.querySelector('#modal').close();location.hash='report';}
    if(action==='topic')ctx.openTopic?.({module:b.dataset.module,point:b.dataset.point});
    if (action === 'open') open();
    if (action === 'module'){filter.module=b.dataset.module||'';open();document.getElementById('insight-causes')?.scrollIntoView();}
    if (action === 'action') ctx.openAction?.(b.dataset.id);
    if(action==='cards')exportXlsx(true).catch(e=>notify(e.message));
    if(action==='csv')download(new Blob(['\ufeff'+questionExportRows(shown.questions).map(row=>row.map(v=>'"'+String(v).replace(/^[=+@-]/,c=>"'"+c).replace(/"/g,'""')+'"').join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}),`知进题目_${todayKey()}.csv`);
    if (action === 'xlsx') exportXlsx().catch(e => notify(e.message));
    if (action === 'print') print();
    if (action === 'json') download(new Blob([JSON.stringify(ctx.getArchive())], { type: 'application/json' }), `知进完整复盘_${todayKey()}.json`);
    if (action === 'group'||action==='habit') {
      const h=shown.habits[Number(b.dataset.index)],g=action==='group'?shown.groups[Number(b.dataset.index)]:{fields:[h.module,h.label],ids:h.ids};
      openModal('此类问题的原题', `${btn('返回统计','open')}<p>${g.fields.map(esc).join(' · ')}</p><div class="backup-actions"><button class="btn secondary" data-action="study:priority-review" data-ids="${esc(g.ids.join(','))}">重做本组前5题</button>${action==='group'?`<button class="btn secondary" data-action="study:shared-action" data-ids="${esc(g.ids.join(','))}" data-cause="${esc(g.fields[3]||g.fields[2])}">共用一个改进动作</button>`:''}</div>${shown.questions.filter(q => g.ids.includes(q.id)).map(q => `<article class="review-card"><p>${esc(q.paper)} · 第${esc(q.qno)}题</p><p>${esc(q.stem || '图片题')}</p>${btn('独立重做', 'redo', `data-id="${esc(q.id)}"`)}</article>`).join('')}`);
    }
    if (action === 'redo') ctx.openOriginal([b.dataset.id]);
  });
  return { open, weekPanel };
}
