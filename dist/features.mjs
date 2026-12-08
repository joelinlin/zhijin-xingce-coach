import { EXAM_SCOPES } from './exam-profiles.mjs';
import { createWordLibrary } from './word-library.mjs';
import { collectionValues, collectionPage, normalizePageSize, pageSizeSelect } from './collection-filters.mjs';
import { todayKey, MODULES, validateRecord, validateBackup } from './engine.mjs';
import { parseBatchReport, diagnosticClues, evidenceTasks, evaluateAction } from './study.mjs';
import { getReviewQueue, isRescreenEligible, addQuestions, mergeArchives } from './repetition.mjs';
import { readStudyFiles } from './import-files.mjs';
import { calculationItem, calculationChoiceItem, CALCULATION_TYPES, CALCULATION_STRATEGIES, prepareFindingItem, gradeDrillItem, summarizeDrill, importedCalculationItems, sampleDrillItems } from './drills.mjs';
import { createInkCanvas } from './ink-canvas.mjs';
import { capabilityMatrix, detectMode } from './capability-config.mjs';
import { createQuestionCapture } from './question-capture.mjs';
import { createReviewInsights, reviewInsights } from './review-insights.mjs';
import { linkReviewAction } from './coaching-link.mjs';
import { createLearningCards } from './learning-cards.mjs';
import { createReviewDraftBridge } from './review-drafts.mjs';
import { returnTrainingMistakes, findTrainingQuestion, linkTrainingQuestion } from './training-return.mjs';

