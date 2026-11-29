import { TOPIC_CATALOG } from './content-catalog.mjs';
import { todayKey, MODULES, validateRecord, validateBackup } from './engine.mjs';
import { parseBatchReport, diagnosticClues, evidenceTasks, evaluateAction, aggregateCauses } from './study.mjs';
import { getReviewQueue, addQuestion, mergeArchives } from './repetition.mjs';
import { readStudyFiles } from './import-files.mjs';
import { calculationItem, isCalculationCorrect } from './drills.mjs';
import { createRedoWorkbench } from './redo-workbench.mjs';
import { createQuestionCapture } from './question-capture.mjs';
import { createReviewInsights } from './review-insights.mjs';
import { linkReviewAction } from './coaching-link.mjs';
import { createLearningCards } from './learning-cards.mjs';
import { createReviewDraftBridge } from './review-drafts.mjs';
import { returnTrainingMistakes, findTrainingQuestion, linkTrainingQuestion } from './training-return.mjs';

export function createStudyFeatures(ctx){
  const {esc,button,field,select,area,check,options,empty,header,openModal,notify,uuid}=ctx;
  const $=s=>document.querySelector(s),S=()=>ctx.state(),L=()=>ctx.legacy();
  const raw=()=>L()?.raw||{version:'4.1.3',wrongQuestions:[],reviewRecords:[],findRecords:[],trainRecords:[],rescreenRecords:[],idioms:[],_images:{}};
  let mode='due',module='all',point='',cause='',queuePage=1,wordBank=null,findBank=null,drill=null,batch=null,ocrController=null,wordContext=null,wordPage=1,drillTimer=null,drillOwner=null,pendingTrainingCapture=null;
  function stopDrillTimer(){if(drillTimer!==null)clearInterval(drillTimer);drillTimer=null;}
  function stopDrill(){stopDrillTimer();drillOwner=null;drill=null;}
  const modal=$('#modal');
  modal.addEventListener('close',stopDrill);
  new MutationObserver(()=>{if(drillOwner&&(!modal.open||!drillOwner.isConnected))stopDrill();}).observe(modal,{childList:true,subtree:true,attributes:true,attributeFilter:['open']});
  window.addEventListener('hashchange',stopDrill);
  window.addEventListener('pagehide',stopDrill);
  const known=()=>S().records;
  const datePlus=(date,days)=>{const d=new Date(`${date}T00:00:00Z`);d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10);};
  const mark=(label,action,extra='',style='secondary')=>button(label,`study:${action}`,extra,style);
  const finish=label=>`<div class="form-error" role="alert"></div><div class="form-actions">${button('取消','close')}<button class="btn primary" type="submit">${label}</button></div>`;
  async function persistArchive(next){await ctx.saveArchive(next);ctx.render();}
  async function loadBanks(){if(!wordBank)wordBank=await fetch('./data/word-bank.json').then(r=>{if(!r.ok)throw Error('词库暂未加载，请重试');return r.json();});if(!findBank)findBank=await fetch('./data/find-bank.json').then(r=>{if(!r.ok)throw Error('找数素材暂未加载');return r.json();});}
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
    return `<section class="card study-continuity"><div class="card-header"><h2>接着上次继续</h2><span class="hint">题目、草稿与个人积累</span></div><div class="card-body module-grid"><article><h3>复盘草稿 <span class="pill muted">${drafts.length}</span></h3><p class="hint">保存本轮答案、归因与笔迹；同一账号可接着做。</p>${mark(drafts.length?'查看并继续草稿':'查看草稿','drafts','','secondary small')}</article><article><h3>训练错题回流</h3><p class="hint">${pending?`${pending}道已登记异常题尚未关联原题。`:'找数、计算和外部训练的错题统一收回。'}先收齐题面，再独立重做。</p>${mark('打开回流清单','training-inbox','','secondary small')}</article><article><h3>个人词语／知识卡</h3><p class="hint">词语 ${words.length} 张（待回忆 ${due(words)}） · 知识 ${knowledge.length} 张（待回忆 ${due(knowledge)}）</p><div class="backup-actions">${mark('我的积累卡','personal-words','','secondary small')}${mark('知识问答卡','knowledge-cards','','secondary small')}</div></article></div></section>`;
  }
  function openDrafts(){
    const entries=draftEntries();
    openModal('复盘草稿 · 接着上次继续',`<p class="notice" data-draft-sync>${esc(ctx.syncStatus?.()||'草稿先保存本机，联网后随学习记录同步。')}。跨设备请使用同一账号；未上传的本机修改不会自动出现在另一台设备。</p><div class="review-list" data-draft-list>${entries.map(({question:q,payload:p})=>`<article class="review-card"><span class="pill muted">${p.draft.committed?'已作答 · 待完成归因':'尚未提交独立作答'}</span><h3>${esc(q.paper||'个人题目')} · 第${esc(q.qno||'—')}题</h3><p>${esc(String(q.stem||'图片题').slice(0,90))}</p><p class="hint">最近保存：${esc(p.updatedAt?new Date(p.updatedAt).toLocaleString('zh-CN'):'时间未记录')}</p>${mark('继续这份草稿','resume-draft',`data-id="${esc(q.id)}"`,'primary')}</article>`).join('')||'<p class="notice">当前没有未完成的复盘草稿。重做时选择“暂存”后，可从这里继续。</p>'}</div><div class="backup-actions">${button('立即同步','sync')}${button('关闭','close')}</div>`);
  }
  function openTrainingInbox(){
    const basic=[...(raw().findRecords||[]),...(raw().trainRecords||[])].filter(r=>r.items&&r.results?.some(x=>!x.correct)).slice(-12).reverse();
    const records=known().filter(r=>r.exam===S().exam).slice().sort((a,b)=>String(b.date).localeCompare(String(a.date))).slice(0,20);
    openModal('训练错题回流 · 收题后再独立重做',`<p class="notice">已经有题面的练习可直接回流。粉笔报告只有题号与成绩时，需要补材料、题干和选项；不会根据统计数字编造题目。</p><h3>找数／计算基本功</h3>${basic.map(r=>`<article class="review-card"><p>${esc(r.date)} · ${r.type==='find'?'找数':'计算'} · ${r.correct}/${r.total}正确</p>${mark('错题回到独立复盘','drill-return',`data-id="${esc(r.id)}"`,'primary small')}</article>`).join('')||'<p class="hint">暂无保存了题面的基本功错题。</p>'}<h3>当前考试的训练与模考报告</h3>${records.map(r=>{const numbers=trainingNumbers(r);return `<article class="review-card"><h4>${esc(r.source)}</h4><p class="hint">${esc(r.date)} · ${esc(r.module)} · ${r.correct}/${r.total}正确</p><div class="backup-actions">${numbers.map(n=>mark(`第${n}题 · ${findTrainingQuestion(raw(),r.id,n)?'继续重做':'收齐原题'}`,'training-question',`data-record="${esc(r.id)}" data-question="${n}"`,'secondary small')).join('')}${mark(numbers.length?'补录其他题号':'补录错题题面','training-question',`data-record="${esc(r.id)}"`,'ghost small')}</div></article>`;}).join('')||'<p class="hint">当前考试暂无训练报告。先记录粉笔训练结果，或直接新增题目。</p>'}<div class="backup-actions">${mark('新增题目／截图','add-question')}${mark('批量添加原题','question-batch')}</div>`);
  }
  function openTrainingReturn(recordId,questionNo){
    const record=known().find(r=>r.id===recordId);if(!record){notify('未找到这组训练记录。');return;}
    const number=Number(questionNo)||'',linked=number&&findTrainingQuestion(raw(),recordId,number);
    if(linked){openOriginal([linked.id]);return;}
    const candidates=raw().wrongQuestions.slice().sort((a,b)=>Number(b.paper===record.source)-Number(a.paper===record.source));
    openModal('关联原题 · 保留训练来源',`<p>${esc(record.source)} · ${esc(record.module)}</p><p class="notice">选择已有题不会重复收录；尚未收题可拍图或粘贴补齐。请亲自核对材料、题干和选项是否为同一道题。</p><label class="field"><span>这组训练中的原题号</span><input id="training-return-number" type="number" min="1" max="${record.total}" value="${number}" placeholder="1—${record.total}"></label>${candidates.length?`<label class="field"><span>关联已经收录的原题（请核对）</span><select id="training-return-existing"><option value="">请选择原题</option>${candidates.map(q=>`<option value="${esc(q.id)}">${esc(q.paper||'个人题目')} · 第${esc(q.qno||'—')}题 · ${esc(String(q.stem||'图片题').slice(0,50))}</option>`).join('')}</select></label><div class="backup-actions">${mark('确认同题，独立重做','training-link',`data-record="${esc(recordId)}"`,'primary')}</div>`:''}<div class="backup-actions">${mark('补录这道题的材料／题干／选项','training-capture',`data-record="${esc(recordId)}"`)}${mark('回到回流清单','training-inbox')}</div>`);
  }
  async function capturedQuestion(payload){
    const context=pendingTrainingCapture;pendingTrainingCapture=null;ctx.render();
    if(!context||payload.ids?.length!==1)return;
    const captured=raw().wrongQuestions.find(q=>q.id===payload.ids[0]);
    if(captured?.sourceTrainingId!==context.recordId||String(captured?.sourceTrainingQuestion)!==String(context.question))return;
    try{await persistArchive(linkTrainingQuestion(raw(),payload.ids[0],context.recordId,context.question));openOriginal(payload.ids);}
    catch(error){notify(`题目已保存，训练关联待补：${error.message}`);}
  }
  function priorityPanel(){const tasks=priorities();return `<section class="card"><div class="card-header"><h2>下一步，针对具体问题</h2>${mark('进入练习室','practice','','ghost small')}</div><div class="card-body">${tasks.length?tasks.map(t=>`<article class="review-card"><span class="pill ${t.evidenceLevel==='diagnose'?'amber':'blue'}">${t.evidenceLevel==='diagnose'?'先诊断':'有训练证据'}</span><h3>${esc(t.module)} · ${esc(t.topic||'原题复习')}</h3><p>${esc(t.why)}</p><p><strong>现在做：</strong>${esc(t.nextAction)}</p><div class="backup-actions">${t.legacyIds?.length?mark(`复习相关原题（${t.legacyIds.length}题）`,'priority-review',`data-ids="${esc(t.legacyIds.join(','))}"`):mark('记录同类新题验证','priority-record',`data-module="${esc(t.module)}" data-topic="${esc(t.topic)}" data-action-id="${esc(t.actionIds?.[0]||'')}"`)}</div></article>`).join(''):empty('先取得具体训练证据','记录一组新题的考点与结果，或导入旧复盘资料，才能提出具体任务。')}</div></section>`;}
  function libraryToolbar(){return taskPanel()+`<div class="backup-actions">${mark('继续原题复习','practice','','primary')}${mark('新增题目／截图','add-question')}${mark('批量添加题目','question-batch')}${mark('诊断线索','diagnostics')}${mark('错因与复习统计','causes')}${mark('成语与词语','words')}${mark('常识与知识','knowledge-library')}${mark('方法库与提示卡','methods')}${mark('统计／导出','insights')}${button('学习提醒','reminder-settings')}</div>`;}
  const queueFilters=()=>({status:mode,...(module==='all'?{}:{module}),...(point?{point}:{}),...(cause?{cause}:{})});
  function renderPractice(){
    const all=getReviewQueue(raw(),todayKey(),{status:'all',...(module==='all'?{}:{module})});
    const queue=getReviewQueue(raw(),todayKey(),queueFilters()),pages=Math.max(1,Math.ceil(queue.length/12));queuePage=Math.min(queuePage,pages);const related=all.map(x=>x.question);
    return header('PRACTICE ROOM / 把旧积累接着用','今天，该把哪些题练稳。','复盘、关卡复习、找数与词语练习在同一处；每次记录继续保留。',mark('新增题目','add-question','','primary'))+taskPanel()+`
    <div class="metric-grid"><div class="metric"><span>待复盘</span><strong class="metric-value">${all.filter(x=>x.question.status==='待复盘').length}</strong><span>先复原过程，确认具体问题</span></div><div class="metric"><span>到期原题</span><strong class="metric-value">${all.filter(x=>x.isDue).length}</strong><span>按原进度继续，不要求一次清空</span></div><div class="metric"><span>原题关卡已过</span><strong class="metric-value">${all.filter(x=>x.question.stage>=5||x.question.status==='已掌握').length}</strong><span>仍需未见题和整卷验证</span></div></div>
    <div class="filters">${select('复习范围','queue-mode',[['due','到期复习'],['pending','待复盘'],['stubborn','反复出错'],['rescreen','错题重刷'],['all','全部题目']],mode)}${select('模块','queue-module',[['all','全部模块'],...new Set([...MODULES.filter(x=>x!=='整卷模考'),...raw().wrongQuestions.map(x=>x.module)])],module)}${select('考点','queue-point',[['','全部考点'],...new Set(related.map(q=>q.point).filter(Boolean))],point)}${select('错因','queue-cause',[['','全部错因'],...new Set(related.map(q=>q.cause).filter(Boolean))],cause)}${mark('开始本组5题','queue-start','','primary')}${mark('成语与词语','words')}${mark('常识与知识','knowledge-library')}${mark('找数基本功','find')}${mark('计算基本功','calculate')}${mark('训练与错因统计','causes')}${mark('方法库','methods')}${mark('批量收题','question-batch')}${mark('统计／导出','insights')}</div>
    <div class="review-list queue-list">${queue.length?queue.slice((queuePage-1)*12,queuePage*12).map(({question:q,isDue,isStubborn,latestReview})=>`<article class="review-card"><div class="split"><span class="pill ${isStubborn?'amber':'muted'}">${q.stage>=5?'原题关卡通过':q.status==='待复盘'?'待复盘':`第${q.stage}关${isDue?' · 到期':''}`}</span><span class="hint">${esc(q.nextReview||'复盘后安排')}</span></div><h3>${esc(q.module)} · ${esc(q.point||'考点待确认')}</h3><p>${esc(q.paper)} · 第${esc(q.qno||'—')}题</p><p>${esc(String(q.stem||'图片题').slice(0,90))}</p><div class="backup-actions">${mark('独立复习','original',`data-id="${esc(q.id)}"`,'primary small')}${mark('编辑复盘','edit-question',`data-id="${esc(q.id)}"`,'secondary small')}${mark('选项图片补录','repair-options',`data-id="${esc(q.id)}"`,'ghost small')}${mark('PDF裁切修正','repair-crop',`data-id="${esc(q.id)}"`,'ghost small')}${mark('重刷此题','rescreen',`data-id="${esc(q.id)}"`,'ghost small')}</div></article>`).join(''):empty('当前范围没有待处理题目','可以切换范围，或从旧备份批量导入已有题目。')}</div><div class="pagination">${mark('上一页','queue-page',`data-page="${queuePage-1}" ${queuePage===1?'disabled':''}`)}<span>${queuePage} / ${pages} · ${queue.length}题</span>${mark('下一页','queue-page',`data-page="${queuePage+1}" ${queuePage===pages?'disabled':''}`)}</div>`;
  }
  function renderCauses(){
    const stats=aggregateCauses(raw()),logs=raw().reviewRecords||[],find=raw().findRecords||[],train=raw().trainRecords||[],words=raw().wordReviews||[];
    return header('FEEDBACK / 复盘与训练统计','把反复的问题，变成一次改进。','题目出现次数与原题复习日志分开统计；错题占比不能当作整个考点错误率。',mark('回练习室','practice'))+`
    <div class="metric-grid"><div class="metric"><span>原题复习记录</span><strong class="metric-value">${logs.length}</strong><span>旧记录与新练习均保留</span></div><div class="metric"><span>找数／计算记录</span><strong class="metric-value">${find.length+train.length}</strong><span>基本功练习，不纳入新题分数</span></div><div class="metric"><span>词语复习记录</span><strong class="metric-value">${words.length}</strong><span>回忆与辨析分别练习</span></div></div><div class="module-grid">${stats.groups.map(g=>`<article class="card review-card"><h3>${esc(g.cause||'错因待诊断')}${g.calcCause?` · ${esc(g.calcCause)}`:''}</h3><p>${g.count}道题；${g.reviewFailureCount}次复习未通过；${g.recentFailureCount}道题最近仍失败。</p><div class="backup-actions">${mark('复习这些题','priority-review',`data-ids="${esc(g.legacyIds.join(','))}"`)}${mark('共用一个改进动作','shared-action',`data-ids="${esc(g.legacyIds.join(','))}" data-cause="${esc(g.calcCause||g.cause)}"`)}</div></article>`).join('')}</div><section class="card"><div class="card-header"><h2>最近基本功练习</h2></div><div class="card-body">${[...find.map(x=>({...x,label:'找数'})),...train.map(x=>({...x,label:'计算'}))].slice(-12).reverse().map(x=>`<p>${esc(x.date||'旧记录')} · ${x.label} · ${esc(x.correct??x.right??'—')}/${esc(x.total??'—')} · ${esc(x.seconds??'未知')}秒 ${x.items&&x.correct<x.total?mark('错题回流','drill-return',`data-id="${esc(x.id)}"`,'ghost small'):''}</p>`).join('')||'<p>尚无基本功练习记录。</p>'}</div></section>`;
  }
  async function saveReviewAction(payload){
    draftBridge.clear(payload.question.id,payload.attempt.attemptId);
    const result=linkReviewAction(S(),payload,uuid());
    if(result){ctx.saveState();ctx.render();}
    return result;
  }
  const draftBridge=createReviewDraftBridge({getState:S,saveState:ctx.saveState,notify});
  const learningCards=createLearningCards({getArchive:raw,saveArchive:persistArchive,openModal,notify,onSaved:()=>ctx.render(),resumeQuestion:id=>openOriginal([id])});
  const workbench=createRedoWorkbench({getArchive:raw,saveArchive:persistArchive,imageMarkup:ctx.imageMarkup,openModal,notify,
    openQuestion:(id,options)=>capture.open(id,options),captureLearning:q=>learningCards.capture(q),loadDraft:draftBridge.load,onDraftChanged:draftBridge.changed,
    onSaved:saveReviewAction,openTransfer:async payload=>{const action=await saveReviewAction(payload);if(action)ctx.openReview(action.id);else notify('先留下具体改进动作，再确定同类新题的验证条件。');}});
  window.addEventListener('pagehide',draftBridge.flush);
  modal.addEventListener('close',()=>{draftBridge.flush();ctx.render();});
  const capture=createQuestionCapture({getArchive:raw,saveArchive:persistArchive,imageMarkup:ctx.imageMarkup,openModal,notify,onSaved:capturedQuestion});
  const insights=createReviewInsights({getArchive:raw,imageMarkup:ctx.imageMarkup,openModal,notify,esc,openOriginal:(ids)=>workbench.open(ids)});
  const openOriginal=(ids,index=0,kind='original')=>workbench.open(ids,index,kind);
  const openQuestion=id=>{pendingTrainingCapture=null;capture.open(id);};
  function openBatch(kind='reports'){
    batch={kind,candidates:[],images:[],sourceText:''};
    openModal(kind==='reports'?'训练成绩 · 题量、正确数与用时':'批量添加题目：保留原题与原始来源',`<form id="study-batch-source"><div class="import-route"><b>这是什么资料？</b><p>当前录入训练成绩。若文件里是题干、选项和答案，请转到错题收录，图片会一并保留。</p>${mark('改为导入错题／套卷','route-questions','','primary')}</div><div class="form-grid">${field('这批资料的共同来源（可补充）','source','','text','placeholder="如：粉笔某场模考"')}${field('练习日期','date',todayKey(),'date','required')}${area(kind==='reports'?'粘贴报告文字或表格':'粘贴含表头的题目表格','text','',kind==='reports'?'模块\t题量\t答对\t分钟\n资料分析\t20\t17\t25\n言语理解\t30\t21\t28':'模块\t考点\t来源\t题号\t题干\tA\tB\tC\tD\t正确答案\t我的答案')}<label class="field full-width"><span>截图／PDF／Excel／CSV／文本（可多选）</span><input id="study-batch-files" type="file" multiple accept="image/png,image/jpeg,image/webp,.pdf,.xlsx,.xls,.csv,.tsv,.txt"></label></div><p class="hint">先提取文字，再核对候选内容。未读出的题量、答案、耗时保持待补；截图识别在本设备运行，首次需要下载识别组件。</p><div id="batch-progress" role="status"></div><div class="form-error" role="alert"></div><div class="form-actions">${mark('读取所选文件','read-files')}${mark('取消识别','cancel-read','','ghost')}<button class="btn primary" type="submit">生成核对清单</button></div></form>`);
  }
  function csvRows(text){const sep=text.includes('\t')?'\t':',',rows=[],row=[];let cell='',quoted=false;for(let i=0;i<=text.length;i++){const c=text[i];if(c==='"'){if(quoted&&text[i+1]==='"'){cell+='"';i++;}else quoted=!quoted;}else if(!quoted&&(c===sep||c==='\n'||c===undefined)){row.push(cell.replace(/\r$/,''));cell='';if(c!==sep){if(row.some(x=>x.trim()))rows.push(row.splice(0));else row.length=0;}}else if(c!==undefined)cell+=c;}return rows;}
  function questionCandidates(text){const rows=csvRows(text).filter(r=>!r[0]?.startsWith('【来源：')),headers=rows.shift()||[];const keys={'模块':'module','考点':'point','来源':'paper','试卷':'paper','题号':'qno','题干':'stem','材料':'material','正确答案':'correctAnswer','答案':'correctAnswer','我的答案':'myAnswer','错因':'cause','细分错因':'calcCause','备注':'notes','笔记':'notes'};if(!headers.includes('题干'))throw Error('题目表格需要“题干”列；识别整页试卷后请先整理成表格，避免错配题目与答案。');return rows.filter(r=>r.length>1).map((row,i)=>{const q={id:uuid(),createdAt:todayKey(),module:'',point:'',paper:'',qno:'',stem:'',material:'',options:['','','',''],myAnswer:'',correctAnswer:'',cause:'',notes:[]};headers.forEach((h,n)=>{h=h.trim();if(keys[h])q[keys[h]]=h==='备注'||h==='笔记'?[row[n]||'']:row[n]||'';else if(/^[ABCD]$/.test(h))q.options['ABCD'.indexOf(h)]=row[n]||'';});return {record:q,line:i+2,missing:[],warnings:[]};});}
  function batchPreview(){
    const reports=batch.kind==='reports';
    openModal(reports?'核对整组结果后，一次保存':'核对题目与答案后，一次添加',`<p class="notice amber">识别结果不是已确认事实。请核对原报告；${reports?'不从正确率推算分数，不把未填内容补成0。':'考点和题号可能错配，未核对答案不能直接用于复习通过。'}</p><form id="study-batch-confirm"><div class="batch-candidates">${batch.candidates.map(({record:r,warnings=[],missing=[]},i)=>`<article class="card review-card" data-candidate="${i}">${check(`保存第${i+1}条`,`${i}:selected`,true)}${warnings.length?`<p class="hint">${esc(warnings.join('；'))}</p>`:''}<div class="form-grid">${select('模块',`${i}:module`,[['','待确认'],...MODULES.filter(module=>reports||module!=='整卷模考')],r.module)}${field('来源',`${i}:source`,r.source||r.paper||batch.source,'text','required')}${field('日期',`${i}:date`,r.date||batch.date,'date','required')}${field('考点',`${i}:topic`,r.topic||r.point||'','text',reports?'':'required')}${reports?`${field('总题量',`${i}:total`,r.total,'number','required min="1"')}${field('答对数',`${i}:correct`,r.correct,'number','required min="0"')}${field('未答数（需确认）',`${i}:unanswered`,r.unanswered,'number','required min="0"')}${field('猜答数（需确认）',`${i}:guesses`,r.guesses,'number','required min="0"')}${field('用时分钟（未知留空）',`${i}:minutes`,r.minutes,'number','min="0.01" step="0.01"')}${select('熟悉度',`${i}:familiarity`,[['unknown','未知'],['unseen','全部未见'],['repeat','熟题'],['mixed','混合']],r.familiarity||'unknown')}${`<div data-paper-fields="${i}" class="full-width"><div class="form-grid">${field('报告实际总分',`${i}:paperScore`,r.paperScore,'number','required min="0" step="0.1"')}${field('成绩来源',`${i}:scoreSource`,r.scoreSource||'')}</div></div>`}`:`${field('原题号',`${i}:qno`,r.qno)}${area('题干',`${i}:stem`,r.stem)}${area('材料',`${i}:material`,r.material)}${r.options.map((o,j)=>field(`选项${'ABCD'[j]}`,`${i}:option${j}`,o)).join('')}${select('正确答案',`${i}:answer`,[['','待核对'],...'ABCD'],r.correctAnswer)}${select('我的答案',`${i}:myAnswer`,[['','未记录'],...'ABCD'],r.myAnswer)}`}</div>${reports?check('这是完整题组（未答已计入总量）',`${i}:complete`,false):''}</article>`).join('')}</div>${reports?'<p class="hint">批量记录默认用于诊断，不追认事先没有约定的验收规则；需要验收时，从具体动作或训练计划开始。</p>':''}${finish(reports?'保存已核对的训练组':'添加已核对的题目')}</form>`);
    batch.candidates.forEach((_,index)=>syncBatchCandidate(index));
  }
  function syncBatchCandidate(index){const card=$(`[data-candidate="${index}"]`);if(!card)return;const selected=card.querySelector(`[name="${index}:selected"]`);card.querySelectorAll('input,select,textarea').forEach(control=>{if(control!==selected)control.disabled=!selected.checked;});const paper=card.querySelector('[data-paper-fields]');if(paper){const whole=card.querySelector(`[name="${index}:module"]`).value==='整卷模考';paper.hidden=!whole;paper.querySelectorAll('input,select,textarea').forEach(control=>{control.disabled=!selected.checked||!whole;});}}
  async function saveBatch(form){
    const data=Object.fromEntries(new FormData(form)),reports=batch.kind==='reports',records=[],questions=[];let next=structuredClone(raw());
    const sourceReportId=uuid();next.reports=[...(next.reports||[]),{id:sourceReportId,date:batch.date,source:batch.source,text:batch.sourceText}];
    const attachmentIds=[];for(const img of batch.images){const id=`source-${uuid()}`;next._images={...next._images,[id]:img.dataUrl};attachmentIds.push(id);}
    for(let i=0;i<batch.candidates.length;i++){
      if(!data[`${i}:selected`])continue;const v=key=>data[`${i}:${key}`],base=batch.candidates[i].record;
      if(reports){const r={id:uuid(),date:v('date'),exam:S().exam,module:v('module'),source:v('source').trim(),sourceUrl:'',total:Number(v('total')),correct:Number(v('correct')),unanswered:Number(v('unanswered')),guesses:Number(v('guesses')),minutes:v('minutes')===''?null:Number(v('minutes')),difficulty:'常规',familiarity:v('familiarity'),isNew:v('familiarity')==='unseen',validity:'valid',mode:'fenbi',complete:!!v('complete'),ruleVersion:null,reason:'',note:'由批量资料核对录入',topic:v('topic').trim(),listsConfirmed:false,wrongQuestions:'',blankQuestions:'',guessQuestions:'',slowQuestions:'',sourceImageIds:attachmentIds,sourceReportId};
        if(r.module==='整卷模考')Object.assign(r,{paperScore:Number(v('paperScore')),scoreSource:v('scoreSource')||'',template:S().profile.examSettings[S().exam].template,cardMinutes:null,cardCompleted:false});
        const signature=JSON.stringify([r.date,r.exam,r.module,r.source,r.total,r.correct,r.minutes,r.topic]);r.importKey=signature;if(S().records.some(x=>x.importKey===signature)||records.some(x=>x.importKey===signature))continue;
        const errors=validateRecord(r);if(errors.length)throw Error(`第${i+1}条：${errors.join('；')}`);records.push(r);
      }else{const q={...base,id:uuid(),createdAt:v('date'),module:v('module'),point:v('topic').trim(),paper:v('source').trim(),qno:v('qno'),stem:v('stem'),material:v('material'),options:[0,1,2,3].map(j=>v(`option${j}`)),correctAnswer:v('answer'),myAnswer:v('myAnswer')};const signature=JSON.stringify([q.paper,q.qno,q.stem]);q.importKey=signature;if(next.wrongQuestions.some(x=>x.importKey===signature||JSON.stringify([x.paper,String(x.qno||''),x.stem])===signature))continue;next=addQuestion(next,q);questions.push(q);}
    }
    if(!records.length&&!questions.length)throw Error('没有新的已选记录；相同批量内容不会重复添加。');
    const proposed=records.length?{...S(),records:[...S().records,...records]}:null;if(proposed){const errors=validateBackup(proposed);if(errors.length)throw Error(errors[0]);}
    await persistArchive(next);
    if(proposed){S().records=proposed.records;ctx.saveState();}
    $('#modal').close();ctx.render();notify(`已保存${records.length||questions.length}${reports?'组训练':'道题'}；重复项已跳过。`);
  }
  async function openWords(){await loadBanks();wordContext=null;wordPage=1;const items=wordBank.chengyu.groups.flatMap(g=>g.items).map(x=>({...x,kind:'成语'})).concat(wordBank.shibi.items.map(x=>({...x,kind:'词语'})));openModal('成语与词语 · 保留旧词库',`<div class="library-intro"><small>言语 · 长期积累</small><h3>词义清楚，辨析才有依据。</h3><p>775条成语 · 397条实词 · 原有个人摘录 ${raw().idioms?.length||0} 条</p></div><div class="backup-actions">${mark('个人词语卡','personal-words')}${mark('旧版个人摘录','legacy-words')}${mark('常识与知识','knowledge-library')}</div><div class="filters"><input id="word-search" placeholder="输入词语或含义关键词" aria-label="搜索词语"><select id="word-filter" aria-label="词语范围">${options([['all','全部词库'],['成语','成语'],['词语','词语'],['due','到期复习'],['starred','已收藏']],'all')}</select></div><div id="word-list"></div><div id="word-detail"></div>`);renderWordList(items);}
  function wordItems(){return wordBank.chengyu.groups.flatMap(g=>g.items).map(x=>({...x,kind:'成语'})).concat(wordBank.shibi.items.map(x=>({...x,kind:'词语'})));}
  function renderWordList(items=wordItems()){
    const query=($('#word-search')?.value||'').trim(),filter=$('#word-filter')?.value||'all';const logs=raw().wordReviews||[],starred=raw().wordStars||[];
    const rows=items.filter(x=>{if(query&&!JSON.stringify(x).includes(query))return false;if(filter==='starred')return starred.includes(x.term);if(filter==='due'){const last=logs.filter(r=>r.term===x.term).at(-1);return last&&last.nextReview<=todayKey();}return filter==='all'||x.kind===filter;});
    const pages=Math.max(1,Math.ceil(rows.length/30));wordPage=Math.max(1,Math.min(pages,wordPage));
    $('#word-list').innerHTML=`<p class="hint">${rows.length}条匹配 · 第 ${wordPage} / ${pages} 页</p><div class="word-grid">${rows.slice((wordPage-1)*30,wordPage*30).map(x=>mark(`${esc(x.term)}${starred.includes(x.term)?' ★':''}`,'word',`data-term="${esc(x.term)}"`,'secondary')).join('')}</div><div class="pagination">${mark('上一页','word-page',`data-page="${wordPage-1}" ${wordPage===1?'disabled':''}`)}${mark('下一页','word-page',`data-page="${wordPage+1}" ${wordPage===pages?'disabled':''}`)}</div>`;
  }
  function openWord(term){const word=wordItems().find(x=>x.term===term);wordContext={word,start:Date.now(),revealed:false};$('#word-detail').innerHTML=`<section class="card"><div class="card-body"><h2>${esc(term)}</h2><p>先说出含义、适用语境或易混词，再展开核对。</p>${area('我的回忆（选填）','wordRecall','','可以口述，也可以写一句解释。')}${mark('查看释义与例句','word-reveal','','primary')}${mark((raw().wordStars||[]).includes(term)?'取消收藏':'收藏','word-star')}</div></section>`;$('#word-detail').scrollIntoView({behavior:'smooth',block:'nearest'});}
  function revealWord(){if(!wordContext)return;const w=wordContext.word;wordContext.revealed=true;$('#word-detail').innerHTML=`<section class="card"><div class="card-body"><h2>${esc(w.term)}</h2><p>${esc(w.paraphrase||(w.notes||[]).join('\n'))}</p>${w.side?`<p><strong>侧重：</strong>${esc(w.side)}</p>`:''}${w.confuse?`<p><strong>易混：</strong>${esc(typeof w.confuse==='string'?w.confuse:JSON.stringify(w.confuse))}</p>`:''}${(w.sentences||[]).map(x=>`<p>${esc(x.c)}<small> ${esc(x.o)}</small></p>`).join('')}${w.origins?`<p class="hint">来源：${esc(w.origins)}</p>`:''}${w.confuseSentences?.length?`<h4>易混词对照语境</h4>${w.confuseSentences.map(x=>`<blockquote>${esc(x.c)}<small>${esc(x.o)}</small></blockquote>`).join('')}`:''}<div class="backup-actions">${mark('回忆正确','word-result','data-correct="true"','primary')}${mark('仍混淆／未想起','word-result','data-correct="false"')}${mark((raw().wordStars||[]).includes(w.term)?'取消收藏':'收藏','word-star')}</div><p class="hint">此处记录词义回忆，不等同于逻辑填空新题得分。</p></div></section>`;}
  function openDiagnostics(){const clues=diagnosticClues(raw());openModal('诊断线索 · 先核对，再决定',`<div class="library-intro"><small>从记录找到待验证的问题</small><h3>给出线索，不替你认定错因。</h3><p>这里使用已收题和复习记录。缺少全部做题分母，不能据此计算模块错误率或预测分数。</p></div><div class="knowledge-grid">${clues.map(g=>`<article class="knowledge-topic"><span class="pill muted">${g.smallSample?'少量收题线索':'收题分布线索'}</span><h3>${esc(g.module)} · ${esc(g.point)}</h3><p>${g.ids.length}道收题；${esc(g.reason)}。</p><p class="hint">${esc(g.next)}</p>${mark('独立重做后核对','priority-review',`data-ids="${esc(g.ids.join(','))}"`,'primary small')}</article>`).join('')||'<p class="notice">尚无题目证据。先导入并核对题目，不从空数据猜弱项。</p>'}</div>`);}
  function openLegacyWords(){openModal('原有个人词汇摘录',`<p class="hint">完整保留旧备份的词语、成语和自由笔记，不自动改写释义。</p><div class="knowledge-grid">${(raw().idioms||[]).map(x=>`<article class="review-card"><span class="pill muted">${esc(x.kind||'个人摘录')} · ${esc(x.date||'')}</span><p class="note-text">${esc(x.text||JSON.stringify(x))}</p></article>`).join('')||'<p>尚未导入旧版个人摘录。</p>'}</div>${mark('返回词库','words')}${mark('新建结构化词语卡','personal-words')}`);}
  function openKnowledge(){
    const entries=TOPIC_CATALOG.filter(x=>x.module==='常识判断'||x.module==='政治理论');
    openModal('常识与政治 · 知识整理',`<div class="library-intro"><small>知识保分</small><h3>先定位领域，再核对依据。</h3><p>旧版知识框架与个人问答分别保留。下方为复盘要点，不作为未经核实的时政答案。</p></div><div class="backup-actions">${mark('我的知识问答卡','knowledge-cards','','primary')}${mark('词语与成语','words')}</div><label class="field"><span>查找领域与易混点</span><input type="search" id="knowledge-search" placeholder="如：科技、法律、地理"></label><div class="knowledge-grid">${entries.map(x=>`<article class="knowledge-topic"><span class="pill muted">${esc(x.module)}</span><h3>${esc(x.title)}</h3><details><summary>展开知识边界与复盘要点</summary>${x.lines.map(l=>`<p style="margin-left:${Math.min(3,l.depth)}em">${esc(l.title)}</p>`).join('')}<p class="hint">来源：${esc(x.source)} · 历史资料，涉及时效内容需核对。</p></details></article>`).join('')}</div>`);
    $('#knowledge-search').oninput=e=>{for(const card of document.querySelectorAll('.knowledge-topic'))card.hidden=!card.textContent.includes(e.target.value.trim());};
  }
  async function startFind(){const prior=modal.firstChild,route=location.hash,wasOpen=modal.open;await loadBanks();if(modal.firstChild!==prior||location.hash!==route||modal.open!==wasOpen)return;stopDrill();const items=[...findBank.items].sort(()=>Math.random()-.5).slice(0,5);drill={id:uuid(),type:'find',items,index:0,results:[],start:Date.now(),questionStart:Date.now(),revealed:false};showDrill();}
  function startCalculation(kind='add'){stopDrill();drill={id:uuid(),type:'calculate',kind,items:Array.from({length:10},()=>calculationItem(kind)),index:0,results:[],start:Date.now(),questionStart:Date.now(),revealed:false};showDrill();}
  function showDrill(){
    stopDrillTimer();const q=drill.items[drill.index];drill.questionStart=Date.now();drill.revealed=false;
    openModal(`${drill.type==='find'?'找数基本功 · 每题30秒':'计算基本功'} · ${drill.index+1}/${drill.items.length}`,`<div data-drill-session="${esc(drill.id)}">${drill.type==='find'?`<p id="drill-countdown" role="timer" aria-live="off">剩余 30 秒</p><progress id="drill-time-progress" value="30" max="30" aria-label="本题剩余时间"></progress><div class="original-stem">${esc(q.material)}</div><h3>${esc(q.q)}</h3><div class="answer-options">${q.options.map((o,i)=>mark(`${'ABCD'[i]}. ${esc(o)}`,'drill-answer',`data-value="${i}"`,'secondary answer-option')).join('')}</div>`:`<h2 class="calculation-prompt">${esc(q.prompt)}</h2><form id="study-calc-form">${field('计算结果','answer','','text','required inputmode="decimal" autocomplete="off"')}<button type="submit" class="btn primary">核对答案</button></form>`}<div id="drill-result" role="status"></div><p class="hint">${drill.type==='find'?'30秒未作答自动记为本题超时；完成本组后保存。关闭弹窗或切换页面会停止本组。':'训练素材与真实考试新题分别统计。关闭弹窗可中止本组。'}</p></div>`);
    drillOwner=$('[data-drill-session]');const session=drill,owner=drillOwner;
    if(drill.type==='find')drillTimer=setInterval(()=>{if(drill!==session||drillOwner!==owner||!owner.isConnected||!modal.open){stopDrillTimer();return;}const left=Math.max(0,Math.ceil((session.questionStart+30000-Date.now())/1000));owner.querySelector('#drill-countdown').textContent=`剩余 ${left} 秒`;owner.querySelector('#drill-time-progress').value=left;if(left===0)answerDrill(null);},200);
  }
  function answerDrill(value){
    if(!drill||drill.revealed||!drillOwner?.isConnected||!modal.open)return;
    const q=drill.items[drill.index],timedOut=drill.type==='find'&&Date.now()-drill.questionStart>=30000;
    const correct=!timedOut&&(drill.type==='find'?Number(value)===q.answer:isCalculationCorrect(value,q.answer)),seconds=timedOut?30:Math.max(1,Math.round((Date.now()-drill.questionStart)/1000));
    drill.revealed=true;stopDrillTimer();drill.results.push({index:drill.index,correct,seconds,answer:timedOut?null:value,prompt:q.q||q.prompt,timedOut});
    drillOwner.querySelectorAll('[data-action="study:drill-answer"]').forEach(button=>{button.disabled=true;});
    drillOwner.querySelector('#drill-result').innerHTML=`<div class="notice ${correct?'':'amber'}"><strong>${timedOut?'本题超时，已记录':correct?'本题正确':'本题需要再看'} · ${seconds}秒</strong><p>${esc(q.explain||q.explanation)}</p></div>${mark(drill.index+1<drill.items.length?'下一题':'保存本组结果','drill-next','','primary')}`;
  }
  async function finishDrill(){
    const session=drill,owner=drillOwner;if(!session||session.saving||session.results.length!==session.items.length)return;session.saving=true;stopDrillTimer();
    try{let next=structuredClone(raw());const key=session.type==='find'?'findRecords':'trainRecords';const record={id:session.id,date:todayKey(),type:session.type,kind:session.kind||'找数',correct:session.results.filter(x=>x.correct).length,total:session.items.length,seconds:session.results.reduce((n,x)=>n+x.seconds,0),results:session.results,items:session.items,source:session.type==='find'?'旧复盘找数素材12题':'计算基本功生成练习'};
      if(!(next[key]||[]).some(item=>item.id===record.id)){next[key]=[...(next[key]||[]),record];await persistArchive(next);}
      if(drill!==session||drillOwner!==owner||!owner?.isConnected||!modal.open){notify('本组基本功结果已保存');return;}
      stopDrill();openModal('本组基本功练习已保存',`<p>${record.correct}/${record.total} 正确 · ${record.seconds}秒。</p><p>查看错误环节，随后在未见题中验证是否有改善。</p>${record.correct<record.total?mark('错题回到独立复盘','drill-return',`data-id="${esc(record.id)}"`,'primary'):''}${mark('查看训练统计','causes')}`);
    }finally{session.saving=false;}
  }
  async function act(b){
    const name=b.dataset.action.slice(6),id=b.dataset.id;
    if(name==='practice'){document.querySelector('#modal').close();location.hash='practice';ctx.render();}
    if(name==='causes'){document.querySelector('#modal').close();location.hash='causes';ctx.render();}
    if(name==='add-question')openQuestion();
    if(name==='edit-question')openQuestion(id);
    if(name==='repair-options'||name==='repair-crop'){pendingTrainingCapture=null;capture.open(id,{section:name==='repair-options'?'options':'crop'});}
    if(name==='drafts')openDrafts();
    if(name==='resume-draft'){const entry=draftEntries().find(x=>x.question.id===id);if(entry)workbench.resumeDraft(entry.payload);else notify('这份草稿已完成或暂未同步到本机。');}
    if(name==='training-inbox')openTrainingInbox();
    if(name==='training-question')openTrainingReturn(b.dataset.record,b.dataset.question);
    if(name==='training-capture'){const record=known().find(r=>r.id===b.dataset.record),number=Number($('#training-return-number').value);if(!record||!Number.isInteger(number)||number<1||number>record.total)throw Error('请输入本组范围内的原题号');pendingTrainingCapture={recordId:record.id,question:number};capture.open(null,{defaults:{paper:record.source,qno:String(number),module:record.module==='整卷模考'?'':record.module,sourceTrainingId:record.id,sourceTrainingQuestion:number}});}
    if(name==='training-link'){const recordId=b.dataset.record,number=Number($('#training-return-number').value),record=known().find(r=>r.id===recordId),qid=$('#training-return-existing').value;if(!record||!Number.isInteger(number)||number<1||number>record.total)throw Error('请输入本组范围内的原题号');await persistArchive(linkTrainingQuestion(raw(),qid,recordId,number));openOriginal([qid]);}
    if(name==='batch')openBatch();
    if(name==='question-batch')capture.openImport();
    if(name==='methods')workbench.openMethods();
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
    if(name==='words')await openWords();
    if(name==='word-page'){wordPage=Number(b.dataset.page);renderWordList();}
    if(name==='legacy-words')openLegacyWords();
    if(name==='knowledge-library')openKnowledge();
    if(name==='diagnostics')openDiagnostics();
    if(name==='personal-words')learningCards.open('words');
    if(name==='knowledge-cards')learningCards.open('knowledge');
    if(name==='drill-return'){
      const record=[...(raw().findRecords||[]),...(raw().trainRecords||[])].find(x=>x.id===id);
      if(!record?.items)throw Error('该旧训练记录没有保存题目内容，请从新的基本功练习回流。');
      b.disabled=true;try{const result=returnTrainingMistakes(raw(),record,todayKey(),uuid);if(result.added)await persistArchive(result.archive);if(result.ids.length){notify(`已关联${result.ids.length}道训练错题；相同题目不会重复收录。`);openOriginal(result.ids);}else notify('本组没有错题。');}finally{if(b.isConnected)b.disabled=false;}
    }
    if(name==='word')openWord(b.dataset.term);
    if(name==='word-reveal')revealWord();
    if(name==='word-star'&&wordContext){const next=structuredClone(raw()),term=wordContext.word.term,stars=next.wordStars||[];next.wordStars=stars.includes(term)?stars.filter(x=>x!==term):[...stars,term];await persistArchive(next);b.textContent=next.wordStars.includes(term)?'取消收藏':'收藏';renderWordList();}
    if(name==='word-result'&&wordContext?.revealed){b.disabled=true;const next=structuredClone(raw()),correct=b.dataset.correct==='true',term=wordContext.word.term,last=(next.wordReviews||[]).filter(x=>x.term===term).at(-1),stage=correct?Math.min(3,(last?.stage||0)+1):0;next.wordReviews=[...(next.wordReviews||[]),{id:uuid(),term,kind:wordContext.word.kind,date:todayKey(),correct,stage,seconds:Math.max(1,Math.round((Date.now()-wordContext.start)/1000)),nextReview:datePlus(todayKey(),correct?[1,3,7][stage-1]:1)}];await persistArchive(next);wordContext=null;$('#word-detail').innerHTML='<p class="notice">本次回忆已记录，下次复习已安排。</p>';renderWordList();}
    if(name==='find')await startFind();
    if(name==='calculate')openModal('计算基本功',`<p>按你具体卡住的环节选一类，练10题后记录正确率与耗时。</p><div class="backup-actions">${[['add','加法对齐'],['subtract','减法与进退位'],['multiply','乘法'],['divide','除法'],['percent','百分数计算']].map(([kind,label])=>mark(label,'calculate-kind',`data-kind="${kind}"`)).join('')}</div>`);
    if(name==='calculate-kind')startCalculation(b.dataset.kind);
    if(name==='drill-answer'&&drillOwner?.contains(b))answerDrill(b.dataset.value);
    if(name==='drill-next'&&drill?.revealed){if(drill.index+1<drill.items.length){drill.index++;showDrill();}else{b.disabled=true;try{await finishDrill();}finally{if(b.isConnected)b.disabled=false;}}}
    if(name==='source-report'){const r=known().find(x=>x.id===id),report=raw().reports?.find(x=>x.id===r?.sourceReportId);openModal('原始报告与核对依据',`<pre class="note-text">${esc(report?.text||r?.sourceText||r?.sourceExcerpt||'尚无原始文本')}</pre>${(r?.sourceImageIds||[]).map(id=>ctx.imageMarkup(id,'报告截图')).join('')}`);}
  }
  document.addEventListener('click',event=>{const b=event.target.closest('[data-action^="study:"]');if(b&&!b.disabled)act(b).catch(error=>notify(error.message));});
  document.addEventListener('change',event=>{const el=event.target;if(el.name==='queue-mode'){mode=el.value;queuePage=1;ctx.render();}if(el.name==='queue-module'){module=el.value;point='';cause='';queuePage=1;ctx.render();}if(el.name==='queue-point'){point=el.value;queuePage=1;ctx.render();}if(el.name==='queue-cause'){cause=el.value;queuePage=1;ctx.render();}if(el.id==='word-filter'){wordPage=1;renderWordList();}const candidate=/^(\d+):(selected|module)$/.exec(el.name||'');if(candidate&&el.closest('#study-batch-confirm'))syncBatchCandidate(Number(candidate[1]));});
  document.addEventListener('input',event=>{if(event.target.id==='word-search'){wordPage=1;renderWordList();}});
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
  return {refreshDraftList:()=>{if(modal.open&&modal.querySelector('[data-draft-list]'))openDrafts();},renderPractice,renderCauses,priorityPanel,taskPanel,openTrainingReturn,libraryToolbar,openBatch,mergeArchives,openQuestion,openOriginal,openWords,weekPanel:insights.weekPanel};
}
