import { readStudyFiles, STUDY_FILE_DEPENDENCIES } from './import-files.mjs';
import { extractOptionsFromText, detectFenbiFormat, parseFenbiText, parseGenericStructured, reorderPdfItemsDetailed, detectModuleFromText, detectPointFromText } from './import-legacy/parsers.mjs';
import { capturePdfCompositeImages } from './import-legacy/pdf-images.mjs';

const MODULES = ['资料分析', '判断推理', '言语理解', '数量关系', '常识判断', '政治理论'];
const answer = text => /^[A-D]$/.test(String(text || '').normalize('NFKC').trim().toUpperCase()) ? String(text).normalize('NFKC').trim().toUpperCase() : '';
export function splitQuestionText(text) {
  const clean = String(text || '').replace(/\r/g, '');
  const correctAnswer = answer(clean.match(/(?:正确答案|参考答案)\s*[：:]\s*([A-DＡ-Ｄ])/i)?.[1]);
  const myAnswer = answer(clean.match(/(?:你的答案|我的答案)\s*[：:]\s*([A-DＡ-Ｄ])/i)?.[1]);
  const boundary = clean.search(/(?:正确答案|参考答案|你的答案|我的答案|答案解析|【解析】)\s*[：:]?/);
  const body = boundary < 0 ? clean : clean.slice(0, boundary);
  const extracted = extractOptionsFromText(body);
  const options = 'ABCD'.split('').map(letter => {
    const option = (extracted.options || []).find(x => x.normalize('NFKC').startsWith(letter));
    return option ? option.replace(/^[A-DＡ-Ｄ]\s*[．.、：:]\s*/, '').trim() : '';
  });
  return { stem: extracted.stem.trim(), options, correctAnswer, myAnswer, sourceExplanation: boundary < 0 ? '' : clean.slice(boundary) };
}
function canonical(q, paper = '') {
  const split = splitQuestionText(q.stem || '');
  const options = ['', '', '', ''];
  (q.options || []).forEach((value, index) => {
    const match = String(value).normalize('NFKC').match(/^([A-D])\s*[.、：:]\s*/);
    const pos = match ? 'ABCD'.indexOf(match[1]) : index;
    if (pos < 4) options[pos] = match ? String(value).replace(/^[A-DＡ-Ｄ]\s*[．.、：:]\s*/, '') : String(value);
  });
  return { ...q, stem: split.stem, paper: q.paper || paper, module: q.module || '', point: q.point || '', options: options.some(Boolean) ? options : split.options,
    correctAnswer: answer(q.correctAnswer || split.correctAnswer), myAnswer: answer(q.myAnswer || split.myAnswer), sourceExplanation: q.sourceExplanation || split.sourceExplanation,
    material: q.material || '', qno: String(q.qno || ''), warnings: ['自动识别的模块、考点、题号与材料归属，请对照原题核对。', ...(q.optMissing ? [`文本层缺少选项 ${q.optMissing}，请核对原图。`] : [])] };
}
export function parseQuestionTable(text, paper = '') {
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
  const aliases = { 题干: 'stem', 题目: 'stem', 题目内容: 'stem', 材料: 'material', 共享材料: 'material', 模块: 'module', 考点: 'point', 来源: 'paper', 套卷: 'paper', 试卷: 'paper', 题号: 'qno', 正确答案: 'correctAnswer', 参考答案: 'correctAnswer', 答案: 'correctAnswer', 我的答案: 'myAnswer', 你的答案: 'myAnswer', 错因: 'cause', 坑点: 'trap', 笔记: 'notes', 备注: 'notes', 题源链接: 'sourceUrl' };
  let headers = null; const results = [];
  for (const cells of rows) {
    if (cells.length === 1 && cells[0].startsWith('【来源：')) continue;
    if (cells.some(c => ['题干', '题目', '题目内容'].includes(c.trim()))) { headers = cells.map(c => c.trim()); continue; }
    if (!headers) continue;
    const q = { options: ['', '', '', ''] };
    headers.forEach((header, i) => { const value = cells[i] || ''; if (aliases[header]) q[aliases[header]] = header === '笔记' || header === '备注' ? [value] : value; else if (/^(?:选项)?[ABCD]$/.test(header)) q.options['ABCD'.indexOf(header.at(-1))] = value; });
    if (q.stem?.trim()) results.push(canonical(q, paper));
  }
  return results;
}
export function parseQuestionSource(text, paper = '', options = {}) {
  const table = parseQuestionTable(text, paper); if (table.length) return table;
  const lines = String(text || '').replace(/^【来源：[^\n]*】\s*$/gm, '').split(/\r?\n/);
  const defaultModule = MODULES.find(x => paper.includes(x)) || '';
  const parsed = detectFenbiFormat(lines) ? parseFenbiText(lines, { defaultModule, ...options }) : parseGenericStructured(lines, { defaultModule, ...options });
  if (parsed?.length) return parsed.map(q => canonical(q, paper));
  if (options.fromPdf) return [];
  const single = splitQuestionText(lines.join('\n'));
  if (!single.stem) return [];
  const module = defaultModule || detectModuleFromText(single.stem);
  return [canonical({ ...single, module, point: detectPointFromText(single.stem, module) }, paper)];
}
export function questionFingerprint(q) {
  return JSON.stringify([q.paper || '', String(q.qno || ''), (q.stem || '').replace(/\s+/g, ''), q.options || [], (q.material || '').replace(/\s+/g, '')]);
}
export function matchImageRepair(candidate, questions) {
  const normalize = value => String(value || '').replace(/\s+/g, '');
  const matches = questions.filter(q => q.paper === candidate.paper && String(q.qno || '') === String(candidate.qno || '') && normalize(q.stem) === normalize(candidate.stem));
  return matches.length === 1 ? matches[0].id : null;
}
const readBlob = blob => new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = () => reject(Error('图片读取失败')); reader.readAsDataURL(blob); });
function check(signal) { if (signal?.aborted) throw new DOMException('已取消读取', 'AbortError'); }
async function readQuestionPdf(file, progress, signal) {
  let pdfjs;
  try { pdfjs = globalThis.pdfjsLib || await import(STUDY_FILE_DEPENDENCIES.pdf); } catch { throw Error('PDF组件下载失败，请联网重试或改用截图'); }
  pdfjs.GlobalWorkerOptions.workerSrc = STUDY_FILE_DEPENDENCIES.pdfWorker;
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false, cMapUrl: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/cmaps/', cMapPacked: true, standardFontDataUrl: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/standard_fonts/' });
  const abort = () => Promise.resolve(task.destroy()).catch(() => {}); signal?.addEventListener('abort', abort, { once: true });
  try {
    const pdf = await task.promise;
    if (pdf.numPages > 50) throw Error('每批最多50页，请拆分PDF后导入');
    const allLines = [], allSegments = [], pageItems = [], heights = [], widths = [];
    for (let pageNo = 1; pageNo <= pdf.numPages; pageNo++) {
      check(signal); progress({ phase: `解析PDF第 ${pageNo}/${pdf.numPages} 页`, progress: pageNo / pdf.numPages });
      const page = await pdf.getPage(pageNo), viewport = page.getViewport({ scale: 1 }), content = await page.getTextContent();
      const items = content.items.filter(x => typeof x.str === 'string').map(item => {
        const transform = pdfjs.Util.transform(viewport.transform, item.transform);
        return { str: item.str, x: transform[4], y: -transform[5], cy: transform[5], w: item.width || 0, h: Math.abs(transform[3]) || 12 };
      });
      const ordered = reorderPdfItemsDetailed(items); allLines.push(...ordered.lines, ''); allSegments.push(...ordered.segs, null); pageItems.push(items); heights.push(viewport.height); widths.push(viewport.width);
    }
    if (allLines.join('').trim().length < 15) throw Error('此PDF没有可读取的文字层，请把题目截图后使用图片OCR；未生成虚构题目');
    const source = allLines.join('\n'), candidates = parseQuestionSource(source, file.name.replace(/\.pdf$/i, ''), { fromPdf: true, segs: allSegments });
    if (!candidates.length) throw Error('未定位到题目，请使用截图或粘贴单题；原卷未导入');
    const images = {};
    progress({ phase: '正在截取题图与跨页合成，请稍候', progress: 0 });
    let captureWarning = '';
    try { await capturePdfCompositeImages(pdf, candidates, {}, pageItems, heights, `pdf-${crypto.randomUUID()}-`, widths, async (id, blob) => { check(signal); images[id] = await readBlob(blob); }); }
    catch (error) { if (signal?.aborted || error.name === 'AbortError') throw error; captureWarning = `部分题图截取未完成：${error.message}。文字题保留预览，缺图题请补图后再重做。`; }
    candidates.forEach(q => { if (q.questionImageId) { q.imageAnswerSafe = false; q.warnings.push('已合成整题图：核对材料、四个选项及裁剪边界，确认不含答案后启用。'); } });
    return { candidates, images, source, warnings: ['PDF文字识别和题图裁剪均需预览确认，未确认的题不会保存。', ...(captureWarning ? [captureWarning] : [])] };
  } finally { signal?.removeEventListener('abort', abort); await Promise.resolve(task.destroy()).catch(() => {}); }
}
export async function readQuestionFiles(files, progress = () => {}, signal) {
  const result = { candidates: [], images: {}, source: '', warnings: [] };
  for (const file of Array.from(files || [])) {
    check(signal);
    try {
      if (file.size > 10 * 1024 * 1024) throw Error(`${file.name} 超过10MB，请拆分后导入`);
      if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') {
        const parsed = await readQuestionPdf(file, progress, signal); result.candidates.push(...parsed.candidates); Object.assign(result.images, parsed.images); result.source += `\n【${file.name}】\n${parsed.source}`; result.warnings.push(...parsed.warnings);
      } else {
        const parsed = await readStudyFiles([file], progress, signal), paper = file.name.replace(/\.[^.]+$/, '');
        const questions = parsed.text.trim() ? parseQuestionSource(parsed.text, paper) : [];
        if (parsed.images.length) {
          const sourceIds = parsed.images.map(image => { const id = `capture-${crypto.randomUUID()}`; result.images[id] = image.dataUrl; return id; });
          if (!questions.length) questions.push(canonical({ stem: '', options: ['', '', '', ''] }, paper));
          questions.forEach(q => { q.stemImageId = sourceIds[0]; q.stemImageIds = sourceIds.slice(1); q.imageAnswerSafe = false; q.captureMode = 'original'; q.warnings.push('保留原始截图；图形、数字和材料归属需核对。原图可能包含其他题，未自动伪造裁剪结果。'); });
        }
        result.candidates.push(...questions); result.source += `\n${parsed.text}`; result.warnings.push(...parsed.warnings);
      }
    } catch (error) { if (signal?.aborted || error.name === 'AbortError') throw error; result.warnings.push(`${file.name}：${error.message}`); }
  }
  return result;
}
