import { validResponse, responseMatches, responseType } from './question-response.mjs';
export { validResponse, responseMatches };
import { topicPlan, topicIdentity, resolveTopic } from './topic-system.mjs';
import { comparisonPrompt, validateComparison } from './method-comparison.mjs';
import { methodKnowledgeHTML, bindMethodKnowledge } from './method-knowledge.mjs';
import { todayKey } from './engine.mjs';
import { recordOriginalReview, recordRescreenReview, isRescreenEligible } from './repetition.mjs';
import { createInkCanvas } from './ink-canvas.mjs';
import { createQuestionInk } from './question-ink.mjs';
import { resolveQuestionContent } from './question-content.mjs';
import { REVIEW_PROMPTS } from './pedagogy/lib-prompts.mjs';
import { REVIEW_GUIDES, reviewGuideFor } from './review-guides.mjs';
import { topicGroupsForModule } from './module-topics.mjs';
import { topicGuideFor } from './topic-review-steps.mjs';
import { ZL_POINTS, ZL_POINTS_MAP, ZL_METHOD_CARDS, ZL_TRAPS } from './pedagogy/lib-ziliao.mjs';
import { trapPresetFor } from './pedagogy/lib-trap-preset.mjs';
import { CAUSES_BY_MODULE, yyCausesForPoint } from './pedagogy/causes.mjs';

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const text = v => typeof v === 'string' ? v : Array.isArray(v) ? v.map(text).join('\n') : v ? Object.entries(v).map(([k,value]) => `${k}：${text(value)}`).join('\n') : '';
const plain = v => typeof v === 'string' ? v.trim() : Array.isArray(v) ? v.map(plain).filter(Boolean).join('\n') : v && typeof v === 'object' ? Object.entries(v).map(([k,value]) => `${k}：${plain(value)}`).join('\n') : '';
const normalizeAnswer = v => String(v ?? '').normalize('NFKC').trim().toUpperCase().replace(/[.、]$/, '');
export const teachingModule = m => m === '言语理解与表达' ? '言语理解' : m || '';
const unique = values => [...new Set(values.filter(Boolean))];
const button = (label, action, attrs = '', cls = 'secondary') => `<button type="button" class="btn ${cls}" data-redo="${action}" ${attrs}>${label}</button>`;
const input = (name, label, value = '', placeholder = '') => `<label class="rw-field"><span>${esc(label)}</span><input name="${name}" value="${esc(value)}" placeholder="${esc(placeholder)}"></label>`;
const area = (name, label, value = '', placeholder = '') => `<label class="rw-field"><span>${esc(label)}</span><textarea name="${name}" rows="2" placeholder="${esc(placeholder)}">${esc(value)}</textarea></label>`;
const select = (name, label, items, value = '') => `<label class="rw-field"><span>${esc(label)}</span><select name="${name}"><option value="">请选择</option>${items.map(x => {const [v,l]=Array.isArray(x)?x:[x,x];return `<option value="${esc(v)}" ${v===value?'selected':''}>${esc(l)}</option>`;}).join('')}</select></label>`;
const list = values => `<ul>${(values || []).map(v => `<li>${esc(v)}</li>`).join('')}</ul>`;
const methods = ['列式直算','估算 / 截位','百化分','差分比较','代入排除','关系 / 论证拆解','原文定位','其他方法'];
const modules = ['资料分析','判断推理','言语理解','数量关系','常识判断','政治理论','政治理论与常识','科学推理','综合分析'];
const modes = [['independent','重新独立推导'],['remembered','记得答案，未完整重推'],['guess','排除后仍有猜测'],['hinted','看过提示或旧笔记'],['unfinished','未能完成']];

export function attemptEvidence(question, draft) {
  const c = draft.committed;
  if (!c) throw Error('请先提交本次答案');
  const standard = normalizeAnswer(question.correctAnswer);
  const known = validResponse(question,standard);
  const independent = c.mode === 'independent' && c.contentComplete !== false;
  const explained = independent && Boolean(c.reason?.trim() || c.hasInk) && draft.fields?.canExplain === true;
  return {attemptId:draft.attemptId,date:todayKey(),answered:c.mode!=='unfinished'&&validResponse(question,c.answer),correct:known && responseMatches(question,c.answer),seconds:c.seconds,
    independent,explained,contentComplete:c.contentComplete !== false,contentIssues:c.contentIssues||[],recallMode:c.mode==='hinted'?'assisted':c.mode,preAnswerExplanation:c.reason?.trim()||'',
    explanation:explained ? c.reason?.trim() || '本轮提交前已在画布独立推导，并确认能复述依据。' : c.reason?.trim() || '',
    ...(draft.fields?.deep?{cause:draft.fields?.cause || '',calcCause:draft.fields?.calcCause || ''}:{})};
}

function chips(name, values, selected = []) {
  return `<div class="rw-chips">${values.map(v => `<label class="rw-chip"><input type="checkbox" name="${name}" value="${esc(v)}" ${selected.includes(v)?'checked':''}><span>${esc(v)}</span></label>`).join('')}</div>`;
}
function methodHtml(card) {
  return `<details class="rw-method"><summary>${esc(card.chapter)} · ${esc(card.point)}</summary><p><b>识别：</b>${esc(card.identify)}</p>${(card.formulas||[]).map(x=>`<p class="rw-formula"><b>${esc(x.name)}</b> ${esc(x.expr)}</p>`).join('')}${(card.tricks||[]).map(x=>`<p><b>${esc(x.name)}</b> ${esc(x.desc)}</p>`).join('')}${list((card.traps||[]).map(x=>`${x.gate}：${x.desc}`))}${list((card.cases||[]).map(text))}</details>`;
}
function inkPreview(snapshot, background = '') {
  const clamp=(v,max=1)=>Math.max(0,Math.min(max,Number(v)||0));
  const paths=(snapshot?.strokes||[]).map(stroke=>{
    const points=(stroke.points||[]).filter(p=>Number.isFinite(p.x)&&Number.isFinite(p.y));
    if(!points.length)return '';
    const color=/^#[\da-f]{6}$/i.test(stroke.color||'')?stroke.color:'#394657';
    const d=points.map((p,i)=>`${i?'L':'M'}${clamp(p.x)*1000},${clamp(p.y)*700}`).join(' ');
    return `<path d="${d}${points.length===1?' l.1,.1':''}" fill="none" stroke="${color}" stroke-width="${Math.max(1,clamp(stroke.width,30))}" stroke-linecap="round" stroke-linejoin="round" opacity="${stroke.tool==='highlighter'?'.3':'1'}"/>`;
  }).join('');
  return `<svg class="rw-previous-ink" viewBox="0 0 1000 700" role="img" aria-label="上一次已保存的演算笔迹，只读"><rect width="1000" height="700" fill="white"/>${background.startsWith('data:image/')?`<image href="${esc(background)}" width="1000" height="700" preserveAspectRatio="xMidYMid meet"/>`:''}${paths}</svg>`;
}
function fieldSpec(module, point) {
  const guide=topicGuideFor(module,point);
  const branch=guide.base?REVIEW_GUIDES.find(g=>g.id===guide.base)||guide:guide;
  if(module==='资料分析') return {title:'审题三步 → 定位数据 → 列式计算 → 检查',fields:[['time','时间与时间范围'],['subject','主体与统计口径'],['qtype','题型与所求指标'],['unit','材料、结果单位'],['location','数据所在行 / 列 / 段'],['formula','我的列式与选项差距']],checks:['读题圈时间与单位','识别题型','按选项差距选方法','计算数位对齐','检查方向、单位、数量级']};
  if(module==='判断推理') {
    if(branch.id==='analogy') return {title:'造句 → 一级关系 → 二级辨析',fields:[['sentence','用完整句子说清题干关系'],['relation1','一级关系','全同|矛盾|反对|交叉|种属|组成|对应|近义|反义|语法|其他'],['relation2','二级辨析','词性|感情色彩|先后顺序|主体一致|程度轻重|属性特征|其他'],['contrast','最易混关系与排除依据']]};
    if(branch.id==='definition') return {title:'定义要件 → 选项对照 → 二选一',fields:[['element','关键要件','主体|客体|方式 / 手段|目的|原因|结果|条件 / 范围|多定义'],['condition','要件在原文的具体表述'],['reverse','缺少哪项就不符合定义'],['contrast','两个易混选项，哪个要件不同']]};
    if(branch.id==='figure') return {title:'特征识别 → 规律验证',fields:[['feature','最先观察到的图形特征'],['rule','适用于每一幅图的规律'],['contrast','排除干扰选项的证据']],checks:['属性','数量','位置','样式','特征']};
    if(['translate','truth','arrangement','explain','daily'].includes(branch.id)) return {title:'条件翻译 → 推理关系 → 验证',fields:[['condition','原句与逻辑符号'],['rule','谁推谁 / 矛盾与反对关系'],['contrast','排除选项的具体理由']]};
    return {title:'问法方向 → 论点 / 论据 → 选项作用',fields:[['direction','本题问法','加强|削弱|不能加强|不能削弱|前提|结论|解释|其他'],['claim','论点'],['evidence','论据'],['link','论据到论点缺少什么联系'],['contrast','选项作用在论点、论据还是推理联系']]};
  }
  if(module==='言语理解') {
    if(guide.id==='fill') return {title:'提示词 → 预判 → 词语差异 → 回读',fields:[['signal','空旁提示词与关联关系'],['predict','不看选项时的语义预判'],['contrast','易混词语的差异'],['collocation','搭配对象 / 语体 / 感情色彩']],checks:['找到提示词','根据语境预判','比较词义差异','代入回读呼应']};
    if(guide.id==='sort') return {title:'首句排除 → 捆绑 → 尾句验证',fields:[['first','首句及依据'],['bundle','指代 / 关联词 / 时间捆绑'],['tail','尾句与全段衔接']]};
    if(guide.id==='sentence') return {title:'位置与功能 → 话题一致 → 逻辑衔接',fields:[['position','空的位置 / 尾句话题','段首|段中|段尾|接语'],['function','此处应承担的功能'],['topic','核心话题'],['connection','与前后句的具体联系']]};
    if(guide.id==='detail') return {title:'问法方向 → 原文定位 → 四查',fields:[['direction','问法','选正确|选不正确'],['location','原文对应句'],['contrast','选项与原文的差别']],checks:['时间','主体','范围','语气程度']};
    if(guide.id==='title') return {title:'核心主体 + 核心观点',fields:[['subject','文段核心主体'],['view','文段核心观点'],['contrast','标题是否同时覆盖两者']]};
    if(guide.id==='word') return {title:'定位原文 → 上下文 → 指代与含义',fields:[['location','原词所在句与上下文'],['reference','具体指代对象'],['meaning','文中义与本义的区别']]};
    return {title:'设问 → 行文脉络 → 中心句 → 同义替换',fields:[['direction','问法','主旨概括|意图判断|态度观点'],['structure','行文关系','总分|分总|总分总|并列|转折|递进|因果|其他'],['subject','核心主体'],['view','中心观点 / 评价词'],['contrast','正确选项如何覆盖核心，错误项偏在哪里']]};
  }
  if(module==='数量关系') return {title:'题型与取舍 → 关系式 → 验证',fields:[['type','题型'],['decision','取舍','应做的基础题|需要补基础|当前阶段主动跳过'],['formula','基本关系式'],['contrast','更省时的方法与适用条件']]};
  return {title:'知识定位 → 一句话 → 易混边界',fields:[['domain','原理 / 会议 / 法规 / 科技领域'],['knowledge','考点一句话（保留主体与限定词）'],['contrast','与易混概念的区别'],['source','来源及适用日期（时政 / 法律需核对）']]};
}

