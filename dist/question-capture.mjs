import { addQuestion, editQuestion } from './repetition.mjs';
import { splitQuestionText, parseQuestionSource, readQuestionFiles, questionFingerprint, matchImageRepair, questionAttachmentSlots, repairedImageMap, setOptionImageReference, sharedMaterialCandidates, applyMaterialEdit, questionColumnFields, mapQuestionTable, readQuestionOriginalPage } from './question-files.mjs';
import { readStudyFiles } from './import-files.mjs';
import { createImageCrop } from './image-crop.mjs';
import { resolveQuestionContent } from './question-content.mjs';

const modules = ['', '资料分析', '判断推理', '言语理解', '数量关系', '常识判断', '政治理论'];
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const day = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date());
const uid = () => crypto.randomUUID();
const input = (label, name, value = '', extra = '') => `<label class="field"><span>${label}</span><input name="${name}" value="${esc(value)}" ${extra}></label>`;
const area = (label, name, value = '', rows = 3) => `<label class="field full-width"><span>${label}</span><textarea name="${name}" rows="${rows}">${esc(value)}</textarea></label>`;
const select = (label, name, values, value) => { if (value && !values.includes(value)) values = [...values, value]; return `<label class="field"><span>${label}</span><select name="${name}">${values.map(v => `<option value="${esc(v)}" ${v === value ? 'selected' : ''}>${esc(v || '待确认')}</option>`).join('')}</select></label>`; };
const imageRefs = q => [...new Set([q.questionImageId, q.combinedImageId, q.materialImageId, q.stemImageId, ...Object.values(q.materialImageIds || {}), ...Object.values(q.stemImageIds || {}), ...Object.values(q.optionImageIds || {})].filter(Boolean))];
const assetRefs = q => [...new Set(questionAttachmentSlots(q).map(s=>s.id))];
function fileData(file) { return new Promise((resolve, reject) => { if (!file) return resolve(null); if (!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > 10 * 1024 * 1024) return reject(Error('请使用10MB以内的PNG、JPEG或WebP图片')); const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = () => reject(Error('读取图片失败')); reader.readAsDataURL(file); }); }
function url(value) { const text = String(value || '').trim(); if (!text) return ''; let parsed; try { parsed = new URL(text); } catch { throw Error('题源链接格式不正确'); } if (!['https:', 'http:'].includes(parsed.protocol)) throw Error('题源链接仅支持http或https'); return parsed.href; }
export function createQuestionCapture(ctx) {
  const archive = () => ctx.getArchive() || { wrongQuestions: [], reviewRecords: [], _images: {} };
  let controller, crop;
  function show(title, body) { ctx.openModal(title, `<div class="question-capture">${body}</div>`); document.querySelector('#modal')?.addEventListener('close', () => { controller?.abort(); controller = null;crop?.destroy();crop=null; }, { once: true }); }
  function close() { controller?.abort(); controller = null; crop?.destroy();crop=null;document.querySelector('#modal')?.close(); }
  function showError(form, error) { const target = form.querySelector('.form-error') || form.querySelector('[role="alert"]'); if (target) target.textContent = error.message; else ctx.notify(error.message); }
  function imagesHtml(q, images = archive()._images || {}) { return imageRefs(q).map(id => images[id] ? `<figure class="capture-image"><img src="${esc(images[id])}" alt="题目原图"><figcaption>原图保留，确认材料与题目对应</figcaption></figure>` : `<p class="hint">原图片引用 ${esc(id)} 暂缺；保存时继续保留。</p>`).join(''); }
  async function open(id = null, {section = 'question', option = null, defaults = {}} = {}) {
    const old = archive().wrongQuestions.find(q => q.id === id);
    if (id && !old) { ctx.notify('未找到这道题'); return; }
    const q = old || { id: uid(), createdAt: day(), stem: '', options: ['', '', '', ''], module: '', point: '', material: '', paper: defaults.paper || '', qno: defaults.qno || '', correctAnswer: '', myAnswer: '', ...(defaults.module ? {module:defaults.module} : {}), ...(defaults.sourceTrainingId ? {sourceTrainingId:defaults.sourceTrainingId,sourceTrainingQuestion:defaults.sourceTrainingQuestion} : {}) };
    const pendingImages = {}, pendingRefs = {}, replacedByCrop = new Set();
    const content=resolveQuestionContent(archive(),q),related=old?sharedMaterialCandidates(archive(),q):[];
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
      <label class="check"><input type="checkbox" name="imageAnswerSafe" ${q.imageAnswerSafe === true ? 'checked' : ''}> 我已核对题图：题目完整，不含答案、解析或作答标记</label>
      <details class="capture-details" data-capture-section="options" ${old || section === 'options' ? 'open' : ''}><summary>四个选项：文字与图片分别补录</summary><div class="capture-parts">${Array.from({length:4},(_,i)=>`<div class="capture-part" data-option-part="${'ABCD'[i]}">${input(`选项 ${'ABCD'[i]} 文字`, `option${i}`, q.options?.[i] || '')}<label class="field"><span>补充／更换选项 ${'ABCD'[i]} 图片</span><input name="optionImage${i}" type="file" accept="image/png,image/jpeg,image/webp"></label><div data-option-preview="${i}"></div><button type="button" class="btn ghost" data-capture="crop-option" data-option="${'ABCD'[i]}">从原页裁出选项 ${'ABCD'[i]}</button></div>`).join('')}</div></details><details class="capture-details" ${section === 'question' ? 'open' : ''}><summary>分类、答案与来源（补图时无须展开）</summary><div class="form-grid">${select('模块', 'module', modules, q.module || '')}${input('考点', 'point', q.point || '', 'placeholder="待独立重做后确认"')}${select('正确答案', 'correctAnswer', ['', ...'ABCD'], q.correctAnswer || '')}${select('原作答', 'myAnswer', ['', ...'ABCD'], q.myAnswer || '')}${input('试卷／来源', 'paper', q.paper || '')}${input('题号', 'qno', q.qno || '')}${input('粉笔分享链接（选填）', 'sourceUrl', q.sourceUrl || '', 'type="url"')}${select('收录原因', 'captureReason', ['', '做错', '做对但慢', '猜对', '方法不稳', '待独立检查'], q.captureReason || '')}</div></details>
      <details class="capture-details" ${(old&&content.material.required)?'open':''}><summary>本题材料：文字、图表与共享归属</summary>${select('本题是否需要独立材料', 'materialRequired', ['', '需要材料', '不需要，题干已完整'], typeof q.materialRequired==='boolean'?(q.materialRequired?'需要材料':'不需要，题干已完整'):'')}${area('共享材料文字', 'material', content.material.text || '', 4)}<label class="field"><span>添加材料截图（可多张）</span><input name="materialImage" type="file" multiple accept="image/png,image/jpeg,image/webp"></label><label class="check"><input name="replaceMaterialImages" type="checkbox"> 用本次材料图替换显示中的旧材料图（原图仍保留在备份中）</label><label class="check"><input name="materialVerified" type="checkbox" ${q.materialSuspect===false&&q.materialMismatch===false?'checked':''}> 我已核对材料完整，且确实属于本题</label>${q.materialSuspect||q.materialMismatch?'<p class="notice amber">旧记录提示材料归属有疑点，请对照原卷核对；勾选确认后才解除疑点。</p>':''}${related.length?`<button class="btn secondary" type="button" data-capture="shared-preview">预览同材料关联题（${related.length}题）</button><div data-shared-preview></div>`:''}</details>
      ${missingSlots.length?`<details class="capture-details" open><summary>缺图修复：补回原来的图片编号（${missingSlots.length}处）</summary><p class="hint">仅补回缺失图片，不改旧笔记关联。引用同一图片编号的题目会一起恢复显示。</p><div class="capture-repair-list">${missingSlots.map((slot,i)=>`<label class="field"><span>${esc(slot.label)} · ${esc(slot.id)}</span><input name="repairImage${i}" type="file" accept="image/png,image/jpeg,image/webp"></label>`).join('')}</div></details>`:''}
      <details class="capture-details"><summary>原复盘笔记与笔记图（重做前隐藏）</summary>${(q.notes || []).map((note,i)=>area(`已有笔记 ${i+1}`,`note${i}`,note)).join('')}${area('补充笔记','newNote','')}<label class="field"><span>添加复盘笔记图片</span><input name="noteImages" type="file" multiple accept="image/png,image/jpeg,image/webp"></label><p class="hint">已有两级错因、复盘步骤、方法卡和关卡保持原样。</p></details>
      <div class="capture-content-confirm"><label class="check"><input name="contentConfirmed" type="checkbox" ${q.contentConfirmed===true?'checked':''}> 已核对本题所需材料、题干、四个选项完整对应</label><p class="hint">未补齐也可先保存，但不能计为有效独立重做。</p><details><summary>如果使用整题图，确认图片实际覆盖的内容</summary>${[['stem','完整题干'],['options','完整四个选项'],['material','本题所需材料']].map(([key,label])=>`<label class="check"><input name="coverage:${key}" type="checkbox" ${q.wholeCoverage?.[key]?'checked':''}> 整题图中包含${label}</label>`).join('')}</details></div>
      <p data-capture-status class="hint" role="status">粘贴截图后可直接保存。识别文字仅作辅助，图片始终保留。</p><p role="alert" class="form-error"></p><div class="form-actions"><button class="btn secondary" type="button" data-capture="cancel">取消</button><button class="btn primary" type="submit">${old ? '保存补充' : '收进待重做'}</button></div></form>`);
    const form = document.querySelector('#question-capture-form');
    const fill = text => { const split = splitQuestionText(text); if (split.stem) form.elements.stem.value = split.stem; split.options.forEach((value,i) => { if (value) form.elements[`option${i}`].value = value; }); if (split.correctAnswer) form.elements.correctAnswer.value = split.correctAnswer; if (split.myAnswer) form.elements.myAnswer.value = split.myAnswer; if (split.sourceExplanation) pendingRefs.sourceExplanation = split.sourceExplanation; form.querySelector('[data-capture-status]').textContent = `已分出题干与${split.options.filter(Boolean).length}个选项，请核对后保存。`; };
    const currentImages=()=>({...archive()._images,...pendingImages});
    const currentQuestion=()=>({...q,materialImageIds:content.material.imageIds,...pendingRefs});
    function refreshImages(){
      const source=currentQuestion(),map=currentImages();form.querySelector('[data-capture-images]').innerHTML=imagesHtml(source,map);
      for(let i=0;i<4;i++){const id=source.optionImageIds?.['ABCD'[i]]||source.optionImageIds?.[i];form.querySelector(`[data-option-preview="${i}"]`).innerHTML=id&&map[id]?`<figure class="capture-image"><img src="${esc(map[id])}" alt="选项 ${'ABCD'[i]} 图片预览"><figcaption>${pendingImages[id]?'待保存的':'当前'}选项 ${'ABCD'[i]} 图片</figcaption></figure>`:'<p class="hint">此选项尚无独立图片；可点此选项文字框粘贴截图、上传或从原页裁出。</p>';}
    }
    function focusSection(name,letter){const target=form.querySelector(letter?`[data-option-part="${letter}"]`:`[data-capture-section="${name}"]`);if(!target)return;const details=target.closest('details');if(details)details.open=true;target.scrollIntoView({block:'start',behavior:'instant'});}
    refreshImages();
    for(let i=0;i<4;i++)form.elements[`optionImage${i}`].addEventListener('change',async()=>{const file=form.elements[`optionImage${i}`].files[0];if(!file)return;try{await(attachment=attachment.catch(()=>{}).then(async()=>{const id=`capture-${uid()}`;pendingImages[id]=await fileData(file);pendingRefs.optionImageIds=setOptionImageReference(pendingRefs.optionImageIds||q.optionImageIds,i,id);refreshImages();}));}catch(error){showError(form,error);}});
    const materialSignature=()=>JSON.stringify([form.elements.material.value,[...form.elements.materialImage.files].map(f=>[f.name,f.size,f.lastModified]),form.elements.replaceMaterialImages.checked,form.elements.materialRequired.value,form.elements.materialVerified.checked,pendingRefs.materialImageId,pendingRefs.materialImageIds]);
    function resetSharedPreview(){sharedPreview=null;const host=form.querySelector('[data-shared-preview]');if(host)host.innerHTML='';}
    async function attach(file) { const data = await fileData(file), id = `capture-${uid()}`; pendingImages[id] = data;pendingRefs.sourcePageImageIds=[...new Set([...Object.values(pendingRefs.sourcePageImageIds||q.sourcePageImageIds||{}),q.questionImageId,q.combinedImageId,pendingRefs.questionImageId,id].filter(Boolean))]; pendingRefs.questionImageId = id; refreshImages(); form.elements.imageAnswerSafe.checked = false; form.elements.contentConfirmed.checked=false; }
    form.elements.stemImage.addEventListener('change', async () => { try { if (form.elements.stemImage.files[0]) await (attachment=attach(form.elements.stemImage.files[0])); } catch (e) { showError(form,e); } });
    form.addEventListener('paste', async event => {
      const file=[...(event.clipboardData?.items||[])].find(x=>x.type.startsWith('image/'))?.getAsFile();if(!file)return;
      event.preventDefault();
      const part=event.target.closest('[data-option-part]'),name=event.target.name;
      try{await(attachment=attachment.catch(()=>{}).then(async()=>{
        if(part){const i='ABCD'.indexOf(part.dataset.optionPart),id=`capture-${uid()}`;pendingImages[id]=await fileData(file);pendingRefs.optionImageIds=setOptionImageReference(pendingRefs.optionImageIds||q.optionImageIds,i,id);}
        else if(name==='material'||name==='materialImage'){const id=`capture-${uid()}`;pendingImages[id]=await fileData(file);pendingRefs.materialImageIds=[...Object.values(pendingRefs.materialImageIds||q.materialImageIds||{}),id];form.elements.materialVerified.checked=false;resetSharedPreview();}
        else {await attach(file);return;}
        form.elements.imageAnswerSafe.checked=false;form.elements.contentConfirmed.checked=false;refreshImages();
        form.querySelector('[data-capture-status]').textContent=part?`图片已加入选项 ${part.dataset.optionPart}，保存后生效。`:'图片已加入材料，保存后生效。';
      }));}catch(error){showError(form,error);}
    });
    form.elements.whole.addEventListener('paste', () => setTimeout(() => { if (form.isConnected) fill(form.elements.whole.value); }, 0));
    form.addEventListener('input',event=>{if(/^(?:stem|material|whole|module|option[0-3])$/.test(event.target.name))form.elements.contentConfirmed.checked=false;if(event.target.name==='material'){form.elements.materialVerified.checked=false;resetSharedPreview();}});
    form.addEventListener('change',event=>{if(/^(?:stemImage|materialImage|optionImage[0-3]|repairImage\d+)$/.test(event.target.name)){form.elements.imageAnswerSafe.checked=false;form.elements.contentConfirmed.checked=false;if(event.target.name==='materialImage')form.elements.materialVerified.checked=false;}});
    for(const name of ['material','materialImage','replaceMaterialImages','materialRequired','materialVerified'])form.elements[name].addEventListener('change',resetSharedPreview);
    form.addEventListener('click', async event => {
      const button = event.target.closest('[data-capture]'); if (!button) return;
      if (button.dataset.capture === 'cancel') return close();
      if (button.dataset.capture === 'jump-options') return focusSection('options');
      if (button.dataset.capture === 'jump-crop') return form.querySelector('[data-capture="crop"]').click();
      if (button.dataset.capture === 'split') return fill(form.elements.whole.value);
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
        crop=createImageCrop(form.querySelector('[data-capture-crop]'),{sources:ids.map((id,i)=>({id,url:map[id],label:source.sourcePageLabels?.[id]||(source.sourcePageImageIds?.includes(id)?`已存原页 ${source.sourcePageImageIds.indexOf(id)+1}`:`题目原图 ${i+1}`)})),initialTarget:button.dataset.option?`option${button.dataset.option}`:'whole',initialSourceId:button.dataset.capture==='source-page'?source.sourcePageImageIds.at(-1):null,edits:source.imageEdits||[],onApply:async(data,detail)=>{
          const id=`crop-${uid()}`;pendingImages[id]=data;
          pendingRefs.sourcePageImageIds=[...new Set([...Object.values(pendingRefs.sourcePageImageIds||q.sourcePageImageIds||{}),detail.sourceId])];
          if(detail.target==='whole')pendingRefs.questionImageId=id;
          else if(detail.target==='stem'){pendingRefs.stemImageId=id;pendingRefs.stemImageIds=[];replacedByCrop.add('stem');}
          else if(detail.target==='material'){pendingRefs.materialImageId=id;pendingRefs.materialImageIds=[];replacedByCrop.add('material');resetSharedPreview();}
          else if(detail.target==='materialExtra'){pendingRefs.materialImageIds=[...Object.values(pendingRefs.materialImageIds||q.materialImageIds||{}),id];resetSharedPreview();}
          else pendingRefs.optionImageIds=setOptionImageReference(pendingRefs.optionImageIds||q.optionImageIds,'ABCD'.indexOf(detail.target.at(-1)),id);
          pendingRefs.imageEdits=[...(pendingRefs.imageEdits||q.imageEdits||[]),{...detail,imageId:id,date:day()}];
          form.elements.imageAnswerSafe.checked=false;form.elements.contentConfirmed.checked=false;refreshImages();
        }});focusSection('crop');return;
      }
      if (button.dataset.capture === 'ocr') {
        let file = form.elements.stemImage.files[0];
        if (!file && pendingRefs.questionImageId) { const response = await fetch(pendingImages[pendingRefs.questionImageId]); file = new File([await response.blob()], '粘贴截图.png', { type: 'image/png' }); }
        if (!file) { ctx.notify('请先选择或粘贴题图'); return; }
        button.disabled = true; controller = new AbortController(); const activeController = controller;
        try { const result = await readStudyFiles([file], p => { if (form.isConnected) form.querySelector('[data-capture-status]').textContent = p.phase; }, activeController.signal); if (form.isConnected) { fill(result.text.replace(/^【来源：[^\n]*】\n?/, '')); form.querySelector('[data-capture-status]').textContent += result.warnings.join('；'); } } catch (e) { if (form.isConnected) showError(form,e); } finally { if (controller === activeController) controller = null; if (button.isConnected) button.disabled = false; }
      }
    });
    form.addEventListener('submit', async event => {
      event.preventDefault(); const button = form.querySelector('[type="submit"]'); if (button.disabled) return; button.disabled = true;
      try {
        await attachment;
        if (!form.elements.stem.value.trim() && form.elements.whole.value.trim()) fill(form.elements.whole.value);
        const values = Object.fromEntries(new FormData(form));
        const patch = { stem: form.elements.stem.value.trim(), options: [0,1,2,3].map(i => form.elements[`option${i}`].value.trim()), module: values.module, point: values.point.trim(), paper: values.paper.trim(), qno: values.qno.trim(), correctAnswer: values.correctAnswer, myAnswer: values.myAnswer, material: values.material, sourceUrl: url(values.sourceUrl), captureReason: values.captureReason, imageAnswerSafe: !!values.imageAnswerSafe,contentConfirmed:!!values.contentConfirmed,wholeCoverage:Object.fromEntries(['stem','options','material'].map(key=>[key,!!values[`coverage:${key}`]])), ...pendingRefs };
        if(values.materialRequired)patch.materialRequired=values.materialRequired==='需要材料';
        if(values.materialVerified){patch.materialSuspect=false;patch.materialMismatch=false;}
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
        patch.images = pendingImages;
        if (!patch.stem && ![patch.stemImageId,patch.questionImageId,patch.combinedImageId,q.stemImageId,q.questionImageId,q.combinedImageId,...Object.values(patch.stemImageIds||q.stemImageIds||{})].some(Boolean)) throw Error('请粘贴题干文字或添加题图');
        const sharedIds=related.filter((r,i)=>values[`shared:${i}`]).map(r=>r.id);
        if(sharedIds.length&&(!values.sharedConfirmed||sharedPreview!==materialSignature()))throw Error('材料或更新范围已变化，请重新预览并确认关联题');
        const next = old ? applyMaterialEdit(archive(), q.id, patch,sharedIds) : addQuestion(archive(), { ...q, ...patch });
        await ctx.saveArchive(next); close(); ctx.onSaved?.({ ids: [q.id], added: old ? 0 : 1 }); ctx.notify(old ? '补充已保存，原复盘进度和笔记保留。' : '已收进待重做，独立作答后再归因。');
      } catch (error) { showError(form,error); button.disabled = false; }
    });
    if(section==='options')focusSection('options',option);
    if(section==='crop')form.querySelector('[data-capture="crop"]').click();
  }
  function openImport() {
    let pending = { candidates: [], images: {}, source: '', warnings: [] };
    show('批量收题 · 核对后一次保存', `<p class="notice">支持Excel/CSV、文字版PDF套卷、截图OCR和整段粘贴。PDF按题切分并合成跨页题图；识别失败时保留原图，不编造题目内容。</p><form id="capture-import-source">${input('这批题目的共同来源（选填）', 'paper', '', 'placeholder="如：粉笔海南专项"')}${area('粘贴整题、多道题或题目表格', 'text', '', 6)}<label class="field"><span>选择文件（每份10MB以内，PDF每份最多50页）</span><input name="files" type="file" multiple accept=".pdf,.xlsx,.xls,.csv,.tsv,.txt,image/png,image/jpeg,image/webp"></label><p class="hint">图像识别与文件解析在本设备进行；首次使用需要联网加载解析组件。题目原图随私人备份保存。</p><p role="status" data-import-status></p><p role="alert" class="form-error"></p><div class="form-actions"><button class="btn secondary" type="button" data-import-cancel>取消</button><button class="btn primary" type="submit">生成逐题核对清单</button></div></form>`);
    const form = document.querySelector('#capture-import-source'); form.querySelector('[data-import-cancel]').onclick = close;
    form.addEventListener('submit', async event => {
      event.preventDefault(); const button = form.querySelector('[type="submit"]'); if (button.disabled) return; button.disabled = true;
      controller = new AbortController(); const activeController = controller; const paper = form.elements.paper.value.trim(), text = form.elements.text.value.trim();
      try {
        pending = await readQuestionFiles(form.elements.files.files, p => { if (form.isConnected) form.querySelector('[data-import-status]').textContent = p.phase; }, activeController.signal);
        if (text) { pending.candidates.push(...parseQuestionSource(text,paper)); pending.source += `\n${text}`; }
        if (!pending.candidates.length&&!pending.tables?.length) throw Error(pending.warnings.join('；') || '请粘贴题目或选择文件');
        if (paper) pending.candidates.forEach(q => q.paper = paper);
        if (form.isConnected) pending.tables?.length?mapColumns(pending,paper):preview(pending);
      } catch (error) { if (form.isConnected) { showError(form,error); button.disabled = false; } } finally { if (controller === activeController) controller = null; }
    });
  }
  function mapColumns(batch,paper) {
    show('表格列映射 · 对应后再预览题目',`<p class="notice">按表头自动预选。请将内容对应到题干、材料和各选项；不需要的列可忽略，非题目工作表可取消。原始表格文字会保留在导入记录中。</p><form id="capture-column-map">${batch.tables.map((table,i)=>`<section class="capture-details"><label class="check"><input type="checkbox" name="${i}:selected" checked> ${esc(table.source||`工作表 ${i+1}`)} · ${table.rows.length} 行</label><div class="capture-column-map">${table.headers.map((header,j)=>`<label class="field"><span>${esc(header||`第 ${j+1} 列`)}<small>示例：${esc(String(table.rows[0]?.[j]||'空白').slice(0,70))}</small></span><select name="${i}:column:${j}"><option value="">忽略此列</option>${Object.entries(questionColumnFields).map(([field,label])=>`<option value="${field}" ${table.mapping[j]===field?'selected':''}>${label}</option>`).join('')}</select></label>`).join('')}</div></section>`).join('')}<p role="alert" class="form-error"></p><div class="form-actions"><button type="button" class="btn secondary" data-map-cancel>取消</button><button type="submit" class="btn primary">按此映射生成题目预览</button></div></form>`);
    const form=document.querySelector('#capture-column-map');form.querySelector('[data-map-cancel]').onclick=close;
    form.addEventListener('submit',event=>{event.preventDefault();try{const values=Object.fromEntries(new FormData(form)),mapped=[];batch.tables.forEach((table,i)=>{if(values[`${i}:selected`])mapped.push(...mapQuestionTable(table,table.headers.map((h,j)=>values[`${i}:column:${j}`]||''),paper));});if(!mapped.length&&!batch.candidates.length)throw Error('未找到有题干的记录，请核对列映射或取消非题目工作表');preview({...batch,candidates:[...batch.candidates,...mapped]});}catch(error){showError(form,error);}});
  }
  function preview(batch) {
    const current = archive();
    const materials = [...new Set(batch.candidates.map(q => q.material).filter(Boolean))];
    show(`核对 ${batch.candidates.length} 道候选题`, `<p class="notice amber">先核对题干、材料、四个选项与答案。做对但慢、猜对也可收录；不会自动剔除答对题。未填答案的题先待核对，不能直接通过复习关卡。</p>${batch.warnings.map(x => `<p class="hint">${esc(x)}</p>`).join('')}<form id="capture-import-preview">${materials.length ? `<details class="capture-details"><summary>共享材料：同一段只需核对一次（${materials.length}组）</summary>${materials.map((text,i) => area(`材料 ${i+1}（修改同步用于本组相关题）`, `material:${i}`, text, 5)).join('')}</details>` : ''}<div class="capture-candidates">${batch.candidates.map((q,i) => {
      const repairId = matchImageRepair(q,current.wrongQuestions);
      return `<article class="card capture-candidate" data-index="${i}"><label class="check"><input name="${i}:selected" type="checkbox" checked> 收录第 ${i+1} 道</label><p class="hint">${q.warnings.map(esc).join('；')}</p><div class="form-grid">${input('来源',`${i}:paper`,q.paper)}${input('题号',`${i}:qno`,q.qno)}${select('模块（识别建议，可改）',`${i}:module`,modules,q.module)}${input('考点（识别建议，可留空）',`${i}:point`,q.point)}${area('题干',`${i}:stem`,q.stem)}${q.material ? `<p class="hint full-width">关联共享材料 ${materials.indexOf(q.material)+1}，在上方统一核对。</p>` : ''}${q.options.map((o,j) => input(`选项 ${'ABCD'[j]}`,`${i}:option${j}`,o)).join('')}${select('正确答案',`${i}:correctAnswer`,['',...'ABCD'],q.correctAnswer)}${select('原作答',`${i}:myAnswer`,['',...'ABCD'],q.myAnswer)}${select('本题是否需要独立材料',`${i}:materialRequired`,['','需要材料','不需要，题干已完整'],typeof q.materialRequired==='boolean'?(q.materialRequired?'需要材料':'不需要，题干已完整'):'')}</div><div data-preview-images="${i}">${imagesHtml(q,batch.images)}</div>${assetRefs(q).length?`<button type="button" class="btn secondary" data-batch-crop="${i}">从原页／原图手动修边</button><div data-batch-crop-host="${i}"></div><label class="check"><input type="checkbox" name="${i}:imageAnswerSafe"> 已核对题图完整且不含答案、解析或作答标记</label><details><summary>确认整题图实际覆盖的内容</summary>${[['stem','完整题干'],['options','完整四个选项'],['material','本题所需材料']].map(([key,label])=>`<label class="check"><input name="${i}:coverage:${key}" type="checkbox"> 整题图包含${label}</label>`).join('')}</details>`:''}${repairId && q.questionImageId ? `<label class="check"><input type="checkbox" name="${i}:repair" value="${esc(repairId)}"> 仅给同卷同题补整题图，保留原复盘进度</label>` : ''}</article>`;
    }).join('')}</div><label class="check"><input name="confirmed" type="checkbox" required> 我已核对勾选题目的题干、材料、选项与识别结果</label><p role="alert" class="form-error"></p><div class="form-actions"><button class="btn secondary" type="button" data-import-cancel>取消</button><button class="btn primary" type="submit">保存勾选的题目</button></div></form>`);
    const form = document.querySelector('#capture-import-preview'); form.querySelector('[data-import-cancel]').onclick = close;
    form.addEventListener('click',event=>{const button=event.target.closest('[data-batch-crop]');if(!button)return;crop?.destroy();const i=Number(button.dataset.batchCrop),q=batch.candidates[i],ids=[...new Set([...Object.values(q.sourcePageImageIds||{}),...imageRefs(q)])];crop=createImageCrop(form.querySelector(`[data-batch-crop-host="${i}"]`),{sources:ids.map((id,n)=>({id,url:batch.images[id],label:q.sourcePageImageIds?.includes(id)?`PDF原始页 ${q.sourcePageImageIds.indexOf(id)+1}`:`题目原图 ${n+1}`})),edits:q.imageEdits||[],onApply:async(data,detail)=>{const id=`crop-${uid()}`;batch.images[id]=data;if(detail.target==='whole')q.questionImageId=id;else if(detail.target==='stem'){q.stemImageId=id;q.stemImageIds=[];}else if(detail.target==='material'){q.materialImageId=id;q.materialImageIds=[];}else if(detail.target==='materialExtra')q.materialImageIds=[...(q.materialImageIds||[]),id];else q.optionImageIds=setOptionImageReference(q.optionImageIds,'ABCD'.indexOf(detail.target.at(-1)),id);q.imageEdits=[...(q.imageEdits||[]),{...detail,imageId:id,date:day()}];form.querySelector(`[data-preview-images="${i}"]`).innerHTML=imagesHtml(q,batch.images);form.elements[`${i}:imageAnswerSafe`].checked=false;form.elements.confirmed.checked=false;}});});
    form.addEventListener('change', event => { if (!event.target.name.endsWith(':selected')) return; const card = event.target.closest('.capture-candidate'); card.querySelectorAll('input,select,textarea').forEach(input => { if (input !== event.target) input.disabled = !event.target.checked; }); });
    form.addEventListener('submit', async event => {
      event.preventDefault(); const button = form.querySelector('[type="submit"]'); if (button.disabled) return; button.disabled = true;
      try {
        const values = Object.fromEntries(new FormData(form)); if (!values.confirmed) throw Error('请核对后勾选确认');
        let next = structuredClone(archive()), added = 0, duplicates = 0, repaired = 0; const ids = [], usedImages = new Set(), known = new Set(next.wrongQuestions.filter(q => q.stem).map(questionFingerprint));
        for (let i = 0; i < batch.candidates.length; i++) {
          if (!values[`${i}:selected`]) continue;
          const base = batch.candidates[i], q = { ...base, id: uid(), createdAt: day(), options: [0,1,2,3].map(j => values[`${i}:option${j}`]), imageAnswerSafe: !!values[`${i}:imageAnswerSafe`],contentConfirmed:true,wholeCoverage:Object.fromEntries(['stem','options','material'].map(key=>[key,!!values[`${i}:coverage:${key}`]])) };
          if(values[`${i}:materialRequired`])q.materialRequired=values[`${i}:materialRequired`]==='需要材料';
          for (const key of ['paper','qno','module','point','stem','correctAnswer','myAnswer']) q[key] = values[`${i}:${key}`]?.trim() || '';
          q.sourceUrl = url(base.sourceUrl || '');
          q.material = base.material ? values[`material:${materials.indexOf(base.material)}`] ?? base.material : ''; delete q.warnings;
          const repair = values[`${i}:repair`];
          if (repair) { const original = next.wrongQuestions.find(x => x.id === repair); if (!original || matchImageRepair(q,next.wrongQuestions) !== repair) throw Error(`第${i+1}题的补图匹配发生变化，请重新核对`); next = editQuestion(next,repair,{ questionImageId:q.questionImageId,captureMode:q.captureMode,imageAnswerSafe:q.imageAnswerSafe,sourcePageImageIds:q.sourcePageImageIds||[],wholeCoverage:q.wholeCoverage,contentConfirmed:true });assetRefs(q).forEach(id=>usedImages.add(id));ids.push(repair); repaired++; continue; }
          const fingerprint = questionFingerprint(q); if (q.stem && known.has(fingerprint)) { duplicates++; continue; }
          const images = Object.fromEntries(assetRefs(q).filter(id => batch.images[id]).map(id => [id,batch.images[id]]));
          next = addQuestion(next,{...q,images}); if (q.stem) known.add(fingerprint); assetRefs(q).forEach(id => usedImages.add(id)); ids.push(q.id); added++;
        }
        if (!added && !repaired && !duplicates) throw Error('请至少勾选一道题目');
        if (added || repaired) {
          for (const id of usedImages) if (batch.images[id]) next._images[id] = batch.images[id];
          next.importSources = [...(next.importSources || []), { id:uid(),date:day(),text:batch.source,questionIds:ids }];
          await ctx.saveArchive(next);
        }
        close(); ctx.onSaved?.({ids,added,repaired}); ctx.notify(`新增${added}题，补图${repaired}题${duplicates ? `，跳过${duplicates}道重复题` : ''}。`);
      } catch (error) { showError(form,error); button.disabled = false; }
    });
  }
  return { open, openImport, close };
}
