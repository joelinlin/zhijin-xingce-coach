import { responseType } from './question-response.mjs';
import { EXAM_SCOPES, examIdentity, examScope } from './exam-profiles.mjs';
import { appendEvidence } from './evidence-import.mjs';
import { topicIdentity } from './topic-system.mjs';
import { readImportBatch, importException } from './import-batch.mjs';
import { stageImport, pendingImport, clearPendingImport, downloadOriginal, importResultCache, saveImportBackup, getImportBackup, getImportUndoCopy, finishImportBackup, undoImport } from './import-staging.mjs';
import { addQuestion, editQuestion, addQuestions, editQuestions, mergeArchives } from './repetition.mjs';
import { splitQuestionText, parseQuestionSource, readQuestionFiles, questionFingerprint, sameImportedQuestion, matchImageRepair, questionAttachmentSlots, repairedImageMap, setOptionImageReference, sharedMaterialCandidates, applyMaterialEdit, questionColumnFields, mapQuestionTable, readQuestionOriginalPage, reviewFilterDecision } from './question-files.mjs';
import { createImageCrop } from './image-crop.mjs';
import { classifyQuestion, confirmQuestionClassification } from './question-classification.mjs';
import { topicGroupsForModule, moduleOfTopic } from './module-topics.mjs';
import { resolveQuestionContent, precheckQuestionContent, materialLikely, plainText } from './question-content.mjs';
// N-3 截图侧：复用 question-layout.mjs 的无 DOM 纯函数做整页多题切题与代码层答案检测。
import { splitScreenshotQuestions, scanAnswerMarkers } from './question-layout.mjs';
// 默认识别场景：题干/选项以图片提供时，打开表单即自动逐项识别回填文字（离线时有提示兜底）。
import { recognizeScreenshots } from './ocr.mjs';