/** 审查发现 → 具体动作：按模块与当前错因派生，切换模块 / 考点 / 错因后立即重算。 */
const AUDIT_RULES = {
  '资料分析': [
    [/单位|换算|找数|取数|口径|主体|时间|行列|材料/, ['圈出时间、主体、单位，在材料中定位到具体行列后再抄数。', '把出错的那一步重写成“位置 → 数值 → 单位”，再做 3 道同口径题核对。']],
    [/计算|进位|退位|数位|小数|百化|估算|除法|乘法|加法|减法|精度/, ['按选项间距决定精度，列式保留关键中间步，算完核对数位和数量级。', '把本轮算式逐步重写并标出每一步数位，另做 3 道同类型限时题。']],
    [/方向|选非|降幅|增长量|变化|正反/, ['列式前写清“求什么、和谁比、正还是负”，算完反向核对一次。', '把本题的正误方向写成一句话，再用 2 道反向问法题验证。']],
  ],
  '判断推理': [
    [/类比|二级|关系|造句/, ['先完整造句定一级关系，再固定一个二级维度逐项比较。', '记录最易混的两个选项及其区分维度，再做 3 道未见类比题。']],
    [/定义|要件|条件|量词|翻译|充分|必要/, ['把定义拆成必要要件，逐项核对是否缺少某一要件，不补充题干。', '写出“缺哪项就不符合”，再用 3 道同题型题核对要件。']],
    [/图形|规律|对称|位置|数量|封闭/, ['先描述图形特征，再用同一规律验证全部已知图与候选项。', '记录先查方向与规律覆盖范围，再做 3 道同特征图形题。']],
    [/加强|削弱|论点|论据|论证|桥梁|因果/, ['先圈问法，写清论点和论据，再判断选项作用于哪一环。', '逐项标明作用点，再做 3 道同问法题核对方向。']],
  ],
  '言语理解': [
    [/填空|成语|实词|词语|搭配|语境|提示/, ['圈出空旁提示词，不看选项先预判语义，再比较两个候选词的最小区别。', '把两词的主体、搭配、感情色彩写清，代入全部空格回读。']],
    [/排序|首句|捆绑|衔接|指代|语句/, ['先排除不能作首句的句子，标出指代与关联词捆绑，再验证尾句。', '通读一遍核对衔接，再做 3 道同类型排序题。']],
    [/主旨|中心|意图|标题|观点|主体|细节/, ['用一句话写出主体与观点，再核对选项是否扩大或缩小范围。', '标出原文对应句与选项差异，再做 3 道同题型文段。']],
  ],
  '数量关系': [
    [/取舍|跳过|停损|超时|时间/, ['先判断题型是否可解，按事前停损时间标记跳过，不为难题耗满预算。', '记录可解题的实际用时，再用 3 道同类型题核对收益。']],
    [/公式|模型|关系|设元|单位|整数/, ['写出关系式、单位与取值边界，再选方程、赋值或代入。', '代回题意核对范围与整数条件，再做 3 道同模型题。']],
  ],
  '常识判断': [
    [/时政|年份|来源|日期|时效/, ['核对知识来源与适用日期，不用旧表述替代当前事实。', '遮住选项复述核心知识，再用同主题新题辨析错误项。']],
    [/概念|记混|边界|积累|知识/, ['写出考点一句话并保留主体与限定词，再说明与易混概念的最小区别。', '用 3 道同主题题检查边界是否仍然清楚。']],
  ],
  '政治理论': [
    [/会议|文件|时政|日期|时间/, ['先确认会议、文件和时间，再核对表述的主体与限定词。', '按原文逐词核对，再用 3 道同文件新选项检查易混点。']],
    [/原理|表述|概念|目标|任务|原则/, ['用原文核对关键词，区分目标、任务、原则和路径。', '遮住答案复述准确表述，再用 3 道同概念题验证。']],
  ],
};
const AUDIT_DEFAULTS = {
  '资料分析': ['设“时间—主体—单位—行列”四栏，按原材料逐栏核对后再列式。', '把算式的关键中间步写进草稿，按选项间距决定精度并核对数量级。'],
  '判断推理': ['圈问法后写清论点、论据或定义要件，再逐项核对作用点或缺项。', '把最容易混的两个选项写成一句区分句，换 3 道同问法题验证。'],
  '言语理解': ['先看空格提示或文段主体，再对照选项，不凭语感直接选。', '把干扰项的扩大、缩小或偷换写清，换 3 道同题型文段验证。'],
  '数量关系': ['先判断题型与可解性，写出关系式、单位与取值边界再动笔。', '超出事前停损时间就跳过，用 3 道同模型题核对是否值得做。'],
  '常识判断': ['写出考点一句话并保留主体、日期和限定词。', '核对来源与适用时间，用 3 道同主题题检查是否还会记混。'],
  '政治理论': ['按原文逐词核对会议、文件、时间和主体限定。', '区分目标、任务、原则与路径，用 3 道同文件新选项验证。'],
};
export function auditActions(module, point, cause, calcCause, guide) {
  const mod = teachingModule(module), clue = [point, cause, calcCause].join(' ');
  const rules = AUDIT_RULES[mod] || [], hit = rules.find(([pattern]) => pattern.test(clue));
  const alias = !AUDIT_DEFAULTS[mod] && (/常识/.test(mod) ? '常识判断' : /政治/.test(mod) ? '政治理论' : /资料|数量/.test(mod) ? '资料分析' : '');
  const base = AUDIT_DEFAULTS[mod] || AUDIT_DEFAULTS[alias] || [`按本题型路径“${guide.chain}”重走一遍，指出第一步断点。`, '用 3 道同考点未见题执行同一动作，分别记录正确率和用时。'];
  const pass = String(guide.pass || '').replace(/[。.]$/, '');
  const items = hit ? [...hit[1], `按本题型路径“${guide.chain}”核对一次：${pass}。`, '用未见同类题验证动作，不以原题答对代替迁移。']
    : [...base, `按本题型路径“${guide.chain}”核对一次：${pass}。`];
  const finding = [mod, point || '考点待确认', cause || '错因待诊断', calcCause].filter(Boolean).join(' · ');
  return { module: mod, finding: `本次审查发现：${finding}`, items };
}
export function reviewCauseOptions(module, point, cause = '') {
  const mod=teachingModule(module),preset=trapPresetFor(mod,point);
  const first=mod==='言语理解'?yyCausesForPoint(point):(CAUSES_BY_MODULE[mod]?.causes||['识别问题','过程问题','知识缺口']);
  let second=[];
  if(mod==='资料分析') second=Object.entries(ZL_TRAPS).find(([key])=>key.includes(cause))?.[1]||[];
  else second=unique([...(preset.errs||[]),...(CAUSES_BY_MODULE[mod]?.calc||[])]);
  if(cause==='计算关'||cause==='计算错') second=unique([...second,'加法：进位遗漏','减法：退位 / 符号错误','乘法：小数点 / 位数错误','除法：商位 / 余数错误','百分数与小数换算错误']);
  if(cause==='过程未复现') second=['记住选项但未完整重做','依靠猜测，缺少排除依据','查看提示后作答','尚未形成完整推导'];
  const plan=topicPlan(mod,point),fine=plan?.causes.filter(c=>!cause||c.categoryTitle===cause)||[];
  return {first:unique([...first,...(plan?.causes.map(c=>c.categoryTitle)||[]),'过程未复现']),second:unique([...second,...fine.map(c=>c.label),'其他具体原因'])};
}

