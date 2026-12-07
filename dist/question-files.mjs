import { responseType, normalizeChoice, validResponse, responseMatches } from './question-response.mjs';
import { classifyQuestion } from './question-classification.mjs';
import { loadPdfLibrary, readStudyFiles, STUDY_FILE_DEPENDENCIES } from './import-files.mjs';
import { extractOptionsFromText, detectFenbiFormat, parseFenbiText, parseGenericStructured, reorderPdfItemsDetailed, detectModuleFromText, detectPointFromText } from './import-legacy/parsers.mjs';
import { capturePdfCompositeImages } from './import-legacy/pdf-images.mjs';
import { editQuestions } from './repetition.mjs';
import { recognizeScreenshots } from './ocr.mjs';
import { ocrLayoutItems, layoutRows, cropQuestionRegions } from './question-layout.mjs';
import { resolveQuestionContent } from './question-content.mjs';

const MODULES = ['资料分析', '判断推理', '言语理解', '数量关系', '常识判断', '政治理论', '科学推理', '综合分析'];
const answer = (text,q={}) => validResponse(q,text)?normalizeChoice(q,text):'';
export function splitQuestionText(text) {
  const clean = String(text || '').replace(/\r/g, '');
  const correctAnswer = answer(clean.match(/(?:正确答案|参考答案)\s*[：:]\s*([A-DＡ-Ｄ]{1,4}|正确|错误|√|×)/i)?.[1],{stem:clean});
  const myAnswer = answer(clean.match(/(?:你的答案|我的答案)\s*[：:]\s*([A-DＡ-Ｄ]{1,4}|正确|错误|√|×)/i)?.[1],{stem:clean});
  const timeMatch = clean.match(/(?:用时|耗时)\s*[：:]?\s*(\d+(?:\.\d+)?)\s*(分钟?|秒|s)?/i);
  let seconds = 0;
  if (timeMatch) {
    const timeValue = Number(timeMatch[1]);
    if (Number.isFinite(timeValue) && timeValue > 0) seconds = /^分/.test(timeMatch[2] || '') ? Math.round(timeValue * 60) : Math.round(timeValue);
    const followUp = clean.slice(timeMatch.index + timeMatch[0].length).match(/^\s*(\d+(?:\.\d+)?)\s*秒/);
    if (followUp) seconds += Math.round(Number(followUp[1]));
  }
  const boundary = clean.search(/(?:正确答案|参考答案|你的答案|我的答案|答案解析|【解析】)\s*[：:]?/);
  const body = boundary < 0 ? clean : clean.slice(0, boundary);
  const extracted = extractOptionsFromText(body);
  const options = 'ABCD'.split('').map(letter => {
    const option = (extracted.options || []).find(x => x.normalize('NFKC').startsWith(letter));
    return option ? option.replace(/^[A-DＡ-Ｄ]\s*[．.、：:]\s*/, '').trim() : '';
  });
  return { stem: extracted.stem.trim(), options, correctAnswer, myAnswer, seconds, sourceExplanation: boundary < 0 ? '' : clean.slice(boundary) };
}
export const REVIEW_SLOW_SECONDS = 90;
export function reviewFilterDecision(q) {
  const correct = responseMatches(q,q.myAnswer);
  if (!correct) return 'keep';
  return (Number(q.seconds) || 0) >= REVIEW_SLOW_SECONDS ? 'keep' : 'filter';
}
function canonical(q, paper = '', provided = false) {
  const split = splitQuestionText(q.stem || '');
  const options = ['', '', '', ''];
  (q.options || []).forEach((value, index) => {
    const match = String(value).normalize('NFKC').match(/^([A-D])\s*[.、：:]\s*/);
    const pos = match ? 'ABCD'.indexOf(match[1]) : index;
    if (pos < 4) options[pos] = match ? String(value).replace(/^[A-DＡ-Ｄ]\s*[．.、：:]\s*/, '') : String(value);
  });
  const classified = classifyQuestion({...q,stem:split.stem,paper:q.paper||paper,options:options.some(Boolean)?options:split.options},{provided});
  return { ...q, ...classified, stem: split.stem, paper: q.paper || paper, options: options.some(Boolean) ? options : split.options,
    responseType:responseType(q), correctAnswer: answer(q.correctAnswer || split.correctAnswer,q), myAnswer: answer(q.myAnswer || split.myAnswer,q), sourceExplanation: q.sourceExplanation || split.sourceExplanation,
    seconds: Number(q.seconds) || 0,
    material: q.material || '', qno: String(q.qno || ''), warnings: [...classified.warnings, ...classified.classification.evidence, '自动识别的模块、考点、题号与材料归属，请对照原题核对。', ...(q.optMissing ? [`文本层缺少选项 ${q.optMissing}，请核对原图。`] : [])] };
}
export const questionColumnFields = {originalModule:'原卷模块',responseType:'作答类型',examProfile:'考试档案',stem:'题干',material:'材料',optionA:'选项 A',optionB:'选项 B',optionC:'选项 C',optionD:'选项 D',correctAnswer:'正确答案',myAnswer:'原作答',module:'模块',point:'考点',paper:'来源／套卷',qno:'题号',cause:'错因',trap:'坑点',notes:'笔记',sourceUrl:'题源链接',seconds:'用时(秒)'};
const columnAliases = {原卷模块:'originalModule',作答类型:'responseType',题目类型:'responseType',考试档案:'examProfile',考试类型:'examProfile',题干:'stem',题目:'stem',题目内容:'stem',材料:'material',共享材料:'material',模块:'module',考点:'point',来源:'paper',套卷:'paper',试卷:'paper',题号:'qno',正确答案:'correctAnswer',参考答案:'correctAnswer',答案:'correctAnswer',我的答案:'myAnswer',你的答案:'myAnswer',原作答:'myAnswer',错因:'cause',坑点:'trap',笔记:'notes',备注:'notes',题源链接:'sourceUrl',用时:'seconds',耗时:'seconds',做题用时:'seconds','用时(秒)':'seconds','耗时(秒)':'seconds','用时（秒）':'seconds','耗时（秒）':'seconds'};
const columnField = header => columnAliases[header] || (/^(?:选项)?[ABCD]$/.test(header) ? `option${header.at(-1)}` : Object.hasOwn(questionColumnFields,header) ? header : '');
function delimitedRows(text) {
  const separator = text.includes('\t') ? '\t' : ',', rows = [], row = [];
  let cell = '', quoted = false;
  for (let i = 0; i <= text.length; i++) {
    const c = text[i];
    if (c === '"') { if (quoted && text[i + 1] === '"') { cell += '"'; i++; } else quoted = !quoted; }
    else if (!quoted && (c === separator || c === '\n' || c === undefined)) {
      row.push(cell.replace(/\r$/, '')); cell = '';
      if (c !== separator) { if (row.some(x => x.trim())) rows.push(row.splice(0)); else row.length = 0; }
    } else if (c !== undefined) cell += c;
  }
  return rows;
}
export function inspectQuestionTables(text, paper = '') {
  const tables=[];let table=null,source=paper;
  for(const cells of delimitedRows(text)) {
    if(cells.length===1&&/^【来源：/.test(cells[0])){source=cells[0].replace(/^【来源：|】$/g,'');table=null;continue;}
    if(!table){if(cells.length<2)continue;const headers=cells.map(c=>c.trim());table={source,headers,mapping:headers.map(columnField),rows:[]};tables.push(table);}
    else table.rows.push(cells);
  }
  return tables.filter(t=>t.rows.length);
}
export function mapQuestionTable(table, mapping, paper = '') {
  const fields=mapping.filter(Boolean);
  if(!fields.includes('stem'))throw Error('请把一列映射为题干，或取消勾选该工作表');
  if(new Set(fields).size!==fields.length)throw Error('同一目标字段只能对应一列，请核对列映射');
  if(fields.some(field=>!Object.hasOwn(questionColumnFields,field)))throw Error('未知的映射字段');
  const results=[];
  for(const cells of table.rows){const q={options:['','','','']};mapping.forEach((field,i)=>{const value=cells[i]||'';if(!field)return;if(/^option[A-D]$/.test(field))q.options['ABCD'.indexOf(field.at(-1))]=value;else q[field]=field==='notes'?[value]:value;});if(q.stem?.trim())results.push(canonical(q,paper||table.source,true));}
  return results;
}
export function parseQuestionTable(text, paper = '') {
  let headers = null; const results = [];
  for (const cells of delimitedRows(text)) {
    if (cells.length === 1 && cells[0].startsWith('【来源：')) continue;
    if (cells.some(c => ['题干', '题目', '题目内容'].includes(c.trim()))) { headers = cells.map(c => c.trim()); continue; }
    if (!headers) continue;
    const q = { options: ['', '', '', ''] };
    headers.forEach((header, i) => { const value = cells[i] || '',field=columnField(header); if(/^option[A-D]$/.test(field))q.options['ABCD'.indexOf(field.at(-1))]=value;else if(field)q[field]=field==='notes'?[value]:value; });
    if (q.stem?.trim()) results.push(canonical(q, paper, true));
  }
  return results;
}
export function parseQuestionSource(text, paper = '', options = {}) {
  const table = parseQuestionTable(text, paper); if (table.length) return table;
  const lines = String(text || '').replace(/^【来源：[^\n]*】\s*$/gm, '').split(/\r?\n/);
  const defaultModule = MODULES.find(x => paper.includes(x)) || '';
  const parsed = (detectFenbiFormat(lines)||lines.some(l=>/正确答案\s*[：:]/.test(l))&&lines.some(l=>/你的答案\s*[：:]/.test(l))) ? parseFenbiText(lines, { defaultModule, ...options }) : parseGenericStructured(lines, { defaultModule, ...options });
  const originalModules = new Map(); let chapter = defaultModule;
  for (const line of lines) {
    const heading = line.normalize('NFKC').trim().match(/^(?:第[一二三四五六七八九十\d]+部分|[一二三四五六七八九十]+[.、．])\s*(政治理论|常识判断|常识应用|言语理解与表达|言语理解|判断推理|资料分析|数量关系|数量分析|科学推理|综合分析)/);
    if (heading) chapter = heading[1];
    const number = line.normalize('NFKC').match(/^\s*(\d+)[.、．]/);
    if (number && chapter && !(chapter === '资料分析' && /^[1-9][.、．].*(?:四舍五入|分项合计|统计口径|数据来源)/.test(line.normalize('NFKC').trim()))) originalModules.set(number[1], chapter);
  }
  if (parsed?.length) return parsed.map(q => canonical({...q,originalModule:originalModules.get(String(q.qno))||q.originalModule||defaultModule}, paper));
  if (options.fromPdf) return [];
  const single = splitQuestionText(lines.join('\n'));
  if (!single.stem) return [];
  const module = defaultModule || detectModuleFromText(single.stem);
  return [canonical({ ...single, originalModule:defaultModule, module, point: detectPointFromText(single.stem, module) }, paper)];
}
export function questionFingerprint(q) {
  return JSON.stringify([q.paper || '', String(q.qno || ''), (q.stem || '').replace(/\s+/g, ''), q.options || [], (q.material || '').replace(/\s+/g, '')]);
}
export function sameImportedQuestion(left,right,leftImages={},rightImages={}) {
  if(questionFingerprint(left)!==questionFingerprint(right))return false;
  const parts=q=>questionAttachmentSlots(q).filter(s=>!['noteImageIds','sourcePageImageIds'].includes(s.field)).map(s=>({key:s.field?`${s.field}:${s.field==='optionImageIds'&&/^[0-3]$/.test(s.key)?'ABCD'[Number(s.key)]:s.key}`:s.key,id:s.id}));
  const a=parts(left),b=parts(right);if(a.length!==b.length)return false;
  return a.every(part=>{const other=b.find(p=>p.key===part.key);return other&&leftImages[part.id]&&leftImages[part.id]===rightImages[other.id];});
}
export function matchImageRepair(candidate, questions) {
  const normalize = value => String(value || '').replace(/\s+/g, '');
  const matches = questions.filter(q => q.paper === candidate.paper && String(q.qno || '') === String(candidate.qno || '') && normalize(q.stem) === normalize(candidate.stem));
  return matches.length === 1 ? matches[0].id : null;
}
export function questionAttachmentSlots(q) {
  const slots = [];
  for (const [key, label] of [['questionImageId','整题图'],['combinedImageId','合成题图'],['stemImageId','题干图'],['materialImageId','材料图']]) if (q[key]) slots.push({ id:q[key], label, key });
  for (const [field, label] of [['stemImageIds','附加题干图'],['materialImageIds','附加材料图'],['optionImageIds','选项图'],['noteImageIds','笔记图'],['sourcePageImageIds','原始页']])
    for (const [key,id] of Object.entries(q[field] || {})) if (id) slots.push({ id, label: `${label} ${field==='optionImageIds' ? /^[0-3]$/.test(key) ? 'ABCD'[Number(key)] : key : key}`, field, key });
  return slots;
}
export function repairedImageMap(raw, q, replacements) {
  const allowed = new Set([...questionAttachmentSlots(q).map(s => s.id), ...resolveQuestionContent(raw,q).material.imageIds]);
  for (const [id,data] of Object.entries(replacements)) {
    if (!allowed.has(id)) throw Error('补图编号不属于当前题目');
    if (raw._images?.[id]) throw Error('该图片已经存在，请重新打开题目核对后再补图');
    if (typeof data !== 'string' || !/^data:image\/(png|jpe?g|webp);base64,/i.test(data)) throw Error('补图必须是有效的原始图片');
  }
  return { ...replacements };
}
export function setOptionImageReference(existing, index, id) {
  const refs = Array.isArray(existing) ? [...existing] : { ...(existing || {}) }, letter = 'ABCD'[index];
  if (!letter) throw Error('选项编号无效');
  const keys = [String(index), letter].filter(key => Object.hasOwn(refs, key));
  for (const key of keys.length ? keys : [Array.isArray(refs) ? String(index) : letter]) refs[key] = id;
  return refs;
}
export function sharedMaterialCandidates(raw, current) {
  const normalize = x => String(x || '').replace(/\s+/g, '');
  const text = normalize(current.material), images = [current.materialImageId, ...Object.values(current.materialImageIds || {})].filter(Boolean);
  return (raw.wrongQuestions || []).filter(q => q.id !== current.id && q.paper && q.paper === current.paper && (
    current.materialRef && q.materialRef === current.materialRef ||
    current.materialGroupId && q.materialGroupId === current.materialGroupId ||
    text.length >= 40 && normalize(q.material) === text ||
    images.some(id => [q.materialImageId,...Object.values(q.materialImageIds || {})].includes(id))
  ));
}
export function applyMaterialEdit(raw, id, patch, relatedIds = []) {
  const original = raw.wrongQuestions.find(q => q.id === id);
  if (!original) throw Error('未找到原题');
  const allowed = new Set(sharedMaterialCandidates(raw, original).map(q => q.id));
  if (relatedIds.some(id => !allowed.has(id))) throw Error('关联材料范围已变化，请重新预览确认');
  const fields = ['material','materialImageId','materialImageIds','materialRequired','materialSuspect','materialMismatch'];
  // 共享字段取补丁应用后的值（与 editQuestion 的 Object.assign 语义一致）。
  const merged = { ...original, ...patch };
  const shared = Object.fromEntries(fields.filter(key => merged[key] !== undefined).map(key => [key, structuredClone(merged[key])]));
  // 原题与所有关联题一次写入：原来每题都 editQuestion（整档克隆），关联 20 题要克隆 21 次全部图片。
  const entries = [{ id, patch }, ...[...new Set(relatedIds)].map(otherId => ({ id: otherId, patch: { ...shared, contentConfirmed: false } }))];
  return editQuestions(raw, entries);
}
const readBlob = blob => new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = () => reject(Error('图片读取失败')); reader.readAsDataURL(blob); });
function check(signal) { if (signal?.aborted) throw new DOMException('已取消读取', 'AbortError'); }
export async function readQuestionOriginalPage(file, pageNo = 1, signal) {
  if (!file || file.size > 10 * 1024 * 1024) throw Error('请选择10MB以内的原PDF或原页截图');
  check(signal);
  if (/^image\/(png|jpeg|webp)$/.test(file.type)) return { dataUrl: await readBlob(file), label: file.name };
  if (file.type !== 'application/pdf' && !/\.pdf$/i.test(file.name)) throw Error('仅支持PDF、PNG、JPEG或WebP');
  let pdfjs;
  pdfjs = await loadPdfLibrary(signal);
  pdfjs.GlobalWorkerOptions.workerSrc = STUDY_FILE_DEPENDENCIES.pdfWorker;
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false });
  const abort = () => Promise.resolve(task.destroy()).catch(() => {});
  signal?.addEventListener('abort', abort, { once: true });
  let page, canvas;
  try {
    const pdf = await task.promise;
    if (!Number.isInteger(Number(pageNo)) || Number(pageNo) < 1 || Number(pageNo) > pdf.numPages) throw Error(`此PDF共${pdf.numPages}页，请填写1—${pdf.numPages}之间的页码`);
    check(signal); page = await pdf.getPage(Number(pageNo));
    const viewport = page.getViewport({ scale: 1.5 }); canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
    await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise; check(signal);
    return { dataUrl: canvas.toDataURL('image/jpeg', .9), label: `${file.name} · 第${pageNo}页`, pageNo:Number(pageNo), pages:pdf.numPages };
  } finally { if(canvas){canvas.width=1;canvas.height=1;}page?.cleanup();signal?.removeEventListener('abort',abort);await Promise.resolve(task.destroy()).catch(()=>{}); }
}
async function pdfImageRegions(page,pdfjs,viewport){
  const ops=await page.getOperatorList(), stack=[], boxes=[];let matrix=viewport.transform;
  for(let i=0;i<ops.fnArray.length;i++){const op=ops.fnArray[i],args=ops.argsArray[i];
    if(op===pdfjs.OPS.save)stack.push(matrix.slice());
    else if(op===pdfjs.OPS.restore)matrix=stack.pop()||viewport.transform;
    else if(op===pdfjs.OPS.transform)matrix=pdfjs.Util.transform(matrix,args);
    else if(op===pdfjs.OPS.paintImageXObject||op===pdfjs.OPS.paintInlineImageXObject){const pts=[[0,0],[1,0],[0,1],[1,1]].map(p=>pdfjs.Util.applyTransform(p,matrix));const xs=pts.map(p=>p[0]),ys=pts.map(p=>p[1]);boxes.push({x0:Math.min(...xs),y0:Math.min(...ys),x1:Math.max(...xs),y1:Math.max(...ys)});}
  }return boxes;
}
async function readQuestionPdf(file, progress, signal) {
  let pdfjs;
  pdfjs = await loadPdfLibrary(signal);
  pdfjs.GlobalWorkerOptions.workerSrc = STUDY_FILE_DEPENDENCIES.pdfWorker;
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false, cMapUrl: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/cmaps/', cMapPacked: true, standardFontDataUrl: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/standard_fonts/' });
  const abort = () => Promise.resolve(task.destroy()).catch(() => {}); signal?.addEventListener('abort', abort, { once: true });
  try {
    const pdf = await task.promise;
    if (pdf.numPages > 50) throw Error('每批最多50页，请拆分PDF后导入');
    const allLines = [], allSegments = [], pageItems = [], heights = [], widths = [], graphics = [], scannedImages = {}, scanWarnings = [];
    const renderPage = async(page,scale=1.5)=>{const v=page.getViewport({scale}),canvas=document.createElement('canvas');canvas.width=Math.ceil(v.width);canvas.height=Math.ceil(v.height);await page.render({canvasContext:canvas.getContext('2d'),viewport:v}).promise;const data=canvas.toDataURL('image/jpeg',.9);canvas.width=canvas.height=1;return data;};
    for (let pageNo = 1; pageNo <= pdf.numPages; pageNo++) {
      check(signal); progress({ phase: `解析PDF第 ${pageNo}/${pdf.numPages} 页`, progress: pageNo / pdf.numPages });
      const page = await pdf.getPage(pageNo), viewport = page.getViewport({ scale: 1 }), content = await page.getTextContent();
      let items = content.items.filter(x => typeof x.str === 'string').map(item => {
        const transform = pdfjs.Util.transform(viewport.transform, item.transform);
        return { str: item.str, x: transform[4], y: -transform[5], cy: transform[5], w: item.width || 0, h: Math.abs(transform[3]) || 12 };
      });
      if(items.map(i=>i.str).join('').trim().length<15){
        progress({phase:`扫描页 ${pageNo}/${pdf.numPages}：识别文字与位置`,progress:0});
        const data=await renderPage(page);scannedImages[pageNo-1]=data;
        try{const blob=await (await fetch(data)).blob(),result=await recognizeScreenshots([new File([blob],`扫描第${pageNo}页.jpg`,{type:'image/jpeg'})],progress,signal);
          const boxes=ocrLayoutItems(result[0]?.blocks);items=boxes.map(b=>({str:b.text,x:b.x0/1.5,y:-b.y1/1.5,cy:b.y1/1.5,w:(b.x1-b.x0)/1.5,h:(b.y1-b.y0)/1.5}));
          if(!items.length)scanWarnings.push(`第${pageNo}页未取得可靠文字位置，已保留原页供框选。`);
        }catch(error){check(signal);scanWarnings.push(`第${pageNo}页识别未完成：${error.message}，原页已保留。`);}
      }
      const ordered = reorderPdfItemsDetailed(items), title=file.name.replace(/\.pdf$/i,'').replace(/\s+/g,'');
      const keep=ordered.lines.map((line,i)=>({line,seg:ordered.segs[i]})).filter(x=>x.line.replace(/\s+/g,'')!==title);
      allLines.push(...keep.map(x=>x.line), ''); allSegments.push(...keep.map(x=>x.seg), null);
      graphics.push(await pdfImageRegions(page,pdfjs,viewport)); pageItems.push(items); heights.push(viewport.height); widths.push(viewport.width);
    }
    const source = allLines.join('\n'), candidates = parseQuestionSource(source, file.name.replace(/\.pdf$/i, ''), { fromPdf: true, segs: allSegments });
    if (!candidates.length) scanWarnings.push('未定位到可靠题号，按原页保留待框选，未虚构题目。');
    const images = {}, renderedSources = {};
    progress({ phase: '正在截取题图与跨页合成，请稍候', progress: 0 });
    let captureWarning = '';
    try { await capturePdfCompositeImages(pdf, candidates, {}, pageItems, heights, `pdf-${crypto.randomUUID()}-`, widths, async (id, blob) => { check(signal); images[id] = await readBlob(blob); }, {onPageRendered:(pageNo,canvas)=>{
      // 裁题已经渲染过的页直接缩放留原页，避免再执行一次PDF绘制；不保留额外大画布。
      if(scannedImages[pageNo]||renderedSources[pageNo])return;
      const source=document.createElement('canvas');source.width=Math.ceil(widths[pageNo]*1.5);source.height=Math.ceil(heights[pageNo]*1.5);
      source.getContext('2d').drawImage(canvas,0,0,source.width,source.height);renderedSources[pageNo]=source.toDataURL('image/jpeg',.9);source.width=source.height=1;
    }}); }
    catch (error) { if (signal?.aborted || error.name === 'AbortError') throw error; captureWarning = `部分题图截取未完成：${error.message}。文字题保留预览，缺图题请补图后再重做。`; }
    const sourcePages = Array.from({length:pdf.numPages},(_,i)=>i), pageIds = {};
    for (const pageNo of sourcePages) {
      check(signal); progress({ phase: `保留第 ${pageNo+1} 页供手动修边`, progress:0 });
      let page,canvas;
      try {
        page=await pdf.getPage(pageNo+1);const id=`source-page-${crypto.randomUUID()}`;images[id]=scannedImages[pageNo]||renderedSources[pageNo]||await renderPage(page);pageIds[pageNo]=id;
      } catch(error) {if(signal?.aborted||error.name==='AbortError')throw error;captureWarning+=` 第${pageNo+1}页原图保存失败，请用截图补充。`;}
      finally {if(canvas){canvas.width=1;canvas.height=1;}page?.cleanup();}
    }
    if(!candidates.length)for(const pageNo of sourcePages)candidates.push(canonical({stem:'',qno:'',sourcePageNumbers:[pageNo],questionImageId:pageIds[pageNo],captureMode:'original',contentConfirmed:false,sourcePageImageIds:[pageIds[pageNo]]},file.name.replace(/\.pdf$/i,'')));
    for(const pageNo of Object.keys(scannedImages).map(Number))if(!pageItems[pageNo].length&&!candidates.some(q=>q.sourcePageNumbers?.includes(pageNo)))candidates.push(canonical({stem:'',options:['','','',''],questionImageId:pageIds[pageNo],captureMode:'original',sourcePageNumbers:[pageNo]},file.name.replace(/\.pdf$/i,'')));
    candidates.forEach(q => {q.sourcePageImageIds=(q.sourcePageNumbers || []).map(n=>pageIds[n]).filter(Boolean);});
    candidates.forEach(q => { if (q.questionImageId) { q.imageAnswerSafe = false; q.contentConfirmed = false; q.warnings.push(q.captureMode==='original'?'原页待框选：请裁出题面并核对内容。':'已合成整题图：核对材料、四个选项及裁剪边界，确认不含答案后启用。'); } });
    const layoutPages=pageItems.map((items,i)=>({id:pageIds[i],width:widths[i],height:heights[i],graphics:graphics[i],items:items.map(t=>({text:t.str,x0:t.x,y0:t.cy-t.h,x1:t.x+t.w,y1:t.cy}))}));
    if(candidates.some(q=>q.stem))try{await cropQuestionRegions(layoutPages,candidates,images,signal);}catch(error){check(signal);scanWarnings.push(`分区截取未完成：${error.message}，请使用保留的原页修边。`);}
    return { candidates, images, source, warnings: ['PDF文字识别和题图裁剪均需预览确认，未确认的题不会保存。', ...scanWarnings, ...(captureWarning ? [captureWarning] : [])] };
  } finally { signal?.removeEventListener('abort', abort); await Promise.resolve(task.destroy()).catch(() => {}); }
}
export async function readQuestionFiles(files, progress = () => {}, signal) {
  // N-3 截图侧：把每页 OCR 行坐标回传给上层，供 question-capture.mjs 复用纯函数做整页多题切题。
  const result = { candidates: [], tables: [], images: {}, source: '', warnings: [], ocrPages: [] };
  for (const file of Array.from(files || [])) {
    check(signal);
    try {
      if (file.size > 10 * 1024 * 1024) throw Error(`${file.name} 超过10MB，请拆分后导入`);
      if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') {
        const parsed = await readQuestionPdf(file, progress, signal); result.candidates.push(...parsed.candidates); Object.assign(result.images, parsed.images); result.source += `\n【${file.name}】\n${parsed.source}`; result.warnings.push(...parsed.warnings);
      } else {
        const parsed = await readStudyFiles([file], progress, signal), paper = file.name.replace(/\.[^.]+$/, '');
        if (/\.(xlsx|xls|csv|tsv)$/i.test(file.name)) {
          const tables=inspectQuestionTables(parsed.text,paper);result.tables.push(...tables);result.source+=`\n${parsed.text}`;result.warnings.push(...parsed.warnings);
          if(!tables.length)result.warnings.push(`${file.name} 未找到含表头与数据行的表格，请核对首行字段。`);
          continue;
        }
        const questions = parsed.text.trim() ? parseQuestionSource(parsed.text, paper) : [];
        if (parsed.images.length) {
          const sourceIds = parsed.images.map(image => { const id = `capture-${crypto.randomUUID()}`; result.images[id] = image.dataUrl; return id; });
          if (!questions.length) questions.push(canonical({ stem: '', options: ['', '', '', ''] }, paper));
          questions.forEach(q => { q.questionImageId = sourceIds[0]; q.sourcePageImageIds = sourceIds; q.imageAnswerSafe = false; q.contentConfirmed = false; q.captureMode = 'original'; q.warnings.push('原始截图已保留；核对图形、数字与材料归属，裁切建议可逐项修正。'); });
          const pages=[];for(let index=0;index<parsed.images.length;index++){const image=new Image();image.src=parsed.images[index].dataUrl;await image.decode();const items=ocrLayoutItems(parsed.images[index].blocks);pages.push({id:sourceIds[index],width:image.naturalWidth,height:image.naturalHeight,items});result.ocrPages.push({id:sourceIds[index],width:image.naturalWidth,height:image.naturalHeight,rows:layoutRows(items)});}
          try{await cropQuestionRegions(pages,questions,result.images,signal);}catch(error){check(signal);result.warnings.push(`分区截取未完成：${error.message}，原图及已识别文字保留。`);}
        }
        result.candidates.push(...questions); result.source += `\n${parsed.text}`; result.warnings.push(...parsed.warnings);
      }
    } catch (error) { if (signal?.aborted || error.name === 'AbortError') throw error; result.warnings.push(`${file.name}：${error.message}`); }
  }
  return result;
}
