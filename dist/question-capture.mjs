import { addQuestion, editQuestion } from './repetition.mjs';
import { splitQuestionText, parseQuestionSource, readQuestionFiles, questionFingerprint, matchImageRepair } from './question-files.mjs';
import { readStudyFiles } from './import-files.mjs';

const modules = ['', '资料分析', '判断推理', '言语理解', '数量关系', '常识判断', '政治理论'];
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const day = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date());
const uid = () => crypto.randomUUID();
const input = (label, name, value = '', extra = '') => `<label class="field"><span>${label}</span><input name="${name}" value="${esc(value)}" ${extra}></label>`;
const area = (label, name, value = '', rows = 3) => `<label class="field full-width"><span>${label}</span><textarea name="${name}" rows="${rows}">${esc(value)}</textarea></label>`;
const select = (label, name, values, value) => { if (value && !values.includes(value)) values = [...values, value]; return `<label class="field"><span>${label}</span><select name="${name}">${values.map(v => `<option value="${esc(v)}" ${v === value ? 'selected' : ''}>${esc(v || '待确认')}</option>`).join('')}</select></label>`; };
const imageRefs = q => [...new Set([q.questionImageId, q.combinedImageId, q.materialImageId, q.stemImageId, ...Object.values(q.materialImageIds || {}), ...Object.values(q.stemImageIds || {}), ...Object.values(q.optionImageIds || {})].filter(Boolean))];
function fileData(file) { return new Promise((resolve, reject) => { if (!file) return resolve(null); if (!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > 10 * 1024 * 1024) return reject(Error('请使用10MB以内的PNG、JPEG或WebP图片')); const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = () => reject(Error('读取图片失败')); reader.readAsDataURL(file); }); }
function url(value) { const text = String(value || '').trim(); if (!text) return ''; let parsed; try { parsed = new URL(text); } catch { throw Error('题源链接格式不正确'); } if (!['https:', 'http:'].includes(parsed.protocol)) throw Error('题源链接仅支持http或https'); return parsed.href; }
export function createQuestionCapture(ctx) {
  const archive = () => ctx.getArchive() || { wrongQuestions: [], reviewRecords: [], _images: {} };
  let controller;
  function show(title, body) { ctx.openModal(title, `<div class="question-capture">${body}</div>`); document.querySelector('#modal')?.addEventListener('close', () => { controller?.abort(); controller = null; }, { once: true }); }
  function close() { controller?.abort(); controller = null; document.querySelector('#modal')?.close(); }
  function showError(form, error) { const target = form.querySelector('[role="alert"]'); if (target) target.textContent = error.message; else ctx.notify(error.message); }
  function imagesHtml(q, images = archive()._images || {}) { return imageRefs(q).map(id => images[id] ? `<figure class="capture-image"><img src="${esc(images[id])}" alt="题目原图"><figcaption>原图保留，确认材料与题目对应</figcaption></figure>` : `<p class="hint">原图片引用 ${esc(id)} 暂缺；保存时继续保留。</p>`).join(''); }
  async function open(id = null) {
    const old = archive().wrongQuestions.find(q => q.id === id);
    if (id && !old) { ctx.notify('未找到这道题'); return; }
    const q = old || { id: uid(), createdAt: day(), stem: '', options: ['', '', '', ''], module: '', point: '', material: '', paper: '', qno: '', correctAnswer: '', myAnswer: '' };
    const pendingImages = {}, pendingRefs = {};
    show(old ? '补充原题 · 复盘进度与笔记保留' : '收进题目，先独立重做', `<p class="notice">只需题干文字或一张题图。考点、答案可稍后补充，原因留到独立重做之后分析。</p><form id="question-capture-form">
      ${area('整题粘贴区：题干和A—D一起贴入即可', 'whole', '', 3)}
      <div class="backup-actions"><button class="btn secondary" type="button" data-capture="split">拆分题干与选项</button><button class="btn ghost" type="button" data-capture="ocr">识别已选题图</button></div>
      ${area('题干（有题图时可留空）', 'stem', q.stem, 4)}
      <label class="field"><span>添加整题截图，也可直接粘贴图片</span><input name="stemImage" type="file" accept="image/png,image/jpeg,image/webp"></label>
      <div data-capture-images>${imagesHtml(q)}</div>
      <label class="check"><input type="checkbox" name="imageAnswerSafe" ${q.imageAnswerSafe === true ? 'checked' : ''}> 我已核对题图：题目完整，不含答案、解析或作答标记</label>
      <details class="capture-details" ${old ? 'open' : ''}><summary>核对选项、答案与分类（均可稍后补充）</summary><div class="form-grid">${(q.options || ['', '', '', '']).map((o,i) => input(`选项 ${'ABCD'[i]}`, `option${i}`, o)).join('')}${select('模块', 'module', modules, q.module || '')}${input('考点', 'point', q.point || '', 'placeholder="待独立重做后确认"')}${select('正确答案', 'correctAnswer', ['', ...'ABCD'], q.correctAnswer || '')}${select('原作答', 'myAnswer', ['', ...'ABCD'], q.myAnswer || '')}${input('试卷／来源', 'paper', q.paper || '')}${input('题号', 'qno', q.qno || '')}${input('粉笔分享链接（选填）', 'sourceUrl', q.sourceUrl || '', 'type="url"')}${select('收录原因', 'captureReason', ['', '做错', '做对但慢', '猜对', '方法不稳', '待独立检查'], q.captureReason || '')}</div></details>
      <details class="capture-details"><summary>共享材料与附加图片</summary>${area('共享材料文字', 'material', q.material || '', 4)}<label class="field"><span>添加材料截图（原图继续保留）</span><input name="materialImage" type="file" accept="image/png,image/jpeg,image/webp"></label><label class="field"><span>添加复盘笔记图片（重做前隐藏）</span><input name="noteImages" type="file" multiple accept="image/png,image/jpeg,image/webp"></label><p class="hint">已有两级错因、复盘步骤、方法卡、笔记、旧图片与关卡保持原样。</p></details>
      <p data-capture-status class="hint" role="status">粘贴截图后可直接保存。识别文字仅作辅助，图片始终保留。</p><p role="alert" class="form-error"></p><div class="form-actions"><button class="btn secondary" type="button" data-capture="cancel">取消</button><button class="btn primary" type="submit">${old ? '保存补充' : '收进待重做'}</button></div></form>`);
    const form = document.querySelector('#question-capture-form');
    const fill = text => { const split = splitQuestionText(text); if (split.stem) form.elements.stem.value = split.stem; split.options.forEach((value,i) => { if (value) form.elements[`option${i}`].value = value; }); if (split.correctAnswer) form.elements.correctAnswer.value = split.correctAnswer; if (split.myAnswer) form.elements.myAnswer.value = split.myAnswer; if (split.sourceExplanation) pendingRefs.sourceExplanation = split.sourceExplanation; form.querySelector('[data-capture-status]').textContent = `已分出题干与${split.options.filter(Boolean).length}个选项，请核对后保存。`; };
    async function attach(file) { const data = await fileData(file), id = `capture-${uid()}`; pendingImages[id] = data; pendingRefs.stemImageId = id; form.querySelector('[data-capture-images]').innerHTML = imagesHtml(q) + `<figure class="capture-image"><img src="${esc(data)}" alt="新添加题图"></figure>`; form.elements.imageAnswerSafe.checked = false; }
    form.elements.stemImage.addEventListener('change', async () => { try { if (form.elements.stemImage.files[0]) await attach(form.elements.stemImage.files[0]); } catch (e) { showError(form,e); } });
    form.addEventListener('paste', async event => { const file = [...(event.clipboardData?.items || [])].find(x => x.type.startsWith('image/'))?.getAsFile(); if (!file) return; event.preventDefault(); try { await attach(file); } catch (e) { showError(form,e); } });
    form.elements.whole.addEventListener('paste', () => setTimeout(() => { if (form.isConnected) fill(form.elements.whole.value); }, 0));
    form.addEventListener('click', async event => {
      const button = event.target.closest('[data-capture]'); if (!button) return;
      if (button.dataset.capture === 'cancel') return close();
      if (button.dataset.capture === 'split') return fill(form.elements.whole.value);
      if (button.dataset.capture === 'ocr') {
        let file = form.elements.stemImage.files[0];
        if (!file && pendingRefs.stemImageId) { const response = await fetch(pendingImages[pendingRefs.stemImageId]); file = new File([await response.blob()], '粘贴截图.png', { type: 'image/png' }); }
        if (!file) { ctx.notify('请先选择或粘贴题图'); return; }
        button.disabled = true; controller = new AbortController(); const activeController = controller;
        try { const result = await readStudyFiles([file], p => { if (form.isConnected) form.querySelector('[data-capture-status]').textContent = p.phase; }, activeController.signal); if (form.isConnected) { fill(result.text.replace(/^【来源：[^\n]*】\n?/, '')); form.querySelector('[data-capture-status]').textContent += result.warnings.join('；'); } } catch (e) { if (form.isConnected) showError(form,e); } finally { if (controller === activeController) controller = null; if (button.isConnected) button.disabled = false; }
      }
    });
    form.addEventListener('submit', async event => {
      event.preventDefault(); const button = form.querySelector('[type="submit"]'); if (button.disabled) return; button.disabled = true;
      try {
        if (!form.elements.stem.value.trim() && form.elements.whole.value.trim()) fill(form.elements.whole.value);
        const values = Object.fromEntries(new FormData(form));
        const patch = { stem: form.elements.stem.value.trim(), options: [0,1,2,3].map(i => form.elements[`option${i}`].value.trim()), module: values.module, point: values.point.trim(), paper: values.paper.trim(), qno: values.qno.trim(), correctAnswer: values.correctAnswer, myAnswer: values.myAnswer, material: values.material, sourceUrl: url(values.sourceUrl), captureReason: values.captureReason, imageAnswerSafe: !!values.imageAnswerSafe, ...pendingRefs };
        // Existing attachments stay addressable even when a clearer main screenshot is added.
        if (pendingRefs.stemImageId && q.stemImageId) patch.stemImageIds = [...new Set([...Object.values(q.stemImageIds || {}), q.stemImageId])];
        for (const name of ['materialImage', 'noteImages']) {
          const files = [...(form.elements[name].files || [])]; if (!files.length) continue;
          const existingRefs = name === 'materialImage' ? q.materialImageIds : q.noteImageIds;
          const refs = Array.isArray(existingRefs) ? [...existingRefs] : existingRefs ? { ...existingRefs } : [];
          let refIndex = Math.max(-1, ...Object.keys(refs).filter(key => /^\d+$/.test(key)).map(Number)) + 1;
          for (const file of files) { const id = `capture-${uid()}`; pendingImages[id] = await fileData(file); refs[refIndex++] = id; }
          if (name === 'materialImage') { if (q.materialImageId) patch.materialImageIds = refs; else { const first = Object.keys(refs)[0]; patch.materialImageId = refs[first]; const additional = { ...refs }; delete additional[first]; patch.materialImageIds = additional; } } else patch.noteImageIds = refs;
        }
        patch.images = pendingImages;
        if (!patch.stem && !patch.stemImageId && !q.stemImageId && !q.questionImageId) throw Error('请粘贴题干文字或添加题图');
        const next = old ? editQuestion(archive(), q.id, patch) : addQuestion(archive(), { ...q, ...patch });
        await ctx.saveArchive(next); close(); ctx.onSaved?.({ ids: [q.id], added: old ? 0 : 1 }); ctx.notify(old ? '补充已保存，原复盘进度和笔记保留。' : '已收进待重做，独立作答后再归因。');
      } catch (error) { showError(form,error); button.disabled = false; }
    });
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
        if (!pending.candidates.length) throw Error(pending.warnings.join('；') || '请粘贴题目或选择文件');
        if (paper) pending.candidates.forEach(q => q.paper = paper);
        if (form.isConnected) preview(pending);
      } catch (error) { if (form.isConnected) { showError(form,error); button.disabled = false; } } finally { if (controller === activeController) controller = null; }
    });
  }
  function preview(batch) {
    const current = archive();
    const materials = [...new Set(batch.candidates.map(q => q.material).filter(Boolean))];
    show(`核对 ${batch.candidates.length} 道候选题`, `<p class="notice amber">先核对题干、材料、四个选项与答案。做对但慢、猜对也可收录；不会自动剔除答对题。未填答案的题先待核对，不能直接通过复习关卡。</p>${batch.warnings.map(x => `<p class="hint">${esc(x)}</p>`).join('')}<form id="capture-import-preview">${materials.length ? `<details class="capture-details"><summary>共享材料：同一段只需核对一次（${materials.length}组）</summary>${materials.map((text,i) => area(`材料 ${i+1}（修改同步用于本组相关题）`, `material:${i}`, text, 5)).join('')}</details>` : ''}<div class="capture-candidates">${batch.candidates.map((q,i) => {
      const repairId = matchImageRepair(q,current.wrongQuestions), hasImage = imageRefs(q).length;
      return `<article class="card capture-candidate" data-index="${i}"><label class="check"><input name="${i}:selected" type="checkbox" checked> 收录第 ${i+1} 道</label><p class="hint">${q.warnings.map(esc).join('；')}</p><div class="form-grid">${input('来源',`${i}:paper`,q.paper)}${input('题号',`${i}:qno`,q.qno)}${select('模块（识别建议，可改）',`${i}:module`,modules,q.module)}${input('考点（识别建议，可留空）',`${i}:point`,q.point)}${area('题干',`${i}:stem`,q.stem)}${q.material ? `<p class="hint full-width">关联共享材料 ${materials.indexOf(q.material)+1}，在上方统一核对。</p>` : ''}${q.options.map((o,j) => input(`选项 ${'ABCD'[j]}`,`${i}:option${j}`,o)).join('')}${select('正确答案',`${i}:correctAnswer`,['',...'ABCD'],q.correctAnswer)}${select('原作答',`${i}:myAnswer`,['',...'ABCD'],q.myAnswer)}</div>${imagesHtml(q,batch.images)}${hasImage ? `<label class="check"><input type="checkbox" name="${i}:imageAnswerSafe"> 已核对题图完整且不含答案、解析或作答标记</label>` : ''}${repairId && q.questionImageId ? `<label class="check"><input type="checkbox" name="${i}:repair" value="${esc(repairId)}"> 仅给同卷同题补整题图，保留原复盘进度</label>` : ''}</article>`;
    }).join('')}</div><label class="check"><input name="confirmed" type="checkbox" required> 我已核对勾选题目的题干、材料、选项与识别结果</label><p role="alert" class="form-error"></p><div class="form-actions"><button class="btn secondary" type="button" data-import-cancel>取消</button><button class="btn primary" type="submit">保存勾选的题目</button></div></form>`);
    const form = document.querySelector('#capture-import-preview'); form.querySelector('[data-import-cancel]').onclick = close;
    form.addEventListener('change', event => { if (!event.target.name.endsWith(':selected')) return; const card = event.target.closest('.capture-candidate'); card.querySelectorAll('input,select,textarea').forEach(input => { if (input !== event.target) input.disabled = !event.target.checked; }); });
    form.addEventListener('submit', async event => {
      event.preventDefault(); const button = form.querySelector('[type="submit"]'); if (button.disabled) return; button.disabled = true;
      try {
        const values = Object.fromEntries(new FormData(form)); if (!values.confirmed) throw Error('请核对后勾选确认');
        let next = structuredClone(archive()), added = 0, duplicates = 0, repaired = 0; const ids = [], usedImages = new Set(), known = new Set(next.wrongQuestions.filter(q => q.stem).map(questionFingerprint));
        for (let i = 0; i < batch.candidates.length; i++) {
          if (!values[`${i}:selected`]) continue;
          const base = batch.candidates[i], q = { ...base, id: uid(), createdAt: day(), options: [0,1,2,3].map(j => values[`${i}:option${j}`]), imageAnswerSafe: !!values[`${i}:imageAnswerSafe`] };
          for (const key of ['paper','qno','module','point','stem','correctAnswer','myAnswer']) q[key] = values[`${i}:${key}`]?.trim() || '';
          q.sourceUrl = url(base.sourceUrl || '');
          q.material = base.material ? values[`material:${materials.indexOf(base.material)}`] ?? base.material : ''; delete q.warnings;
          const repair = values[`${i}:repair`];
          if (repair) { const original = next.wrongQuestions.find(x => x.id === repair); if (!original || matchImageRepair(q,next.wrongQuestions) !== repair) throw Error(`第${i+1}题的补图匹配发生变化，请重新核对`); next = editQuestion(next,repair,{ questionImageId:q.questionImageId,captureMode:q.captureMode,imageAnswerSafe:q.imageAnswerSafe }); usedImages.add(q.questionImageId); ids.push(repair); repaired++; continue; }
          const fingerprint = questionFingerprint(q); if (q.stem && known.has(fingerprint)) { duplicates++; continue; }
          const images = Object.fromEntries(imageRefs(q).filter(id => batch.images[id]).map(id => [id,batch.images[id]]));
          next = addQuestion(next,{...q,images}); if (q.stem) known.add(fingerprint); imageRefs(q).forEach(id => usedImages.add(id)); ids.push(q.id); added++;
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