export function createRedoWorkbench(ctx) {
  let session=null, ink=null, questionInk=null, previousInk=[], clock=null, lastTick=0, owner=null, busy=false;
  const modal=document.querySelector('#modal');
  const key=id=>`zhijin.redo.draft.v1:${id}`;
  const raw=()=>ctx.getArchive();
  const question=()=>{const original=raw().wrongQuestions.find(q=>q.id===session?.id);if(!original)return original;const q={...original},f=session.draft.fields;if(session.draft.committed)q.module=f.module??q.module;if(f.contentChecked)q.contentConfirmed=true;if(f.imageChecked){q.imageAnswerSafe=true;q.contentConfirmed=true;}if(f.noSeparateMaterial)q.materialRequired=false;if(f.materialMatchConfirmed){q.materialMismatch=false;q.materialSuspect=false;}if(f.coverStem||f.coverOptions||f.coverMaterial)q.wholeCoverage={...(q.wholeCoverage||{}),...(f.coverStem?{stem:true}:{}),...(f.coverOptions?{options:true}:{}),...(f.coverMaterial?{material:true}:{})};return q;};
  const qsel=s=>owner?.querySelector(s);
  const markSaved=()=>{const el=qsel('[data-rw-status]');if(el)el.textContent='草稿已在本机暂存，联网后同步';};
  function rememberView(){if(!owner?.isConnected||!session)return;const previous=session.draft.view||{},position=(selector,fallback)=>{const el=qsel(selector);return el?.getClientRects().length?el.scrollTop:fallback||0;};session.draft.view={...previous,materialOpen:qsel('[data-rw-section="material"]')?.open!==false,questionTop:position('.rw-question',previous.questionTop),workingTop:position('.rw-working',previous.workingTop),modalTop:modal.querySelector('.modal-body')?.scrollTop||0};}
  function exportDraft(){return session?{questionId:session.id,kind:session.kind,updatedAt:session.draft.updatedAt,draft:structuredClone(session.draft),ink:ink?.getSnapshot()||null,questionInk:questionInk?.getSnapshot()||null}:null;}
  function persist() {if(!session)return;rememberView();session.draft.updatedAt=new Date().toISOString();session.draft.kind=session.kind;try{localStorage.setItem(key(session.id),JSON.stringify(session.draft));markSaved();}catch{const el=qsel('[data-rw-status]');if(el)el.textContent='本机空间不足，请先保存本题复盘';}ctx.onDraftChanged?.(exportDraft());}
  function tick() {if(!session||session.draft.committed)return;const now=performance.now();if(lastTick&&!document.hidden)session.draft.elapsedMs+=now-lastTick;lastTick=now;const el=qsel('[data-rw-timer]');if(el)el.textContent=formatTime(session.draft.elapsedMs/1000);}
  function stop() {tick();if(clock)clearInterval(clock);clock=null;lastTick=0;ink?.destroy();ink=null;questionInk?.destroy();questionInk=null;previousInk.forEach(view=>view.destroy());previousInk=[];}
  function close() {persist();stop();session=null;owner=null;modal?.classList.remove('redo-modal');}
  modal?.addEventListener('close',close);
  window.addEventListener('pagehide',()=>{tick();persist();});
  document.addEventListener('visibilitychange',()=>{tick();lastTick=document.hidden?0:performance.now();persist();});
  new MutationObserver(()=>{if(owner&&!owner.isConnected)close();}).observe(modal,{childList:true,subtree:true});
  function formatTime(s){s=Math.round(s);return `${String(Math.floor(s/60)).padStart(2,'0')}:${String(s%60).padStart(2,'0')}`;}
  function saveFields(){if(!session||!owner)return;const fields=session.draft.fields;for(const el of owner.querySelectorAll('[name]')){if(el.name==='checks'||el.name==='traps')continue;if(el.type==='checkbox')fields[el.name]=el.checked;else fields[el.name]=el.value;}for(const name of ['checks','traps'])fields[name]=[...owner.querySelectorAll(`[name="${name}"]:checked`)].map(x=>x.value);if(!session.draft.committed&&question().responseType==='number'){const choice=qsel('[data-rw-choice]');if(choice)choice.textContent=fields.answer?`本次填写 ${fields.answer}，提交前仍可调整。`:'请在题目区填写本次计算结果。';}persist();}
  const content=()=>resolveQuestionContent(raw(),question());
  function sourceImages(q){const c=resolveQuestionContent(raw(),q);return unique([...c.material.imageIds,...c.wholeImageIds,...c.stem.imageIds,...c.options.flatMap(o=>o.imageIds)]);}
  function imageHtml(q,id,label){
    if(!id)return '';
    const unverified=q.imageAnswerSafe===false&&!session.draft.committed;
    const exists=Boolean(raw()._images?.[id]);
    return `<div class="rw-source-image${unverified?' rw-source-image-unverified':''}">${ctx.imageMarkup(id,label)}${unverified?'<p class="notice amber">原图按原题完整展示；若图上带答案或作答标记，请把“这次怎样得出答案”选为“看过提示”，本轮不计独立。</p>':''}${exists?`<div class="rw-image-actions">${button('放大查看','zoom',`data-image="${esc(id)}"`,'ghost small')}${button('直接在题面批注','annotate','','ghost small')}</div>`:''}</div>`;
  }
  function optionHtml(q,option,selectable){
    const selected=String(session.draft.fields.answer||'').includes(option.letter);
    const body=`<b class="rw-option-letter">${option.letter}</b><span class="rw-option-content">${option.text?`<span>${esc(option.text)}</span>`:''}${option.imageIds.map(id=>ctx.imageMarkup(id,`选项 ${option.letter} 原图`)).join('')}${!option.text&&!option.imageIds.length?`<span class="rw-option-placeholder">${content().wholeImageIds.length?'见上方整题图对应选项':'选项内容待补充'}</span>`:''}</span>`;
    return `<div class="rw-option-item">${button(body,'answer',`data-answer="${option.letter}" aria-pressed="${selected}" ${selectable?'':'disabled'}`,selected?'primary rw-option-button':'secondary rw-option-button')}${option.imageIds.filter(id=>Boolean(raw()._images?.[id])).map(id=>`<div class="rw-image-actions">${button('放大选项图','zoom',`data-image="${esc(id)}"`,'ghost small')}</div>`).join('')}</div>`;
  }
  function confirmationHtml(q,c){
    if(session.draft.committed||c.complete)return '';
    const f=session.draft.fields,hasImages=sourceImages(q).some(id=>raw()._images?.[id]);
    return `<div class="rw-content-confirm"><p class="hint">只确认你已看到的题面，不补造缺失内容。确认后再独立作答。</p>${q.contentConfirmed===false?`<label class="rw-check"><input type="checkbox" name="contentChecked" ${f.contentChecked?'checked':''}><span>已核对材料、题干与选项，当前题面内容完整</span></label>`:''}${hasImages?`<label class="rw-check"><input type="checkbox" name="imageChecked" ${f.imageChecked?'checked':''}><span>已核对原图完整；若看到答案或作答标记，我将本轮方式选为“看过提示”</span></label>`:''}${c.wholeImageIds.length?`<p class="rw-small">整题图实际包含的部分（逐项核对）</p>${[['coverStem','题干完整'],['coverOptions','A—D四个选项完整'],['coverMaterial','本题所需材料完整']].map(([name,label])=>`<label class="rw-check"><input type="checkbox" name="${name}" ${f[name]?'checked':''}><span>${label}</span></label>`).join('')}`:''}${c.material.required&&(!c.material.text&&!c.material.imageIds.length)?`<label class="rw-check"><input type="checkbox" name="noSeparateMaterial" ${f.noSeparateMaterial?'checked':''}><span>已核对原题：这是独立单题，题干已含全部数据，没有单列材料</span></label>`:''}${q.materialMismatch||q.materialSuspect?`<label class="rw-check"><input type="checkbox" name="materialMatchConfirmed" ${f.materialMatchConfirmed?'checked':''}><span>已对照原卷核对，当前材料确实属于本题</span></label>`:''}</div>`;
  }
  function originalFieldsHtml(q){
    const material=plain(q.material)||plain(q.materialText);
    const stem=plain(q.stem)||plain(q.question)||plain(q.title);
    const entries=Array.isArray(q.options)?q.options.map((value,index)=>[String.fromCharCode(65+index),plain(value)])
      :Object.entries(q.options||{}).map(([key,value])=>[key,plain(value)]);
    const options=entries.filter(([,value])=>value).map(([key,value])=>`<li><b>${esc(key)}.</b> ${esc(value.replace(new RegExp(`^${key}[.．、：:\\s]+`),''))}</li>`).join('');
    if(!material&&!stem&&!options)return '';
    return `<details class="rw-original-fields"><summary>对照原始题面字段（材料 / 题干 / 选项全文）</summary><div class="rw-original-grid">${material?`<section><h4>材料原文</h4><div>${esc(material)}</div></section>`:''}${stem?`<section><h4>题干原文</h4><div>${esc(stem)}</div></section>`:''}${options?`<section><h4>选项原文</h4><ol>${options}</ol></section>`:''}</div></details>`;
  }
  function questionSurfaceHtml(q,selectable){
    const c=resolveQuestionContent(raw(),q);
    return `<details class="rw-material-section" data-rw-section="material" open><summary>材料${c.material.required?' · 本题作答依据':''}</summary>${c.material.text?`<div class="rw-material">${esc(c.material.text)}</div>`:''}${c.material.imageIds.map(id=>imageHtml(q,id,'材料原图')).join('')}${!c.material.text&&!c.material.imageIds.length?`<p class="hint">${c.material.required?'本题材料尚未补齐，请先补充后重做。':'本题未单列材料，请结合下方题干或整题原图作答。'}</p>`:''}</details>
      <section class="rw-document-section" data-rw-section="stem"><h3>题干</h3>${c.stem.text?`<div class="rw-stem">${esc(c.stem.text)}</div>`:''}${unique([...c.wholeImageIds,...c.stem.imageIds]).map(id=>imageHtml(q,id,c.wholeImageIds.includes(id)?'整题原图（题干与选项）':'题干原图')).join('')}${!c.stem.text&&!c.stem.imageIds.length&&!c.wholeImageIds.length?'<p class="notice amber">题干尚未补齐。</p>':''}</section>
      <section class="rw-document-section" data-rw-section="options"><h3>${q.responseType==='number'?'答案 · 计算基本功':responseType(q)==='multiple'?'选项 · 多选（须全部选对）':'选项'}</h3>${q.responseType==='number'?`<label class="rw-field"><span>填写计算结果</span><input ${selectable?'name="answer"':'readonly'} inputmode="decimal" value="${esc(session.draft.fields.answer||'')}" placeholder="输入数值"></label>`:`<div class="rw-answer-row">${c.options.map(o=>optionHtml(q,o,selectable)).join('')}</div>`}</section>${originalFieldsHtml(q)}`;
  }
  function questionHtml(q){
    const c=content(),materialMissing=c.material.missing,otherMissing=c.missing.filter(item=>!/材料/.test(item));
    return `<div class="rw-source-meta">${esc(q.paper||'原题')} ${q.qno?`· 第 ${esc(q.qno)} 题`:''}${!c.complete?`${button('选项补图','repair-options','','ghost small')}${button('修正裁切','repair-crop','','ghost small')}`:''}</div>
      <nav class="rw-document-nav" aria-label="题面快速定位">${button('材料','section','data-section="material"','ghost small')}${button('题干','section','data-section="stem"','ghost small')}${button('选项','section','data-section="options"','ghost small')}</nav>
      ${materialMissing?`<div class="rw-material-gap"><span class="pill warning">缺材料</span><span>本题缺独立材料，重做结果不计定位/达标</span>${button('补材料','repair','','outline-warning')}</div>`:''}
      ${otherMissing.length?`<div class="notice amber rw-content-status"><strong>题面待补齐，本轮不能作为独立过关证据</strong>${list(otherMissing)}<p class="rw-small">以上缺失由程序自动判断，补齐后提示自动消失；也可人工校正文字或重新裁切原图。</p>${button('补充材料、题干或选项','repair','','secondary small')}${confirmationHtml(q,c)}</div>`:''}
      <div data-rw-question-surface>${questionSurfaceHtml(q,!session.draft.committed)}</div>
      ${sourceImages(q).length&&q.imageAnswerSafe===undefined?'<p class="hint">旧题图可能含手写标记；若已透露答案，请将本轮方式选为“看过提示”。</p>':''}`;
  }
  function beforeHtml(){const f=session.draft.fields;return `<section class="rw-step"><div class="rw-section-title"><span>01</span><h3>先独立重做</h3><strong data-rw-timer>${formatTime(session.draft.elapsedMs/1000)}</strong></div><p class="hint">可直接在材料、题干和选项上圈画演算。完成批注后返回作答，选择本次答案；答案、旧笔记和方法提示提交后展示。</p><p class="rw-current-choice" data-rw-choice>${f.answer?`本次已选 ${esc(f.answer)}，提交前仍可调整。`:question().responseType==='number'?'请在题目区填写本次计算结果。':'请在题目选项中点选本次答案。'}</p><div data-rw-ink-position></div>${select('mode','这次怎样得出答案',modes,f.mode)}${area('reason','本轮关键依据（也可用画布独立演算）',f.reason,'写一句关键条件、关系或列式，不必抄解析。')}${input('ownMethod','我准备采用的方法（选填，自行回忆）',f.ownMethod,'不提供原题方法提示')}<p class="rw-small">${session.kind==='rescreen'?'重刷时猜对或记忆答对也回到待复盘；独立正确通过不推进三关。':'“记得答案”会记录为记忆作答，不计独立通过；新题验证用于检验能否迁移。'}</p><div class="form-error" role="alert"></div>${button('提交本次答案，再归因','commit','','primary')}</section>`;}
  function pointField(q){
    const mod=teachingModule(q.module),p=session.draft.fields.point??q.point??'';
    if(mod!=='资料分析'){const groups=topicGroupsForModule(mod);return `<label class="rw-field"><span>具体题型 / 考点（选择后自动切换对应复盘步骤）</span><select name="point">${groups.some(({topics})=>topics.includes(p))?'':`<option value="${esc(p)}">${esc(p||'待确认')}</option>`}${groups.map(({group,topics})=>`<optgroup label="${esc(group)}">${topics.map(t=>`<option value="${esc(t)}" ${p===t?'selected':''}>${esc(t)}</option>`).join('')}</optgroup>`).join('')}</select></label><div class="rw-topic-choices" aria-label="选择复盘题型">${REVIEW_GUIDES.filter(g=>g.module===mod).map(g=>button(g.title,'topic',`data-topic="${esc(g.title)}" aria-pressed="${reviewGuideFor(mod,p).id===g.id}"`,'ghost small')).join('')}</div>`;}
    const selected=topicPlan(mod,p)?p:ZL_POINTS_MAP[p]||p;
    return `<label class="rw-field"><span>题型 / 考点</span><select name="point">${!Object.entries(ZL_POINTS).some(([g,v])=>v.some(x=>`${g} / ${x}`===selected))?`<option value="${esc(p)}">${esc(p||'待确认')}</option>`:''}${Object.entries(ZL_POINTS).map(([g,v])=>`<optgroup label="${esc(g)}">${v.map(x=>`<option value="${esc(g+' / '+x)}" ${selected===g+' / '+x?'selected':''}>${esc(x)}</option>`).join('')}</optgroup>`).join('')}</select></label>`;
  }
  function guideSummary(guide){return `<div class="rw-guide-standard"><p class="rw-warning"><b>重点防坑</b><span>${esc(guide.pitfall)}</span></p><p class="rw-pass"><b>合格线</b><span>${esc(guide.pass)}</span></p></div>`;}
  function auditHtml(q){
    const f=session.draft.fields,mod=teachingModule(f.module||q.module),audit=auditActions(mod,f.point??q.point??'',f.cause,f.calcCause,topicGuideFor(mod,f.point??q.point??''));
    return `<div class="rw-audit-actions" data-rw-audit-actions data-module="${esc(mod)}"><p><b>本次审查发现</b><span>${esc(audit.finding)}</span></p><b>改为具体动作（${esc(mod)}）</b><ol>${audit.items.map(item=>`<li>${esc(item)}</li>`).join('')}</ol></div>`;
  }
  function stepsHtml(q){
    if(!q.module)return '';
    const f=session.draft.fields,mod=teachingModule(q.module),point=f.point??q.point??'',guide=topicGuideFor(mod,point),plan=topicPlan(mod,point),spec=fieldSpec(mod,point);
    return `<section class="rw-module-steps" data-guide="${guide.id}"><div class="rw-teaching-heading"><small>01 / 还原过程</small><h3>${esc(guide.title)}</h3><p>对照下列步骤找出真正卡住的一步，在下方“发生了什么”里写清即可，不需要逐步填表。</p></div>${guideSummary(guide)}<ol class="rw-step-list">${(plan?.steps||guide.steps).map((step,i)=>`<li><span class="rw-step-number">${i+1}</span><div><h4>${esc(step.title.replace(/^[①②③④⑤⑥]\s*/,''))}</h4><p>${esc(step.ask)}</p></div></li>`).join('')}</ol>${spec.checks&&guide.steps.length?`<details><summary>本轮动作自查（选填）</summary>${chips('checks',spec.checks,f.checks||[])}</details>`:''}</section>`;
  }
  function linkedMethodHtml(q){
    if(teachingModule(q.module)!=='资料分析')return '';
    const value=session.draft.fields.methodCardKey??q.methodCardKey??'',card=ZL_METHOD_CARDS.find(c=>c.key===value);
    return `${select('methodCardKey','关联本题的方法卡（复盘用）',ZL_METHOD_CARDS.map(c=>[c.key,`${c.chapter} · ${c.point}`]),value)}<div data-rw-linked-card>${card?methodHtml(card):'<p class="hint">可选一张对应方法卡，下次揭晓后回看；未选择时不自动关联。</p>'}</div>`;
  }
  function previousReviewHtml(q){
    const previous=q.workbenchReview;if(!previous?.fields)return '';
    const f=previous.fields,spec=fieldSpec(teachingModule(f.module||q.module),f.point||q.point||'');
    const items=[['一级原因',f.cause],['具体原因',f.calcCause],['发生了什么',f.fault],['触发链／下次动作',f.nextAction],['正字落点',f.takeaway],['关联方法卡',ZL_METHOD_CARDS.find(c=>c.key===f.methodCardKey)?.point],['原方法',f.originalMethod||previous.submitted?.ownMethod],['参考方法及适用条件',f.alternativeMethod],...Array.from(new Map([...spec.fields,...topicGuideFor(teachingModule(f.module||q.module),f.point||q.point||'').steps.map(s=>[s.key,s.title])].map(([key,label])=>[key,label]))).map(([name,label])=>[label,f[`step_${name}`]])].filter(([,value])=>value);
    const log=[...(raw().reviewRecords||[]),...(raw().rescreenRecords||[])].find(r=>r.attemptId===previous.attemptId);
    const background=raw()._images?.[previous.backgroundImageId]||'';
    return `<section class="rw-previous-review"><h4>上一次保存的复盘</h4><p class="hint">${esc(previous.updatedAt?.slice(0,10)||'')} · ${esc(f.point||q.point||'')}</p>${items.map(([label,value])=>`<p><b>${esc(label)}：</b>${esc(value)}</p>`).join('')}${f.checks?.length?`<p><b>实际走查：</b>${esc(f.checks.join(' → '))}</p>`:''}${previous.submitted?.reason?`<p><b>当时独立依据：</b>${esc(previous.submitted.reason)}</p>`:''}${log?.questionInk?.strokes?.length?`<details><summary>查看上一次题面批注（只读）</summary><div data-rw-previous-question-ink>${questionSurfaceHtml(q,false)}</div></details>`:''}${log?.ink?.strokes?.length?`<details><summary>查看上一次演算画布（只读）</summary>${inkPreview(log.ink,background)}</details>`:''}</section>`;
  }
  function tallyHtml(q){
    const f=session.draft.fields,current=f.calcCause||f.cause,counts=new Map();
    const bump=key=>{if(key)counts.set(key,(counts.get(key)||0)+1);};
    for(const log of [...(raw().reviewRecords||[]),...(raw().rescreenRecords||[])])bump(log.review?.calcCause||log.review?.cause);
    const entries=[...counts.entries()].sort((a,b)=>b[1]-a[1]);
    const marks=n=>{const full=Math.floor(n/5);return `${full?`<b>${'正'.repeat(full)}</b>`:''}${n%5?`＋${n%5}画`:''}`;};
    return `<div class="rw-tally"><h4>正字落点 · 错因统计</h4>${entries.length?`<ul>${entries.map(([key,n])=>`<li${key===current?' class="current"':''}><span>${esc(key)}${n>=5?'<em class="rw-stubborn">顽固错因</em>':''}</span><span class="rw-tally-marks">${marks(n)}（${n}次）</span></li>`).join('')}</ul>`:`<p class="rw-small">尚无错因记录。每次复盘按最具体的原因记一笔；同一个原因记满一个正字（5 次）即标记为顽固错因。</p>`}${current&&!entries.some(([key])=>key===current)?`<p class="rw-small">保存后本次将记入：${esc(current)}</p>`:''}</div>`;
  }
  function causesHtml(q){
    if(!q.module)return '<p class="notice">先确认模块，再展示对应步骤和错因。</p>';
    const f=session.draft.fields,mod=teachingModule(q.module),point=f.point??q.point??'',cfg=reviewCauseOptions(mod,point,f.cause),preset=trapPresetFor(mod,point),guide=topicGuideFor(mod,point);
    const audit=auditActions(mod,point,f.cause,f.calcCause,guide);
    return `${stepsHtml(q)}<section class="rw-teaching-block"><div class="rw-teaching-heading"><small>02 / 定位断点</small><h3>原因要落到具体动作</h3></div><div class="rw-fields">${select('cause','一级错因 / 慢因',unique([f.cause,...cfg.first]),f.cause)}${select('calcCause','二级原因：具体哪一步',unique([f.calcCause,...cfg.second]),f.calcCause)}</div>${area('fault','发生了什么（选中坑点可带入，再按本题修改）',f.fault,'写清哪一个限定、关系或计算步骤出错，不只写“粗心”。')}${auditHtml(q)}${tallyHtml(q)}${preset.traps?.length?`<div class="rw-pitfalls"><h4>考官预设坑点 · 勾选实际踩中的</h4>${chips('traps',preset.traps,f.traps||[])}<details><summary>识别信号与干扰项对照</summary>${list(preset.errs)}${list(preset.pits)}</details></div>`:''}</section><section class="rw-teaching-block"><div class="rw-teaching-heading"><small>03 / 固化下次动作</small><h3>触发链与下次动作</h3></div><div class="rw-trigger-example"><b>本题型动作顺序</b><p>${esc(guide.chain)}</p></div>${area('nextAction','触发链（必填）：遇到什么信号，先做什么',f.nextAction,'把上面的顺序落实到你这次的断点：看到____ → 先____ → 用____核验。')}</section><section class="rw-teaching-block"><div class="rw-teaching-heading"><small>04 / 比较方法</small><h3>更快，也要有适用依据</h3></div><details class="rw-method-compare"><summary>方法选择与解法比较</summary>${select('chosenMethod','这次采用的方法',unique([f.chosenMethod,...methods]),f.chosenMethod)}${linkedMethodHtml(q)}${area('originalMethod','原解法与卡住的位置',f.originalMethod||session.draft.committed.ownMethod||'')}${area('alternativeMethod','更合适的方法与适用条件',f.alternativeMethod,'说明方法适用于什么条件；后续用未见同类题计时验证。')}<div class="rw-compare-grid">${input('originalSeconds','原法实测秒数（未知留空）',f.originalSeconds||'')}${input('referenceSeconds','参考法实测秒数（未试留空）',f.referenceSeconds||'')}</div>${area('methodConditions','适用条件与不能用的边界',f.methodConditions||'')}${area('methodVerification','验算／知识依据与尚未解决的问题',f.methodVerification||'')}${select('comparisonDecision','当前结论',[['candidate','仅留候选，待核验'],['adopt','已核对，准备在新题试用'],['reject','本题不适用']],f.comparisonDecision||'candidate')}<details class="rw-external-ai"><summary>外部 AI 辅助 · 复制提问与候选回收</summary><p class="hint">只生成提问文本；不会自动发送题目。外部回答可能有误，需核对后手工写入参考解法。</p>${button('生成本题比较提问','comparison-prompt','','secondary')}<div data-comparison-prompt></div>${area('aiCandidate','粘贴外部 AI 候选（保留原文，不代表采纳）',f.aiCandidate||'')}${input('aiCandidateSource','候选来源／日期（选填）',f.aiCandidateSource||'')}</details>${button('查看完整方法库','methods-inline','','secondary')}<div data-rw-methods></div></details><p class="rw-small">保存后进入间隔重做；答对原题不等于掌握同类题。用“保存后验证同类新题”记录迁移表现。</p></section>`;
  }
  function afterHtml(q){const f=session.draft.fields,c=session.draft.committed,standard=normalizeAnswer(q.correctAnswer),known=validResponse(q,standard),answered=c.mode!=='unfinished'&&validResponse(q,c.answer),right=answered&&known&&responseMatches(q,c.answer),slow=teachingModule(q.module)==='资料分析'&&c.seconds>90;
    return `<section class="rw-step"><div class="rw-section-title"><span>02</span><h3>${!answered?'本轮未作答':!known?'答案待核对':c.contentComplete===false?'题面待核对':right?'已答对，检查是否独立':'本轮答错，定位具体断点'}</h3></div><div class="rw-result ${right?'success':'attention'}"><strong>本次 ${esc(c.answer||'未作答')} ${known?`· 正确答案 ${standard}`:'· 尚无有效标准答案'}</strong><span>${formatTime(c.seconds)} · ${esc(modes.find(([v])=>v===c.mode)?.[1])}</span></div>${session.kind==='rescreen'?`<p class="notice">${!answered?'本轮未作答，仅保存过程，不计错答或打回。':!known||c.contentComplete===false?'题面或标准答案待核对，本轮不能计重刷通过或打回。':!right?'本轮明确答错：包括猜错或记忆错误，保存后打回待复盘，重新走闭环。':['guess','remembered'].includes(c.mode)?'本轮猜对或记忆答对，尚未独立复现方法；保存后打回待复盘，不计独立通过。':'本轮单独记录重刷表现，不推进三关，也不延后原到期日。'}</p>`:''}${!known?'<p class="notice amber">没有标准答案，本次仅保存过程，不推进关卡。请对照题源核对后再独立复习。</p>':''}${slow?'<p class="notice amber">资料分析本题超过你的90秒提醒线，需检查找数、选方法与计算耗时；正确率与整组25分钟目标一起看。</p>':''}<details><summary>查看本轮提交前的依据</summary><p>${esc(c.reason|| (c.hasInk?'已在画布演算':'本轮未留下独立推导'))}</p><p>答案与本轮用时已冻结；揭晓后补写不会改成本轮独立证据。</p></details><label class="rw-check"><input type="checkbox" name="canExplain" ${f.canExplain?'checked':''} ${c.mode!=='independent'?'disabled':''}><span>我能不照解析复述本轮推导；不是仅记住选项</span></label><p class="rw-small">${session.kind==='rescreen'?'独立答对且确认能复述才计重刷通过；三关状态和原复习日期均不改变。':'提交前有独立依据且确认能复述，才推进原题关卡；否则只保留这次记录。'}</p>${select('module','确认本题模块',modules,teachingModule(q.module))}${pointField(q)}<label class="rw-check"><input type="checkbox" name="deep" ${f.deep?'checked':''} ${known&&!right||slow||c.mode!=='independent'?'disabled':''}><span>本题需要深复盘（错、慢、猜对或方法不稳）</span></label><div data-rw-causes ${!f.deep?'hidden':''}>${causesHtml(q)}</div><details class="rw-old-notes"><summary>对照旧笔记与解析（仅提交后显示）</summary>${previousReviewHtml(q)}<p>上次作答 ${esc(q.myAnswer||'未记录')}</p><pre>${esc(text(q.sourceExplanation||q.analysis||q.explanation||''))}</pre><pre>${esc(text(q.notes||[]))}</pre><pre>${esc(text(q.steps||{}))}</pre>${Object.values(q.noteImageIds||{}).map(id=>ctx.imageMarkup(id,'旧复盘笔记')).join('')}<div class="rw-image-actions">${button('复制题干与选项','copy-source','','ghost small')}${sourceImages(q).length?button('保存原题图','download-source','','ghost small'):''}</div>${q.sourceUrl?`<p><a href="${esc(/^https?:\/\//.test(q.sourceUrl)?q.sourceUrl:'#')}" target="_blank" rel="noopener noreferrer">打开已保存的原题来源</a></p>`:'<p class="hint">未保存题源链接。复制题干或保存原题图后，到粉笔拍图搜题；不保证直达单题。</p>'}</details>${session.kind!=='rescreen'&&q.status==='复习中'&&q.nextReview>todayKey()?`<p class="notice">下一关到期日：${esc(q.nextReview)}。本次提前重做只记录练习；答对也不会提前升级关卡。</p>`:''}${session.kind!=='rescreen'&&q.status==='复习中'&&!q.nextReview?'<p class="notice">旧记录缺少下次复习日期。本次正确独立重做后会重建间隔日期，不直接升级关卡。</p>':''}<p class="rw-small">原题关卡只证明这道原题的复习表现。未见题与整卷成绩另行验证。</p><div class="form-error" role="alert"></div><p class="rw-small">原因暂不确定时可先暂存待诊断；下次从本轮归因继续，不记已完成复盘、不推进关卡。</p><div class="rw-footer">${button('暂存待诊断','pause','','secondary')}${button('保存并下一题','save','','primary')}${button('保存后验证同类新题','transfer','','secondary')}${ctx.captureLearning&&['言语理解','政治理论','常识判断','政治理论与常识'].includes(teachingModule(q.module))?button('收进词语／知识积累','capture-learning','','secondary'):''}</div></section>`;
  }
  function render(){const q=question();if(!q)return;rememberView();session.renderedComplete=content().complete;const savedView={...(session.draft.view||{})};stop();ctx.openModal(session.kind==='rescreen'?'错题重刷 · 独立验证原题':'独立重做与复盘',`<div class="rw-workbench" data-mobile-pane="${savedView.mobilePane||'question'}"><div class="rw-top"><span>${session.index+1} / ${session.ids.length} · ${session.draft.committed?'已提交，正在归因':'独立重做'}</span><span data-rw-status>草稿自动保存</span>${button('暂存，稍后继续','pause','','ghost small')}</div><nav class="rw-mobile-tabs" aria-label="重做视图">${button('题面 · 阅读与批注','pane','data-pane="question"','secondary')}${button(session.draft.committed?'复盘 · 归因与方法':'作答 · 依据与提交','pane','data-pane="working"','secondary')}</nav><div class="rw-layout"><section class="rw-question" aria-label="题目与材料">${questionHtml(q)}</section><section class="rw-working" aria-label="本轮重做与归因">${session.draft.committed?afterHtml(q):beforeHtml()}<details class="rw-ink-details"><summary>额外草稿纸（可选，关闭后仍保留）</summary><div data-rw-ink></div></details></section></div><div class="rw-zoom" hidden><div class="rw-zoom-tools">${button('缩小','zoom-out')}${button('放大','zoom-in')}${button('关闭大图','zoom-close')}</div><div class="rw-zoom-scroll"><img alt="放大的题目原图"></div></div></div>`);modal.classList.add('redo-modal');owner=modal.querySelector('.rw-workbench');owner.querySelectorAll('[data-redo="pane"]').forEach(x=>x.setAttribute('aria-pressed',String(x.dataset.pane===(savedView.mobilePane||'question'))));if(!session.draft.committed)qsel('[data-rw-ink-position]').append(qsel('.rw-ink-details'));questionInk=createQuestionInk(qsel('[data-rw-question-surface]'),{key:`${q.id}:${session.draft.attemptId}`,onChange:()=>persist()});ink=createInkCanvas(qsel('[data-rw-ink]'),{key:`${q.id}:${session.draft.attemptId}`,onChange:()=>persist()});if(session.draft.backgroundImageId){const uri=raw()._images?.[session.draft.backgroundImageId];if(uri)ink.setBackground(uri);}const previousLog=[...(raw().reviewRecords||[]),...(raw().rescreenRecords||[])].find(r=>r.attemptId===q.workbenchReview?.attemptId);if(previousLog?.questionInk)for(const host of owner.querySelectorAll('[data-rw-previous-question-ink]'))previousInk.push(createQuestionInk(host,{initialSnapshot:previousLog.questionInk,readOnly:true}));owner.addEventListener('click',handleClick);owner.addEventListener('input',saveFields);owner.addEventListener('change',change);const restoreView=()=>{if(!owner?.isConnected)return;qsel('.rw-question').scrollTop=savedView.questionTop||0;qsel('.rw-working').scrollTop=savedView.workingTop||0;modal.querySelector('.modal-body').scrollTop=savedView.modalTop||0;};restoreView();requestAnimationFrame(restoreView);qsel('[data-rw-section="material"]')?.addEventListener('toggle',persist);if(!session.draft.committed){lastTick=performance.now();clock=setInterval(()=>{tick();persist();},1000);}persist();}
  function change(event){const confirmNames=['contentChecked','imageChecked','noSeparateMaterial','materialMatchConfirmed','coverStem','coverOptions','coverMaterial'];saveFields();if(!session.draft.committed){if(confirmNames.includes(event.target.name)&&content().complete!==session.renderedComplete)render();return;}const name=event.target.name,f=session.draft.fields,q=question();if(name==='module'){f.point='';f.cause='';f.calcCause='';persist();render();return;}if(name==='cause'||name==='calcCause'||name==='point'){if(name==='cause')f.calcCause='';const host=qsel('[data-rw-causes]');host.innerHTML=causesHtml(q);owner.querySelectorAll('[data-redo="topic"]').forEach(x=>x.setAttribute('aria-pressed',String(x.dataset.topic===reviewGuideFor(teachingModule(q.module),f.point||'').title)));persist();}if(name==='methodCardKey'){const card=ZL_METHOD_CARDS.find(c=>c.key===f.methodCardKey);qsel('[data-rw-linked-card]').innerHTML=card?methodHtml(card):'';}if(name==='deep')qsel('[data-rw-causes]').hidden=!f.deep;if(name==='traps'&&event.target.checked){if(!f.fault){f.fault=event.target.value;qsel('[name="fault"]').value=f.fault;}persist();}}
  function setError(message){const error=qsel('.form-error');if(error){error.textContent=message;error.scrollIntoView({block:'nearest'});}else ctx.notify(message);}
  function commit(){saveFields();tick();const f=session.draft.fields;if(f.mode!=='unfinished'&&!validResponse(question(),f.answer))throw Error(question().responseType==='number'?'请填写有效的本次计算结果。':'请先选择本次答案。');if(!f.mode)throw Error('请选择本次作答方式，如实区分独立推导与记得答案。');const hasInk=Boolean(questionInk?.hasInk()||ink?.hasInk());const presentation=content();if(f.mode==='independent'&&!presentation.complete)throw Error('题面尚未完整：'+presentation.missing.join('；')+'。请先补充，或按未能完成保存本次过程。');if(session.draft.repairExposed&&f.mode==='independent')throw Error('本轮打开过题目编辑，可能已见答案，请按看过提示记录；下一轮再独立重做。');if(f.mode==='independent'&&!f.reason?.trim()&&!hasInk)throw Error('先写一句关键依据，或在画布留下本轮推导；若只记得答案，请选择对应方式。');session.draft.committed={answer:f.answer||'',mode:f.mode,reason:f.reason||'',ownMethod:f.ownMethod||'',hasInk,seconds:Math.max(1,Math.round(session.draft.elapsedMs/1000)),submittedAt:new Date().toISOString(),contentComplete:presentation.complete,contentIssues:presentation.missing};const q=question(),right=responseMatches(q,f.answer);f.module=teachingModule(q.module);f.point=q.point||'';f.deep=(validResponse(q,q.correctAnswer)&&!right)||f.mode!=='independent'||(teachingModule(q.module)==='资料分析'&&session.draft.committed.seconds>90);f.canExplain=false;if(f.mode!=='independent'){f.cause='过程未复现';f.calcCause=({remembered:'记住选项但未完整重做',guess:'依靠猜测，缺少排除依据',hinted:'查看提示后作答',unfinished:'尚未形成完整推导'})[f.mode];f.fault=f.calcCause;f.nextAction=f.mode==='remembered'?'间隔后遮住答案重新推导，并用一组未见同类题检验方法迁移。':'先补齐关键条件和排除依据，再遮住答案独立重做；随后用未见同类题验证。';}persist();render();}
  async function save(transfer){saveFields();const q=question(),d=session.draft,f=d.fields;if(!modules.includes(f.module))throw Error('请确认本题所属模块，才能保存到正确的复盘流程。');if(f.deep&&!f.cause)throw Error('请选择具体错因或慢因，再保存本题。');if(f.deep&&!f.calcCause)throw Error('请选择二级原因；清单未覆盖时选择“其他具体原因”。');if(f.deep&&!f.fault?.trim()&&!(f.traps||[]).length)throw Error('用一句话或勾选坑点，标出本轮卡在哪里。');if(f.deep&&!f.nextAction?.trim())throw Error('请留下一条下次可执行的动作，不必抄完整解析。');const attempt=attemptEvidence(q,d),review={topic:f.point||q.point||'',cause:f.cause||'',calcCause:f.calcCause||'',evidence:f.fault||'',action:f.nextAction||'',trigger:attempt.answered&&attempt.contentComplete&&validResponse(q,q.correctAnswer)&&!attempt.correct?'wrong':d.committed.mode==='guess'||d.committed.mode==='remembered'?'guess':d.committed.seconds>90&&teachingModule(q.module)==='资料分析'?'slow':'unstable',originalMethod:f.originalMethod||d.committed.ownMethod||'',alternativeMethod:f.alternativeMethod||''};const base=structuredClone(raw()),original=base.wrongQuestions.find(x=>x.id===q.id);for(const field of ['imageAnswerSafe','contentConfirmed','materialRequired','materialMismatch','materialSuspect','wholeCoverage'])if(q[field]!==undefined)original[field]=structuredClone(q[field]);let next=session.kind==='rescreen'?recordRescreenReview(base,q.id,attempt):recordOriginalReview(base,q.id,attempt);const comparisonErrors=validateComparison(f);if(comparisonErrors.length)throw Error(comparisonErrors[0]);const saved=next.wrongQuestions.find(x=>x.id===q.id);saved.module=f.module;if(f.point?.trim())saved.point=f.point.trim();Object.assign(saved,topicIdentity(saved));if(f.methodCardKey!==undefined)saved.methodCardKey=f.methodCardKey;if(session.kind!=='rescreen'||f.deep)saved.workbenchReview={attemptId:d.attemptId,backgroundImageId:d.backgroundImageId||null,fields:structuredClone(f),submitted:structuredClone(d.committed),updatedAt:new Date().toISOString()};const records=session.kind==='rescreen'?next.rescreenRecords:next.reviewRecords,log=records.find(r=>r.attemptId===d.attemptId);log.answer=d.committed.answer;log.answerMode=d.committed.mode;log.review={...review,...topicIdentity(saved),causeId:topicPlan(saved.module,saved.point)?.causes.find(c=>c.categoryTitle===review.cause&&c.label===review.calcCause)?.id||''};log.process=structuredClone(f);log.preAnswerEvidence={reason:d.committed.reason,hasInk:d.committed.hasInk};log.ink=ink?.getSnapshot()||null;log.questionInk=questionInk?.getSnapshot()||null;await ctx.saveArchive(next);await ctx.onSaved?.({question:saved,attempt,review,deep:f.deep});try{localStorage.removeItem(key(q.id));}catch{}const nextIndex=session.index+1,ids=session.ids,kind=session.kind,payload={question:saved,attempt,review};stop();try{localStorage.removeItem(`zhijin.ink.v1:${encodeURIComponent(`${q.id}:${d.attemptId}`)}`);localStorage.removeItem(`zhijin.question-ink.v1:${encodeURIComponent(`${q.id}:${d.attemptId}`)}`);}catch{}session=null;owner=null;modal.classList.remove('redo-modal');if(transfer){modal.close();ctx.openTransfer?.(payload);}else if(nextIndex<ids.length)open(ids,nextIndex,kind);else {modal.close();ctx.notify(kind==='rescreen'?(log.result==='reset'?'本轮已打回待复盘，请重新独立推导并走完闭环。':log.passed?'重刷通过，原三关状态与到期日保持不变。':'本次仅保存重刷记录，尚未通过独立验证。'):'本组已保存。原题复习与新题验证分别记录。');}}
  async function handleClick(event){const b=event.target.closest('[data-redo]');if(!b||busy)return;const action=b.dataset.redo;try{if(action==='pane'){rememberView();session.draft.view.mobilePane=b.dataset.pane;owner.dataset.mobilePane=b.dataset.pane;qsel(`.rw-${b.dataset.pane}`).scrollTop=session.draft.view[b.dataset.pane+'Top']||0;owner.querySelectorAll('[data-redo="pane"]').forEach(x=>x.setAttribute('aria-pressed',String(x.dataset.pane===b.dataset.pane)));persist();}if(action==='answer'&&!session.draft.committed){const current=session.draft.fields.answer||'';session.draft.fields.answer=responseType(question())==='multiple'?(current.includes(b.dataset.answer)?current.replace(b.dataset.answer,''):current+b.dataset.answer).split('').sort().join(''):b.dataset.answer;qsel('.rw-answer-row').querySelectorAll('[data-redo="answer"]').forEach(x=>{const chosen=session.draft.fields.answer.includes(x.dataset.answer);x.classList.toggle('primary',chosen);x.classList.toggle('secondary',!chosen);x.setAttribute('aria-pressed',String(chosen));});qsel('[data-rw-choice]').textContent=`本次已选 ${session.draft.fields.answer||'无'}，提交前仍可调整。`;persist();}if(action==='inspect-images'){session.draft.viewImages=true;persist();render();}if(action==='section'){const section=qsel(`[data-rw-section="${b.dataset.section}"]`);if(section?.tagName==='DETAILS')section.open=true;section?.scrollIntoView({block:'start',behavior:'smooth'});}if(action==='annotate')questionInk?.setAnnotating(true);if(['repair','repair-options','repair-crop'].includes(action)){saveFields();const id=session.id;if(!session.draft.committed){session.draft.repairExposed=true;session.draft.fields.mode='hinted';persist();}modal.close();if(ctx.openQuestion)ctx.openQuestion(id,action==='repair-options'?{section:'options',returnTo:'workbench'}:action==='repair-crop'?{section:'crop',returnTo:'workbench'}:{section:'material',returnTo:'workbench'});else ctx.notify('请返回题库，编辑此题补齐材料、题干与选项。');}if(action==='topic'){saveFields();session.draft.fields.point=b.dataset.topic;qsel('[name="point"]').value=b.dataset.topic;qsel('[data-rw-causes]').innerHTML=causesHtml(question());owner.querySelectorAll('[data-redo="topic"]').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));persist();}if(action==='commit')commit();if(action==='pause'){saveFields();modal.close();}if(action==='save'||action==='transfer'){busy=true;b.disabled=true;await save(action==='transfer');}if(action==='copy-source'){const q=question(),c=resolveQuestionContent(raw(),q),value=[c.material.text,c.stem.text,...c.options.filter(o=>o.text).map(o=>`${o.letter}. ${o.text}`)].filter(Boolean).join('\n');try{await navigator.clipboard.writeText(value);ctx.notify('题干与选项已复制，可到粉笔搜索。');}catch{ctx.notify('复制未成功，请在左侧长按选择题干文字。');}}if(action==='download-source'){const q=question(),id=q.questionImageId||q.combinedImageId||q.stemImageId||sourceImages(q)[0],uri=raw()._images?.[id]||raw().images?.[id];if(uri){const a=document.createElement('a');a.href=uri;a.download='原题-'+(q.qno||'截图')+'.png';a.click();}else throw Error('当前原图缺失，请先补图。');}if(action==='capture-learning'){saveFields();const q=question(),payload={...q,workbenchDraft:structuredClone(session.draft.fields)};modal.close();ctx.captureLearning?.(payload);}if(action==='comparison-prompt'){saveFields();const prompt=comparisonPrompt(question(),resolveQuestionContent(raw(),question()),session.draft.fields);qsel('[data-comparison-prompt]').innerHTML=`<label class="rw-field"><span>可复制的提问</span><textarea readonly rows="8">${esc(prompt)}</textarea></label>${button('复制提问','comparison-copy','','primary')}`;}if(action==='comparison-copy'){const field=qsel('[data-comparison-prompt] textarea');try{await navigator.clipboard.writeText(field.value);ctx.notify('提问已复制，请自行附上必要原图。');}catch{field.select();ctx.notify('请长按选中文本复制。');}}if(action==='methods-inline'){const target=qsel('[data-rw-methods]');target.innerHTML=methodsContent(teachingModule(question().module));bindMethods(target);}if(action==='background'){session.draft.view={...session.draft.view,mobilePane:'working'};owner.dataset.mobilePane='working';owner.querySelectorAll('[data-redo="pane"]').forEach(x=>x.setAttribute('aria-pressed',String(x.dataset.pane==='working')));const uri=raw()._images?.[b.dataset.image]||raw().images?.[b.dataset.image];if(uri){session.draft.backgroundImageId=b.dataset.image;ink.setBackground(uri);qsel('.rw-ink-details').open=true;persist();qsel('[data-rw-ink]').scrollIntoView({block:'nearest'});}}if(action==='zoom'){const uri=raw()._images?.[b.dataset.image]||raw().images?.[b.dataset.image];if(uri){qsel('.rw-zoom').hidden=false;const img=qsel('.rw-zoom img');img.src=uri;img.style.width='100%';img.dataset.zoom='100';}}if(action==='zoom-close')qsel('.rw-zoom').hidden=true;if(action==='zoom-in'||action==='zoom-out'){const img=qsel('.rw-zoom img'),zoom=Math.max(50,Math.min(400,Number(img.dataset.zoom)+(action==='zoom-in'?25:-25)));img.dataset.zoom=zoom;img.style.width=`${zoom}%`;}}catch(error){setError(error.message);}finally{busy=false;if(b.isConnected)b.disabled=false;}}
  function restoreInk(payload){
    if(!payload?.draft?.attemptId)return;
    try{for(const [field,prefix] of [['ink','zhijin.ink.v1:'],['questionInk','zhijin.question-ink.v1:']]){const storageKey=prefix+encodeURIComponent(`${payload.questionId}:${payload.draft.attemptId}`);if(payload[field])localStorage.setItem(storageKey,JSON.stringify(payload[field]));else localStorage.removeItem(storageKey);}}
    catch{ctx.notify('未能在此设备恢复画布，请保留原设备草稿。');}
  }
  function validDraft(draft){return draft?.version===1&&typeof draft.attemptId==='string'&&draft.fields&&typeof draft.fields==='object'&&!Array.isArray(draft.fields);}
  function open(ids,index=0,kind='original'){
    close();const valid=ids.filter(id=>raw().wrongQuestions.some(q=>q.id===id));if(!valid[index]){ctx.notify('当前没有可重做的题目');return;}
    const id=valid[index];let draft;try{draft=JSON.parse(localStorage.getItem(key(id)));}catch{}
    const remote=ctx.loadDraft?.(id);if(validDraft(remote?.draft)&&(!validDraft(draft)||String(remote.updatedAt||remote.draft.updatedAt||'')>String(draft.updatedAt||''))){draft=structuredClone(remote.draft);restoreInk(remote);kind=remote.kind||kind;}
    if(draft&&[...(raw().reviewRecords||[]),...(raw().rescreenRecords||[])].some(r=>r.attemptId===draft.attemptId))draft=null;
    if(validDraft(draft)){const storedKind=draft.kind||(remote?.draft?.attemptId===draft.attemptId?remote.kind:'original');if(storedKind!==kind)ctx.notify('发现未完成草稿，按原流程继续，不把这轮作答改记为另一种复习。');kind=storedKind==='rescreen'?'rescreen':'original';}
    if(kind==='rescreen'&&!isRescreenEligible(raw().wrongQuestions.find(q=>q.id===id))){ctx.notify('本题尚未进入有效闭环，请先完成待复盘。原草稿保持不变。');return;}
    if(!validDraft(draft))draft={version:1,kind,attemptId:crypto.randomUUID(),elapsedMs:0,fields:{},committed:null};
    session={id,ids:valid,index,kind,draft};render();
  }
  function resumeDraft(payload){
    if(!payload?.questionId||!validDraft(payload.draft)||!raw().wrongQuestions.some(q=>q.id===payload.questionId)){ctx.notify('草稿题目不存在或格式无效，原资料保持不变。');return;}
    if([...(raw().reviewRecords||[]),...(raw().rescreenRecords||[])].some(r=>r.attemptId===payload.draft.attemptId)){ctx.notify('该轮复盘已保存，请开始新的独立重做。');return;}
    if(payload.kind==='rescreen'&&!isRescreenEligible(raw().wrongQuestions.find(q=>q.id===payload.questionId))){ctx.notify('本题已回到待复盘，请按原题复习重新开始；旧草稿保留。');return;}
    close();restoreInk(payload);session={id:payload.questionId,ids:[payload.questionId],index:0,kind:payload.kind==='rescreen'?'rescreen':'original',draft:structuredClone(payload.draft)};render();
  }
  function methodsContent(module=''){return methodKnowledgeHTML(module);}
  function bindMethods(host){
    return bindMethodKnowledge(host,{questions:()=>raw().wrongQuestions,canApply:()=>Boolean(session?.draft.committed),onUse:use=>{saveFields();const f=session.draft.fields;if(use.dataset.cardKey&&teachingModule(question().module)!=='资料分析'){ctx.notify('该卡属于资料分析，请核对当前题目模块后再关联。');return;}f.chosenMethod=use.dataset.methodUse;if(use.dataset.cardKey){f.methodCardKey=use.dataset.cardKey;const selector=qsel('[name="methodCardKey"]');if(selector)selector.value=f.methodCardKey;qsel('[data-rw-linked-card]').innerHTML=methodHtml(ZL_METHOD_CARDS.find(c=>c.key===f.methodCardKey));}const choice=qsel('[name="chosenMethod"]');if(![...choice.options].some(o=>o.value===f.chosenMethod))choice.add(new Option(f.chosenMethod,f.chosenMethod));choice.value=f.chosenMethod;persist();use.textContent='已带入 · 请补充本题适用依据';ctx.notify('已带入方法名称；请结合本题补充解法与适用条件。');},onPractice:ids=>{if(session)persist();if(ids.length)open(ids);},onQuestion:id=>{if(session)persist();open([id]);}});
  }
  function openMethods(target){if(session&&!session.draft.committed){ctx.notify('请先完成独立作答；方法提示会在提交后开放。');return;}close();ctx.openModal('方法知识库 · 沿考点学习',methodsContent(target?.module||''));modal.classList.add('redo-modal');const library=bindMethods(modal);const node=target&&resolveTopic(target.module,target.point);if(node)library.showTopic(node.id);}
  return {open,close,openMethods,exportDraft,resumeDraft};
}