const modules = ['', '资料分析', '判断推理', '言语理解', '数量关系', '常识判断', '政治理论', '科学推理', '综合分析'];
// N-3 降级分级：S1 同页矩形 / S2 跨页拼接 / S3 整页兜底，必须在核对界面显性展示。
const DEGRADE_LABEL = { S1: '同页矩形裁切', S2: '跨页拼接裁切', S3: '整页兜底，请手动框选' };
const degradeHint = q => q.degrade ? `降级 ${q.degrade} · ${DEGRADE_LABEL[q.degrade] || '请手动核对'}` : '';
const degradeTag = q => q.degrade ? `<span class="pill amber">${esc(degradeHint(q))}</span>` : '';
// 按题号边界把整页截图切成 N 张候选题图（上下各留 8px，硬边界处不越界）。
// 纯边界由 splitScreenshotQuestions 给出；这里只做浏览器侧的 canvas 落图。
async function sliceScreenshotCandidates(dataUrl, plan, paper, base = {}) {
  const image = new Image(); image.src = dataUrl; await image.decode();
  const scale = image.naturalWidth / Math.max(1, base.width || image.naturalWidth);
  const slice = bounds => {
    if (!bounds) return null;
    const sy = Math.max(0, Math.floor(bounds.y0 * scale)), ey = Math.min(image.naturalHeight, Math.ceil(bounds.y1 * scale));
    if (ey - sy < 12) return null;
    const canvas = document.createElement('canvas'); canvas.width = image.naturalWidth; canvas.height = ey - sy;
    canvas.getContext('2d').drawImage(image, 0, sy, image.naturalWidth, ey - sy, 0, 0, canvas.width, canvas.height);
    const data = canvas.toDataURL('image/jpeg', .92); canvas.width = canvas.height = 1; return data;
  };
  const candidates = [], images = {};
  for (const q of plan.questions) {
    const data = slice(q.crop); if (!data) continue;
    const id = `capture-${uid()}`; images[id] = data;
    candidates.push({ stem: '', material: '', options: ['', '', '', ''], module: '', point: '', paper: paper || '', qno: q.qno,
      correctAnswer: '', myAnswer: '', questionImageId: id, sourcePageImageIds: [base.id], captureMode: 'original',
      imageAnswerSafe: false, contentConfirmed: false, regionReviewRequired: true, degrade: plan.degrade,
      warnings: [...plan.warnings, degradeHint({ degrade: plan.degrade }), ...(q.stoppedByAnswer ? ['该题下方检出答案标记行，已止于标记行之上。'] : [])] });
  }
  return { candidates, images };
}
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const day = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date());
const uid = () => crypto.randomUUID();
const input = (label, name, value = '', extra = '') => `<label class="field"><span>${label}</span><input name="${name}" value="${esc(value)}" ${extra}></label>`;
const area = (label, name, value = '', rows = 3) => `<label class="field full-width"><span>${label}</span><textarea name="${name}" rows="${rows}">${esc(value)}</textarea></label>`;
const select = (label, name, values, value) => { if (value && !values.includes(value)) values = [...values, value]; return `<label class="field"><span>${label}</span><select name="${name}">${values.map(v => `<option value="${esc(v)}" ${v === value ? 'selected' : ''}>${esc(v || '待确认')}</option>`).join('')}</select></label>`; };
// 考点下拉（随模块联动）：分组 optgroup，与历史核对弹窗同款；当前考点不属于该模块时保留在"其他（未归类）"
const topicOptions = (module, current) => {
  const groups = topicGroupsForModule(module).filter(({topics}) => topics.length);
  const extra = current && !groups.some(({topics}) => topics.includes(current)) && moduleOfTopic(current) !== module ? [current] : [];
  return `<option value="">未选择</option>${groups.map(({group, topics}) => `<optgroup label="${esc(group)}">${topics.map(t => `<option value="${esc(t)}" ${t === current ? 'selected' : ''}>${esc(t)}</option>`).join('')}</optgroup>`).join('')}${extra.length ? `<optgroup label="其他（未归类）">${extra.map(t => `<option value="${esc(t)}" selected>${esc(t)}</option>`).join('')}</optgroup>` : ''}`;
};
// 导入提速：题干与四个选项均识别完整、且不需要材料（或已有材料）时，程序判定可跳过逐题补材料流程
const candidateNeedsMaterial = q => materialLikely(q.module, q.stem) && !plainText(q.material) && !q.materialImageId && !Object.keys(q.materialImageIds || {}).length;
const candidateComplete = q => Boolean(plainText(q.stem) && [0,1,2,3].every(i => plainText(q.options?.[i])) && !candidateNeedsMaterial(q));
const imageRefs = q => [...new Set([q.questionImageId, q.combinedImageId, q.materialImageId, q.stemImageId, ...Object.values(q.materialImageIds || {}), ...Object.values(q.stemImageIds || {}), ...Object.values(q.optionImageIds || {})].filter(Boolean))];
const assetRefs = q => [...new Set(questionAttachmentSlots(q).map(s=>s.id))];
function fileData(file) { return new Promise((resolve, reject) => { if (!file) return resolve(null); if (!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > 10 * 1024 * 1024) return reject(Error('请使用10MB以内的PNG、JPEG或WebP图片')); const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = () => reject(Error('读取图片失败')); reader.readAsDataURL(file); }); }
function url(value) { const text = String(value || '').trim(); if (!text) return ''; let parsed; try { parsed = new URL(text); } catch { throw Error('题源链接格式不正确'); } if (!['https:', 'http:'].includes(parsed.protocol)) throw Error('题源链接仅支持http或https'); return parsed.href; }
// 逐张对照原页的人工核验；通用“安全”勾选不能解除整页兜底锁。
export function confirmImageRegions(q, images, reviewedIds, reviewedAt) {
  const ids=imageRefs(q), reviewed=new Set(reviewedIds);
  if(!q.contentConfirmed||!q.imageAnswerSafe||!ids.length||!ids.every(id=>images[id]&&reviewed.has(id)))return {};
  return {regionReviewRequired:false,imageRegionReview:{imageIds:ids,reviewedAt,source:'逐图人工核对'}};
}
export function createQuestionCapture(ctx) {
  const archive = () => ctx.getArchive() || { wrongQuestions: [], reviewRecords: [], _images: {} };
  let controller, crop, beforeBack=null;
  // 批次导入状态提升到工厂闭包：从核对页回退时用 resumeBatch 复用 batch + active，
  // 不重新解析文件，rowValues 保留每题勾选与编辑进度。
  const importFlow={batch:null,pending:null,pendingImages:{},active:0,rowValues:null};
  // 幂等清理：任务链回退由 app.back() 显式调用；show() 的 close 监听仍保留作兜底。
  // 核对页把 stash 注册为 beforeBack，保证右上角 X（不经内部取消按钮）也能先落盘勾选/编辑。
  function dispose(){if(beforeBack){try{beforeBack();}catch{}beforeBack=null;}controller?.abort();controller=null;crop?.destroy();crop=null;}
  function show(title, body) { ctx.openModal(title, `<div class="question-capture">${body}</div>`); document.querySelector('#modal')?.addEventListener('close', dispose, { once: true }); }
  function close() { dispose();document.querySelector('#modal')?.close(); }
  // 取消/右上角 X：有任务链帧走 back() 回退；叶子表单无帧时 back() 即原位关闭。
  function cancel() { if(typeof ctx.back==='function')return ctx.back();close(); }
  function showError(form, error) { const target = form.querySelector('.form-error') || form.querySelector('[role="alert"]'); if (target) target.textContent = error.message; else ctx.notify(error.message); }
  function resolveSrc(id, images) {
    const value = images?.[id];
    if (typeof value !== 'string' || !value) return '';
    if (/^data:image\//i.test(value)) return value;
    // img-<hash> 引用：交给应用层的 blob 读回映射解析（外置存储）。
    return ctx.resolveImageSrc?.(value) || '';
  }
  function imagesHtml(q, images = archive()._images || {}) { return imageRefs(q).map(id => { const src = resolveSrc(id, images); return src ? `<figure class="capture-image"><img src="${esc(src)}" alt="题目原图"><figcaption>原图保留，确认材料与题目对应</figcaption><button type="button" class="btn ghost small" data-capture="detach-image" data-image-id="${esc(id)}">移出当前题面（保留原图）</button>${q.regionReviewRequired?`<label class="check"><input type="checkbox" data-region-review="${esc(id)}"> 已对照原页：这张图内容对应，边界完整且无答案标记</label>`:''}</figure>` : `<p class="hint">原图片引用 ${esc(id)} 暂缺；保存时继续保留。</p>`; }).join(''); }
  async function open(id = null, {section = 'question', option = null, defaults = {}, returnTo = ''} = {}) {
    const old = archive().wrongQuestions.find(q => q.id === id);
    if (id && !old) { ctx.notify('未找到这道题'); return; }
    const q = old || { id: uid(), createdAt: day(), stem: '', options: ['', '', '', ''], module: '', point: '', material: '', paper: defaults.paper || '', qno: defaults.qno || '', correctAnswer: '', myAnswer: '', ...(defaults.module ? {module:defaults.module} : {}), ...(defaults.sourceTrainingId ? {sourceTrainingId:defaults.sourceTrainingId,sourceTrainingQuestion:defaults.sourceTrainingQuestion} : {}) };
    const pendingImages = {}, pendingRefs = {}, replacedByCrop = new Set();
    const content=resolveQuestionContent(archive(),q),related=old?sharedMaterialCandidates(archive(),q):[];
    // 场景①默认识别前置：打开表单即跑程序初判——无实体缺失（含整题图可读取覆盖题干/选项/材料）时，
    // 不展示材料补充引导、不自动展开材料分区、不弹确认链；材料分区只在确实缺料时自动展开。
    const precheck=old?precheckQuestionContent(archive(),q):null;
    const missingSlots=[...new Map([...questionAttachmentSlots(q),...content.material.imageIds.map(id=>({id,label:'关联材料图'}))].filter(s=>!archive()._images?.[s.id]).map(s=>[s.id,s])).values()];
    let sharedPreview=null,attachment=Promise.resolve();
    show(old ? '补充原题 · 复盘进度与笔记保留' : '收进题目，先独立重做', `<p class="notice">只需题干文字或一张题图。考点、答案可稍后补充，原因留到独立重做之后分析。</p><form id="question-capture-form">
      <nav class="capture-shortcuts" aria-label="补题入口"><button type="button" class="btn secondary" data-capture="jump-options">单独补录 A—D 图片</button><button type="button" class="btn secondary" data-capture="jump-crop">修正 PDF 裁切边界</button></nav>
      ${area('整题粘贴区：题干和A—D一起贴入即可', 'whole', '', 3)}
      <div class="backup-actions"><button class="btn secondary" type="button" data-capture="split">拆分题干与选项</button><button class="btn ghost" type="button" data-capture="ocr">识别已选题图</button></div>
      ${area('题干（有题图时可留空）', 'stem', q.stem, 4)}
      <label class="field"><span>添加整题截图，也可直接粘贴图片</span><input name="stemImage" type="file" accept="image/png,image/jpeg,image/webp"></label>
      <div data-capture-images>${imagesHtml({...q,materialImageIds:content.material.imageIds})}</div>
      <section class="capture-original-source" data-capture-section="crop"><h3>原页与裁切边界</h3><p class="hint">已有原页可直接修边。缺原页时，补入PDF指定页或原页截图；不会替换现有整题图，裁出内容后再统一保存。</p><div class="form-grid"><label class="field"><span>补原PDF／原页截图（10MB以内）</span><input name="sourceFile" type="file" accept=".pdf,image/png,image/jpeg,image/webp"></label>${input('PDF页码（从1开始；截图忽略）','sourcePage','1','type="number" min="1" step="1"')}</div><div class="backup-actions"><button class="btn secondary" type="button" data-capture="source-page">读取这页并修边</button><button class="btn ghost" type="button" data-capture="crop">使用已保存原图修边</button></div><p data-source-status class="hint" role="status"></p><div data-capture-crop></div></section>
      <label class="check"><input type="checkbox" name="imageAnswerSafe" ${q.imageAnswerSafe === true ? 'checked' : ''}> 我已确认题图：题目完整，不含答案、解析或作答标记<span class="hint">（待核题还需逐张对照上方题图；修边后重新核对）</span></label>
      <details class="capture-details" data-capture-section="options" ${old || section === 'options' ? 'open' : ''}><summary>四个选项：文字与图片分别补录</summary><div class="capture-parts">${Array.from({length:4},(_,i)=>`<div class="capture-part" data-option-part="${'ABCD'[i]}">${input(`选项 ${'ABCD'[i]} 文字`, `option${i}`, q.options?.[i] || '')}<label class="field"><span>补充／更换选项 ${'ABCD'[i]} 图片</span><input name="optionImage${i}" type="file" accept="image/png,image/jpeg,image/webp"></label><div data-option-preview="${i}"></div><button type="button" class="btn ghost" data-capture="crop-option" data-option="${'ABCD'[i]}">从原页裁出选项 ${'ABCD'[i]}</button></div>`).join('')}</div></details><details class="capture-details" data-capture-section="answer" ${section === 'question' ? 'open' : ''}><summary>分类、答案与来源（补图时无须展开）</summary><div class="form-grid">${select('模块', 'module', modules, q.module || '')}<label class="field"><span>考点（随模块联动）</span><select name="point">${topicOptions(q.module || '', q.point || '')}</select><span class="point-reset-hint" data-point-reset-hint hidden>考点已随模块切换清空，请重新选择</span></label><button type="button" class="btn ghost" data-capture="reclassify">重新识别分类</button>${select('作答类型','responseType',[['single','单选'],['multiple','多选'],['boolean','判断（A正确/B错误）'],['number','数值作答']],responseType(q))}${input('正确答案（多选如AC；判断A/B）','correctAnswer',q.correctAnswer||'')}${input('原作答','myAnswer',q.myAnswer||'')}${select('考试档案','examProfile',EXAM_SCOPES,examScope(q))}${input('试卷／来源', 'paper', q.paper || '')}${input('题号', 'qno', q.qno || '')}${input('粉笔分享链接（选填）', 'sourceUrl', q.sourceUrl || '', 'type="url"')}${select('收录原因', 'captureReason', ['', '做错', '做对但慢', '猜对', '方法不稳', '待独立检查'], q.captureReason || '')}</div></details>
      <details class="capture-details" data-capture-section="material" ${old&&precheck?.materialGap?'open':''}><summary>本题材料：文字、图表与共享归属</summary><div class="material-judge warning" data-capture-material-hint role="status" hidden></div>${select('本题是否需要独立材料', 'materialRequired', ['', '需要材料', '不需要，题干已完整'], typeof q.materialRequired==='boolean'?(q.materialRequired?'需要材料':'不需要，题干已完整'):'')}${area('共享材料文字', 'material', content.material.text || '', 4)}<label class="field"><span>添加材料截图（可多张，或直接在文字框粘贴截图）</span><input name="materialImage" type="file" multiple accept="image/png,image/jpeg,image/webp"></label><label class="check"><input name="replaceMaterialImages" type="checkbox"> 用本次材料图替换显示中的旧材料图（原图仍保留在备份中）</label><label class="check"><input name="materialVerified" type="checkbox" ${q.materialSuspect===false&&q.materialMismatch===false?'checked':''}> 我已核对材料完整，且确实属于本题</label>${q.materialSuspect||q.materialMismatch?'<p class="notice amber">旧记录提示材料归属有疑点，请对照原卷核对；勾选确认后才解除疑点。</p>':''}${related.length?`<button class="btn secondary" type="button" data-capture="shared-preview">预览同材料关联题（${related.length}题）</button><div data-shared-preview></div>`:''}</details>
      ${missingSlots.length?`<details class="capture-details" open><summary>缺图修复：补回原来的图片编号（${missingSlots.length}处）</summary><p class="hint">仅补回缺失图片，不改旧笔记关联。引用同一图片编号的题目会一起恢复显示。</p><div class="capture-repair-list">${missingSlots.map((slot,i)=>`<label class="field"><span>${esc(slot.label)} · ${esc(slot.id)}</span><input name="repairImage${i}" type="file" accept="image/png,image/jpeg,image/webp"></label>`).join('')}</div></details>`:''}
      <details class="capture-details"><summary>原复盘笔记与笔记图（重做前隐藏）</summary>${(q.notes || []).map((note,i)=>area(`已有笔记 ${i+1}`,`note${i}`,note)).join('')}${area('补充笔记','newNote','')}<label class="field"><span>添加复盘笔记图片</span><input name="noteImages" type="file" multiple accept="image/png,image/jpeg,image/webp"></label><p class="hint">已有两级错因、复盘步骤、方法卡和关卡保持原样。</p></details>
      <label class="check"><input name="classificationConfirmed" type="checkbox" ${q.classificationConfirmed===true?'checked':''}> 已核对模块与考点（未确认只作为分类线索）</label><div class="capture-content-confirm"><label class="check"><input name="contentConfirmed" type="checkbox" ${q.contentConfirmed===true?'checked':''}> 已核对本题所需材料、题干、四个选项完整对应</label><p class="hint">未补齐也可先保存，但不能计为有效独立重做。</p><details><summary>如果使用整题图，确认图片实际覆盖的内容</summary>${[['stem','完整题干'],['options','完整四个选项'],['material','本题所需材料']].map(([key,label])=>`<label class="check"><input name="coverage:${key}" type="checkbox" ${q.wholeCoverage?.[key]?'checked':''}> 整题图中包含${label}</label>`).join('')}</details></div>
      <p data-capture-status class="hint" role="status">粘贴截图后可直接保存。识别文字仅作辅助，图片始终保留。</p><p role="alert" class="form-error"></p><div class="form-actions"><button class="btn secondary" type="button" data-capture="cancel">取消</button><button class="btn primary" type="submit">${old ? '保存识别' : '收进待重做'}</button></div></form>`);
    const form = document.querySelector('#question-capture-form');
    // U1：标准答案区（"分类、答案与来源"，含 correctAnswer）从关→展开才算看过答案。
    // 只补题面/裁切/选项图但从未展开该区 → answerViewed=false，重做仍可保持 independent。
    const answerDetails=form.querySelector('[data-capture-section="answer"]');
    let answerViewed=answerDetails?.open===true;
    answerDetails?.addEventListener('toggle',()=>{if(answerDetails.open)answerViewed=true;});
    const fill = text => { form.elements.classificationConfirmed.checked=false; const split = splitQuestionText(text); if (split.stem) form.elements.stem.value = split.stem; split.options.forEach((value,i) => { if (value) form.elements[`option${i}`].value = value; }); if (split.correctAnswer) form.elements.correctAnswer.value = split.correctAnswer; if (split.myAnswer) form.elements.myAnswer.value = split.myAnswer; if (split.sourceExplanation) pendingRefs.sourceExplanation = split.sourceExplanation; form.querySelector('[data-capture-status]').textContent = `已分出题干与${split.options.filter(Boolean).length}个选项，请核对后保存。`; };
    const currentImages=()=>({...archive()._images,...pendingImages});
    const currentQuestion=()=>({...q,materialImageIds:content.material.imageIds,...pendingRefs});
    function refreshImages(){
      const source=currentQuestion(),map=currentImages();form.querySelector('[data-capture-images]').innerHTML=imagesHtml(source,map);
      for(let i=0;i<4;i++){const id=source.optionImageIds?.['ABCD'[i]]||source.optionImageIds?.[i];const optionSrc=resolveSrc(id,map);form.querySelector(`[data-option-preview="${i}"]`).innerHTML=optionSrc?`<figure class="capture-image"><img src="${esc(optionSrc)}" alt="选项 ${'ABCD'[i]} 图片预览"><figcaption>${pendingImages[id]?'待保存的':'当前'}选项 ${'ABCD'[i]} 图片</figcaption></figure>`:'<p class="hint">此选项尚无独立图片；可点此选项文字框粘贴截图、上传或从原页裁出。</p>';}
    }
    function focusSection(name,letter){const target=form.querySelector(letter?`[data-option-part="${letter}"]`:`[data-capture-section="${name}"]`);if(!target)return;const details=target.closest('details');if(details)details.open=true;target.scrollIntoView({block:'start',behavior:'instant'});}
    refreshImages();
    // 模块-考点联动：切换模块刷新考点下拉（当前考点属于新模块时保留，否则重置并给出行内提示）
    const pointSel=()=>form.querySelector('select[name="point"]'),pointHint=form.querySelector('[data-point-reset-hint]');
    const applyPointReset=(sel,cleared)=>{if(!sel)return;if(cleared)sel.setAttribute('data-reset','true');else sel.removeAttribute('data-reset');if(pointHint)pointHint.hidden=!cleared;};
    const syncPointList=()=>{const sel=pointSel();if(!sel)return;const mod=form.elements.module.value,prev=sel.value,current=prev&&moduleOfTopic(prev)===mod?prev:'';sel.innerHTML=topicOptions(mod,current);applyPointReset(sel,Boolean(prev)&&!current);};
    syncPointList();
    form.elements.module.addEventListener('change',syncPointList);
    pointSel().addEventListener('change',()=>{applyPointReset(pointSel(),false);});
    // 程序初判是否需要材料：模块或题干变化即更新提示；人工已选择时以人工为准。
    // 精简后的轻量提示：仅保留“疑似缺料”一种提示态，其余一律不提示；
    // 原 confirm-material 程序代勾、迷你徽章、自动展开+聚焦、footer 级别联动均已移除。
    const materialHint=form.querySelector('[data-capture-material-hint]');
    const materialImageCount=()=>form.elements.materialImage.files.length+content.material.imageIds.length+(pendingRefs.materialImageId||q.materialImageId?1:0)+Object.values(pendingRefs.materialImageIds||q.materialImageIds||{}).length;
    const imageExists=id=>{const value=id!=null?currentImages()[id]:null;return typeof value==='string'&&(/data:image\//i.test(value)||/^img-/.test(value));};
    // 整题图可读取时视为已覆盖题干/选项/材料，不再引导补材料（默认识别场景，由 OCR 回填文字）。
    const wholeImageReadable=()=>[pendingRefs.questionImageId,q.questionImageId,q.combinedImageId].some(imageExists);
    const hasMaterialSource=()=>Boolean(form.elements.material.value.trim())||materialImageCount()>0;
    const userMaterialChoice=()=>form.elements.materialRequired.value==='需要材料'?true:form.elements.materialRequired.value==='不需要，题干已完整'?false:null;
    const materialGapLikely=()=>(userMaterialChoice()??materialLikely(form.elements.module.value,form.elements.stem.value||form.elements.whole.value))&&!hasMaterialSource()&&!wholeImageReadable();
    const syncMaterialHint=({prefill=false}={})=>{
      // 仅在程序初判疑似缺料且人工未表态时预填“需要材料”；人工选择/已有材料/整题图可读均不覆盖。
      if(prefill&&userMaterialChoice()===null&&!hasMaterialSource()&&!wholeImageReadable()&&materialLikely(form.elements.module.value,form.elements.stem.value||form.elements.whole.value))form.elements.materialRequired.value='需要材料';
      const gap=materialGapLikely();
      materialHint.hidden=!gap;
      materialHint.textContent=gap?'程序初判：本题疑似缺少材料。可直接粘贴材料文字，或补充材料截图；点「保存识别」后提示自动消失。':'';
    };
    syncMaterialHint({prefill:true});
    form.elements.module.addEventListener('change',()=>syncMaterialHint({prefill:true}));
    form.elements.materialRequired.addEventListener('change',()=>syncMaterialHint());
    for(const name of ['stem','whole','material'])form.elements[name].addEventListener('input',()=>syncMaterialHint());
    for(let i=0;i<4;i++)form.elements[`optionImage${i}`].addEventListener('change',async()=>{const file=form.elements[`optionImage${i}`].files[0];if(!file)return;try{await(attachment=attachment.catch(()=>{}).then(async()=>{const id=`capture-${uid()}`;pendingImages[id]=await fileData(file);pendingRefs.optionImageIds=setOptionImageReference(pendingRefs.optionImageIds||q.optionImageIds,i,id);refreshImages();}));}catch(error){showError(form,error);}});
    const materialSignature=()=>JSON.stringify([form.elements.material.value,[...form.elements.materialImage.files].map(f=>[f.name,f.size,f.lastModified]),form.elements.replaceMaterialImages.checked,form.elements.materialRequired.value,form.elements.materialVerified.checked,pendingRefs.materialImageId,pendingRefs.materialImageIds]);
    function resetSharedPreview(){sharedPreview=null;const host=form.querySelector('[data-shared-preview]');if(host)host.innerHTML='';}
    async function attach(file) { const data = await fileData(file), id = `capture-${uid()}`; pendingImages[id] = data;pendingRefs.sourcePageImageIds=[...new Set([...Object.values(pendingRefs.sourcePageImageIds||q.sourcePageImageIds||{}),q.questionImageId,q.combinedImageId,pendingRefs.questionImageId,id].filter(Boolean))]; pendingRefs.questionImageId = id; refreshImages(); form.elements.imageAnswerSafe.checked = false; syncMaterialHint(); }
    form.elements.stemImage.addEventListener('change', async () => { try { if (form.elements.stemImage.files[0]) await (attachment=attach(form.elements.stemImage.files[0])); } catch (e) { showError(form,e); } });
    form.addEventListener('paste', async event => {
      const file=[...(event.clipboardData?.items||[])].find(x=>x.type.startsWith('image/'))?.getAsFile();if(!file)return;
      event.preventDefault();
      const part=event.target.closest('[data-option-part]'),name=event.target.name;
      try{await(attachment=attachment.catch(()=>{}).then(async()=>{
        if(part){const i='ABCD'.indexOf(part.dataset.optionPart),id=`capture-${uid()}`;pendingImages[id]=await fileData(file);pendingRefs.optionImageIds=setOptionImageReference(pendingRefs.optionImageIds||q.optionImageIds,i,id);}
        else if(name==='material'||name==='materialImage'){const id=`capture-${uid()}`;pendingImages[id]=await fileData(file);pendingRefs.materialImageIds=[...Object.values(pendingRefs.materialImageIds||q.materialImageIds||{}),id];form.elements.materialVerified.checked=false;resetSharedPreview();}
        else {await attach(file);return;}
        form.elements.imageAnswerSafe.checked=false;refreshImages();syncMaterialHint();
        form.querySelector('[data-capture-status]').textContent=part?`图片已加入选项 ${part.dataset.optionPart}，保存后生效。`:'图片已加入材料，保存后生效。';
      }));}catch(error){showError(form,error);}
    });
    form.elements.whole.addEventListener('paste', () => setTimeout(() => { if (form.isConnected) fill(form.elements.whole.value); }, 0));
    // 精简：字段输入不再作废已确认状态（不弹重复确认）；仅材料文字变化时重置 materialVerified 与共享材料预览。
    // 例外：题干/选项/模块/考点变化会使“分类已确认”失真，仍重置 classificationConfirmed（只降级为线索，不要求重确认）。
    form.addEventListener('input',event=>{if(/^(?:stem|whole|module|point|option[0-3])$/.test(event.target.name))form.elements.classificationConfirmed.checked=false;if(event.target.name==='material'){form.elements.materialVerified.checked=false;resetSharedPreview();}syncMaterialHint();});
    form.addEventListener('change',event=>{if(/^(?:stemImage|materialImage|optionImage[0-3]|repairImage\d+)$/.test(event.target.name)){form.elements.imageAnswerSafe.checked=false;if(event.target.name==='materialImage')form.elements.materialVerified.checked=false;}syncMaterialHint();});
    for(const name of ['material','materialImage','replaceMaterialImages','materialRequired','materialVerified'])form.elements[name].addEventListener('change',resetSharedPreview);
    form.addEventListener('click', async event => {
      const button = event.target.closest('[data-capture]'); if (!button) return;
      if (button.dataset.capture === 'cancel') return cancel();
      if (button.dataset.capture === 'detach-image') {
        const id=button.dataset.imageId,source=currentQuestion();
        for(const key of ['questionImageId','combinedImageId','materialImageId','stemImageId','imageId'])if(source[key]===id)pendingRefs[key]=null;
        for(const key of ['materialImageIds','stemImageIds','optionImageIds'])if(source[key])pendingRefs[key]=Array.isArray(source[key])?source[key].filter(value=>value!==id):Object.fromEntries(Object.entries(source[key]).filter(([,value])=>value!==id));
        pendingRefs.sourcePageImageIds=[...new Set([...Object.values(source.sourcePageImageIds||{}),id])];
        form.elements.imageAnswerSafe.checked=false;refreshImages();syncMaterialHint();return;
      }
      if (button.dataset.capture === 'jump-options') return focusSection('options');
      if (button.dataset.capture === 'jump-crop') return form.querySelector('[data-capture="crop"]').click();
      if (button.dataset.capture === 'split') return fill(form.elements.whole.value);
      if (button.dataset.capture === 'reclassify') {
        const text = form.elements.stem.value || form.elements.whole.value;
        const result = classifyQuestion({stem:text,material:form.elements.material.value,paper:form.elements.paper.value,options:[0,1,2,3].map(i=>form.elements[`option${i}`].value)}), mod = result.module, pt = result.point;
        pendingRefs.classification=result.classification;form.elements.classificationConfirmed.checked=false;
        form.elements.module.value = mod;
        const prevPoint=pointSel().value;pointSel().innerHTML = topicOptions(mod, pt);applyPointReset(pointSel(),Boolean(prevPoint)&&!pt);
        syncMaterialHint({prefill:true});
        form.querySelector('[data-capture-status]').textContent = `已按题干重新识别：${mod||'未识别模块'} · ${pt||'考点待确认'}，请核对。`;
        return;
      }
      if (button.dataset.capture === 'shared-preview') {
        sharedPreview=materialSignature();
        form.querySelector('[data-shared-preview]').innerHTML=`<div class="capture-shared-preview"><p><strong>准备同步的材料</strong></p><p>${esc(form.elements.material.value.slice(0,240)||'未填写材料文字，需确认材料图')}</p><p>新材料图 ${form.elements.materialImage.files.length} 张。只更新你勾选的题目；答案、笔记和关卡不变。</p>${related.map((r,i)=>`<label><input name="shared:${i}" type="checkbox"><span>第 ${esc(r.qno||'—')} 题 · ${esc(r.stem?.slice(0,90)||'图片题')}</span></label>`).join('')}<label><input name="sharedConfirmed" type="checkbox"><span>我已对照原卷，确认所选题属于这份材料</span></label></div>`;return;
      }
      if (['crop','crop-option','source-page'].includes(button.dataset.capture)) {
        if(button.dataset.capture==='source-page'){
          const file=form.elements.sourceFile.files[0];if(!file){showError(form,Error('请先选择原PDF或原页截图'));return;}
          button.disabled=true;form.querySelector('[type="submit"]').disabled=true;controller=new AbortController();const activeController=controller;
          try{const result=await readQuestionOriginalPage(file,Number(form.elements.sourcePage.value),activeController.signal);if(!form.isConnected)return;const id=`source-page-${uid()}`;pendingImages[id]=result.dataUrl;pendingRefs.sourcePageImageIds=[...Object.values(pendingRefs.sourcePageImageIds||q.sourcePageImageIds||{}),id];pendingRefs.sourcePageLabels={...q.sourcePageLabels,...pendingRefs.sourcePageLabels,[id]:result.label};form.querySelector('[data-source-status]').textContent=`已加入 ${result.label}，只在保存补充后入库。`;}
          catch(error){if(form.isConnected){form.querySelector('[data-source-status]').textContent=error.message;showError(form,error);}return;}finally{if(controller===activeController)controller=null;button.disabled=false;if(form.isConnected)form.querySelector('[type="submit"]').disabled=false;}
        }
        crop?.destroy();const source=currentQuestion(),map=currentImages(),ids=[...new Set([...Object.values(source.sourcePageImageIds||{}),...imageRefs(source)])];
        crop=createImageCrop(form.querySelector('[data-capture-crop]'),{sources:ids.map((id,i)=>({id,url:resolveSrc(id,map),label:source.sourcePageLabels?.[id]||(source.sourcePageImageIds?.includes(id)?`已存原页 ${source.sourcePageImageIds.indexOf(id)+1}`:`题目原图 ${i+1}`)})),initialTarget:button.dataset.option?`option${button.dataset.option}`:'whole',initialSourceId:button.dataset.capture==='source-page'?source.sourcePageImageIds.at(-1):null,edits:source.imageEdits||[],onApply:async(data,detail)=>{
          const id=`crop-${uid()}`;pendingImages[id]=data;
          pendingRefs.sourcePageImageIds=[...new Set([...Object.values(pendingRefs.sourcePageImageIds||q.sourcePageImageIds||{}),detail.sourceId])];
          if(detail.target==='whole')pendingRefs.questionImageId=id;
          else if(detail.target==='stem'){pendingRefs.stemImageId=id;pendingRefs.stemImageIds=[];replacedByCrop.add('stem');}
          else if(detail.target==='material'){pendingRefs.materialImageId=id;pendingRefs.materialImageIds=[];replacedByCrop.add('material');resetSharedPreview();}
          else if(detail.target==='materialExtra'){pendingRefs.materialImageIds=[...Object.values(pendingRefs.materialImageIds||q.materialImageIds||{}),id];resetSharedPreview();}
          else pendingRefs.optionImageIds=setOptionImageReference(pendingRefs.optionImageIds||q.optionImageIds,'ABCD'.indexOf(detail.target.at(-1)),id);
          pendingRefs.imageEdits=[...(pendingRefs.imageEdits||q.imageEdits||[]),{...detail,imageId:id,date:day()}];
          form.elements.imageAnswerSafe.checked=false;refreshImages();syncMaterialHint();
        }});focusSection('crop');return;
      }
      if (button.dataset.capture === 'ocr') {
        let file = form.elements.stemImage.files[0];
        if (!file && pendingRefs.questionImageId) { const response = await fetch(pendingImages[pendingRefs.questionImageId]); file = new File([await response.blob()], '粘贴截图.png', { type: 'image/png' }); }
        if (!file) { ctx.notify('请先选择或粘贴题图'); return; }
        return runOcr(file, { button });
      }
    });
    // 手动「识别已选题图」与默认识别共用同一条 OCR 链路：识别→泄题检测→整题填充。
    async function runOcr(file, { auto = false, button = null } = {}) {
      if (button) button.disabled = true;
      controller = new AbortController(); const activeController = controller;
      const status = () => form.querySelector('[data-capture-status]');
      try {
        const result = await readQuestionFiles([file], p => { if (form.isConnected) status().textContent = p.phase; }, activeController.signal);
        if (!form.isConnected) return;
        // N-3 代码层零泄题：OCR 文本里出现答案标记行即锁定，勾选框不构成放行条件。
        const answerHits = scanAnswerMarkers(result.source);
        if (answerHits.length) { form.elements.imageAnswerSafe.checked = false; pendingRefs.imageAnswerSafe = false; pendingRefs.regionReviewRequired = true; }
        // N-3 整页多题自动切题：复用 question-layout.mjs 的纯函数按题号切 N 个候选，
        // 首个题号行之上=共享材料区（归属判定沿用 planQuestionRegions，不在此重写）。
        const ocrPage = result.ocrPages?.[0];
        const split = ocrPage ? splitScreenshotQuestions(ocrPage.rows, ocrPage.height) : null;
        if (!old && split && split.questions.length > 1) {
          const sourceId = pendingRefs.questionImageId || ocrPage.id;
          const cut = await sliceScreenshotCandidates(pendingImages[sourceId] || result.images[sourceId], split, form.elements.paper.value, ocrPage);
          if (form.isConnected && cut.candidates.length > 1) {
            Object.assign(pendingImages, cut.images);
            const reviewRequired = answerHits.length > 0 || split.answerDetected;
            if (reviewRequired) cut.candidates.forEach(q => { q.imageAnswerSafe = false; q.regionReviewRequired = true; });
            preview({ candidates: cut.candidates, images: { ...result.images, ...cut.images }, source: result.source,
              warnings: [...result.warnings, ...split.warnings, ...(reviewRequired ? ['代码检测：截图含答案标记行，已锁定需人工核对。'] : [])] });
            return;
          }
        }
        if(!old&&result.candidates.length>1){preview(result);return;}
        // 默认识别安全网：原图疑似包含多道题时不自动回填，交人工核对或框选。
        if (auto && result.candidates.length > 1) { status().textContent = '原图疑似包含多道题，已跳过自动识别；请对照原图手动补充文字，或用「修正 PDF 裁切边界」框选单题。'; return; }
        const recognized=result.candidates[0];if(recognized){fill([recognized.stem,...recognized.options.map((o,i)=>`${'ABCD'[i]}. ${o}`)].join('\n'));if(!form.elements.module.value)form.elements.module.value=recognized.module||'';if(!form.elements.point.value)form.elements.point.value=recognized.point||'';if(!form.elements.material.value)form.elements.material.value=recognized.material||'';if(!form.elements.correctAnswer.value)form.elements.correctAnswer.value=recognized.correctAnswer||'';if(!form.elements.myAnswer.value)form.elements.myAnswer.value=recognized.myAnswer||'';if(recognized.sourceExplanation)pendingRefs.sourceExplanation=recognized.sourceExplanation;for(const key of ['classification','originalModule','originalPoint','examProfile','questionImageId','stemImageId','materialImageId','materialGroupId','optionImageIds','sourcePageImageIds','imageEdits','captureMode','degrade','regionReviewRequired'])if(recognized[key]!==undefined)pendingRefs[key]=recognized[key];Object.assign(pendingImages,result.images);refreshImages();}
        const notes=[...result.warnings, ...(answerHits.length ? ['代码检测：截图含答案标记行，已锁定需人工核对。'] : []), ...(recognized?.degrade ? [degradeHint(recognized)] : [])].join('；');
        // 默认识别：明确标注这是图片识别结果，可核对修正；不要求为图片单独补材料。
        status().textContent = auto ? ['图片识别结果，可核对修正；确认无误后点「保存识别」。', notes].filter(Boolean).join(' ') : `${status().textContent}${notes}`;
      } catch (e) {
        if (!form.isConnected) return;
        // 默认识别失败静默降级为提示，不打断补题；手动按钮仍走表单错误提示。
        if (auto) status().textContent = '自动识别暂不可用（离线或识别组件未加载）。图片已保留，可点「补充材料、题干或选项」手动粘贴文字或截图。';
        else showError(form,e);
      } finally { if (controller === activeController) controller = null; if (button?.isConnected) button.disabled = false; }
    }
    // 场景①默认识别：题干/选项以图片提供且缺对应文字时，打开表单即自动 OCR 回填输入框，
    // 无需用户进入补充流程、无需为这些图片单独补材料；识别结果标注“可核对修正”。
    const needsImageRecognition=()=>{
      if (q.regionReviewRequired === true) return false; // 整页兜底样张必须人工框选，不自动识别
      const source=currentQuestion();
      const stemMissing=!form.elements.stem.value.trim()&&(imageExists(source.stemImageId)||Object.values(source.stemImageIds||{}).some(imageExists)||wholeImageReadable());
      const missingOptions=[0,1,2,3].some(i=>!form.elements[`option${i}`].value.trim()&&(imageExists(source.optionImageIds?.['ABCD'[i]]??source.optionImageIds?.[i])));
      return stemMissing||missingOptions;
    };
    async function imageFile(id) {
      try { const src = resolveSrc(id, currentImages()); if (!src) return null; const blob = await (await fetch(src)).blob(); return new File([blob], `${id}.png`, { type: blob.type || 'image/png' }); } catch { return null; }
    }
    async function autoRecognizeImages() {
      if (!old || !needsImageRecognition()) return;
      const status = () => form.querySelector('[data-capture-status]');
      if (navigator.onLine === false) { status().textContent = '题干或选项来自图片；当前离线暂不能自动识别文字，可点「补充材料、题干或选项」手动粘贴文字或截图。'; return; }
      try {
        const wholeOrStemId = [pendingRefs.questionImageId, q.questionImageId, q.combinedImageId, q.stemImageId, ...Object.values(q.stemImageIds || {})].find(imageExists);
        if (wholeOrStemId) {
          const file = await imageFile(wholeOrStemId);
          if (file) await runOcr(file, { auto: true });
          if (!form.isConnected) return;
        }
        // 整题/题干识别后仍有选项缺文字且有独立选项图的，逐项识别补齐（识别 worker 复用同一队列）。
        for (const i of [0, 1, 2, 3]) {
          if (!form.isConnected) return;
          if (form.elements[`option${i}`].value.trim()) continue;
          const source = currentQuestion(); const id = source.optionImageIds?.['ABCD'[i]] ?? source.optionImageIds?.[i];
          if (!id || !imageExists(id)) continue;
          const file = await imageFile(id); if (!file) continue;
          const [{ text }] = await recognizeScreenshots([file], () => {}, controller?.signal);
          if (!form.isConnected) return;
          const cleaned = text.replace(new RegExp(`^\\s*${'ABCD'[i]}\\s*[.．、：:]?\\s*`), '').trim();
          if (cleaned && !form.elements[`option${i}`].value.trim()) form.elements[`option${i}`].value = cleaned;
        }
        syncMaterialHint();
        if (form.isConnected && !needsImageRecognition() && !status().textContent.includes('图片识别结果')) status().textContent = '图片识别结果，可核对修正；确认无误后点「保存识别」。';
      } catch { if (form.isConnected) status().textContent = '自动识别暂不可用（离线或识别组件未加载）。图片已保留，可点「补充材料、题干或选项」手动粘贴文字或截图。'; }
    }
    autoRecognizeImages();
    form.addEventListener('submit', async event => {
      event.preventDefault(); const button = form.querySelector('[type="submit"]'); if (button.disabled) return; button.disabled = true;
      try {
        await attachment;
        if (!form.elements.stem.value.trim() && form.elements.whole.value.trim()) fill(form.elements.whole.value);
        const values = Object.fromEntries(new FormData(form));
        const patch = { ...examIdentity({examProfile:values.examProfile}), responseType:values.responseType, stem: form.elements.stem.value.trim(), options: [0,1,2,3].map(i => form.elements[`option${i}`].value.trim()), module: values.module, point: values.point.trim(), paper: values.paper.trim(), qno: values.qno.trim(), correctAnswer: values.correctAnswer, myAnswer: values.myAnswer, material: values.material, sourceUrl: url(values.sourceUrl), captureReason: values.captureReason, imageAnswerSafe: !!values.imageAnswerSafe,contentConfirmed:!!values.contentConfirmed,wholeCoverage:Object.fromEntries(['stem','options','material'].map(key=>[key,!!values[`coverage:${key}`]])), ...pendingRefs };
        if(values.classificationConfirmed)Object.assign(patch,confirmQuestionClassification({...q,...pendingRefs},patch.module,patch.point));else {patch.classificationConfirmed=false;patch.classification={...q.classification,...pendingRefs.classification,reviewRequired:true};}
        // N-3 代码层零泄题兜底：需人工复核的样张，勾选框不能把 imageAnswerSafe 置回 true。
        if (pendingRefs.regionReviewRequired === true) patch.imageAnswerSafe = false;
        if(values.materialRequired)patch.materialRequired=values.materialRequired==='需要材料';
        // 精简：主动补充材料（改写材料文字或补充/更换材料图）后点「保存识别」即视为确认材料归属，
        // 不再要求重复勾选；materialVerified 勾选框保留兼容，仍可显式确认。
        const materialEdited=patch.material!==(content.material.text||'')||(patch.materialImageId&&patch.materialImageId!==q.materialImageId)||Object.values(patch.materialImageIds||{}).length!==Object.values(q.materialImageIds||{}).length;
        if(values.materialVerified||materialEdited){patch.materialSuspect=false;patch.materialMismatch=false;}
        patch.notes=(q.notes||[]).map((note,i)=>values[`note${i}`]??note);if(values.newNote?.trim())patch.notes.push(values.newNote.trim());
        // Existing attachments stay addressable even when a clearer main screenshot is added.
        if (pendingRefs.stemImageId && q.stemImageId && !replacedByCrop.has('stem')) patch.stemImageIds = [...new Set([...Object.values(q.stemImageIds || {}), q.stemImageId])];
        const repairs={};for(let i=0;i<missingSlots.length;i++){const file=form.elements[`repairImage${i}`].files[0];if(file)repairs[missingSlots[i].id]=await fileData(file);}Object.assign(pendingImages,repairedImageMap(archive(),q,repairs));
        for (const name of ['materialImage', 'noteImages']) {
          const files = [...(form.elements[name].files || [])]; if (!files.length) continue;
          const existingRefs = name === 'materialImage' ? Object.values(patch.materialImageIds||q.materialImageIds||{}) : q.noteImageIds;
          const refs = Array.isArray(existingRefs) ? [...existingRefs] : existingRefs ? { ...existingRefs } : [];
          let refIndex = Math.max(-1, ...Object.keys(refs).filter(key => /^\d+$/.test(key)).map(Number)) + 1;
          for (const file of files) { const id = `capture-${uid()}`; pendingImages[id] = await fileData(file); refs[refIndex++] = id; }
          if (name === 'materialImage') { const added=Object.values(refs).slice(Object.values(existingRefs||{}).length);if(values.replaceMaterialImages){patch.materialImageId=added[0];patch.materialImageIds=added.slice(1);}else if(patch.materialImageId||q.materialImageId)patch.materialImageIds=Object.values(refs);else{const list=Object.values(refs);patch.materialImageId=list[0];patch.materialImageIds=list.slice(1);} } else patch.noteImageIds = refs;
        }
        if(values.replaceMaterialImages&&!form.elements.materialImage.files.length)throw Error('请先选择新的材料图，再确认替换');
        if(q.regionReviewRequired||pendingRefs.regionReviewRequired){
          const reviewed=[...form.querySelectorAll('[data-region-review]:checked')].map(el=>el.dataset.regionReview);
          Object.assign(patch,confirmImageRegions({...q,...patch,imageAnswerSafe:!!values.imageAnswerSafe},currentImages(),reviewed,new Date().toISOString()));
          patch.imageAnswerSafe=patch.regionReviewRequired===false&&!!values.imageAnswerSafe;
        }
        patch.images = pendingImages;
        if (!patch.stem && ![patch.stemImageId,patch.questionImageId,patch.combinedImageId,q.stemImageId,q.questionImageId,q.combinedImageId,...Object.values(patch.stemImageIds||q.stemImageIds||{})].some(Boolean)) throw Error('请粘贴题干文字或添加题图');
        const sharedIds=related.filter((r,i)=>values[`shared:${i}`]).map(r=>r.id);
        if(sharedIds.length&&(!values.sharedConfirmed||sharedPreview!==materialSignature()))throw Error('材料或更新范围已变化，请重新预览并确认关联题');
        const next = old ? applyMaterialEdit(archive(), q.id, patch,sharedIds) : addQuestion(archive(), { ...q, ...patch });
        await ctx.saveArchive(next);
        // 回工作台走 openModal 覆盖，不走 dialog.close()，避免异步 close 事件清掉新会话。
        if(returnTo==='workbench')dispose();else close();
        ctx.onSaved?.({ ids: [q.id], added: old ? 0 : 1, ...(returnTo ? { returnTo } : {}), answerViewed, section });
        ctx.notify(old ? '补充已保存，原复盘进度和笔记保留。' : '已收进待重做，独立作答后再归因。');
      } catch (error) { showError(form,error); button.disabled = false; }
    });
    if(section==='options')focusSection('options',option);
    if(section==='crop')form.querySelector('[data-capture="crop"]').click();
    if(section==='material')focusSection('material');
  }
  function openImport(seed={}) {
    const resumeBatch=seed.resumeBatch||null;
    const active=typeof seed.active==='function'?seed.active():Number(seed.active)||0;
    if(!resumeBatch){importFlow.rowValues=null;ctx.pushContext?.({kind:'batch_source',returnTo:'',snapshot:{},marker:'#capture-import-source',restore:null});}
    let pending = resumeBatch || { candidates: [], images: {}, source: '', warnings: [] };
    let queued=Array.from(seed.files||[]);
    show('批量收题 · 核对后一次保存', `<header class="capture-welcome"><small>01 选择来源　→　02 集中核对异常　→　03 收进复盘</small><h3>把题目交给这里，<br>把时间留给思考。</h3><p>PDF套卷、多张截图、单图多题、历史JSON、表格与文字，都从同一个入口整理。</p></header><div class="capture-source-types"><button type="button" data-import-type="pdf"><b>PDF / 表格</b><span>文字卷、扫描卷、Excel</span></button><button type="button" data-import-type="image"><b>截图 / 照片</b><span>单题、多题、图形选项</span></button><button type="button" data-import-type="text"><b>粘贴文字</b><span>整题、多题、表格内容</span></button></div><form id="capture-import-source">${input('这批题目的共同来源（选填）', 'paper', '', 'placeholder="如：粉笔海南专项"')}${area('粘贴整题、多道题或题目表格', 'text', '', 3)}<label class="field"><span>选择文件（题目文件10MB以内，历史JSON40MB以内，PDF最多50页）</span><input name="files" type="file" multiple accept=".pdf,.xlsx,.xls,.csv,.tsv,.txt,.json,image/png,image/jpeg,image/webp"></label><label class="check"><input name="autoPrepare" type="checkbox" checked> 选完文件自动准备预览（暂不保存题目）</label><div class="capture-file-queue" data-file-queue></div><p class="hint" data-staging-status></p><div class="backup-actions"><button type="button" class="btn secondary small" data-resume-import>读取上次待导入原文件</button><button type="button" class="btn ghost small" data-clear-import>清除本机待导入副本</button></div><p class="hint">可继续添加文件，也可拖入文件或粘贴截图。扫描PDF自动尝试识别；无可靠边界时可手动框选。图像识别与文件解析在本设备进行；首次使用需要联网加载解析组件。题目原图随私人备份保存。解析前会在本机暂存这批原文件（最多60MB），可关闭窗口后重新读取、联网重试；此暂存不跨设备，清理浏览器数据会删除。离线首次使用不能保证解析，文字粘贴仍可使用。</p><p role="status" data-import-status></p><div data-import-progress></div><label class="check"><input name="refreshParse" type="checkbox"> 重新解析全部文件（默认复用成功结果，仅重试失败文件）</label><button type="button" class="btn ghost small" data-import-backup>下载上次导入前备份</button><button type="button" class="btn ghost small" data-import-undo>撤销上次导入</button><button type="button" class="btn ghost small" data-import-undo-copy>下载撤销前保留副本</button><p role="alert" class="form-error"></p><div class="form-actions"><button class="btn secondary" type="button" data-import-cancel>取消</button><button class="btn primary" type="submit">生成核对清单</button></div></form>`);
    const form = document.querySelector('#capture-import-source'); form.querySelector('[data-import-cancel]').onclick = cancel;
    if(resumeBatch){
      const count=resumeBatch.candidates?.length||0;
      form.insertAdjacentHTML('afterbegin',`<div class="notice green" data-resume-batch-banner>已恢复上次核对的 ${count} 道候选：不重新解析文件，勾选与编辑进度保留。<button type="button" class="btn primary small" data-resume-batch-continue>继续核对${count?` · 第 ${Math.min(active+1,count)} 题`:''}</button></div>`);
      form.querySelector('[data-resume-batch-continue]')?.addEventListener('click',()=>preview(resumeBatch,active));
      if(!form.elements.text.value)form.elements.text.value=resumeBatch.source||'';
    }
    let prepareTimer;
    const prepare=()=>{clearTimeout(prepareTimer);if(form.elements.autoPrepare.checked&&queued.length)prepareTimer=setTimeout(()=>{if(form.isConnected&&!controller)form.requestSubmit();},180);};
    form.elements.autoPrepare.onchange=()=>{clearTimeout(prepareTimer);if(form.elements.autoPrepare.checked)prepare();};
    const refreshQueue=()=>{form.querySelector('[data-file-queue]').innerHTML=queued.map((f,i)=>`<div><span>${esc(f.name)} <small>${(f.size/1024/1024).toFixed(1)} MB</small></span><button type="button" class="btn secondary small" data-file-download="${i}">保存原文件</button><button type="button" class="btn ghost small" data-file-remove="${i}" aria-label="移除 ${esc(f.name)}">移除</button></div>`).join('');};
    const addFiles=files=>{for(const f of files)if(!queued.some(q=>q.name===f.name&&q.size===f.size&&q.lastModified===f.lastModified))queued.push(f);refreshQueue();};
    form.elements.text.value=seed.text||'';form.elements.paper.value=seed.paper||'';refreshQueue();
    form.querySelector('[data-import-backup]').onclick=async()=>{try{const backup=await getImportBackup();if(!backup)throw Error('尚无导入前备份');downloadOriginal(new File([JSON.stringify(ctx.portableArchive?await ctx.portableArchive(backup.archive):backup.archive)],`知进导入前备份_${backup.savedAt.slice(0,10)}.json`,{type:'application/json'}));}catch(error){showError(form,error);}};
    form.querySelector('[data-import-undo-copy]').onclick=async()=>{try{const copy=await getImportUndoCopy();if(!copy)throw Error('尚无撤销前保留副本');downloadOriginal(new File([JSON.stringify(ctx.portableArchive?await ctx.portableArchive(copy.archive):copy.archive)],`知进撤销前副本_${copy.savedAt.slice(0,10)}.json`,{type:'application/json'}));}catch(error){showError(form,error);}};
    form.querySelector('[data-import-undo]').onclick=async()=>{try{const before=await undoImport(archive());if(!confirm(`将恢复到上次导入前的 ${before.wrongQuestions.length} 道题。导入后的当前副本会保留在本机；是否恢复？`))return;await ctx.saveArchive(before);ctx.notify('已恢复导入前记录，原始文件与备份保留。');close();}catch(error){showError(form,error);}};
    const stagedStatus=form.querySelector('[data-staging-status]');
    const resume=form.querySelector('[data-resume-import]');
    pendingImport().then(batch=>{if(form.isConnected)stagedStatus.textContent=batch?`本机保留了上次的 ${batch.files.length} 份原文件，可读取后重试。`:'尚无待导入副本。';}).catch(error=>{stagedStatus.textContent=error.message;});
    resume.onclick=async()=>{try{const batch=await pendingImport();if(!batch){stagedStatus.textContent='尚无待导入副本。';return;}addFiles(batch.files);if(!form.elements.text.value)form.elements.text.value=batch.text;if(!form.elements.paper.value)form.elements.paper.value=batch.paper;stagedStatus.textContent='已读取原文件；联网后点击生成核对清单重试，也可保存原文件或粘贴文字补题。';}catch(error){stagedStatus.textContent=error.message;}};
    form.querySelector('[data-clear-import]').onclick=async()=>{try{await clearPendingImport();stagedStatus.textContent='已清除待导入副本，已收录题目和当前文件选择不受影响。';}catch(error){stagedStatus.textContent=error.message;}};
    form.elements.files.addEventListener('change',()=>{addFiles(form.elements.files.files);prepare();});
    form.addEventListener('dragover',e=>e.preventDefault());form.addEventListener('drop',e=>{e.preventDefault();addFiles(e.dataTransfer.files);prepare();});
    form.addEventListener('paste',e=>{const images=[...(e.clipboardData?.items||[])].filter(i=>i.type.startsWith('image/')).map(i=>i.getAsFile()).filter(Boolean);if(images.length){e.preventDefault();addFiles(images);prepare();}});
    form.addEventListener('click',e=>{const save=e.target.closest('[data-file-download]');if(save)downloadOriginal(queued[Number(save.dataset.fileDownload)]);const remove=e.target.closest('[data-file-remove]');if(remove){queued.splice(Number(remove.dataset.fileRemove),1);form.elements.files.value='';refreshQueue();prepare();}});
    document.querySelectorAll('[data-import-type]').forEach(button=>button.onclick=()=>{if(button.dataset.importType==='text'){form.elements.text.focus();return;}form.elements.files.accept=button.dataset.importType==='image'?'image/png,image/jpeg,image/webp':'.pdf,.xlsx,.xls,.csv,.tsv,.txt,.json';form.elements.files.click();});
    form.addEventListener('submit', async event => {
      event.preventDefault();clearTimeout(prepareTimer); const button = form.querySelector('[type="submit"]'); if (button.disabled) return; button.disabled = true;form.elements.files.disabled=true;form.querySelectorAll('[data-file-remove]').forEach(b=>b.disabled=true);
      controller = new AbortController(); const activeController = controller; const paper = form.elements.paper.value.trim(), text = form.elements.text.value.trim();
      try {
        // 暂存原文件与识别并行：不再等 IndexedDB 写完才开始 OCR。
        stageImport(queued,text,paper)
          .then(()=>{if(form.isConnected)stagedStatus.textContent='原文件与粘贴文字已暂存本机；失败可关闭后读取重试。';})
          .catch(error=>{if(form.isConnected)stagedStatus.textContent=error.message+'。当前窗口仍保留所选文件，可逐份保存原文件；关闭后不保证可恢复。';});
        pending = await readImportBatch(queued.length?queued:Array.from(form.elements.files.files), {cache:importResultCache,refresh:form.elements.refreshParse.checked,signal:activeController.signal,progress:p=>{if(!form.isConnected)return;form.querySelector('[data-import-status]').textContent=p.phase;form.querySelector('[data-import-progress]').innerHTML=(p.result?.files||[]).map(f=>`<p>${esc(f.name)} · ${f.status==='done'?`${f.count}题${f.cached?' · 已复用':''}`:'失败，可重试'}</p>`).join('')+((p.result?.candidates?.length)?`<details><summary>已准备 ${p.result.candidates.length} 道候选，继续读取其余文件</summary>${p.result.candidates.slice(0,5).map(q=>`<p>${esc(q.module||'模块待核')} · ${esc(q.point||'考点待核')}<br>${esc((q.stem||'原图待框选').slice(0,80))}</p>`).join('')}<p class=hint>这里只预览识别进度；读取完成后统一处理异常、确认保存。</p></details>`:'');}});
        if (text) { pending.candidates.push(...parseQuestionSource(text,paper)); pending.source += `\n${text}`; }
        if (!pending.candidates.length&&!pending.tables?.length&&!pending.archives?.length) throw Error(pending.warnings.join('；') || '请粘贴题目或选择文件');
        if (paper) pending.candidates.forEach(q => q.paper = paper);
        pending.retrySource={files:queued.slice(),paper,text,autoPrepare:true};
        if (form.isConnected) pending.tables?.length?mapColumns(pending,paper):preview(pending);
      } catch (error) { if (form.isConnected) { showError(form,error); button.disabled = false; } } finally { if (controller === activeController) controller = null;if(form.isConnected){form.elements.files.disabled=false;form.querySelectorAll('[data-file-remove]').forEach(b=>b.disabled=false);} }
    });
    if(seed.autoPrepare)form.requestSubmit();
  }
  function mapColumns(batch,paper) {
    show('表格列映射 · 对应后再预览题目',`<p class="notice">按表头自动预选。请将内容对应到题干、材料和各选项；不需要的列可忽略，非题目工作表可取消。原始表格文字会保留在导入记录中。</p><form id="capture-column-map">${batch.tables.map((table,i)=>`<section class="capture-details"><label class="check"><input type="checkbox" name="${i}:selected" checked> ${esc(table.source||`工作表 ${i+1}`)} · ${table.rows.length} 行</label><div class="capture-column-map">${table.headers.map((header,j)=>`<label class="field"><span>${esc(header||`第 ${j+1} 列`)}<small>示例：${esc(String(table.rows[0]?.[j]||'空白').slice(0,70))}</small></span><select name="${i}:column:${j}"><option value="">忽略此列</option>${Object.entries(questionColumnFields).map(([field,label])=>`<option value="${field}" ${table.mapping[j]===field?'selected':''}>${label}</option>`).join('')}</select></label>`).join('')}</div></section>`).join('')}<p role="alert" class="form-error"></p><div class="form-actions"><button type="button" class="btn secondary" data-map-cancel>取消</button><button type="submit" class="btn primary">按此映射生成题目预览</button></div></form>`);
    const form=document.querySelector('#capture-column-map');form.querySelector('[data-map-cancel]').onclick=cancel;
    form.addEventListener('submit',event=>{event.preventDefault();try{const values=Object.fromEntries(new FormData(form)),mapped=[];batch.tables.forEach((table,i)=>{if(values[`${i}:selected`])mapped.push(...mapQuestionTable(table,table.headers.map((h,j)=>values[`${i}:column:${j}`]||''),paper));});if(!mapped.length&&!batch.candidates.length)throw Error('未找到有题干的记录，请核对列映射或取消非题目工作表');preview({...batch,candidates:[...batch.candidates,...mapped]});}catch(error){showError(form,error);}});
  }
  function batchImages(q,images,index){
    const parts=[['whole','整题对照',q.questionImageId||q.combinedImageId],['material','材料',q.materialImageId],['stem','题干 / 图形',q.stemImageId],...Array.from('ABCD',(letter,i)=>[`option${letter}`,`选项 ${letter}`,q.optionImageIds?.[letter]||q.optionImageIds?.[i]]),...Object.values(q.materialImageIds||{}).map((id,i)=>['materialExtra',`附加材料 ${i+1}`,id])];
    return `<section class="capture-region-gallery"><h3>题面图片 · 分区核对</h3><p class="hint">截图保留图形与表格；文字识别不会替代图推图案。每部分可单独补图或修边。</p><div class="capture-region-grid">${parts.map(([target,label,id])=>`<section class="capture-region"><h4>${label}${id?' <small>已有图片</small>':''}</h4>${id&&images[id]?`<a href="${esc(images[id])}" target="_blank" rel="noopener" aria-label="放大${label}"><img src="${esc(images[id])}" alt="${label}" loading="lazy"></a>`:`<p class="hint">${target==='whole'?'可用文字作答，无须强制补图':'文字完整可留空；有图时请补充'}</p>`}<div>${q.sourcePageImageIds?.length||imageRefs(q).length?`<button type="button" class="btn ghost small" data-batch-crop="${index}" data-target="${target}">修正边界</button>`:''}${!['whole','materialExtra'].includes(target)?`<button type="button" class="btn ghost small" data-batch-upload="${index}:${target}">补图</button><input hidden type="file" accept="image/png,image/jpeg,image/webp" data-batch-image-input="${index}:${target}">`:''}</div></section>`).join('')}</div></section>`;
  }
  function preview(batch, active=0) {
    // 同一 batch 对象再次进入（回退恢复 / 拆题）保留 stash；换批次则清空，避免旧勾选串到新题。
    if(importFlow.batch!==batch)importFlow.rowValues=null;
    importFlow.batch=batch;importFlow.active=active;
    // 核对页是任务链帧：X/Esc 回退到批次来源页并复用 batch，不触发 dialog.close()。
    ctx.pushContext?.({kind:'batch_review',returnTo:'batch_list',snapshot:{active},marker:'#capture-import-preview',restore:()=>openImport({resumeBatch:batch,active:()=>currentIndex})});
    const current = archive();
    const legacySummary=(batch.archives||[]).reduce((r,a)=>{const merged=mergeArchives(r.archive,a,{resolveImage:ctx.resolveImageSrc});return {archive:merged.archive,added:r.added+merged.summary.addedQuestions,retained:r.retained+merged.summary.retainedQuestions,conflicts:r.conflicts.concat(merged.summary.conflicts)};},{archive:current,added:0,retained:0,conflicts:[]});
    const materials = [...new Set(batch.candidates.map(q => q.material).filter(Boolean))];
    function candidateHTML(q,i){
      const repairId = matchImageRepair(q,current.wrongQuestions);
      const complete = candidateComplete(q), needsMaterial = candidateNeedsMaterial(q);
      return `<article class="card capture-candidate" data-index="${i}" ${i!==active?'hidden':''}>
      <div class="capture-candidate-heading"><label class="check"><input name="${i}:selected" type="checkbox" checked> 收录第 ${i+1} 道</label><span>${esc(q.paper||'本次导入')}${q.qno?` · 原题 ${esc(q.qno)}`:''}</span>${degradeTag(q)}${complete?'<span class="pill green">程序判定：题面完整 · 材料已跳过</span>':needsMaterial?'<span class="pill amber">程序判断：需补材料</span>':'<span class="pill muted">程序判定：题面待核对</span>'}</div>
      <details class="capture-recognition-notes"><summary>识别说明与待核对位置</summary><p class="hint">${(q.warnings||[]).map(esc).join('；')}</p></details>
      <label class="check"><input name="${i}:classificationConfirmed" type="checkbox" ${q.classificationConfirmed===true?'checked':''}> 已核对本题模块与考点</label><div class="capture-classification">${select('模块（识别建议，可改）',`${i}:module`,modules,q.module)}<label class="field"><span>具体题型 / 考点（随模块联动）</span><select name="${i}:point">${topicOptions(q.module,q.point)}</select><span class="point-reset-hint" data-batch-point-hint hidden>考点已随模块切换清空，请重新选择</span></label><button type="button" class="btn ghost" data-batch-classify="${i}">重新识别分类</button></div>
      <div class="capture-candidate-grid"><div class="capture-text-editor"><h3>核对文字</h3>${area('题干',`${i}:stem`,q.stem)}${q.material?`<p class="hint">关联共享材料 ${materials.indexOf(q.material)+1}，在上方统一核对。</p>`:`<details class="capture-details" ${needsMaterial?'open':''}><summary>${needsMaterial?'本题材料（程序判断需要补充，请核对填写）':'本题材料（程序判定题干自足，已跳过；点开可补充）'}</summary>${area('本题材料（有需要时补充）',`${i}:material`,q.material||'',2)}</details>`}<div class="form-grid">${q.options.map((o,j)=>input(`选项 ${'ABCD'[j]}`,`${i}:option${j}`,o)).join('')}${select('作答类型',`${i}:responseType`,[['single','单选'],['multiple','多选'],['boolean','判断（A正确/B错误）'],['number','数值作答']],responseType(q))}${input('正确答案（多选如AC；判断A/B）',`${i}:correctAnswer`,q.correctAnswer)}${input('原作答',`${i}:myAnswer`,q.myAnswer)}</div><details class="capture-source-meta"><summary>来源、题号与材料要求</summary><div class="form-grid">${select('考试档案',`${i}:examProfile`,EXAM_SCOPES,examScope(q))}${input('来源',`${i}:paper`,q.paper)}${input('题号',`${i}:qno`,q.qno)}${select('本题是否需要独立材料',`${i}:materialRequired`,['','需要材料','不需要，题干已完整'],complete?'不需要，题干已完整':needsMaterial?'需要材料':'')}</div></details></div>
      <aside data-preview-images="${i}">${batchImages(q,batch.images,i)}</aside></div>
      ${assetRefs(q).length?`<div class="backup-actions"><button type="button" class="btn secondary" data-batch-crop="${i}">从原页／原图手动修边</button><button type="button" class="btn ghost" data-batch-split="${i}">这张原图还有一道题</button></div>`:''}<div data-batch-crop-host="${i}"></div><label class="check"><input type="checkbox" name="${i}:imageAnswerSafe" ${q.imageAnswerSafe?'checked':''}> 已确认题图完整且不含答案、解析或作答标记<span class="hint">（代码检测为放行前提，勾选仅为二次确认）</span></label><details><summary>使用整题图时，确认包含哪些内容</summary>${[['stem','完整题干'],['options','完整四个选项'],['material','本题所需材料']].map(([key,label])=>`<label class="check"><input name="${i}:coverage:${key}" type="checkbox" ${q.wholeCoverage?.[key]?'checked':''}> 整题图包含${label}</label>`).join('')}</details>${repairId&&q.questionImageId?`<label class="check"><input type="checkbox" name="${i}:repair" value="${esc(repairId)}"> 仅给同卷同题补整题图，保留原复盘进度</label>`:''}<div class="capture-next"><button type="button" class="btn secondary" data-batch-prev>上一题</button><button type="button" class="btn primary" data-batch-next>核对下一题</button></div></article>`;

    }
    const historyCount=(batch.archives||[]).reduce((n,a)=>n+a.wrongQuestions.length,0);
    show(batch.candidates.length?`核对 ${batch.candidates.length} 道候选题`:`核对历史备份 · ${historyCount} 题`, `<div class="capture-review-progress"><span>02 / 逐题核对</span><b>${batch.candidates.length?`${batch.candidates.length} 道待整理`:`${historyCount} 道历史题目待合并`}</b></div><p class="notice amber">先核对题干、材料、四个选项与答案。做对但慢、猜对也可收录；可在下方选择是否排除答对题。未填答案的题先待核对，不能直接通过复习关卡。<b>程序已逐题初判：题干与四个选项完整且不需要材料的题，材料填写区自动折叠跳过；需要材料的题才展开。所有题面仍需你核对确认。</b></p>${batch.warnings.length?`<details class="capture-details"><summary>识别提示 ${batch.warnings.length} 条</summary>${batch.warnings.map(x=>`<p class="hint">${esc(x)}</p>`).join('')}</details>`:''}${batch.files?.some(f=>f.status==='failed')?`<p class="notice amber">${batch.files.filter(f=>f.status==='failed').length} 份文件未准备成功。已成功内容可先收录，失败原文件仍保留。<button type="button" class="btn secondary small" data-import-retry-failed>重试失败文件（复用成功结果）</button></p>`:''}${batch.archives?.length?`<p class="notice">历史备份 ${batch.archives.length} 份：预计新增 ${legacySummary.added} 题，匹配已有 ${legacySummary.retained} 题，冲突 ${legacySummary.conflicts.length} 项。保留已有复盘与三关状态；历史结果不算独立新题。</p>${legacySummary.conflicts.length?`<details><summary>历史记录冲突（保留本机原值）</summary>${legacySummary.conflicts.map(c=>`<p>${esc(c.id)}：${esc(c.message)}</p>`).join('')}</details>`:''}`:''}<form id="capture-import-preview"><div class="capture-batch-tools"><label class="field"><span>搜索候选题</span><input type="search" data-batch-search placeholder="题干、材料、考点、来源或题号"></label><label class="field"><span>按模块找题</span><select data-batch-issue aria-label="异常类型"><option value="">全部异常与正常候选</option>${['分类待核','题面待补','图片边界','答案待核'].map(label=>`<option value="${label}">${label} · ${batch.candidates.filter(q=>importException(q).includes(label)).length}题</option>`).join('')}</select><select data-batch-filter><option value="">全部模块</option>${modules.filter(Boolean).map(m=>`<option>${m}</option>`).join('')}<option value="pending">待分类</option></select></label><div><button type="button" class="btn ghost" data-batch-selection="all">全选筛选结果</button><button type="button" class="btn ghost" data-batch-selection="none">取消筛选结果</button></div><p data-batch-count role="status"></p><p class="hint">按异常筛选后，可整组取消收录。分类建议保持待核；保存一批不等于逐题确认掌握。</p></div><nav class="capture-question-nav" aria-label="待收录题目目录">${batch.candidates.map((q,i)=>`<button type="button" data-batch-go="${i}" aria-pressed="${i===active}"><b>${i+1}</b><span>${esc(q.module||'待分类')}</span><small>${esc(q.point||'待核对')}</small></button>`).join('')}</nav><p class="notice" data-batch-empty hidden>没有匹配的候选题，请调整模块或关键词。</p>${materials.length ? `<details class="capture-details"><summary>共享材料：同一段只需核对一次（${materials.length}组）</summary>${materials.map((text,i) => area(`材料 ${i+1}（修改同步用于本组相关题）`, `material:${i}`, text, 5)).join('')}</details>` : ''}<div class="capture-candidates">${batch.candidates.map((q,i)=>i===active?candidateHTML(q,i):`<article class="card capture-candidate" data-index="${i}" hidden></article>`).join('')}</div><label class="check"><input name="filterAnswered" type="checkbox" checked> 仅收错题与待核作答；答对且有记录耗时≥90秒的题也保留。未知用时不判断快慢；要收录猜对或未知用时的答对题，请取消此项。</label><label class="check"><input name="confirmed" type="checkbox" required> 我已核对勾选题目的题干、材料、选项与识别结果</label><button type="button" class="btn ghost small" data-import-undo-copy>下载撤销前保留副本</button><p role="alert" class="form-error"></p><div class="form-actions"><button class="btn secondary" type="button" data-import-cancel>取消</button><button class="btn primary" type="submit">保存勾选的题目</button></div></form>`);
    const form = document.querySelector('#capture-import-preview');
    document.querySelector('[data-import-retry-failed]')?.addEventListener('click',()=>openImport(batch.retrySource||{})); form.querySelector('[data-import-cancel]').onclick = cancel;
    // 仅当前题挂载编辑控件和图片，其他题保留轻量状态；切题不丢编辑结果。
    // rowValues 存在 importFlow 上，回退再进入时复用同一对象，勾选与逐题编辑不丢。
    const rowValues=importFlow.rowValues||{};
    importFlow.rowValues=rowValues;
    // 首轮按候选值播种；resume 回来的行保留 stash 的勾选与编辑，不被原始候选覆盖。
    batch.candidates.forEach((q,i)=>{
      const seed=(key,value)=>{if(!Object.hasOwn(rowValues,key))rowValues[key]=value;};
      seed(`${i}:responseType`,responseType(q));seed(`${i}:examProfile`,examScope(q));
      for(const key of ['paper','qno','module','point','stem','material','correctAnswer','myAnswer'])seed(`${i}:${key}`,q[key]||'');
      q.options.forEach((v,j)=>seed(`${i}:option${j}`,v));
      seed(`${i}:selected`,q._selected!==false?'on':'');
      seed(`${i}:classificationConfirmed`,q.classificationConfirmed?'on':'');
      seed(`${i}:imageAnswerSafe`,q.imageAnswerSafe?'on':'');
      seed(`${i}:materialRequired`,candidateComplete(q)?'不需要，题干已完整':candidateNeedsMaterial(q)?'需要材料':'');
      for(const k of ['stem','options','material'])seed(`${i}:coverage:${k}`,q.wholeCoverage?.[k]?'on':'');
    });
    const controls=new Proxy(form.elements,{get(target,key){const field=target[key];if(field||typeof key!=='string'||!/^\d+:/.test(key))return typeof field==='function'?field.bind(target):field;return {get value(){return rowValues[key]||''},set value(v){rowValues[key]=v},get checked(){return !!rowValues[key]},set checked(v){rowValues[key]=v?'on':''},dispatchEvent(){}};}});
    const stash=()=>{form.querySelectorAll('.capture-candidate input[name],.capture-candidate select[name],.capture-candidate textarea[name]').forEach(e=>rowValues[e.name]=e.type==='checkbox'?(e.checked?e.value:''):e.value);};
    beforeBack=stash;
    const mount=index=>{const t=document.createElement('template');t.innerHTML=candidateHTML({...batch.candidates[index],module:rowValues[`${index}:module`],point:rowValues[`${index}:point`]},index);cards[index].innerHTML=t.content.firstElementChild.innerHTML;cards[index].querySelectorAll('[name]').forEach(e=>{if(e.type==='checkbox')e.checked=!!rowValues[e.name];else if(Object.hasOwn(rowValues,e.name))e.value=rowValues[e.name];if(e.name!==`${index}:selected`)e.disabled=!rowValues[`${index}:selected`];});const pointSel=cards[index].querySelector(`select[name="${index}:point"]`),pointHint=cards[index].querySelector('[data-batch-point-hint]');if(rowValues[`${index}:pointReset`]){pointSel?.setAttribute('data-reset','true');if(pointHint)pointHint.hidden=false;}else{pointSel?.removeAttribute('data-reset');if(pointHint)pointHint.hidden=true;}};
    const cards=[...form.querySelectorAll('.capture-candidate')],nav=[...form.querySelectorAll('[data-batch-go]')];let currentIndex=Math.max(0,Math.min(active,cards.length-1)),uploads=0;
    // 首卡不会经过 mount()，resume 时把 stash 的勾选/编辑状态同步到所有已渲染卡片。
    cards.forEach((c,i)=>c.querySelectorAll('[name]').forEach(e=>{if(e.type==='checkbox')e.checked=!!rowValues[e.name];else if(Object.hasOwn(rowValues,e.name))e.value=rowValues[e.name];}));
    const counts=()=>{form.querySelector('[data-batch-count]').textContent=`已选 ${cards.filter((c,i)=>controls[`${i}:selected`].checked).length} / ${cards.length} 道 · 筛选 ${nav.filter(b=>!b.hidden).length} 道${nav.some(b=>!b.hidden)?' · 当前 '+(currentIndex+1):''}`;};
    const navigate=index=>{if(index<0||index>=cards.length)return;stash();crop?.destroy();crop=null;if(currentIndex!==index){cards[currentIndex].replaceChildren();mount(index);}currentIndex=index;importFlow.active=index;cards.forEach((c,i)=>c.hidden=i!==index);nav.forEach((b,i)=>b.setAttribute('aria-pressed',String(i===index)));counts();cards[index].scrollIntoView({block:'start'});};
    const remember=()=>{for(let i=0;i<batch.candidates.length;i++){const q=batch.candidates[i];for(const key of ['paper','qno','module','point','stem','correctAnswer','myAnswer'])q[key]=controls[`${i}:${key}`].value;q.options=[0,1,2,3].map(j=>controls[`${i}:option${j}`].value);q.material=q.material?controls[`material:${materials.indexOf(q.material)}`]?.value??q.material:controls[`${i}:material`]?.value||'';q._selected=controls[`${i}:selected`].checked;q.classificationConfirmed=controls[`${i}:classificationConfirmed`].checked;q.imageAnswerSafe=controls[`${i}:imageAnswerSafe`]?.checked||false;q.wholeCoverage=Object.fromEntries(['stem','options','material'].map(k=>[k,controls[`${i}:coverage:${k}`]?.checked||false]));if(controls[`${i}:materialRequired`].value)q.materialRequired=controls[`${i}:materialRequired`].value==='需要材料';}};
    const filterCandidates=()=>{const value=form.querySelector('[data-batch-filter]').value,issue=form.querySelector('[data-batch-issue]').value,keys=form.querySelector('[data-batch-search]').value.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);nav.forEach((b,i)=>{const mod=controls[`${i}:module`].value,q=batch.candidates[i],text=['stem','point','paper','qno'].map(k=>controls[`${i}:${k}`].value).concat(q.material?controls[`material:${materials.indexOf(q.material)}`]?.value||q.material:controls[`${i}:material`]?.value||'').join(' ').toLocaleLowerCase();b.hidden=(value==='pending'?!!mod:!!value&&mod!==value)||!!issue&&!importException({...q,module:mod,point:controls[`${i}:point`].value}).includes(issue)||!keys.every(k=>text.includes(k));});const first=nav.find(b=>!b.hidden);form.querySelector('[data-batch-empty]').hidden=!!first;if(first){if(nav[currentIndex].hidden||cards.every(c=>c.hidden))navigate(Number(first.dataset.batchGo));}else cards.forEach(c=>c.hidden=true);counts();};
    form.querySelector('[data-batch-issue]').onchange=filterCandidates;form.querySelector('[data-batch-filter]').onchange=filterCandidates;form.querySelector('[data-batch-search]').oninput=filterCandidates;
    form.addEventListener('input',event=>{if(event.target.name!=='confirmed')form.elements.confirmed.checked=false;if(event.target.name.startsWith('material:'))batch.candidates.forEach((q,i)=>{controls[`${i}:classificationConfirmed`].checked=false;});if(/:(?:stem|module|point|material|option[0-3])$/.test(event.target.name)){const i=event.target.name.split(':')[0];controls[`${i}:classificationConfirmed`].checked=false;}});
    // 批量界面模块-考点联动：切换某题的模块即刷新该题考点下拉；考点被清空时给出行内提示（mount 后按 rowValues 恢复可见性）
    form.addEventListener('change',event=>{const name=event.target.name||'';if(name.endsWith(':module')){const i=name.split(':')[0],mod=event.target.value,card=event.target.closest('.capture-candidate'),sel=card.querySelector(`select[name="${i}:point"]`),hint=card.querySelector('[data-batch-point-hint]');const prev=sel.value,current=prev&&moduleOfTopic(prev)===mod?prev:'';sel.innerHTML=topicOptions(mod,current);const cleared=Boolean(prev)&&!current;rowValues[`${i}:pointReset`]=cleared?'1':'';if(cleared)sel.setAttribute('data-reset','true');else sel.removeAttribute('data-reset');if(hint)hint.hidden=!cleared;}if(name.endsWith(':point')){const i=name.split(':')[0],card=event.target.closest('.capture-candidate');rowValues[`${i}:pointReset`]='';event.target.removeAttribute('data-reset');const hint=card.querySelector('[data-batch-point-hint]');if(hint)hint.hidden=true;}});
    form.addEventListener('click',async e=>{
      const go=e.target.closest('[data-batch-go]');if(go)navigate(Number(go.dataset.batchGo));
      if(e.target.closest('[data-batch-next]')){const next=nav.find((b,i)=>i>currentIndex&&!b.hidden);if(next)navigate(Number(next.dataset.batchGo));else ctx.notify('已到最后一题，核对后可保存勾选题目。');}
      if(e.target.closest('[data-batch-prev]')){const prev=nav.findLast((b,i)=>i<currentIndex&&!b.hidden);if(prev)navigate(Number(prev.dataset.batchGo));}
      const selection=e.target.closest('[data-batch-selection]');if(selection){cards.forEach((c,i)=>{if(nav[i].hidden)return;const box=controls[`${i}:selected`];box.checked=selection.dataset.batchSelection==='all';box.dispatchEvent(new Event('change',{bubbles:true}));});counts();}
      const classify=e.target.closest('[data-batch-classify]');if(classify){const i=Number(classify.dataset.batchClassify),stem=controls[`${i}:stem`].value,result=classifyQuestion({stem,material:batch.candidates[i].material?controls[`material:${materials.indexOf(batch.candidates[i].material)}`]?.value:controls[`${i}:material`]?.value,paper:controls[`${i}:paper`].value,options:[0,1,2,3].map(j=>controls[`${i}:option${j}`].value)}),mod=result.module,pt=result.point;batch.candidates[i].classification=result.classification;controls[`${i}:classificationConfirmed`].checked=false;controls[`${i}:module`].value=mod;controls[`${i}:point`].innerHTML=topicOptions(mod,pt);form.elements.confirmed.checked=false;}
      const split=e.target.closest('[data-batch-split]');if(split){remember();const q=batch.candidates[Number(split.dataset.batchSplit)],sourceId=q.sourcePageImageIds?.[0]||q.questionImageId;batch.candidates.push({stem:'',material:'',options:['','','',''],module:'',point:'',paper:q.paper,qno:'',correctAnswer:'',myAnswer:'',questionImageId:sourceId,sourcePageImageIds:[...(q.sourcePageImageIds||[sourceId])],captureMode:'original',imageAnswerSafe:false,degrade:'S3',regionReviewRequired:true,contentConfirmed:false,warnings:['整页兜底，请手动框选：从同一原页补收，请先框出这道题，再核对材料、题干与选项。']});preview(batch,batch.candidates.length-1);return;}
      const upload=e.target.closest('[data-batch-upload]');if(upload)form.querySelector(`[data-batch-image-input="${upload.dataset.batchUpload}"]`).click();
    });
    form.addEventListener('change',async e=>{
      const name=e.target.name||'';if(name.endsWith(':selected')){counts();return;}
      if(name.endsWith(':module')){const i=Number(name.split(':')[0]);nav[i].querySelector('span').textContent=e.target.value||'待分类';filterCandidates();}
      if(e.target.dataset.batchImageInput){uploads++;form.querySelector('[type="submit"]').disabled=true;try{const [i,target]=e.target.dataset.batchImageInput.split(':'),file=e.target.files[0];if(!file)return;const data=await fileData(file),id=`capture-${uid()}`,q=batch.candidates[Number(i)];batch.images[id]=data;if(target==='material')q.materialImageId=id;else if(target==='stem')q.stemImageId=id;else q.optionImageIds=setOptionImageReference(q.optionImageIds,'ABCD'.indexOf(target.at(-1)),id);form.querySelector(`[data-preview-images="${i}"]`).innerHTML=batchImages(q,batch.images,i);form.elements.confirmed.checked=false;const safe=controls[`${i}:imageAnswerSafe`];if(safe)safe.checked=false;}catch(error){showError(form,error);}finally{uploads--;if(!uploads)form.querySelector('[type="submit"]').disabled=false;}}
    });
    cards.forEach((c,i)=>{if(batch.candidates[i]._selected===false){controls[`${i}:selected`].checked=false;controls[`${i}:selected`].dispatchEvent(new Event('change',{bubbles:true}));}});counts();
    form.addEventListener('click',event=>{const button=event.target.closest('[data-batch-crop]');if(!button)return;crop?.destroy();const i=Number(button.dataset.batchCrop),q=batch.candidates[i],ids=[...new Set([...Object.values(q.sourcePageImageIds||{}),...imageRefs(q)])];crop=createImageCrop(form.querySelector(`[data-batch-crop-host="${i}"]`),{sources:ids.map((id,n)=>({id,url:batch.images[id],label:q.sourcePageImageIds?.includes(id)?`原始页 / 截图 ${q.sourcePageImageIds.indexOf(id)+1}`:`题目原图 ${n+1}`})),initialTarget:button.dataset.target||'whole',edits:q.imageEdits||[],onApply:async(data,detail)=>{const id=`crop-${uid()}`;batch.images[id]=data;if(detail.target==='whole')q.questionImageId=id;else if(detail.target==='stem'){q.stemImageId=id;q.stemImageIds=[];}else if(detail.target==='material'){q.materialImageId=id;q.materialImageIds=[];}else if(detail.target==='materialExtra')q.materialImageIds=[...(q.materialImageIds||[]),id];else q.optionImageIds=setOptionImageReference(q.optionImageIds,'ABCD'.indexOf(detail.target.at(-1)),id);q.imageEdits=[...(q.imageEdits||[]),{...detail,imageId:id,date:day()}];form.querySelector(`[data-preview-images="${i}"]`).innerHTML=batchImages(q,batch.images,i);if(controls[`${i}:imageAnswerSafe`])controls[`${i}:imageAnswerSafe`].checked=false;for(const key of ['stem','options','material'])controls[`${i}:coverage:${key}`].checked=false;form.elements.confirmed.checked=false;}});});
    form.addEventListener('change', event => { if (!event.target.name.endsWith(':selected')) return; const card = event.target.closest('.capture-candidate'); card.querySelectorAll('input,select,textarea').forEach(input => { if (input !== event.target) input.disabled = !event.target.checked; }); });
    form.addEventListener('submit', async event => {
      event.preventDefault(); const button = form.querySelector('[type="submit"]'); if (button.disabled) return; button.disabled = true;
      try {
        stash();const values = {...rowValues,...Object.fromEntries(new FormData(form))}; if (!values.confirmed) throw Error('请核对后勾选确认');
        let next = {...archive(),wrongQuestions:archive().wrongQuestions.map(q=>structuredClone(q)),_images:{...archive()._images}};const historicalIds=new Set();let historicalAdded=0,historicalRetained=0;for(const incoming of batch.archives||[]){const result=mergeArchives(next,incoming,{resolveImage:ctx.resolveImageSrc});next=result.archive;historicalAdded+=result.summary.addedQuestions;historicalRetained+=result.summary.retainedQuestions;result.summary.questionIds.forEach(id=>historicalIds.add(id));}let added = 0, duplicates = 0, repaired = 0, filteredOut = 0; const ids = [...historicalIds], usedImages = new Set(), known = new Set(next.wrongQuestions.filter(q => q.stem).map(questionFingerprint));
        const newQuestions = [], repairs = [], filterOn = !!values.filterAnswered,comparisonImages={...next._images,...batch.images};
        for (let i = 0; i < batch.candidates.length; i++) {
          if (!values[`${i}:selected`]) continue;
          const base = batch.candidates[i], q = { ...base, ...examIdentity({examProfile:values[`${i}:examProfile`]}), responseType:values[`${i}:responseType`], id: uid(), createdAt: day(), options: [0,1,2,3].map(j => values[`${i}:option${j}`]), imageAnswerSafe: !!values[`${i}:imageAnswerSafe`],contentConfirmed:true,wholeCoverage:Object.fromEntries(['stem','options','material'].map(key=>[key,!!values[`${i}:coverage:${key}`]])) };
          // N-3：需人工复核的样张，批量勾选也不能把 imageAnswerSafe 置回 true。
          if (base.regionReviewRequired === true) q.imageAnswerSafe = false;
          if(values[`${i}:materialRequired`])q.materialRequired=values[`${i}:materialRequired`]==='需要材料';
          for (const key of ['paper','qno','module','point','stem','correctAnswer','myAnswer']) q[key] = values[`${i}:${key}`]?.trim() || '';
          if(values[`${i}:classificationConfirmed`])Object.assign(q,confirmQuestionClassification(base,q.module,q.point));else {q.classificationConfirmed=false;q.classification={...base.classification,reviewRequired:true};}
          q.sourceUrl = url(base.sourceUrl || '');
          q.material = base.material ? values[`material:${materials.indexOf(base.material)}`] ?? base.material : values[`${i}:material`]||''; delete q.warnings;delete q._selected;
          const repair = values[`${i}:repair`];
          if (repair) { const original = next.wrongQuestions.find(x => x.id === repair); if (!original || matchImageRepair(q,next.wrongQuestions) !== repair) throw Error(`第${i+1}题的补图匹配发生变化，请重新核对`); repairs.push({ id:repair, patch:{ questionImageId:q.questionImageId,captureMode:q.captureMode,imageAnswerSafe:q.imageAnswerSafe,sourcePageImageIds:q.sourcePageImageIds||[],wholeCoverage:q.wholeCoverage,contentConfirmed:true } });assetRefs(q).forEach(id=>usedImages.add(id));ids.push(repair); repaired++; continue; }
          Object.assign(q,topicIdentity(q));
          const pool=[...next.wrongQuestions,...newQuestions],sourceMatches=q.sourceQuestionKey?pool.filter(other=>other.sourceQuestionKey===q.sourceQuestionKey):[];
          if(sourceMatches.length>1)throw Error(`第${i+1}题的原文件题号对应多条旧题，请先核对；当前记录未修改`);
          const fingerprint = questionFingerprint(q),match=sourceMatches[0]||(q.stem&&known.has(fingerprint)?pool.find(other=>sameImportedQuestion(q,other,batch.images,comparisonImages)):null);
          if(match){if(q.sourceAttempts?.length){const merged=appendEvidence(match,q);if(merged.conflicts.length)throw Error(`第${i+1}题来源作答有冲突，请核对原文件`);Object.assign(match,merged.question);historicalRetained+=merged.added;}ids.push(match.id);duplicates++;continue;}
          if (filterOn && reviewFilterDecision({ correctAnswer:q.correctAnswer, myAnswer:q.myAnswer, seconds:Number(base.seconds) || 0 }) === 'filter') { filteredOut++; continue; }
          const images = Object.fromEntries(assetRefs(q).filter(id => batch.images[id]).map(id => [id,batch.images[id]]));
          newQuestions.push({...q,images}); if (q.stem) known.add(fingerprint); assetRefs(q).forEach(id => usedImages.add(id)); ids.push(q.id); added++;
        }
        if (!added && !repaired && !duplicates && !batch.archives?.length) throw Error('请至少勾选一道题目');
        if (added || repaired || historicalRetained || batch.archives?.length) {
          // 批量接口只在最后深拷贝一次归档，避免每道题重复复制 805 道旧题和全部图片。
          if (repaired) next = editQuestions(next, repairs);
          if (added) next = addQuestions(next, newQuestions);
          for (const id of usedImages) if (batch.images[id]) next._images[id] = batch.images[id];
          next.importSources = [...(next.importSources || []), { id:uid(),date:day(),text:batch.source,questionIds:ids }];
          await saveImportBackup(archive());
          await ctx.saveArchive(next);
          try{await finishImportBackup(archive());}catch{ctx.notify('题目已保存，撤销标记未保存；导入前备份仍可下载。');}
        }
        close(); await ctx.onSaved?.({ids,added,repaired,answerViewed:false,section:'batch',active:currentIndex}); if(!document.querySelector('#modal')?.open)ctx.onImportedSummary?.({ids,added:added+historicalAdded,duplicates,historicalMatched:historicalRetained,repaired,filteredOut,pending:next.wrongQuestions.filter(q=>ids.includes(q.id)&&!q.classificationConfirmed).length}); ctx.notify(`新增${added+historicalAdded}题，历史匹配${historicalRetained}题，补图${repaired}题${duplicates ? `，跳过${duplicates}道重复题` : ''}${filteredOut ? `，过滤${filteredOut}道答对题（未知耗时不作快慢判断）` : ''}。`);
      } catch (error) { showError(form,error); button.disabled = false; }
    });
  }
  return { open, openImport, close, dispose };
}
