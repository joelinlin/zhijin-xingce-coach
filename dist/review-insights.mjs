import { todayKey } from './engine.mjs';
import { resolveQuestionContent } from './question-content.mjs';
import { STUDY_FILE_DEPENDENCIES } from './import-files.mjs';

const shift = (date, n) => { const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const within = (date, from, to) => typeof date === 'string' && date >= from && date <= to;
const mastered = q => q.stage >= 5 || q.status === '已掌握';
export function reviewInsights(raw, today, { from = '', to = today, module = '', status = '', point = '', cause = '' } = {}) {
  const all = raw.wrongQuestions || [], questions = all.filter(q => (!module || q.module === module) && (!status || q.status===status) && (!point || (q.point||'').includes(point)) && (!cause || [q.cause,q.calcCause].join(' ').includes(cause)) && (!from || within(q.createdAt, from, to)) && (!q.createdAt || q.createdAt <= to));
  const ids = new Set(questions.map(q => q.id));
  const logs = (raw.reviewRecords || []).filter(r => ids.has(r.wqid) && within(r.date, from, to));
  const groups = new Map();
  for (const q of questions) {
    const fields = [q.module || '模块待确认', q.point || '考点待确认', q.cause || '错因待诊断', q.calcCause || ''];
    const key = JSON.stringify(fields), group = groups.get(key) || { fields, ids: [], failures: 0 };
    group.ids.push(q.id); groups.set(key, group);
  }
  for (const g of groups.values()) g.failures = logs.filter(r => g.ids.includes(r.wqid) && (r.correct === false || r.correct === 0)).length;
  const week = (start, end) => {
    const attempts = (raw.reviewRecords || []).filter(r => within(r.date, start, end));
    const marked = attempts.filter(r => [true, false, 0, 1].includes(r.correct));
    return {
      reviews: Object.entries(raw.daily || {}).filter(([d]) => within(d, start, end)).reduce((n, [, v]) => n + (Number(v.review) || 0), 0),
      accuracy: marked.length ? marked.filter(r => r.correct === true || r.correct === 1).length / marked.length * 100 : null,
      added: all.filter(q => within(q.createdAt, start, end)).length,
      mastered: all.filter(q => mastered(q) && within(q.lastReviewAt, start, end)).length,
      attempts: attempts.length,
    };
  };
  return { questions, logs, groups: [...groups.values()].sort((a, b) => b.ids.length - a.ids.length),
    closure: questions.length ? questions.filter(mastered).length / questions.length * 100 : null,
    pending: questions.filter(q => q.status === '待复盘').length,
    reviewing: questions.filter(q => q.status === '复习中').length,
    mastered: questions.filter(mastered).length,
    current: week(shift(today, -6), today), previous: week(shift(today, -13), shift(today, -7)) };
}
export function questionExportRows(questions) {
  const headers = ['编号', '模块', '考点', '来源', '题号', '题干', '材料', 'A', 'B', 'C', 'D', '正确答案', '我的答案', '错因', '细分错因', '笔记', '原题关卡', '状态', '下次复习', '最新具体断点', '下次动作', '原解法', '对比解法'];
  return [headers, ...questions.map(q => [q.id, q.module, q.point, q.paper, q.qno, q.stem, q.material, ...Array.from({ length: 4 }, (_, i) => q.options?.[i] || ''), q.correctAnswer, q.myAnswer, q.cause, q.calcCause, (q.notes || []).join('\n'), q.stage, q.status, q.nextReview, ...['fault','nextAction','originalMethod','alternativeMethod'].map(k => q.workbenchReview?.fields?.[k])].map(x => x ?? ''))];
}
export function reviewExportRows(shown){
 const counts=new Map();for(const q of shown.questions){const m=q.module||'待分类',r=counts.get(m)||[m,0,0,0,0];r[1]++;r[q.status==='待复盘'?2:mastered(q)?4:3]++;counts.set(m,r);}
 return {'原题复盘':questionExportRows(shown.questions),'模块汇总':[['模块','收题数','待复盘','复习中或待核对','原题关卡通过'],...counts.values()],
 '考点错因':[['模块','考点','一级错因','二级错因','题数','期内复习答错次数'],...shown.groups.map(g=>[...g.fields,g.ids.length,g.failures])],
 '复习日志':[['日期','原题编号','本次答案','答对','作答方式','用时秒','具体断点','下次动作'],...shown.logs.map(r=>[r.date,r.wqid,r.answer,r.correct,r.answerMode,r.seconds,r.process?.fault,r.process?.nextAction].map(v=>v??''))]};
}
export function learningExportRows(raw){return {'个人词语':[['词语','释义','语境','易混','来源','核对日期','下次复习'],...(raw.wordNotes||[]).map(c=>[c.term,c.meaning,c.context,c.contrast,c.source,c.sourceDate,c.nextReview])], '知识问答':[['问题','答案','语境','易混','来源','核对日期','下次复习'],...(raw.knowledgeCards||[]).map(c=>[c.prompt,c.answer,c.context,c.contrast,c.source,c.sourceDate,c.nextReview])], '旧词汇摘录':[['日期','类别','原文'],...(raw.idioms||[]).map(c=>[c.date,c.kind,c.text])]};}
export function createReviewInsights(ctx) {
  const { esc, openModal, notify } = ctx;
  let filter = { from: '', to: todayKey(), module: '',status:'',point:'',cause:'' }, shown = null;
  const btn = (text, action, attrs = '') => `<button class="btn secondary" data-insight="${action}" ${attrs}>${text}</button>`;
  const fmt = n => n == null ? '—' : Math.round(n * 10) / 10;
  const get = () => reviewInsights(ctx.getArchive(), todayKey(), filter);
  function weekPanel() {
    const s = reviewInsights(ctx.getArchive(), todayKey());
    return `<section class="card"><div class="card-header"><h2>原题复盘 · 近7天与前7天</h2>${btn('查看统计与导出', 'open')}</div><div class="card-body"><div class="table-wrap"><table><thead><tr><th>指标</th><th>近7天</th><th>前7天</th></tr></thead><tbody>${[['reviews','复盘次数（原每日计数）'],['accuracy','原题作答正确率 %'],['added','新增收题'],['mastered','期内复习且当前关卡通过']].map(([key,label]) => `<tr><td>${label}</td><td>${fmt(s.current[key])}</td><td>${fmt(s.previous[key])}</td></tr>`).join('')}</tbody></table></div><p class="hint">保留旧版四指标口径；原题正确率包含记忆与猜答，不能视为新题能力。最后一项为当前状态快照，不能还原首次掌握日期。新题和整卷验收见下方独立报告。</p></div></section>`;
  }
  function open() {
    shown = get(); const all = ctx.getArchive().wrongQuestions || [];
    openModal('统计与导出 · 明确范围再查看', `<div class="library-intro"><small>复盘证据</small><h3>把问题归类，把进步分开看。</h3><p>原题复习、未见题成绩、词语记忆各有口径，不混算为提分。</p></div><nav class="insight-tabs"><button type="button" data-insight="section" data-section="insight-overview">原题概览</button><button type="button" data-insight="section" data-section="insight-causes">考点与错因</button><button type="button" data-insight="section" data-section="insight-exports">分类导出</button><button type="button" data-insight="report">新题与整卷周报</button></nav><form id="insight-filter"><div class="form-grid"><label class="field"><span>收题起始日期</span><input name="from" type="date" value="${esc(filter.from)}"></label><label class="field"><span>收题截止日期</span><input name="to" type="date" value="${esc(filter.to)}"></label><label class="field"><span>模块</span><select name="module"><option value="">全部</option>${[...new Set(all.map(q => q.module).filter(Boolean))].map(m => `<option ${m === filter.module ? 'selected' : ''}>${esc(m)}</option>`).join('')}</select></label><label class="field"><span>原题状态</span><select name="status"><option value="">全部状态</option>${['待复盘','复习中','已掌握'].map(v=>`<option ${filter.status===v?'selected':''}>${v}</option>`).join('')}</select></label><label class="field"><span>考点包含</span><input name="point" value="${esc(filter.point)}" placeholder="如：基期"></label><label class="field"><span>一级／二级错因包含</span><input name="cause" value="${esc(filter.cause)}" placeholder="如：单位"></label></div><button class="btn primary" type="submit">筛选统计</button><p class="form-error" role="alert"></p></form>
      <div id="insight-overview" class="metric-grid"><div class="metric"><span>所选收题</span><strong class="metric-value">${shown.questions.length}</strong></div><div class="metric"><span>原题闭环率</span><strong class="metric-value">${fmt(shown.closure)}${shown.closure == null ? '' : '%'}</strong></div><div class="metric"><span>原题日志</span><strong class="metric-value">${shown.logs.length}</strong></div></div>
      <p class="notice">待复盘 ${shown.pending} → 复习中 ${shown.reviewing} → 原题关卡通过 ${shown.mastered}。这是所选题目的当前状态分布，不代表各阶段转化率，也不代表新题掌握率。</p>
      <section id="insight-exports" class="export-center"><h3>分类导出</h3><p class="hint">当前题目范围 ${shown.questions.length} 道 · ${filter.module||'全部模块'} · ${filter.status||'全部状态'}。复习日志仅含这些题在所选日期内的记录。</p><div class="export-grid"><article><b>学习分析表</b><p>题目明细、模块汇总、考点错因、复习日志分表。</p>${btn('导出 Excel','xlsx')}${btn('题目 CSV','csv')}</article><article><b>打印复盘</b><p>当前筛选题目、材料图片与复盘笔记。</p>${btn('打印题目与复盘','print')}</article><article><b>个人积累</b><p>全量词语、知识卡、旧词汇摘录，独立于题目筛选。</p>${btn('积累本 Excel','cards')}</article><article><b>迁移与恢复</b><p>复盘 JSON 含全部原图和原题日志；完整备份另含成绩与计划。</p>${btn('复盘 JSON','json')}<button class="btn secondary" data-action="backup">完整应用备份</button></article></div></section>
      <h3 id="insight-causes">考点 × 错因</h3><div class="table-wrap"><table><thead><tr><th>模块／考点</th><th>一级／二级错因</th><th>题目数</th><th>选定期内复习答错</th><th>回到题目</th></tr></thead><tbody>${shown.groups.map((g,i) => `<tr><td>${esc(g.fields[0])}<br>${esc(g.fields[1])}</td><td>${esc(g.fields[2])}<br>${esc(g.fields[3])}</td><td>${g.ids.length}</td><td>${g.failures}</td><td>${btn('查看', 'group', `data-index="${i}"`)}</td></tr>`).join('')}</tbody></table></div>`);
  }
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
    printWindow.document.write(`<!doctype html><meta charset="utf-8"><title>知进原题复盘</title><style>body{font:15px/1.8 serif;margin:24px;color:#172b33}article{break-inside:avoid;border-bottom:1px solid #ddd;margin-bottom:24px;padding-bottom:16px}img{max-width:100%;max-height:600px}pre{white-space:pre-wrap}button{padding:12px}@media print{button{display:none}}</style><button onclick="window.print()">打印／保存 PDF</button><h1>知进原题复盘</h1>${questions.map(q => {const content=resolveQuestionContent(ctx.getArchive(),q),images=(ids,label)=>ids.map(id=>ctx.imageMarkup(id,label)).join('');return `<article><h2>${esc(q.paper)} · ${esc(q.qno)} · ${esc(q.point)}</h2><h3>材料</h3><pre>${esc(content.material.text)}</pre>${images(content.material.imageIds,'材料')}<h3>题干</h3><pre>${esc(content.stem.text)}</pre>${images(content.stem.imageIds,'题干图')}${images(content.wholeImageIds,'整题图')}<h3>${q.responseType==='number'?'数值作答':'选项'}</h3>${q.responseType==='number'?'':content.options.map(o=>`<p>${o.letter}. ${esc(o.text)}</p>${images(o.imageIds,`选项${o.letter}`)}`).join('')}<p>答案 ${esc(q.correctAnswer)} · ${esc(q.cause)} / ${esc(q.calcCause)}</p><pre>${esc((q.notes || []).join('\n'))}</pre>${Object.values(q.noteImageIds || {}).map(id => ctx.imageMarkup(id, '笔记')).join('')}${q.workbenchReview?.fields?`<h3>本轮复盘</h3><pre>${['fault','nextAction','originalMethod','alternativeMethod'].map(k=>esc(q.workbenchReview.fields[k]||'')).filter(Boolean).join('\n')}</pre>`:''}</article>`;}).join('')}`);
    printWindow.document.close();
  }
  document.addEventListener('submit', event => {
    if (event.target.id !== 'insight-filter') return; event.preventDefault();
    const next = Object.fromEntries(new FormData(event.target)); if (next.from && next.to && next.from > next.to) { event.target.querySelector('.form-error').textContent = '起始日期不能晚于截止日期'; return; }
    filter = { ...next, to: next.to || todayKey() }; open();
  });
  document.addEventListener('click', event => {
    const b = event.target.closest('[data-insight]'); if (!b) return;
    const action = b.dataset.insight;
    if(action==='section')document.getElementById(b.dataset.section)?.scrollIntoView({block:'start',behavior:'smooth'});
    if(action==='report'){document.querySelector('#modal').close();location.hash='report';}
    if (action === 'open') open();
    if(action==='cards')exportXlsx(true).catch(e=>notify(e.message));
    if(action==='csv')download(new Blob(['\ufeff'+questionExportRows(shown.questions).map(row=>row.map(v=>'"'+String(v).replace(/^[=+@-]/,c=>"'"+c).replace(/"/g,'""')+'"').join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}),`知进题目_${todayKey()}.csv`);
    if (action === 'xlsx') exportXlsx().catch(e => notify(e.message));
    if (action === 'print') print();
    if (action === 'json') download(new Blob([JSON.stringify(ctx.getArchive())], { type: 'application/json' }), `知进完整复盘_${todayKey()}.json`);
    if (action === 'group') {
      const g = shown.groups[Number(b.dataset.index)];
      openModal('此类问题的原题', `<p>${g.fields.map(esc).join(' · ')}</p>${shown.questions.filter(q => g.ids.includes(q.id)).map(q => `<article class="review-card"><p>${esc(q.paper)} · 第${esc(q.qno)}题</p><p>${esc(q.stem || '图片题')}</p>${btn('独立重做', 'redo', `data-id="${esc(q.id)}"`)}</article>`).join('')}`);
    }
    if (action === 'redo') ctx.openOriginal([b.dataset.id]);
  });
  return { open, weekPanel };
}
