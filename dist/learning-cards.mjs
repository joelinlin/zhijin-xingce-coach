import { todayKey } from './engine.mjs';
import { collectionValues, collectionPage, filterLearningCards, normalizePageSize, pageSizeSelect } from './collection-filters.mjs';

const keys = { words: 'wordNotes', knowledge: 'knowledgeCards' };
const logKeys = { words: 'wordNoteReviews', knowledge: 'knowledgeCardReviews' };
const clean = value => typeof value === 'string' ? value.trim() : '';
const date = value => { const parsed = new Date(`${value}T00:00:00Z`); return /^\d{4}-\d{2}-\d{2}$/.test(value || '') && !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value; };
const plus = (value, days) => { const d = new Date(`${value}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };
const id = () => crypto.randomUUID();
function entries(archive, kind) {
  if (!keys[kind]) throw Error('请选择词语积累或知识卡');
  const value = archive[keys[kind]];
  if (value !== undefined && !Array.isArray(value)) throw Error('原积累本格式待核对，未覆盖原数据');
  return value || [];
}
function fieldsFor(kind, values) {
  const fields = Object.fromEntries(['term','meaning','prompt','answer','context','contrast','source','sourceDate','module','category'].map(key => [key, clean(values[key])]));
  if (kind === 'words' && (!fields.term || !fields.meaning)) throw Error('请填写词语和本次确认的词义／用法');
  if (kind === 'knowledge' && (!fields.prompt || !fields.answer)) throw Error('请填写问题和核对后的答案');
  if (fields.sourceDate && !date(fields.sourceDate)) throw Error('依据日期格式不正确');
  fields.questionIds = [...new Set((values.questionIds || []).filter(value => typeof value === 'string' && value))];
  return fields;
}
export function saveLearningCard(archive, kind, values, now = todayKey()) {
  const all = entries(archive, kind), fields = fieldsFor(kind, values), old = all.find(card => card.id === values.id);
  const result = structuredClone(archive), next = [...entries(result, kind)];
  const changed = old && ['term','meaning','prompt','answer','context','contrast'].some(key => clean(old[key]) !== fields[key]);
  const card = { ...old, ...fields, id: old?.id || values.id || id(), kind, createdAt: old?.createdAt || now, updatedAt: now,
    stage: changed ? 0 : old?.stage || 0, nextReview: changed ? now : old?.nextReview || now, lastReviewAt: old?.lastReviewAt || null };
  if (old) next[next.findIndex(item => item.id === old.id)] = card; else next.unshift(card);
  result[keys[kind]] = next;
  return { archive: result, card };
}
export function recordCardRecall(archive, kind, cardId, attempt) {
  const all = entries(archive, kind), card = all.find(item => item.id === cardId);
  if (!card) throw Error('未找到这张积累卡');
  if (!attempt?.id || !date(attempt.date) || typeof attempt.recalled !== 'boolean' || typeof attempt.spokenBeforeReveal !== 'boolean') throw Error('回忆记录不完整');
  const previous = archive[logKeys[kind]] || [];
  if (!Array.isArray(previous)) throw Error('原回忆日志格式待核对，未覆盖原数据');
  const duplicate = previous.find(log => log.id === attempt.id);
  if (duplicate) { if (duplicate.cardId !== cardId) throw Error('回忆记录已属于另一张卡'); return structuredClone(archive); }
  const result = structuredClone(archive), target = result[keys[kind]].find(item => item.id === cardId);
  const response = clean(attempt.responseBeforeReveal), independent = !!response || attempt.spokenBeforeReveal;
  const passed = attempt.recalled && independent;
  const intervalReady = !target.nextReview || target.nextReview <= attempt.date;
  if (!passed) { target.stage = 0; target.nextReview = plus(attempt.date, 1); }
  else if (intervalReady) { target.stage = Math.min(3, (target.stage || 0) + 1); target.nextReview = plus(attempt.date, [1,3,7][target.stage - 1]); }
  target.lastReviewAt = attempt.date;
  result[logKeys[kind]] = [...previous, { id: attempt.id, cardId, date: attempt.date, responseBeforeReveal: response,
    spokenBeforeReveal: attempt.spokenBeforeReveal, recalled: attempt.recalled, passed, intervalReady, stage: target.stage }];
  return result;
}
export function reviewWordCandidates(question) {
  const fields=question?.workbenchDraft||question?.workbenchReview?.fields||{};
  if(!/填空|成语|实词|词义/.test(fields.point||question?.point||''))return [];
  const options=Array.isArray(question?.options)?question.options:[];
  return [...new Set(options.filter(x=>typeof x==='string').flatMap(x=>x.replace(/^[A-D][.、．]\s*/, '').split(/[\s、，,／/；;]+/)).filter(x=>/^[\p{Script=Han}]{2,12}$/u.test(x)))];
}
export function learningCardSeed(kind, existing = {}, question = null) {
  const fields = question?.workbenchDraft || question?.workbenchReview?.fields || {}, word = kind === 'words';
  return { ...existing, context: existing.context ?? question?.stem ?? '',
    source: existing.source ?? (question?.sourceUrl || question?.paper || ''), sourceDate: existing.sourceDate || '',
    module: existing.module || question?.module || (word ? '言语理解' : '政治理论与常识'),
    meaning: existing.meaning ?? fields.step_meaning ?? '',
    prompt: existing.prompt ?? question?.stem ?? '', answer: existing.answer ?? fields.step_knowledge ?? '',
    contrast: existing.contrast ?? fields.step_contrast ?? fields.fault ?? '',
    questionIds: [...new Set([...(existing.questionIds || []), ...(question?.id ? [question.id] : [])])] };
}

const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const input = (label, name, value = '', type = 'text') => `<label class="field"><span>${esc(label)}</span><input name="${name}" type="${type}" value="${esc(value)}"></label>`;
const area = (label, name, value = '', required = false) => `<label class="field full-width"><span>${esc(label)}</span><textarea name="${name}" rows="3" ${required?'required':''}>${esc(value)}</textarea></label>`;
const btn = (label, action, attrs = '', primary = false) => `<button class="btn ${primary?'primary':'secondary'}" type="button" data-learning="${action}" ${attrs}>${label}</button>`;
function sourceHtml(card) {
  let url = ''; try { const parsed = new URL(card.source); if (['https:','http:'].includes(parsed.protocol)) url = parsed.href; } catch {}
  return `<p class="hint">依据：${esc(card.source || '待补来源')}${card.sourceDate ? ` · 适用／核对日期 ${esc(card.sourceDate)}` : ''}</p>${url ? `<a class="btn ghost small" href="${esc(url)}" target="_blank" rel="noopener noreferrer">打开已保存的依据</a>` : ''}`;
}
export function createLearningCards(ctx) {
  let currentKind = 'words', returnQuestionId = null;
  const filters={words:{query:'',category:'all',module:'all',scope:'all',page:1,size:10},knowledge:{query:'',category:'all',module:'all',scope:'all',page:1,size:10}};
  const choices=(items,selected)=>items.map(item=>{const [value,label]=Array.isArray(item)?item:[item,item];return `<option value="${esc(value)}" ${value===selected?'selected':''}>${esc(label)}</option>`;}).join('');
  const raw = () => ctx.getArchive();
  function show(title, content) {
    ctx.openModal(title, `<div class="lc-panel">${content}</div>`);
    return document.querySelector('#modal .lc-panel');
  }
  function linkedQuestions(card) {
    const questions = raw().wrongQuestions || [];
    return (card.questionIds || []).map(qid => questions.find(q => q.id === qid)).filter(Boolean);
  }
  function renderList(panel) {
    const filter=filters[currentKind],all=entries(raw(),currentKind),result=collectionPage(filterLearningCards(all,filter,todayKey()),filter.page,filter.size);filter.page=result.page;
    panel.querySelector('[data-lc-list]').innerHTML = `<p class="hint">${result.total} 张${currentKind==='words'?'个人词语卡':'知识卡'}；按复习日期排列，新卡与到期卡优先回忆。记忆表现不能替代新题得分。</p><div class="lc-grid">${result.items.map(card => `<article class="lc-card"><div class="split"><span class="pill muted">${!card.nextReview || card.nextReview<=todayKey()?'待回忆':`下次 ${esc(card.nextReview)}`}</span><span class="pill muted">${esc(card.category||'未分类')}</span></div><h3>${esc(currentKind==='words'?card.term:card.prompt)}</h3>${card.context?`<p class="lc-context">${esc(card.context)}</p>`:''}<p class="hint">${esc(card.module||'模块待补')} · ${linkedQuestions(card).length}道关联原题 · 已完成 ${card.stage||0} 级回忆</p><div class="backup-actions">${btn('先回忆再核对','review',`data-id="${esc(card.id)}"`,true)}${btn('编辑积累','edit',`data-id="${esc(card.id)}"`)}</div></article>`).join('') || `<p class="notice">${all.length?'没有符合条件的积累卡，试试其他关键词或重置筛选。':'暂无积累卡。可以从复盘后的原题带入语境，也可直接新建。'}</p>`}</div><div class="pagination">${btn('上一页','page',`data-page="${result.page-1}" ${result.page===1?'disabled':''}`)}<span>第 ${result.page} / ${result.pages} 页 · 共 ${result.total} 张</span>${btn('下一页','page',`data-page="${result.page+1}" ${result.page===result.pages?'disabled':''}`)}${pageSizeSelect('data-lc-page-size',filter.size)}</div>`;
  }
  function open(kind = 'words', keepReturn = false) {
    if (!keepReturn) returnQuestionId = null;
    currentKind = keys[kind] ? kind : 'words';
    let all;try { all=entries(raw(), currentKind); } catch (error) { ctx.notify(error.message); return; }
    const filter=filters[currentKind],categories=collectionValues(all.map(card=>({category:card.category||'未分类'})),'category'),modules=collectionValues(all.map(card=>({module:card.module||'未分类'})),'module');
    if(filter.category!=='all'&&!categories.includes(filter.category))filter.category='all';
    if(filter.module!=='all'&&!modules.includes(filter.module))filter.module='all';
    const panel = show(currentKind==='words'?'个人词语积累本':'政治与常识 · 问答知识卡', `<p class="notice">${currentKind==='words'?'保留原语境、词义侧重与易混项。先回忆再对照释义。':'一个问题、一个核对后的答案和依据。法律、时政请保留适用日期，不自动生成或核实知识。'}</p><div class="backup-actions">${returnQuestionId&&ctx.resumeQuestion?btn('返回刚才的复盘草稿','resume-question','',true):''}${btn('新建积累卡','new','',true)}${btn(currentKind==='words'?'切换知识卡':'切换词语本','switch')}</div><div class="filters"><input aria-label="搜索个人积累" data-lc-search value="${esc(filter.query)}" placeholder="搜索词语、语境、易混项或来源"><select aria-label="积累卡分类" data-lc-category>${choices([['all','全部主题分类'],...categories],filter.category)}</select><select aria-label="积累卡模块" data-lc-module>${choices([['all','全部模块'],...modules],filter.module)}</select><select aria-label="积累卡范围" data-lc-scope>${choices([['all','全部积累'],['due','到期与新卡'],['learning','仍在回忆'],['remembered','完成三级回忆']],filter.scope)}</select>${btn('重置筛选','reset')}</div><div data-lc-list></div>`);
    renderList(panel);
    panel.addEventListener('input', event => { if (event.target.matches('[data-lc-search]')) {filter.query=event.target.value;filter.page=1;renderList(panel);} });
    panel.addEventListener('change', event => { for(const name of ['scope','category','module'])if(event.target.matches(`[data-lc-${name}]`)){filter[name]=event.target.value;filter.page=1;renderList(panel);} if(event.target.matches('[data-lc-page-size]')){filter.size=normalizePageSize(event.target.value);filter.page=1;renderList(panel);} });
    panel.addEventListener('click', event => {
      const b = event.target.closest('[data-learning]'); if (!b||b.disabled) return;
      if (b.dataset.learning==='resume-question') ctx.resumeQuestion?.(returnQuestionId);
      if (b.dataset.learning==='new') edit();
      if (b.dataset.learning==='switch') open(currentKind==='words'?'knowledge':'words',true);
      if (b.dataset.learning==='edit') edit(entries(raw(),currentKind).find(card=>card.id===b.dataset.id));
      if (b.dataset.learning==='review') recall(b.dataset.id);
      if (b.dataset.learning==='page') {filter.page=Number(b.dataset.page);renderList(panel);panel.querySelector('[data-lc-list]').scrollIntoView({block:'start'});}
      if (b.dataset.learning==='reset') {Object.assign(filter,{query:'',category:'all',module:'all',scope:'all',page:1});open(currentKind,true);}
    });
  }
  function edit(existing = {}, question = null) {
    const kind = currentKind, word = kind === 'words', card = learningCardSeed(kind, existing, question),candidates=word&&!existing.id?reviewWordCandidates(question):[];
    const panel = show(word?'从语境留下一个词语区分':'保存可回忆的知识问答', `<p class="hint">${question?'原题语境和来源已经带入，请核对。':'填写你已核对的内容；程序不会自动编造释义或知识答案。'}${existing.id?'修改核心内容后会重新进入回忆，历史记录仍保留。':''}</p>${candidates.length?`<section class="notice"><strong>本题选项中的词语候选</strong><p class="hint">点选带入，再核对词义和主题分类；不自动判断词性、正确词或释义，也不会直接收录。</p><div class="backup-actions">${candidates.map(term=>btn(esc(term),'use-word',`data-term="${esc(term)}"`)).join('')}</div></section>`:''}<form id="learning-card-form"><div class="form-grid">${word ? `${input('词语／成语','term',card.term)}${area('核对后的词义、用法与侧重','meaning',card.meaning,true)}` : `${area('遮住答案时要回答的问题','prompt',card.prompt,true)}${area('核对后的简短答案','answer',card.answer,true)}`}${input('主题分类（如成语·条件变化、实词·程度，或法律·行政法）','category',card.category)}${input('所属模块','module',card.module)}${area('原题语境／例句','context',card.context)}${area('易混项及区分依据','contrast',card.contrast)}${input('来源／链接','source',card.source)}${input('依据适用或核对日期（可待补）','sourceDate',card.sourceDate,'date')}</div><p class="hint">关联原题 ${card.questionIds.length} 道。只保留用户确认的信息；时政、法律依据日期待补时，不显示“已核实”。</p><p class="form-error" role="alert"></p><div class="form-actions">${question&&ctx.resumeQuestion?btn('暂不保存，返回复盘','resume-question'):''}${btn('返回积累本','back')}<button class="btn primary" type="submit">保存积累卡</button></div></form>`);
    panel.querySelectorAll('[data-learning="use-word"]').forEach(button=>button.onclick=()=>{const field=panel.querySelector('[name="term"]');field.value=button.dataset.term;field.focus();});
    panel.querySelector('[data-learning="back"]').onclick = () => open(currentKind,true);
    const resume=panel.querySelector('[data-learning="resume-question"]');if(resume)resume.onclick=()=>ctx.resumeQuestion?.(question.id);
    panel.querySelector('form').onsubmit = async event => {
      event.preventDefault(); const form = event.target, button = form.querySelector('[type="submit"]'); if(button.disabled)return;button.disabled=true;
      try {
        const values={...card,...Object.fromEntries(new FormData(form))};
        const saved=saveLearningCard(raw(),kind,values);
        await ctx.saveArchive(saved.archive);await ctx.onSaved?.({kind,card:saved.card});
        if(panel.isConnected){ctx.notify('积累卡已保存，已安排回忆。');open(kind,true);}
      } catch(error){if(panel.isConnected){form.querySelector('[role="alert"]').textContent=error.message;button.disabled=false;}}
    };
  }
  function recall(cardId) {
    const kind=currentKind,card=entries(raw(),kind).find(item=>item.id===cardId);if(!card){ctx.notify('未找到这张卡');return;}
    const word=kind==='words',attemptId=id();let committed=null,saving=false;
    const panel=show(word?'词语回忆与语境辨析':'知识回忆 · 先答后看', `<p class="pill muted">${word?'先说出词义侧重与易混差别':'先回答问题并说明限定条件'}</p><h3>${esc(word?card.term:card.prompt)}</h3>${card.context?`<p class="lc-context">${esc(card.context)}</p>`:''}<div data-lc-before>${area('本轮回忆（可简写，也可先口述）','recallResponse')}<label class="checklist"><input type="checkbox" name="spoken"><span>我已在揭晓前独立口述答案与区分依据</span></label>${btn('记录本轮回忆，再揭示','reveal','',true)}</div><div data-lc-after hidden></div><p class="form-error" role="alert"></p><div class="backup-actions">${btn('暂不记录，返回','back')}</div>`);
    panel.addEventListener('click',async event=>{
      const b=event.target.closest('[data-learning]');if(!b||b.disabled)return;
      if(b.dataset.learning==='back'){open(currentKind,true);return;}
      if(b.dataset.learning==='reveal'&&!committed){
        committed={responseBeforeReveal:panel.querySelector('[name="recallResponse"]').value,spokenBeforeReveal:panel.querySelector('[name="spoken"]').checked};
        panel.querySelector('[data-lc-before]').hidden=true;const after=panel.querySelector('[data-lc-after]');after.hidden=false;
        after.innerHTML=`<section class="notice"><h4>核对内容</h4><p class="lc-answer">${esc(word?card.meaning:card.answer)}</p>${card.contrast?`<p><b>易混区分：</b>${esc(card.contrast)}</p>`:''}${sourceHtml(card)}</section><p class="hint">提交前的回忆已冻结。选择“能独立回忆”属于本人核对，不代表新题掌握。${committed.responseBeforeReveal.trim()||committed.spokenBeforeReveal?'':'本轮没有独立回忆证据，只能记录未想起。'}</p><div class="backup-actions">${btn('能独立回忆并解释','result',`data-recalled="true" ${committed.responseBeforeReveal.trim()||committed.spokenBeforeReveal?'':'disabled'}`,true)}${btn('未想起／仍混淆','result','data-recalled="false"')}</div>`;
      }
      if(b.dataset.learning==='result'&&committed&&!saving){saving=true;b.disabled=true;
        try{const next=recordCardRecall(raw(),kind,cardId,{id:attemptId,date:todayKey(),...committed,recalled:b.dataset.recalled==='true'});await ctx.saveArchive(next);await ctx.onSaved?.({kind,cardId});if(panel.isConnected){ctx.notify('已记录真实回忆结果，并安排下次复习。');open(kind,true);}}
        catch(error){if(panel.isConnected){panel.querySelector('[role="alert"]').textContent=error.message;saving=false;b.disabled=false;}}
      }
    });
  }
  function capture(question) {
    returnQuestionId=question?.id||null;
    currentKind=/言语/.test(question?.module||'')?'words':'knowledge';
    try{entries(raw(),currentKind);edit({},question);}catch(error){ctx.notify(error.message);}
  }
  return {open,capture};
}