export function createStudyFeatures(ctx){
  const {esc,button,field,select,area,check,options,empty,header,openModal,notify,uuid,pushContext,clearContext,closeModal}=ctx;
  const $=s=>document.querySelector(s),S=()=>ctx.state(),L=()=>ctx.legacy();
  const raw=()=>L()?.raw||{version:'4.1.3',wrongQuestions:[],reviewRecords:[],findRecords:[],trainRecords:[],rescreenRecords:[],idioms:[],_images:{}};
  let queueExam='',mode='due',module='all',point='',cause='',detail='',queuePage=1,queuePageSize=10,findBank=null,drill=null,batch=null,ocrController=null,drillTimer=null,drillOwner=null,pendingTrainingCapture=null;
  const draftFilters={query:'',module:'all',status:'all',page:1,size:10},inboxFilters={query:'',module:'all',kind:'all',status:'all',page:1,size:10};
  const matchesCollection=(query,values)=>String(query||'').trim().toLowerCase().split(/\s+/).filter(Boolean).every(term=>values.join(' ').toLowerCase().includes(term));
  const pager=(result,attribute,size=10)=>`<div class="pagination"><button type="button" class="btn secondary" ${attribute}="${result.page-1}" ${result.page===1?'disabled':''}>上一页</button><span>第 ${result.page} / ${result.pages} 页 · 共 ${result.total} 条</span><button type="button" class="btn secondary" ${attribute}="${result.page+1}" ${result.page===result.pages?'disabled':''}>下一页</button>${pageSizeSelect(`data-page-size="${attribute}"`,size)}</div>`;
  function stopDrillTimer(){if(drillTimer!==null)clearInterval(drillTimer);drillTimer=null;}
  let drillInk=null;
  function stopDrill(){stopDrillTimer();drillInk?.destroy();drillInk=null;drillOwner=null;drill=null;}
  const modal=$('#modal');
  modal.addEventListener('close',stopDrill);
  new MutationObserver(()=>{if(drillOwner&&(!modal.open||!drillOwner.isConnected))stopDrill();}).observe(modal,{childList:true,subtree:true,attributes:true,attributeFilter:['open']});
  window.addEventListener('hashchange',stopDrill);
  window.addEventListener('pagehide',stopDrill);
  const known=()=>S().records;
  const mark=(label,action,extra='',style='secondary')=>button(label,`study:${action}`,extra,style);
  const finish=label=>`<div class="form-error" role="alert"></div><div class="form-actions">${button('取消','close')}<button class="btn primary" type="submit">${label}</button></div>`;
  async function persistArchive(next){await ctx.saveArchive(next);ctx.render();}
  async function loadBanks(){if(!findBank)findBank=await fetch('./data/find-bank.json').then(r=>{if(!r.ok)throw Error('找数素材暂未加载');return r.json();});}
  function priorities(){return evidenceTasks(known(),S().reviews,raw(),S().profile,S().exam,new Date());}
  function draftEntries(){
    const finished=new Set([...(raw().reviewRecords||[]),...(raw().rescreenRecords||[])].map(r=>r.attemptId));
    return raw().wrongQuestions.map(question=>{
      let payload=draftBridge.load(question.id),local;
      try{local=JSON.parse(localStorage.getItem(`zhijin.redo.draft.v1:${question.id}`));}catch{}
      if(local?.attemptId&&!finished.has(local.attemptId)&&(!payload||String(local.updatedAt||'')>String(payload.updatedAt||''))){payload={questionId:question.id,kind:payload?.kind||'original',draft:local,updatedAt:local.updatedAt};for(const [field,prefix] of [['ink','zhijin.ink.v1:'],['questionInk','zhijin.question-ink.v1:']])try{payload[field]=JSON.parse(localStorage.getItem(prefix+encodeURIComponent(`${question.id}:${local.attemptId}`)));}catch{}}
      return payload?.draft?.attemptId&&!finished.has(payload.draft.attemptId)?{question,payload}:null;
    }).filter(Boolean).sort((a,b)=>String(b.payload.updatedAt||'').localeCompare(String(a.payload.updatedAt||'')));
  }
  const trainingNumbers=record=>[...new Set(['wrongQuestions','blankQuestions','guessQuestions','slowQuestions'].flatMap(key=>String(record[key]||'').split(/[\s,，、;；]+/).filter(Boolean).map(Number)))].filter(n=>Number.isInteger(n)&&n>0&&n<=record.total).sort((a,b)=>a-b);
  function taskPanel(){
    const drafts=draftEntries(),words=raw().wordNotes||[],knowledge=raw().knowledgeCards||[],due=cards=>cards.filter(c=>!c.nextReview||c.nextReview<=todayKey()).length;
    const pending=known().filter(r=>r.exam===S().exam).reduce((n,r)=>n+trainingNumbers(r).filter(q=>!findTrainingQuestion(raw(),r.id,q)).length,0);
    return `<section class="card study-continuity"><div class="card-header"><h2>接着上次继续</h2><span class="hint">题目、草稿与个人积累</span></div><div class="card-body module-grid"><article class="entry-card"><h3>复盘草稿 <span class="count-badge ${drafts.length?'':'count-badge-zero'}">${drafts.length}</span></h3><p class="hint">保存本轮答案、归因与笔迹；同一账号可接着做。</p>${mark(drafts.length?'查看并继续草稿':'查看草稿','drafts','','secondary small')}</article><article class="entry-card"><h3>训练错题回流 <span class="count-badge ${pending?'':'count-badge-zero'}">${pending}</span></h3><p class="hint">${pending?`${pending}道已登记异常题尚未关联原题。`:'找数、计算和外部训练的错题统一收回。'}先收齐题面，再独立重做。</p>${mark('打开回流清单','training-inbox','','secondary small')}</article><article class="entry-card"><h3>个人词语／知识卡</h3><p class="hint">词语 <span class="count-inline">${words.length}</span> 张（待回忆 <span class="count-inline">${due(words)}</span>） · 知识 <span class="count-inline">${knowledge.length}</span> 张（待回忆 <span class="count-inline">${due(knowledge)}</span>）</p><div class="backup-actions">${mark('我的积累卡','personal-words','','secondary small')}${mark('知识问答卡','knowledge-cards','','secondary small')}</div></article></div></section>`;
  }
  function openDrafts(){
    const entries=draftEntries(),filter=draftFilters;
    openModal('复盘草稿 · 接着上次继续',`<p class="notice" data-draft-sync>${esc(ctx.syncStatus?.()||'草稿先保存本机，联网后随学习记录同步。')}。跨设备请使用同一账号；未上传的本机修改不会自动出现在另一台设备。</p><div class="filters"><input data-draft-query value="${esc(filter.query)}" aria-label="搜索复盘草稿" placeholder="搜索题干、试卷、考点"><select data-draft-filter="module" aria-label="草稿模块">${options([['all','全部模块'],...collectionValues(entries.map(e=>e.question),'module')],filter.module)}</select><select data-draft-filter="status" aria-label="草稿进度">${options([['all','全部进度'],['answering','尚未提交作答'],['attributing','作答后待归因']],filter.status)}</select><button class="btn secondary" type="button" data-draft-reset>重置筛选</button></div><div data-draft-results></div><div class="backup-actions">${button('立即同步','sync')}${button('关闭','close')}</div>`);
    const panel=$('[data-draft-results]');
    function draw(){const rows=entries.filter(({question:q,payload:p})=>(filter.module==='all'||q.module===filter.module)&&(filter.status==='all'||filter.status===(p.draft.committed?'attributing':'answering'))&&matchesCollection(filter.query,[q.paper,q.stem,q.module,q.point])),result=collectionPage(rows,filter.page,filter.size);filter.page=result.page;panel.innerHTML=`<div class="review-list" data-draft-list>${result.items.map(({question:q,payload:p})=>`<article class="review-card"><span class="pill muted">${p.draft.committed?'已作答 · 待完成归因':'尚未提交独立作答'}</span><h3>${esc(q.paper||'个人题目')} · 第${esc(q.qno||'—')}题</h3><p class="hint">${esc(q.module)} · ${esc(q.point||'考点待补')}</p><p>${esc(String(q.stem||'图片题').slice(0,90))}</p><p class="hint">最近保存：${esc(p.updatedAt?new Date(p.updatedAt).toLocaleString('zh-CN'):'时间未记录')}</p>${mark('继续这份草稿','resume-draft',`data-id="${esc(q.id)}"`,'primary')}</article>`).join('')||`<p class="notice">${entries.length?'没有符合条件的草稿，请调整或重置筛选。':'当前没有未完成的复盘草稿。重做时选择“暂存”后，可从这里继续。'}</p>`}</div>${pager(result,'data-draft-page',filter.size)}`;}
    draw();panel.addEventListener('change',event=>{if(event.target.matches('[data-page-size]')){filter.size=normalizePageSize(event.target.value);filter.page=1;draw();}});$('[data-draft-query]').oninput=event=>{filter.query=event.target.value;filter.page=1;draw();};
    modal.querySelectorAll('[data-draft-filter]').forEach(el=>el.onchange=()=>{filter[el.dataset.draftFilter]=el.value;filter.page=1;draw();});
    panel.onclick=event=>{const b=event.target.closest('[data-draft-page]');if(b&&!b.disabled){filter.page=Number(b.dataset.draftPage);draw();panel.scrollIntoView({block:'start'});}};
    $('[data-draft-reset]').onclick=()=>{Object.assign(filter,{query:'',module:'all',status:'all',page:1});openDrafts();};
  }
  function openTrainingInbox(){
    const filter=inboxFilters,basic=[...(raw().findRecords||[]).map(r=>({...r,inboxKind:'find'})),...(raw().trainRecords||[]).map(r=>({...r,inboxKind:'calculate'}))].filter(r=>r.items&&r.results?.some(x=>!x.correct||x.qualified===false));
    const rows=[...basic.map(r=>({...r,module:'资料分析',inboxStatus:raw().wrongQuestions.some(q=>q.sourceTrainingId===r.id)?'linked':'pending'})),...known().filter(r=>r.exam===S().exam).map(r=>{const numbers=trainingNumbers(r);return {...r,inboxKind:'report',inboxStatus:!numbers.length?'unknown':numbers.some(n=>!findTrainingQuestion(raw(),r.id,n))?'pending':'linked'};})].sort((a,b)=>String(b.date||'').localeCompare(String(a.date||'')));
    const labels={find:'找数',calculate:'计算',report:'训练报告'};
    openModal('训练错题回流 · 收题后再独立重做',`<p class="notice">已经有题面的练习可直接回流。粉笔报告只有题号与成绩时，需要补材料、题干和选项；不会根据统计数字编造题目。</p><div class="filters"><input data-inbox-query value="${esc(filter.query)}" aria-label="搜索回流训练" placeholder="搜索题源、日期、模块"><select data-inbox-filter="kind" aria-label="回流训练类型">${options([['all','全部训练类型'],...Object.entries(labels)],filter.kind)}</select><select data-inbox-filter="module" aria-label="回流训练模块">${options([['all','全部模块'],...collectionValues(rows,'module')],filter.module)}</select><select data-inbox-filter="status" aria-label="回流收题状态">${options([['all','全部收题状态'],['pending','仍需收题'],['linked','已关联原题'],['unknown','异常题号待补']],filter.status)}</select><button type="button" class="btn secondary" data-inbox-reset>重置筛选</button></div><div data-inbox-results></div><div class="backup-actions">${mark('新增题目／截图','add-question')}${mark('批量添加原题','question-batch')}</div>`);
    const panel=$('[data-inbox-results]');
    function draw(){const result=collectionPage(rows.filter(r=>(filter.kind==='all'||r.inboxKind===filter.kind)&&(filter.module==='all'||r.module===filter.module)&&(filter.status==='all'||r.inboxStatus===filter.status)&&matchesCollection(filter.query,[r.source,r.date,r.module,r.kind,r.topic])),filter.page,filter.size);filter.page=result.page;panel.innerHTML=result.items.map(r=>{const numbers=r.inboxKind==='report'?trainingNumbers(r):[],statusPill=r.inboxStatus==='pending'?'<span class="pill warning">仍需收题</span>':r.inboxStatus==='linked'?'<span class="pill muted">已关联原题</span>':r.inboxStatus==='unknown'?'<span class="pill muted">异常题号待补</span>':'';return `<article class="review-card" data-inbox-record="${esc(r.id)}"><span class="pill muted">${labels[r.inboxKind]}</span>${statusPill}<h4>${esc(r.source||'个人基本功训练')}</h4><p class="hint">${esc(r.date)} · ${esc(r.module)} · ${r.correct}/${r.total}正确</p><div class="backup-actions">${r.inboxKind!=='report'?mark('错题回到独立复盘','drill-return',`data-id="${esc(r.id)}"`,'primary small'):numbers.map(n=>mark(`第${n}题 · ${findTrainingQuestion(raw(),r.id,n)?'继续重做':'收齐原题'}`,'training-question',`data-record="${esc(r.id)}" data-question="${n}"`,'secondary small')).join('')+mark(numbers.length?'补录其他题号':'补录错题题面','training-question',`data-record="${esc(r.id)}"`,'ghost small')}</div></article>`;}).join('')||`<p class="notice">${rows.length?'没有符合条件的回流记录，请调整或重置筛选。':'暂无训练回流记录。先记录训练结果，或直接新增题目。'}</p>`;panel.insertAdjacentHTML('beforeend',pager(result,'data-inbox-page',filter.size));}
    draw();panel.addEventListener('change',event=>{if(event.target.matches('[data-page-size]')){filter.size=normalizePageSize(event.target.value);filter.page=1;draw();}});$('[data-inbox-query]').oninput=event=>{filter.query=event.target.value;filter.page=1;draw();};
    modal.querySelectorAll('[data-inbox-filter]').forEach(el=>el.onchange=()=>{filter[el.dataset.inboxFilter]=el.value;filter.page=1;draw();});
    panel.onclick=event=>{const b=event.target.closest('[data-inbox-page]');if(b&&!b.disabled){filter.page=Number(b.dataset.inboxPage);draw();panel.scrollIntoView({block:'start'});}};
    $('[data-inbox-reset]').onclick=()=>{Object.assign(filter,{query:'',module:'all',kind:'all',status:'all',page:1});openTrainingInbox();};
  }
  function openTrainingReturn(recordId,questionNo){
    const record=known().find(r=>r.id===recordId);if(!record){notify('未找到这组训练记录。');return;}
    const number=Number(questionNo)||'',linked=number&&findTrainingQuestion(raw(),recordId,number);
    if(linked){openOriginal([linked.id]);return;}
    const candidates=raw().wrongQuestions.slice().sort((a,b)=>Number(b.paper===record.source)-Number(a.paper===record.source)||String(b.createdAt||'').localeCompare(String(a.createdAt||''))),filter={query:'',module:'all',page:1,size:10};let selected='';
    openModal('关联原题 · 保留训练来源',`<p>${esc(record.source)} · ${esc(record.module)}</p><p class="notice">选择已有题不会重复收录；尚未收题可拍图或粘贴补齐。请亲自核对材料、题干和选项是否为同一道题。</p><label class="field"><span>这组训练中的原题号</span><input id="training-return-number" type="number" min="1" max="${record.total}" value="${number}" placeholder="1—${record.total}"></label>${candidates.length?`<div class="filters"><input data-return-query aria-label="搜索待关联原题" placeholder="搜索题干、材料、试卷、考点"><select data-return-module aria-label="关联原题模块">${options([['all','全部模块'],...collectionValues(candidates,'module')],'all')}</select><button type="button" class="btn secondary" data-return-reset>重置筛选</button></div><label class="field"><span>关联已经收录的原题（请核对）</span><select id="training-return-existing"></select></label><p class="hint" data-return-summary></p><div data-return-pager></div><div class="backup-actions">${mark('确认同题，独立重做','training-link',`data-record="${esc(recordId)}"`,'primary')}</div>`:''}<div class="backup-actions">${mark('补录这道题的材料／题干／选项','training-capture',`data-record="${esc(recordId)}"`)}${mark('回到回流清单','training-inbox')}</div>`);
    if(!candidates.length)return;
    function draw(){const result=collectionPage(candidates.filter(q=>(filter.module==='all'||q.module===filter.module)&&matchesCollection(filter.query,[q.paper,q.stem,q.material,q.point,q.module,q.qno])),filter.page,filter.size);filter.page=result.page;const choices=[...result.items],chosen=candidates.find(q=>q.id===selected);if(chosen&&!choices.includes(chosen))choices.unshift(chosen);$('#training-return-existing').innerHTML=options([['','请选择原题'],...choices.map(q=>[q.id,`${q.id===selected?'已选 · ':''}${q.paper||'个人题目'} · 第${q.qno||'—'}题 · ${String(q.stem||'图片题').slice(0,50)}`])],selected);$('[data-return-summary]').textContent=`匹配 ${result.total} 道原题${!result.total?'，请调整筛选或补录题面':''}。${selected?'已选择的题目保留，可继续筛选核对。':''}`;$('[data-return-pager]').innerHTML=pager(result,'data-return-page',filter.size);}
    draw();$('[data-return-pager]').addEventListener('change',event=>{if(event.target.matches('[data-page-size]')){filter.size=normalizePageSize(event.target.value);filter.page=1;draw();}});$('#training-return-existing').onchange=event=>{selected=event.target.value;};
    $('[data-return-query]').oninput=event=>{filter.query=event.target.value;filter.page=1;draw();};
    $('[data-return-module]').onchange=event=>{filter.module=event.target.value;filter.page=1;draw();};
    $('[data-return-pager]').onclick=event=>{const b=event.target.closest('[data-return-page]');if(b&&!b.disabled){filter.page=Number(b.dataset.returnPage);draw();}};
    $('[data-return-reset]').onclick=()=>{Object.assign(filter,{query:'',module:'all',page:1});$('[data-return-query]').value='';$('[data-return-module]').value='all';draw();};
  }
  async function capturedQuestion(payload){
    const context=pendingTrainingCapture;pendingTrainingCapture=null;ctx.render();
    // 重做工作台补材料入口：保存后原位重开工作台（草稿由 open() 标准路径恢复，不丢草稿、不丢计时）。
    // 只有确实展开过标准答案区（answerViewed）才降级；仅补题面/裁切/选项图保持原 mode。
    if(!context&&payload.returnTo==='workbench'&&payload.ids?.length===1){
      if(payload.answerViewed){const workbench=await getWorkbench().catch(()=>null);workbench?.markAnswerViewed?.(payload.ids[0]);}
      openOriginal(payload.ids);return;
    }
    // 复盘页补材料：保存后停留复盘页，刷新内容即回到原复盘位置。
    if(!context&&payload.returnTo==='review'){clearContext?.();closeModal?.();ctx.render();return;}
    if(!context||payload.ids?.length!==1)return;
    const captured=raw().wrongQuestions.find(q=>q.id===payload.ids[0]);
    if(captured?.sourceTrainingId!==context.recordId||String(captured?.sourceTrainingQuestion)!==String(context.question))return;
    try{await persistArchive(linkTrainingQuestion(raw(),payload.ids[0],context.recordId,context.question));openOriginal(payload.ids);}
    catch(error){notify(`题目已保存，训练关联待补：${error.message}`);}
  }
  function priorityPanel(){const tasks=priorities();return `<section class="card"><div class="card-header"><h2>下一步，针对具体问题</h2>${mark('进入练习室','practice','','ghost small')}</div><div class="card-body">${tasks.length?tasks.map(t=>`<article class="review-card"><span class="pill ${t.evidenceLevel==='diagnose'?'amber':'blue'}">${t.evidenceLevel==='diagnose'?'先诊断':'有训练证据'}</span><h3>${esc(t.module)} · ${esc(t.topic||'原题复习')}</h3><p>${esc(t.why)}</p><p><strong>现在做：</strong>${esc(t.nextAction)}</p><div class="backup-actions">${t.legacyIds?.length?mark(`复习相关原题（${t.legacyIds.length}题）`,'priority-review',`data-ids="${esc(t.legacyIds.join(','))}"`):mark('记录同类新题验证','priority-record',`data-module="${esc(t.module)}" data-topic="${esc(t.topic)}" data-action-id="${esc(t.actionIds?.[0]||'')}"`)}</div></article>`).join(''):empty('先取得具体训练证据','记录一组新题的考点与结果，或导入旧复盘资料，才能提出具体任务。')}</div></section>`;}
  // 单行只保留 5 个入口（T15 上限）；L1 唯一 primary=继续原题复习，其余收口为 ghost 链接行。
  function libraryToolbar(){return taskPanel()+`<div class="toolbar-row review-tools" role="group" aria-label="学习工具">${mark('继续原题复习','practice','','primary')}${mark('新增题目／截图','add-question','','ghost small')}${mark('方法库与词库','library-menu','','ghost small')}${mark('统计与导出','insights','','ghost small')}${mark('更多工具','tools-menu','','ghost small')}</div>`;}
  function openLibraryMenu(){
    openModal('方法库与词库',`<div class="backup-actions" role="group" aria-label="方法库与词库入口">${mark('方法库与提示卡','methods','','primary')}${mark('成语与实词','words')}${mark('我的积累卡','personal-words')}${mark('知识问答卡','knowledge-cards')}${mark('找数基本功','find')}${mark('计算基本功','calculate')}</div>`,button('关闭','close'));
  }
  function openToolsMenu(){
    // M2：移动端“更多”折叠——补列 4 个低频路由链接（data-action="route" 为既有导航重组，非新功能），当前路由标 active。
    const route=location.hash.slice(1),navItems=[['tactics','模考战术'],['report','周验收'],['history','历史线索'],['plan','学习设置']];
    openModal('更多学习工具',`<div class="nav-modal-group" role="group" aria-label="更多页面">${navItems.map(([id,label])=>`<button type="button" class="nav-link ${route===id?'active':''}" ${route===id?'aria-current="page"':''} data-action="route" data-route="${id}"><span>${label}</span></button>`).join('')}</div><div class="backup-actions" role="group" aria-label="更多学习工具">${mark('批量添加题目','question-batch','','primary')}${mark('诊断线索','diagnostics')}${mark('错因与复习统计','causes')}${mark('复盘草稿','drafts')}${mark('训练错题回流','training-inbox')}${button('学习提醒','reminder-settings')}</div>`,button('关闭','close'));
  }
  const queueFilters=()=>({status:mode,exam:queueExam,...(module==='all'?{}:{module}),...(point?{point}:{}),...(cause?{cause}:{}),...(detail?{detail}:{})});
  function renderPractice(){
    const all=getReviewQueue(raw(),todayKey(),{status:'all',exam:queueExam,...(module==='all'?{}:{module})});
    const queue=getReviewQueue(raw(),todayKey(),queueFilters()),pages=Math.max(1,Math.ceil(queue.length/queuePageSize));queuePageSize=normalizePageSize(queuePageSize);queuePage=Math.min(queuePage,pages);const related=all.filter(x=>mode!=='rescreen'||isRescreenEligible(x.question)).map(x=>x.tags),causeRelated=related.filter(t=>!point||t.point===point),detailRelated=causeRelated.filter(t=>!cause||t.cause===cause);
    return header('PRACTICE ROOM / 把旧积累接着用','今天，该把哪些题练稳。','复盘、关卡复习、找数与词语练习在同一处；每次记录继续保留。',mark('新增题目','add-question','','secondary'))+taskPanel()+`
    <div class="metric-grid"><div class="metric"><span>待复盘</span><strong class="metric-value">${all.filter(x=>x.question.status==='待复盘').length}</strong><span>先复原过程，确认具体问题</span></div><div class="metric"><span>到期原题</span><strong class="metric-value">${all.filter(x=>x.isDue).length}</strong><span>按原进度继续，不要求一次清空</span></div><div class="metric"><span>原题关卡已过</span><strong class="metric-value">${all.filter(x=>x.question.stage>=5||x.question.status==='已掌握').length}</strong><span>仍需未见题和整卷验证</span></div></div>
    <div class="filters">${select('考试档案','queue-exam',[['','全部考试'],...EXAM_SCOPES],queueExam)}${select('复习范围','queue-mode',[['due','到期复习'],['pending','待复盘'],['stubborn','反复出错'],['rescreen','错题重刷'],['all','全部题目']],mode)}${select('模块','queue-module',[['all','全部模块'],...new Set([...MODULES.filter(x=>x!=='整卷模考'),...raw().wrongQuestions.map(x=>x.module)])],module)}${select('考点','queue-point',[['','全部考点'],...new Set(related.map(q=>q.point).filter(Boolean))],point)}${select('错因','queue-cause',[['','全部错因'],...new Set(causeRelated.map(q=>q.cause).filter(Boolean))],cause)}${select('具体错因','queue-detail',[['','全部二级错因'],...new Set(detailRelated.map(q=>q.detail).filter(Boolean))],detail)}</div>
    <div class="practice-actionbar">${mark(mode==='rescreen'?'重刷本组5题':'开始本组5题','queue-start',queue.length?'':'disabled title="当前范围没有可练习的题目"','primary')}</div>
    <div class="toolbar-row practice-l3">${mark('找数基本功','find','','ghost small')}${mark('计算基本功','calculate','','ghost small')}</div>
    ${mode==='rescreen'?'<p class="notice">错题重刷仅包含已进入闭环的原题。独立答对且能复述过程计为重刷通过，不推进三关、不延后原到期日；题面完整且答案已核实的错答（含猜错、记忆错误）保存后打回待复盘。猜对或记忆答对也打回待复盘，不计独立通过；未作答、题面或答案待核对只留记录。</p>':''}<div class="review-list queue-list">${queue.length?queue.slice((queuePage-1)*queuePageSize,queuePage*queuePageSize).map(({question:q,isDue,isStubborn,latestReview})=>`<article class="review-card"><div class="split"><span class="pill ${isStubborn?'amber':'muted'}">${q.stage>=5?'原题关卡通过':q.status==='待复盘'?'待复盘':`第${q.stage}关${isDue?' · 到期':''}`}</span><span class="hint">${esc(q.nextReview||'复盘后安排')}</span></div><h3>${esc(q.module)} · ${esc(q.point||'考点待确认')}</h3><p>${esc(q.paper)} · 第${esc(q.qno||'—')}题</p><p>${esc(String(q.stem||'图片题').slice(0,90))}</p><div class="backup-actions">${mark(mode==='rescreen'?'独立重刷':'独立复习',mode==='rescreen'?'rescreen':'original',`data-id="${esc(q.id)}"`,'primary small')}${mark('编辑复盘','edit-question',`data-id="${esc(q.id)}"`,'secondary small')}${mark('选项图片补录','repair-options',`data-id="${esc(q.id)}"`,'ghost small')}${mark('PDF裁切修正','repair-crop',`data-id="${esc(q.id)}"`,'ghost small')}${mode!=='rescreen'&&isRescreenEligible(q)?mark('重刷此题','rescreen',`data-id="${esc(q.id)}"`,'ghost small'):''}</div></article>`).join(''):empty('当前范围没有待处理题目','可以切换范围，或从旧备份批量导入已有题目。')}</div><div class="pagination">${mark('上一页','queue-page',`data-page="${queuePage-1}" ${queuePage===1?'disabled':''}`)}<span>${queuePage} / ${pages} · ${queue.length}题</span>${mark('下一页','queue-page',`data-page="${queuePage+1}" ${queuePage===pages?'disabled':''}`)}${pageSizeSelect('data-page-size="queue"',queuePageSize)}</div>`;
  }
  function renderCauses(){
    const model=reviewInsights(raw(),todayKey(),{},S()),logs=raw().reviewRecords||[],find=raw().findRecords||[],train=raw().trainRecords||[],words=raw().wordReviews||[];
    // 归因按“次数”聚合：收题数、答错次数、同错因失败次数、独立复发题数分开看，不把占比当错误率
    const causeRows=model.modules.flatMap(m=>m.points.flatMap(p=>p.causes.map(c=>({module:m.module,point:p.point,...c}))));
    const sumTimes=key=>causeRows.reduce((n,c)=>n+(Number(c[key])||0),0);
    const timesOf=c=>(Number(c.exactFailures)||0)+(Number(c.failures)||0)+(c.repeatIds?.length||0);
    const repeatCount=new Set(causeRows.flatMap(c=>c.repeatIds||[])).size;
    const statusCount=key=>model.corrections.filter(c=>c.status===key).length;
    const topCauses=causeRows.filter(c=>timesOf(c)>0).sort((a,b)=>timesOf(b)-timesOf(a)||b.ids.length-a.ids.length).slice(0,8);
    // M10：数值为 0 的指标卡/表格单元格降级为静默态（.zero/.cell-zero），不与有效数据抢权重。
    const zero=v=>Number(v)===0?' zero':'';
    return header('FEEDBACK / 归因统计','把反复的问题，变成一次改进。','先看次数，再看占比：收题数、答错次数、同错因失败次数分开统计，错题占比不等于考点错误率。',mark('回练习室','practice'))+`
    <div class="metric-grid">
      <div class="metric${zero(model.modules.reduce((n,m)=>n+m.count,0))}"><span>归类题数</span><strong class="metric-value">${model.modules.reduce((n,m)=>n+m.count,0)}<small> 道</small></strong><span>当前收题范围</span></div>
      <div class="metric${zero(logs.length)}"><span>复盘次数</span><strong class="metric-value">${logs.length}<small> 次</small></strong><span>含本组与历史作答</span></div>
      <div class="metric${zero(sumTimes('unconfirmed'))}"><span>归因待核对</span><strong class="metric-value">${sumTimes('unconfirmed')}<small> 道</small></strong><span>尚未确认错因的题</span></div>
      <div class="metric${zero(sumTimes('failures'))}"><span>关联题期内答错次数</span><strong class="metric-value">${sumTimes('failures')}<small> 次</small></strong><span>含其他历史原因</span></div>
      <div class="metric${zero(sumTimes('exactFailures'))}"><span>明确同错因失败次数</span><strong class="metric-value">${sumTimes('exactFailures')}<small> 次</small></strong><span>日志写明相同一级／二级错因</span></div>
      <div class="metric${zero(repeatCount)}"><span>独立复发题数</span><strong class="metric-value">${repeatCount}<small> 道</small></strong><span>同题至少两次独立失败</span></div>
    </div>
    <section class="card"><div class="card-header"><h2>高频错因 · 按次数排序</h2><span class="hint">失败次数优先</span></div><div class="card-body"><div class="table-wrap"><table class="causes-table"><thead><tr><th>模块 / 考点</th><th>错因</th><th>答错次数</th><th>明确同错因</th><th>独立复发</th></tr></thead><tbody>${topCauses.map(c=>`<tr><td>${esc(c.module)} · ${esc(c.point)}</td><td>${esc(c.cause)}${c.detail?`<br><small>${esc(c.detail)}</small>`:''}</td><td class="cell-num${c.failures?'':' cell-zero'}"><b>${c.failures||0}</b> 次</td><td class="cell-num${c.exactFailures?'':' cell-zero'}"><b>${c.exactFailures||0}</b> 次</td><td class="cell-num${c.repeatIds?.length?'':' cell-zero'}">${c.repeatIds?.length||0} 道</td></tr>`).join('')||'<tr><td colspan="5">当前范围还没有失败记录。</td></tr>'}</tbody></table></div><p class="hint">次数按日志与题面证据统计；逐题证据、动作与新题验证见分模块统计与分类导出。</p></div></section>
    <div class="insight-module-grid">${model.modules.map(m=>`<button class="insight-module" data-insight="module" data-module="${esc(m.module)}"><b>${esc(m.module)}</b><strong>${m.count}<small> 道</small></strong><span>${m.failures||0} 次答错 · ${m.points.length} 个考点 · ${m.unconfirmed} 道归因待核对</span></button>`).join('')}</div><p class="hint">点击模块查看全部考点、一级与二级错因、做题习惯和纠正进展。</p>
    <section class="card"><div class="card-header"><h2>纠正进展次数</h2></div><div class="card-body"><div class="correction-counts">${[['undiagnosed','待核对归因'],['needs-action','待制定动作'],['awaiting','待新题验证'],['failed','验证未通过'],['passed','本组新题验证通过']].map(([key,label])=>`<div><strong>${statusCount(key)}</strong><span>${label}</span></div>`).join('')}</div><p class="hint">原题答对不等于纠正成功；“通过”仅指符合事先条件的本组新题验证。${mark('分模块统计与分类导出','insights')}</p></div></section>
    <section class="card"><div class="card-header"><h2>最近基本功练习</h2></div><div class="card-body">${[...find.map(x=>({...x,label:'找数'})),...train.map(x=>({...x,label:'计算'}))].slice(-12).reverse().map(x=>`<p>${esc(x.date||'旧记录')} · ${esc(x.label)} · ${esc(x.correct??x.right??'—')}/${esc(x.total??'—')} · ${esc(x.seconds??'未知')}秒 ${x.items&&(x.correct<x.total||x.results?.some(r=>r.qualified===false))?mark('错题回流','drill-return',`data-id="${esc(x.id)}"`,'ghost small'):''}</p>`).join('')||'<p>尚无基本功练习记录。</p>'}<p class="hint">词语回忆 ${words.length} 次，与原题复盘、新题验证分开统计。</p></div></section>`;
  }
  async function saveReviewAction(payload){
    draftBridge.clear(payload.question.id,payload.attempt.attemptId);
    const result=linkReviewAction(S(),payload,uuid());
    if(result){ctx.saveState();ctx.render();}
    return result;
  }
  const draftBridge=createReviewDraftBridge({getState:S,saveState:ctx.saveState,notify});
  const learningCards=createLearningCards({getArchive:raw,saveArchive:persistArchive,openModal,notify,onSaved:()=>ctx.render(),resumeQuestion:id=>openOriginal([id])});
  const wordLibrary=createWordLibrary({getArchive:raw,saveArchive:persistArchive,openModal,notify,openPersonal:()=>learningCards.open('words')});
  // 重做工作台会间接引用 525KB 的 reference-content.mjs；只有真正打开方法库/原题重做时才加载。
  let workbenchPromise=null,workbenchInstance=null;
  function getWorkbench(){
    if(!workbenchPromise)workbenchPromise=import('./redo-workbench.mjs').then(({createRedoWorkbench})=>{
      workbenchInstance=createRedoWorkbench({
        getArchive:raw,saveArchive:persistArchive,imageMarkup:ctx.imageMarkup,openModal,notify,
        openQuestion:(id,options)=>openCaptureForRepair(id,options),captureLearning:q=>learningCards.capture(q),loadDraft:draftBridge.load,onDraftChanged:draftBridge.changed,
        onSaved:saveReviewAction,openTransfer:async payload=>{const action=await saveReviewAction(payload);if(action)ctx.openReview(action.id);else notify('先留下具体改进动作，再确定同类新题的验证条件。');},
      });
      return workbenchInstance;
    }).catch(error=>{workbenchPromise=null;throw error;});
    return workbenchPromise;
  }
  window.addEventListener('pagehide',draftBridge.flush);
  modal.addEventListener('close',()=>{draftBridge.flush();ctx.render();});
  // 解析 img-<hash> 引用为可显示 dataURL：legacy.images 里 原引用→hash 与 hash→blob读回 两级都在。
  const resolveImageSrc=id=>{const images=ctx.legacy?.()?.images||{};const value=images[id];if(typeof value!=='string'||!value)return '';if(/^data:image\//i.test(value))return value;const nested=images[value];return typeof nested==='string'&&/^data:image\//i.test(nested)?nested:'';};
  const capture=createQuestionCapture({portableArchive:ctx.portableArchive,getArchive:raw,saveArchive:persistArchive,imageMarkup:ctx.imageMarkup,resolveImageSrc,openModal,notify,pushContext,back:ctx.back,clearContext,closeModal,onSaved:capturedQuestion,onImportedSummary:result=>{openModal('导入完成',`<p class="notice">新增 ${result.added} 题 · 重复 ${result.duplicates} 题 · 历史关联 ${result.historicalMatched||0} 题 · 补图 ${result.repaired} 题 · 分类待核 ${result.pending} 题</p><p>来源作答与独立重做分开保存。缺材料、图片边界或答案待核的题，请先补齐再重做。</p><div class="backup-actions">${result.ids.length?mark('查看本批原题','import-result-original',`data-ids="${esc(result.ids.join(','))}"`,'primary'):''}${mark('方法考点目录','methods')}${mark('查看统计','insights')}${mark('继续导入 / 下载导入前备份','question-batch')}</div>`,button('关闭','close'));}});
  const insights=createReviewInsights({openTopic:target=>getWorkbench().then(w=>w.openMethods(target)),getArchive:raw,getState:S,openAction:id=>ctx.openReview(id),imageMarkup:ctx.imageMarkup,openModal,notify,esc,openOriginal:(ids)=>openOriginal(ids)});
  // 工作台是任务链根帧：清掉旧链后压入新帧，restore=null 表示 back() 到此即暂存退回。
  const openOriginal=(ids,index=0,kind='original')=>{
    clearContext?.();
    pushContext?.({kind:'workbench',returnTo:'practice',snapshot:{ids:[...ids],index,kind},marker:'.rw-workbench',restore:null});
    return getWorkbench().then(workbench=>workbench.open(ids,index,kind)).catch(error=>notify(error.message));
  };
  // 仅"工作台补材料/复盘页补材料"入任务链；练习室编辑、新增题属叶子表单，X 原位关闭。
  function openCaptureForRepair(id,options={}){
    const returnTo=options.returnTo||'';
    if(returnTo==='workbench'||returnTo==='review'){
      pushContext?.({kind:'capture',returnTo,snapshot:{questionId:id,section:options.section||'question'},marker:'#question-capture-form',
        restore:returnTo==='workbench'?()=>openOriginal([id]):()=>{clearContext?.();closeModal?.();ctx.render();}});
    }
    capture.open(id,options);
  }
  const openQuestion=id=>{pendingTrainingCapture=null;capture.open(id);};
  function openBatch(kind='reports'){
    batch={kind,candidates:[],images:[],sourceText:''};
    openModal(kind==='reports'?'训练成绩 · 题量、正确数与用时':'批量添加题目：保留原题与原始来源',`<form id="study-batch-source"><div class="import-route"><b>这是什么资料？</b><p>当前录入训练成绩。若文件里是题干、选项和答案，请转到错题收录，图片会一并保留。</p>${mark('改为导入错题／套卷','route-questions','','primary')}</div><div class="form-grid">${field('这批资料的共同来源（可补充）','source','','text','placeholder="如：粉笔某场模考"')}${field('练习日期','date',todayKey(),'date','required')}${area(kind==='reports'?'粘贴报告文字或表格':'粘贴含表头的题目表格','text','',kind==='reports'?'模块\t题量\t答对\t分钟\n资料分析\t20\t17\t25\n言语理解\t30\t21\t28':'模块\t考点\t来源\t题号\t题干\tA\tB\tC\tD\t正确答案\t我的答案')}<label class="field full-width"><span>截图／PDF／Excel／CSV／文本（可多选）</span><input id="study-batch-files" type="file" multiple accept="image/png,image/jpeg,image/webp,.pdf,.xlsx,.xls,.csv,.tsv,.txt"></label></div><p class="hint">先提取文字，再核对候选内容。未读出的题量、答案、耗时保持待补；截图识别在本设备运行，首次需要下载识别组件。</p><div id="batch-progress" role="status"></div><div class="form-error" role="alert"></div><div class="form-actions">${mark('读取所选文件','read-files')}${mark('取消识别','cancel-read','','ghost')}<button class="btn primary" type="submit">生成核对清单</button></div></form>`);
  }
  function csvRows(text){const sep=text.includes('\t')?'\t':',',rows=[],row=[];let cell='',quoted=false;for(let i=0;i<=text.length;i++){const c=text[i];if(c==='"'){if(quoted&&text[i+1]==='"'){cell+='"';i++;}else quoted=!quoted;}else if(!quoted&&(c===sep||c==='\n'||c===undefined)){row.push(cell.replace(/\r$/,''));cell='';if(c!==sep){if(row.some(x=>x.trim()))rows.push(row.splice(0));else row.length=0;}}else if(c!==undefined)cell+=c;}return rows;}
  function questionCandidates(text){const rows=csvRows(text).filter(r=>!r[0]?.startsWith('【来源：')),headers=rows.shift()||[];const keys={'模块':'module','考点':'point','来源':'paper','试卷':'paper','题号':'qno','题干':'stem','材料':'material','正确答案':'correctAnswer','答案':'correctAnswer','我的答案':'myAnswer','错因':'cause','细分错因':'calcCause','备注':'notes','笔记':'notes'};if(!headers.includes('题干'))throw Error('题目表格需要“题干”列；识别整页试卷后请先整理成表格，避免错配题目与答案。');return rows.filter(r=>r.length>1).map((row,i)=>{const q={id:uuid(),createdAt:todayKey(),module:'',point:'',paper:'',qno:'',stem:'',material:'',options:['','','',''],myAnswer:'',correctAnswer:'',cause:'',notes:[]};headers.forEach((h,n)=>{h=h.trim();if(keys[h])q[keys[h]]=h==='备注'||h==='笔记'?[row[n]||'']:row[n]||'';else if(/^[ABCD]$/.test(h))q.options['ABCD'.indexOf(h)]=row[n]||'';});return {record:q,line:i+2,missing:[],warnings:[]};});}
  function batchPreview(){
    const reports=batch.kind==='reports',filter={query:'',module:'all',selected:'all',page:1,size:10};
    openModal(reports?'核对整组结果后，一次保存':'核对题目与答案后，一次添加',`<p class="notice amber">识别结果不是已确认事实。请核对原报告；${reports?'不从正确率推算分数，不把未填内容补成0。':'考点和题号可能错配，未核对答案不能直接用于复习通过。'}</p><form id="study-batch-confirm"><div class="filters"><input data-batch-query aria-label="搜索导入候选" placeholder="搜索来源、模块、考点或题干"><select data-batch-module aria-label="筛选导入候选模块">${options([['all','全部模块'],['','待确认'],...MODULES],'all')}</select><select data-batch-selection aria-label="筛选候选勾选状态"><option value="all">全部候选</option><option value="selected">已勾选保存</option><option value="unselected">暂不保存</option></select><button class="btn secondary" type="button" data-batch-reset>重置筛选</button></div><p class="hint" data-batch-summary></p><div class="batch-candidates">${batch.candidates.map(({record:r,warnings=[],missing=[]},i)=>`<article class="card review-card" data-candidate="${i}">${check(`保存第${i+1}条`,`${i}:selected`,true)}${warnings.length?`<p class="hint">${esc(warnings.join('；'))}</p>`:''}<div class="form-grid">${select('模块',`${i}:module`,[['','待确认'],...MODULES.filter(module=>reports||module!=='整卷模考')],r.module)}${field('来源',`${i}:source`,r.source||r.paper||batch.source,'text','required')}${field('日期',`${i}:date`,r.date||batch.date,'date','required')}${field('考点',`${i}:topic`,r.topic||r.point||'','text',reports?'':'required')}${reports?`${field('总题量',`${i}:total`,r.total,'number','required min="1"')}${field('答对数',`${i}:correct`,r.correct,'number','required min="0"')}${field('未答数（需确认）',`${i}:unanswered`,r.unanswered,'number','required min="0"')}${field('猜答数（需确认）',`${i}:guesses`,r.guesses,'number','required min="0"')}${field('用时分钟（未知留空）',`${i}:minutes`,r.minutes,'number','min="0.01" step="0.01"')}${select('熟悉度',`${i}:familiarity`,[['unknown','未知'],['unseen','全部未见'],['repeat','熟题'],['mixed','混合']],r.familiarity||'unknown')}${`<div data-paper-fields="${i}" class="full-width"><div class="form-grid">${field('报告实际总分',`${i}:paperScore`,r.paperScore,'number','required min="0" step="0.1"')}${field('成绩来源',`${i}:scoreSource`,r.scoreSource||'')}</div></div>`}`:`${field('原题号',`${i}:qno`,r.qno)}${area('题干',`${i}:stem`,r.stem)}${area('材料',`${i}:material`,r.material)}${r.options.map((o,j)=>field(`选项${'ABCD'[j]}`,`${i}:option${j}`,o)).join('')}${select('正确答案',`${i}:answer`,[['','待核对'],...'ABCD'],r.correctAnswer)}${select('我的答案',`${i}:myAnswer`,[['','未记录'],...'ABCD'],r.myAnswer)}`}</div>${reports?check('这是完整题组（未答已计入总量）',`${i}:complete`,false):''}</article>`).join('')}</div>${reports?'<p class="hint">批量记录默认用于诊断，不追认事先没有约定的验收规则；需要验收时，从具体动作或训练计划开始。</p>':''}${finish(reports?'保存已核对的训练组':'添加已核对的题目')}</form>`);
    batch.candidates.forEach((_,index)=>syncBatchCandidate(index));
    const form=$('#study-batch-confirm'),cards=[...form.querySelectorAll('[data-candidate]')];
    form.querySelector('.batch-candidates').insertAdjacentHTML('afterend','<div data-batch-pager></div>');
    function draw(){
      const rows=cards.filter(card=>{const index=card.dataset.candidate,value=key=>card.querySelector(`[name="${index}:${key}"]`)?.value||'',selected=card.querySelector(`[name="${index}:selected"]`).checked;return (filter.module==='all'||value('module')===filter.module)&&(filter.selected==='all'||selected===(filter.selected==='selected'))&&matchesCollection(filter.query,[value('source'),value('topic'),value('module'),value('stem'),value('material')]);}),result=collectionPage(rows,filter.page,filter.size);filter.page=result.page;
      cards.forEach(card=>{card.hidden=!result.items.includes(card);});form.querySelector('[data-batch-summary]').textContent=`匹配 ${result.total} / ${cards.length} 条；已勾选 ${cards.filter(card=>card.querySelector('[type="checkbox"]').checked).length} 条。筛选和翻页不会清除已填写的内容；保存包含其他页已勾选的候选。${!result.total?'当前无匹配候选，请调整或重置筛选。':''}`;
      form.querySelector('[data-batch-pager]').innerHTML=pager(result,'data-batch-page',filter.size);
    }
    draw();form.querySelector('[data-batch-pager]').addEventListener('change',event=>{if(event.target.matches('[data-page-size]')){filter.size=normalizePageSize(event.target.value);filter.page=1;draw();}});form.querySelector('[data-batch-query]').oninput=event=>{filter.query=event.target.value;filter.page=1;draw();};
    form.querySelector('[data-batch-module]').onchange=event=>{filter.module=event.target.value;filter.page=1;draw();};
    form.querySelector('[data-batch-selection]').onchange=event=>{filter.selected=event.target.value;filter.page=1;draw();};
    form.querySelector('[data-batch-reset]').onclick=()=>{Object.assign(filter,{query:'',module:'all',selected:'all',page:1});form.querySelector('[data-batch-query]').value='';form.querySelector('[data-batch-module]').value='all';form.querySelector('[data-batch-selection]').value='all';draw();};
    form.querySelector('[data-batch-pager]').onclick=event=>{const b=event.target.closest('[data-batch-page]');if(b&&!b.disabled){filter.page=Number(b.dataset.batchPage);draw();form.querySelector('.batch-candidates').scrollIntoView({block:'start'});}};
    form.addEventListener('change',event=>{if(/^(\d+):(selected|module)$/.test(event.target.name||'')){filter.page=1;draw();}});
    // Reveal the first invalid candidate before native validation tries to focus it.
    let invalidCard=null;
    form.addEventListener('invalid',event=>{const card=event.target.closest('[data-candidate]');if(!card)return;if(invalidCard){if(card!==invalidCard)event.preventDefault();return;}invalidCard=card;Object.assign(filter,{query:'',module:'all',selected:'all',page:Math.floor(cards.indexOf(card)/filter.size)+1});form.querySelector('[data-batch-query]').value='';form.querySelector('[data-batch-module]').value='all';form.querySelector('[data-batch-selection]').value='all';draw();setTimeout(()=>{event.target.focus();invalidCard=null;},0);},true);
  }
  function syncBatchCandidate(index){const card=$(`[data-candidate="${index}"]`);if(!card)return;const selected=card.querySelector(`[name="${index}:selected"]`);card.querySelectorAll('input,select,textarea').forEach(control=>{if(control!==selected)control.disabled=!selected.checked;});const paper=card.querySelector('[data-paper-fields]');if(paper){const whole=card.querySelector(`[name="${index}:module"]`).value==='整卷模考';paper.hidden=!whole;paper.querySelectorAll('input,select,textarea').forEach(control=>{control.disabled=!selected.checked||!whole;});}}
  async function saveBatch(form){
    const data=Object.fromEntries(new FormData(form)),reports=batch.kind==='reports',records=[],questions=[];let next=structuredClone(raw());
    // 预计算已有导入签名：原来每道候选题都对全部旧题做 some + JSON.stringify，
    // 20 道候选 × 805 道旧题要序列化上万次；集合化后降到 O(1) 查询且完全不改判重口径。
    const seenImportKeys=new Set();
    for(const old of next.wrongQuestions){
      if(old.importKey)seenImportKeys.add(old.importKey);
      seenImportKeys.add(JSON.stringify([old.paper,String(old.qno ?? ''),old.stem]));
    }
    const pendingQuestions=[];
    const sourceReportId=uuid();next.reports=[...(next.reports||[]),{id:sourceReportId,date:batch.date,source:batch.source,text:batch.sourceText}];
    const attachmentIds=[];for(const img of batch.images){const id=`source-${uuid()}`;next._images={...next._images,[id]:img.dataUrl};attachmentIds.push(id);}
    for(let i=0;i<batch.candidates.length;i++){
      if(!data[`${i}:selected`])continue;const v=key=>data[`${i}:${key}`],base=batch.candidates[i].record;
      if(reports){const r={id:uuid(),date:v('date'),exam:S().exam,module:v('module'),source:v('source').trim(),sourceUrl:'',total:Number(v('total')),correct:Number(v('correct')),unanswered:Number(v('unanswered')),guesses:Number(v('guesses')),minutes:v('minutes')===''?null:Number(v('minutes')),difficulty:'常规',familiarity:v('familiarity'),isNew:v('familiarity')==='unseen',validity:'valid',mode:'fenbi',complete:!!v('complete'),ruleVersion:null,reason:'',note:'由批量资料核对录入',topic:v('topic').trim(),listsConfirmed:false,wrongQuestions:'',blankQuestions:'',guessQuestions:'',slowQuestions:'',sourceImageIds:attachmentIds,sourceReportId};
        if(r.module==='整卷模考')Object.assign(r,{paperScore:Number(v('paperScore')),scoreSource:v('scoreSource')||'',template:S().profile.examSettings[S().exam].template,cardMinutes:null,cardCompleted:false});
        const signature=JSON.stringify([r.date,r.exam,r.module,r.source,r.total,r.correct,r.minutes,r.topic]);r.importKey=signature;if(S().records.some(x=>x.importKey===signature)||records.some(x=>x.importKey===signature))continue;
        const errors=validateRecord(r);if(errors.length)throw Error(`第${i+1}条：${errors.join('；')}`);records.push(r);
      }else{const q={...base,id:uuid(),createdAt:v('date'),module:v('module'),point:v('topic').trim(),paper:v('source').trim(),qno:v('qno'),stem:v('stem'),material:v('material'),options:[0,1,2,3].map(j=>v(`option${j}`)),correctAnswer:v('answer'),myAnswer:v('myAnswer')};const signature=JSON.stringify([q.paper,q.qno,q.stem]);q.importKey=signature;if(seenImportKeys.has(signature))continue;seenImportKeys.add(signature);pendingQuestions.push(q);questions.push(q);}
    }
    // 批量收题只在末尾深拷贝一次归档，替代原来每道题克隆全部旧题与图片。
    if(pendingQuestions.length)next=addQuestions(next,pendingQuestions);
    if(!records.length&&!questions.length)throw Error('没有新的已选记录；相同批量内容不会重复添加。');
    const proposed=records.length?{...S(),records:[...S().records,...records]}:null;if(proposed){const errors=validateBackup(proposed);if(errors.length)throw Error(errors[0]);}
    await persistArchive(next);
    if(proposed){S().records=proposed.records;ctx.saveState();}
    $('#modal').close();ctx.render();notify(`已保存${records.length||questions.length}${reports?'组训练':'道题'}；重复项已跳过。`);
  }
  function openDiagnostics(){const clues=diagnosticClues(raw());openModal('诊断线索 · 先核对，再决定',`<div class="library-intro"><small>从记录找到待验证的问题</small><h3>给出线索，不替你认定错因。</h3><p>这里使用已收题和复习记录。缺少全部做题分母，不能据此计算模块错误率或预测分数。</p></div><div class="knowledge-grid">${clues.map(g=>`<article class="knowledge-topic"><span class="pill muted">${g.smallSample?'少量收题线索':'收题分布线索'}</span><h3>${esc(g.module)} · ${esc(g.point)}</h3><p>${g.ids.length}道收题；${esc(g.reason)}。</p><p class="hint">${esc(g.next)}</p>${mark('独立重做后核对','priority-review',`data-ids="${esc(g.ids.join(','))}"`,'primary small')}</article>`).join('')||'<p class="notice">尚无题目证据。先导入并核对题目，不从空数据猜弱项。</p>'}</div>`);}
  async function startFind(){const prior=modal.firstChild,route=location.hash,wasOpen=modal.open;await loadBanks();if(modal.firstChild!==prior||location.hash!==route||modal.open!==wasOpen)return;stopDrill();const items=sampleDrillItems(findBank.items.map(prepareFindingItem),5);drill={id:uuid(),type:'find',items,index:0,results:[],start:Date.now(),questionStart:Date.now(),revealed:false};showDrill();}
  function startCalculation(kind='base'){
    stopDrill();const point=$('[name="drill-import-point"]')?.value||'',imported=kind==='imported'?importedCalculationItems(raw()).filter(q=>!point||q.topic===point):[],choice=CALCULATION_TYPES.some(t=>t[0]===kind),items=kind==='imported'?sampleDrillItems(imported,10):Array.from({length:10},()=>choice?calculationChoiceItem(kind):{...calculationItem(kind),limitSeconds:30,sourceKind:'arithmetic',source:'辅助四则模拟练习，不是真题',familiarity:'generated'});
    if(!items.length){notify('暂无题面完整、已核对答案的资料计算文字原题；请先批量收题。图表题请使用完整原题重做。');return;}
    drill={id:uuid(),type:'calculate',kind,items,index:0,results:[],start:Date.now(),questionStart:Date.now(),revealed:false};showDrill();
  }
  function showDrill(){
    stopDrillTimer();drillInk?.destroy();drillInk=null;const q=drill.items[drill.index],finding=drill.type==='find';drill.questionStart=Date.now();drill.revealed=false;
    openModal(`${finding?'找数定位':'计算基本功'} · ${drill.index+1}/${drill.items.length}`,`<div data-drill-session="${esc(drill.id)}"><p class="hint">${esc(q.source)}${q.sourceKind==='imported'?' · 已收录熟题，不计未见题成绩':''}</p><div class="split"><b>${esc(q.topic||'辅助四则计算')}</b><span id="drill-countdown" role="timer" aria-live="off">剩余 ${q.limitSeconds} 秒</span></div><progress id="drill-time-progress" value="${q.limitSeconds}" max="${q.limitSeconds}" aria-label="本题剩余时间"></progress>${finding?`<p class="hint">先点选材料中的依据位置，再核对时间、单位与主体。识别未完成也可提交，但不计定位达标。</p><div class="drill-passages">${q.passages.map((p,i)=>`<label class="drill-passage"><input type="radio" name="drill-location" value="${i}"><span>${esc(p)}</span></label>`).join('')}<label class="drill-passage"><input type="radio" name="drill-location" value="missing"><span>材料未完整给出本题所需数据</span></label></div><h3>${esc(q.q)}</h3><div class="form-grid">${[['time','时间口径'],['unit','单位口径'],['subject','主体／指标']].map(([key,label])=>select(label,'drill-'+key,[['','未选择'],...q.identifyOptions[key]],'')).join('')}</div>`:`${q.material?`<div class="original-stem">${esc(q.material)}</div>`:''}<h3 class="calculation-prompt">${esc(q.q||q.prompt)}</h3>`}<div class="form-grid">${select('本次作答方式','drill-mode',[['unknown','未确认'],['independent','独立计算／定位'],['guess','猜测或记得答案'],['hinted','看过提示／解析']],'unknown')}${!finding?select('本题采用的策略','drill-strategy',[['','尚未选择'],...CALCULATION_STRATEGIES],''):''}</div><details class="rw-ink-details"><summary>本题草稿画布</summary><div data-drill-ink></div></details>${q.responseType==='choice'?`<div class="answer-options">${q.options.map((o,i)=>mark(`${'ABCD'[i]}. ${esc(o)}`,'drill-answer',`data-value="${i}"`,'secondary answer-option')).join('')}</div>`:`<form id="study-calc-form">${field('计算结果','answer','','text','required inputmode="decimal" autocomplete="off"')}<button type="submit" class="btn primary">核对答案</button></form>`}<div id="drill-result" role="status"></div><p class="hint">计时含定位与策略选择，${q.limitSeconds}秒未提交记超时。完成本组后保存；关闭或切换页面中止未保存的本组。基本功结果单独统计，不换算行测分数。</p></div>`);
    drillOwner=$('[data-drill-session]');const session=drill,owner=drillOwner;drillInk=createInkCanvas(owner.querySelector('[data-drill-ink]'),{key:`basic:${session.id}:${session.index}${session.redoCount?`:r${session.redoCount}`:''}`});
    drillTimer=setInterval(()=>{if(drill!==session||drillOwner!==owner||!owner.isConnected||!modal.open){stopDrillTimer();return;}const left=Math.max(0,Math.ceil((session.questionStart+q.limitSeconds*1000-Date.now())/1000));owner.querySelector('#drill-countdown').textContent=`剩余 ${left} 秒`;owner.querySelector('#drill-time-progress').value=left;if(left===0)answerDrill(null);},200);
  }
  function answerDrill(value){
    if(!drill||drill.revealed||!drillOwner?.isConnected||!modal.open)return;
    const q=drill.items[drill.index],timedOut=Date.now()-drill.questionStart>=q.limitSeconds*1000,seconds=timedOut?q.limitSeconds:Math.max(1,Math.round((Date.now()-drill.questionStart)/1000)),mode=drillOwner.querySelector('[name="drill-mode"]').value,identification=Object.fromEntries(['time','unit','subject'].map(k=>[k,drillOwner.querySelector(`[name="drill-${k}"]`)?.value||'']));identification.location=drillOwner.querySelector('[name="drill-location"]:checked')?.value||'';
    const result={index:drill.index,...gradeDrillItem(q,{answer:value,seconds,mode,identification,strategy:drillOwner.querySelector('[name="drill-strategy"]')?.value||'',timedOut}),prompt:q.q||q.prompt,sourceKind:q.sourceKind,familiarity:q.familiarity,ink:drillInk?.getSnapshot()};
    drill.revealed=true;stopDrillTimer();drill.results.push(result);drillOwner.querySelectorAll('input,select,[data-action="study:drill-answer"],#study-calc-form button').forEach(el=>{el.disabled=true;});
    const names={time:'时间',unit:'单位',subject:'主体',location:'材料定位'},misses=Object.keys(result.identificationChecks).filter(k=>!result.identificationChecks[k]);
    const isLast=drill.index+1>=drill.items.length,issues=drill.results.filter(r=>!r.qualified).length;
    const reviewAction=isLast?(issues?mark(`复盘本组 ${issues} 道未达标题`,'drill-review-group','','ghost'):''):(result.qualified?`<button type="button" class="btn ghost" data-action="study:drill-review" disabled title="本题已达标；如需复盘请保存本组后从训练记录回流">→ 进入复盘</button>`:mark('→ 进入复盘','drill-review','','ghost'));
    drillOwner.querySelector('#drill-result').innerHTML=`<div class="notice ${result.qualified?'':'amber'}"><strong>${timedOut?'本题超时':result.correct?'选项／数值正确':'本题需要再看'} · ${seconds}秒</strong><p>${result.qualified?'本题独立、限时达标':'尚未达标：'+[!result.correct?'答案需核对':'',!result.independent?'独立性未确认或使用了提示':'',!result.speedPassed?'用时未通过':'',!result.strategyPassed?'尚未记录本题采用的选项策略':'',...misses.map(k=>names[k]+'识别需核对')].filter(Boolean).join('；')}</p><p>${esc(q.explain||q.explanation)}</p>${q.identification?`<p>时间：${esc(q.identification.time)} · 单位：${esc(q.identification.unit)} · 主体：${esc(q.identification.subject)}</p><p>定位依据：${esc(q.identification.location==='missing'?'材料没有完整给出，需要补找缺失项。':q.passages[Number(q.identification.location)])}</p>`:''}${q.strategy?`<p><b>选项策略</b> ${esc(q.strategy)}</p>`:''}</div><div class="drill-actions">${mark('重做本题','drill-redo','','secondary')}${reviewAction}${mark(isLast?'保存本组结果':'下一题','drill-next','','primary')}</div>`;
  }
  async function finishDrill(silent=false){
    const session=drill,owner=drillOwner;if(!session||session.saving||session.results.length!==session.items.length)return null;session.saving=true;stopDrillTimer();
    try{let next=structuredClone(raw());const key=session.type==='find'?'findRecords':'trainRecords',summary=summarizeDrill(session.results);const record={id:session.id,date:todayKey(),type:session.type,kind:session.kind||'找数',...summary,results:session.results,items:session.items,source:session.type==='find'?'旧复盘找数定位素材':session.kind==='imported'?'已导入资料计算原题（熟题）':'计算题型模拟／辅助练习',sourceKind:session.items[0].sourceKind,acceptance:'本组独立+限时+定位／策略核对；基本功结果，不计未见题成绩'};
      if(!(next[key]||[]).some(item=>item.id===record.id)){next[key]=[...(next[key]||[]),record];await persistArchive(next);}
      if(drill!==session||drillOwner!==owner||!owner?.isConnected||!modal.open){notify('本组基本功结果已保存');return record;}
      if(silent){stopDrill();return record;}
      const issues=session.results.filter(r=>!r.qualified).length;stopDrill();openModal('本组基本功练习已保存',`<div class="metric-grid"><div class="metric"><span>答案正确率</span><strong>${record.accuracy}%</strong><small>${record.correct}/${record.total}</small></div><div class="metric"><span>平均用时</span><strong>${record.averageSeconds}秒</strong><small>共 ${record.seconds}秒</small></div><div class="metric"><span>独立限时达标</span><strong>${record.qualified}/${record.total}</strong><small>非独立／未确认 ${record.nonIndependent}题</small></div></div>${session.type==='find'?`<p>定位断点：时间 ${record.identificationMisses.time} · 单位 ${record.identificationMisses.unit} · 主体 ${record.identificationMisses.subject} · 材料位置 ${record.identificationMisses.location}</p><p>下次训练：先圈时间，再核对指标与单位，最后在材料定位；优先复核本次记录的断点。</p>`:'<p>下次训练：回看慢题的选项间距和实际策略；估算误差跨越选项分界时，补足精度再选。</p>'}<p class="hint">${record.total<10?'本组样本较少，仅提供训练线索。':''}模拟题或已收录原题均不作为未见题验收。</p>${issues?mark(`复盘本组 ${issues} 道未达标题`,'drill-return',`data-id="${esc(record.id)}"`,'primary'):''}${mark('查看训练统计','causes')}`);
      return record;
    }finally{session.saving=false;}
  }
  async function act(b){
    const name=b.dataset.action.slice(6),id=b.dataset.id;
    if(name==='practice'){document.querySelector('#modal').close();location.hash='practice';ctx.render();}
    if(name==='causes'){document.querySelector('#modal').close();location.hash='causes';ctx.render();}
    if(name==='add-question')openQuestion();
    if(name==='edit-question')openQuestion(id);
    if(name==='repair-options'||name==='repair-crop'){pendingTrainingCapture=null;openCaptureForRepair(id,{section:name==='repair-options'?'options':'crop',returnTo:'practice'});}
    if(name==='drafts')openDrafts();
    if(name==='resume-draft'){const entry=draftEntries().find(x=>x.question.id===id);if(entry)(await getWorkbench()).resumeDraft(entry.payload);else notify('这份草稿已完成或暂未同步到本机。');}
    if(name==='training-inbox')openTrainingInbox();
    if(name==='training-question')openTrainingReturn(b.dataset.record,b.dataset.question);
    if(name==='training-capture'){const record=known().find(r=>r.id===b.dataset.record),number=Number($('#training-return-number').value);if(!record||!Number.isInteger(number)||number<1||number>record.total)throw Error('请输入本组范围内的原题号');pendingTrainingCapture={recordId:record.id,question:number};capture.open(null,{defaults:{paper:record.source,qno:String(number),module:record.module==='整卷模考'?'':record.module,sourceTrainingId:record.id,sourceTrainingQuestion:number}});}
    if(name==='training-link'){const recordId=b.dataset.record,number=Number($('#training-return-number').value),record=known().find(r=>r.id===recordId),qid=$('#training-return-existing').value;if(!record||!Number.isInteger(number)||number<1||number>record.total)throw Error('请输入本组范围内的原题号');await persistArchive(linkTrainingQuestion(raw(),qid,recordId,number));openOriginal([qid]);}
    if(name==='batch')openBatch();
    if(name==='question-batch')capture.openImport();
    if(name==='import-result-original')openOriginal(b.dataset.ids.split(',').filter(Boolean));
    if(name==='methods')(await getWorkbench()).openMethods();
    if(name==='library-menu')openLibraryMenu();
    if(name==='tools-menu')openToolsMenu();
    if(name==='insights')insights.open();
    if(name==='original')openOriginal([id]);
    if(name==='rescreen')openOriginal([id],0,'rescreen');
    if(name==='queue-page'){queuePage=Number(b.dataset.page);ctx.render();}
    if(name==='queue-start'){const ids=getReviewQueue(raw(),todayKey(),queueFilters()).slice(0,5).map(x=>x.question.id);if(!ids.length){notify('当前没有符合范围的题目');return;}openOriginal(ids,0,mode==='rescreen'?'rescreen':'original');}
    if(name==='priority-review')openOriginal(b.dataset.ids.split(',').slice(0,5));
    if(name==='priority-record')ctx.openRecord(null,{module:MODULES.includes(b.dataset.module)?b.dataset.module:'资料分析',topic:b.dataset.topic||'',actionIds:b.dataset.actionId?[b.dataset.actionId]:[]});
    if(name==='shared-action'){const ids=b.dataset.ids.split(','),questions=raw().wrongQuestions.filter(q=>ids.includes(q.id)),topics=[...new Set(questions.map(q=>q.point))];ctx.openReview(null,{module:questions[0]?.module||'资料分析',topic:topics.length===1?topics[0]:'',cause:b.dataset.cause,legacyIds:ids,legacyId:ids[0],evidence:`关联${ids.length}道原题：${questions.map(q=>`${q.paper}第${q.qno}题`).join('、')}`});}
    if(name==='route-questions'){const form=$('#study-batch-source');ocrController?.abort();capture.openImport({files:form?.querySelector('[type=file]')?.files,text:form?.querySelector('[type=file]')?.files.length?'':form?.elements.text.value,paper:form?.elements.source.value});return;}
    if(name==='read-files'){
      const files=$('#study-batch-files').files;if(!files.length){notify('请先选择文件');return;}b.disabled=true;ocrController=new AbortController();
      try{const result=await readStudyFiles(files,p=>{if($('#batch-progress'))$('#batch-progress').textContent=`${p.phase} ${Math.round((p.progress||0)*100)}%`;},ocrController.signal);if(!$('#study-batch-source'))return;const f=$('#study-batch-source');if(/正确答案|你的答案/.test(result.text)){capture.openImport({files,paper:f.elements.source.value});notify('这是题目 PDF，已转入错题收录，保留所选文件。');return;}f.elements.text.value=[f.elements.text.value,result.text].filter(Boolean).join('\n');batch.images.push(...result.images);$('#batch-progress').textContent=result.warnings.join('；')||'已提取文字，请核对后生成清单。';}finally{b.disabled=false;ocrController=null;}
    }
    if(name==='cancel-read'){ocrController?.abort();notify('已取消读取；已经提取的文字保留。');}
    if(name==='words')await wordLibrary.open();
    if(name==='diagnostics')openDiagnostics();
    if(name==='personal-words')learningCards.open('words');
    if(name==='knowledge-cards')learningCards.open('knowledge');
    if(name==='drill-return'){
      const record=[...(raw().findRecords||[]),...(raw().trainRecords||[])].find(x=>x.id===id);
      if(!record?.items)throw Error('该旧训练记录没有保存题目内容，请从新的基本功练习回流。');
      b.disabled=true;try{const result=returnTrainingMistakes(raw(),record,todayKey(),uuid);if(result.changed)await persistArchive(result.archive);if(result.ids.length){notify(`已关联${result.ids.length}道训练错题；相同题目不会重复收录。`);openOriginal(result.ids);}else notify('本组没有错题。');}finally{if(b.isConnected)b.disabled=false;}
    }
    if(name==='find')await startFind();
    if(name==='calculate')openModal('计算基本功 · 按题型练选项',`<p>先看选项差距，再选择列式和估算策略；每组10题、每题60秒，记录正确率与实际用时。</p><h3>资料分析常见题型</h3><p class="hint">以下为题型模拟素材，不标为历年真题。</p><div class="backup-actions">${CALCULATION_TYPES.map(([kind,label])=>mark(label,'calculate-kind',`data-kind="${kind}"`,'primary')).join('')}</div><h3>用已导入原题练习</h3><p class="hint">可用完整文字原题 ${importedCalculationItems(raw()).length} 道；每题90秒。保留题源，作为熟题训练；图表题请从原题重做进入。</p>${select('原题考点','drill-import-point',[['','全部可用考点'],...new Set(importedCalculationItems(raw()).map(q=>q.topic))],'')}${mark('开始已导入原题','calculate-kind','data-kind="imported"')}<details><summary>辅助四则：单独补计算动作</summary><div class="backup-actions">${[['add','加法对齐'],['subtract','减法与进退位'],['multiply','乘法'],['divide','除法'],['percent','百分数计算']].map(([kind,label])=>mark(label,'calculate-kind',`data-kind="${kind}"`)).join('')}</div></details>`);
    if(name==='calculate-kind')startCalculation(b.dataset.kind);
    if(name==='drill-answer'&&drillOwner?.contains(b))answerDrill(b.dataset.value);
    if(name==='drill-next'&&drill?.revealed){if(drill.index+1<drill.items.length){drill.index++;showDrill();}else{b.disabled=true;try{await finishDrill();}finally{if(b.isConnected)b.disabled=false;}}}
    // 单题操作行：重做本题只重置当前题（废弃尝试不留档、不计入本组成绩），计时器与画布按新快照键重建
    if(name==='drill-redo'&&drill?.revealed){drill.results.pop();drill.redoCount=(drill.redoCount||0)+1;showDrill();}
    // 进入复盘：单题回流——以当前题结果副本调 returnTrainingMistakes（幂等，整组回流时按指纹去重跳过）
    if(name==='drill-review'&&drill?.revealed){const result=drill.results[drill.results.length-1];if(result&&!result.qualified){const session={...drill,results:[result]};b.disabled=true;try{const ret=returnTrainingMistakes(raw(),session,todayKey(),uuid);if(ret.changed)await persistArchive(ret.archive);if(ret.ids.length){notify(`已关联${ret.ids.length}道训练错题；相同题目不会重复收录。`);openOriginal(ret.ids);}else notify('本题没有需要回流的错题。');}finally{if(b.isConnected)b.disabled=false;}}}
    // 末题「复盘本组未达标题」：保存本组（不弹总结模态）后直接整组回流未达标题
    if(name==='drill-review-group'&&drill?.revealed){const session=drill,issues=session.results.filter(r=>!r.qualified);if(!issues.length)return;b.disabled=true;try{const record=await finishDrill(true);if(!record)return;const ret=returnTrainingMistakes(raw(),record,todayKey(),uuid);if(ret.changed)await persistArchive(ret.archive);if(ret.ids.length){notify(`已关联${ret.ids.length}道训练错题；相同题目不会重复收录。`);openOriginal(ret.ids);}else notify('本组没有错题。');}finally{if(b.isConnected)b.disabled=false;}}
    if(name==='material-gap'){pendingTrainingCapture=null;openCaptureForRepair(id,{section:'material',returnTo:'review'});}
    if(name==='source-report'){const r=known().find(x=>x.id===id),report=raw().reports?.find(x=>x.id===r?.sourceReportId);openModal('原始报告与核对依据',`<pre class="note-text">${esc(report?.text||r?.sourceText||r?.sourceExcerpt||'尚无原始文本')}</pre>${(r?.sourceImageIds||[]).map(id=>ctx.imageMarkup(id,'报告截图')).join('')}`);}
  }
  document.addEventListener('click',event=>{const b=event.target.closest('[data-action^="study:"]');if(b&&!b.disabled)act(b).catch(error=>notify(error.message));});
  document.addEventListener('change',event=>{if(event.target.matches('[data-page-size="queue"]')){queuePageSize=normalizePageSize(event.target.value);queuePage=1;ctx.render();}});
  document.addEventListener('change',event=>{const el=event.target;if(el.name==='queue-exam'){queueExam=el.value;point='';cause='';detail='';queuePage=1;ctx.render();}if(el.name==='queue-mode'){mode=el.value;queuePage=1;ctx.render();}if(el.name==='queue-module'){module=el.value;point='';cause='';detail='';queuePage=1;ctx.render();}if(el.name==='queue-point'){point=el.value;cause='';detail='';queuePage=1;ctx.render();}if(el.name==='queue-cause'){cause=el.value;detail='';queuePage=1;ctx.render();}if(el.name==='queue-detail'){detail=el.value;queuePage=1;ctx.render();}const candidate=/^(\d+):(selected|module)$/.exec(el.name||'');if(candidate&&el.closest('#study-batch-confirm'))syncBatchCandidate(Number(candidate[1]));});
  document.addEventListener('submit',async event=>{
    const form=event.target;if(!['study-batch-source','study-batch-confirm','study-calc-form'].includes(form.id))return;event.preventDefault();if(form.dataset.saving==='true')return;form.dataset.saving='true';const data=Object.fromEntries(new FormData(form)),submit=form.querySelector('[type="submit"]');if(submit)submit.disabled=true;
    try{
      if(form.id==='study-batch-source'){
        batch.source=data.source.trim();batch.date=data.date;batch.sourceText=data.text;
        if(!data.text.trim())throw Error('请粘贴文字，或先读取所选文件');
        if(batch.kind==='reports'){const parsed=parseBatchReport(data.text,S().exam,S().profile);batch.candidates=parsed.candidates;if(!batch.candidates.length){if(/正确答案|[A-D][.．、].*[B-D][.．、]|\d+[.．、].{8}/s.test(data.text)){const files=form.querySelector('[type=file]').files;capture.openImport({files,text:files.length?'':data.text,paper:data.source});notify('识别到题目内容，已转入错题收录；请生成逐题核对清单。');return;}throw Error('未找到题量与答对数。请核对这是成绩报告，或选择“改为导入错题／套卷”。');}}
        else batch.candidates=questionCandidates(data.text);
        if(batch.candidates.length>80)throw Error('本批超过80条，请拆分后核对');batchPreview();
      }
      if(form.id==='study-batch-confirm')await saveBatch(form);
      if(form.id==='study-calc-form')answerDrill(data.answer);
    }catch(error){const box=form.querySelector('.form-error');if(box)box.textContent=error.message;else notify(error.message);}
    finally{delete form.dataset.saving;if(submit?.isConnected)submit.disabled=false;}
  });
  return {refreshDraftList:()=>{if(modal.open&&modal.querySelector('[data-draft-list]'))openDrafts();},renderPractice,renderCauses,priorityPanel,taskPanel,openTrainingReturn,libraryToolbar,openBatch,mergeArchives:(existing,incoming)=>mergeArchives(existing,incoming,{resolveImage:resolveImageSrc}),openQuestion,openOriginal,openWords:()=>wordLibrary.open(),openMethods:()=>getWorkbench().then(workbench=>workbench.openMethods()).catch(error=>notify(error.message)),openInsights:()=>insights.open(),weekPanel:insights.weekPanel,pauseWorkbench:()=>workbenchInstance?.pause?.(),disposeCapture:()=>capture.dispose?.()};
}

/** 显式模式标识 + 推送/同步/登录/导出四类能力矩阵，单一来源为 capability-config.mjs。 */
export function capabilityMatrixPanel(){
  const detected=detectMode(),mode=typeof detected==='string'?detected:(detected?.mode||'offline');
  const capabilities=capabilityMatrix(mode)?.capabilities||{push:false,sync:false,login:false,export:true};
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const labels={push:'后台推送',sync:'云端同步',login:'账号登录',export:'备份导出'};
  const modeLabel=mode==='cloud'?'云端版':'离线版';
  return `<section class="card capability-matrix" role="region" aria-label="当前版本能力矩阵"><div class="card-header"><h2>当前版本能力</h2><span class="pill ${mode==='cloud'?'green':'blue'}">${modeLabel}</span></div><div class="card-body"><p class="hint">当前为${esc(modeLabel)}。以下四项与本机可用能力一一对应。</p><ul role="list">${Object.entries(labels).map(([key,label])=>`<li><span>${label}</span><strong>${capabilities[key]?'可用':'当前版本不提供'}</strong></li>`).join('')}</ul></div></section>`;
}
