import { recognizeScreenshots } from './ocr.mjs';

// Pinned upstream distributions; files are parsed on this device.
export const STUDY_FILE_DEPENDENCIES = {
  pdf: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs',
  pdfWorker: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs',
  xlsx: 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js'
};
const MAX_BYTES = 10 * 1024 * 1024;
const libraries = new Map();
let pdfLibrary;

function cancelled() {
  const error = Error('已取消读取');
  error.name = 'AbortError';
  return error;
}
function checkSignal(signal) { if (signal?.aborted) throw cancelled(); }
function abortable(promise, signal) {
  checkSignal(signal);
  if (!signal) return promise;
  return new Promise((resolve, reject) => {
    const abort = () => reject(cancelled());
    signal.addEventListener('abort', abort, { once: true });
    Promise.resolve(promise).then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}
function loadLibrary(key, url, signal) {
  if (globalThis[key]) return Promise.resolve(globalThis[key]);
  if (!libraries.has(key)) {
    const pending = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      const fail = () => { clearTimeout(timeout); script.remove(); reject(Error('读取组件下载失败，请重试或粘贴报告文字')); };
      const timeout = setTimeout(fail, 30000);
      script.src = url;
      script.onload = () => {
        clearTimeout(timeout);
        if (globalThis[key]) resolve(globalThis[key]); else fail();
      };
      script.onerror = fail;
      document.head.append(script);
    });
    libraries.set(key, pending);
    pending.catch(() => libraries.delete(key));
  }
  return abortable(libraries.get(key), signal);
}
function sourceText(name, text) { return `【来源：${name}】\n${text.trim()}`; }

/**
 * P3-4：导入失败信息的唯一格式，保证「字段 / 行号 / 原因」三要素覆盖率 100%。
 * 文件级错误的“行号”取文件在批次中的序号，页面级错误取页码。
 */
export function formatImportError({ field = '文件', line = 1, reason = '' } = {}) {
  return `行号 ${Number.isInteger(line) && line > 0 ? line : 1} · 字段「${String(field)}」 · 原因：${String(reason)}`;
}
export function loadPdfLibrary(signal) {
  if (globalThis.pdfjsLib) return Promise.resolve(globalThis.pdfjsLib);
  if (!pdfLibrary) {
    if (globalThis.navigator?.onLine === false) return Promise.reject(Error('当前离线，PDF组件尚未加载。请保留原文件，联网后读取待导入副本重试，或粘贴文字补题'));
    let timer;
    pdfLibrary = Promise.race([import(STUDY_FILE_DEPENDENCIES.pdf), new Promise((_, reject) => { timer = setTimeout(() => reject(Error('timeout')), 30000); })]).catch(() => {
      pdfLibrary = null;
      throw Error('PDF组件下载失败或超时。请保留原文件，联网后重新生成清单，或粘贴文字补题');
    }).finally(() => clearTimeout(timer));
  }
  return abortable(pdfLibrary, signal);
}
function pageText(items) {
  const lines = [];
  let line = [], lastY;
  for (const item of items) {
    if (typeof item.str !== 'string') continue;
    const y = item.transform?.[5];
    if (line.length && y != null && lastY != null && Math.abs(y - lastY) > 3) {
      lines.push(line.join(' ')); line = [];
    }
    line.push(item.str);
    lastY = y;
    if (item.hasEOL) { lines.push(line.join(' ')); line = []; lastY = undefined; }
  }
  if (line.length) lines.push(line.join(' '));
  return lines.join('\n').trim();
}
async function readPdf(file, onProgress, signal, warnings) {
  const pdfjs = await loadPdfLibrary(signal);
  pdfjs.GlobalWorkerOptions.workerSrc = STUDY_FILE_DEPENDENCIES.pdfWorker;
  const data = await abortable(file.arrayBuffer(), signal);
  const loading = pdfjs.getDocument({
    data: new Uint8Array(data), isEvalSupported: false,
    cMapUrl: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/cmaps/', cMapPacked: true,
    standardFontDataUrl: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/standard_fonts/'
  });
  const abort = () => { Promise.resolve(loading.destroy()).catch(() => {}); };
  signal?.addEventListener('abort', abort, { once: true });
  try {
    const pdf = await abortable(loading.promise, signal);
    if (pdf.numPages > 50) throw Error(`共${pdf.numPages}页，超过每份50页上限；请拆分后导入`);
    const chunks = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      checkSignal(signal);
      onProgress({ phase: `正在读取PDF第${n}/${pdf.numPages}页`, page: n, pages: pdf.numPages, progress: (n - 1) / pdf.numPages });
      let page;
      try {
        page = await abortable(pdf.getPage(n), signal);
        const content = await abortable(page.getTextContent(), signal);
        const text = pageText(content.items);
        if (text) chunks.push(sourceText(`${file.name} · 第${n}页`, text));
        else warnings.push(formatImportError({ field: '页面文字', line: n, reason: `${file.name} 第${n}页没有可提取文字，请将该页截图后识别；本页未生成题目或成绩` }));
      } catch (error) {
        if (signal?.aborted || error.name === 'AbortError') throw cancelled();
        warnings.push(formatImportError({ field: 'PDF页', line: n, reason: `${file.name} 第${n}页读取失败：${error.message}` }));
      } finally { page?.cleanup(); }
    }
    return chunks.join('\n\n');
  } finally {
    signal?.removeEventListener('abort', abort);
    await Promise.resolve(loading.destroy()).catch(() => {});
  }
}
async function readWorkbook(file, signal) {
  const xlsx = await loadLibrary('XLSX', STUDY_FILE_DEPENDENCIES.xlsx, signal);
  const data = await abortable(file.arrayBuffer(), signal);
  const book = xlsx.read(data, { type: 'array' });
  const chunks = [];
  for (const name of book.SheetNames) {
    checkSignal(signal);
    const text = xlsx.utils.sheet_to_csv(book.Sheets[name], { FS: '\t', blankrows: false });
    if (text.trim()) chunks.push(sourceText(`${file.name} · 工作表「${name}」`, text));
  }
  if (!chunks.length) throw Error('工作簿没有可读取的非空工作表');
  return chunks.join('\n\n');
}
function imageDataUrl(file, signal) {
  return new Promise((resolve, reject) => {
    checkSignal(signal);
    const reader = new FileReader();
    const abort = () => reader.abort();
    signal?.addEventListener('abort', abort, { once: true });
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(Error('无法读取截图'));
    reader.onabort = () => reject(cancelled());
    reader.onloadend = () => signal?.removeEventListener('abort', abort);
    reader.readAsDataURL(file);
  });
}

// Returns reviewable source text and attachments; it never changes app state.
export async function readStudyFiles(files, onProgress = () => {}, signal) {
  const input = Array.from(files || []), chunks = [], images = [], warnings = [];
  let imageCount = 0;
  checkSignal(signal);
  for (let i = 0; i < input.length; i++) {
    const file = input[i], name = file.name || `文件${i + 1}`;
    const progress = detail => onProgress({ ...detail, name, index: i + 1, total: input.length });
    checkSignal(signal);
    progress({ phase: '正在读取文件', progress: 0 });
    try {
      if (file.size > MAX_BYTES) throw Error('超过10MB上限，请拆分或压缩后重试');
      let text = '';
      if (/^image\//.test(file.type) || /\.(png|jpe?g|webp)$/i.test(name)) {
        if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw Error('截图仅支持PNG、JPEG或WebP，请转换格式后重试');
        if (++imageCount > 6) throw Error('每批最多识别6张截图，请分批导入');
        images.push({ name, dataUrl: await imageDataUrl(file, signal) });
        const result = await recognizeScreenshots([file], progress, signal);
        images[images.length-1].blocks=result[0]?.blocks||[];images[images.length-1].confidence=result[0]?.confidence;
        text = result[0]?.text?.trim() || '';
        if (!text) warnings.push(formatImportError({ field: '截图文字', line: i + 1, reason: `${name} 未识别出文字，请重新截取清晰图片或粘贴文字` }));
        else {
          text = sourceText(name, text);
          warnings.push(formatImportError({ field: '截图文字', line: i + 1, reason: `${name} 的识别文字需核对题号、数字、单位与答案后使用` }));
        }
      } else if (/\.pdf$/i.test(name) || file.type === 'application/pdf') {
        text = await readPdf(file, progress, signal, warnings);
      } else if (/\.(xlsx|xls)$/i.test(name)) {
        text = await readWorkbook(file, signal);
      } else if (/\.(csv|tsv|txt|md)$/i.test(name) || /^text\//.test(file.type)) {
        text = (await abortable(file.text(), signal)).replace(/^\uFEFF/, '').trim();
        if (text.includes('\uFFFD')) warnings.push(formatImportError({ field: '文件编码', line: i + 1, reason: `${name} 有无法识别的字符，请核对编码，必要时另存为UTF-8再导入` }));
        if (text) text = sourceText(name, text); else warnings.push(formatImportError({ field: '文件内容', line: i + 1, reason: `${name} 没有可读取的文字` }));
      } else throw Error('不支持该格式，请使用PDF、Excel、CSV、TSV、文本或截图');
      if (text) chunks.push(text);
      progress({ phase: '读取完成，等待核对', progress: 1 });
    } catch (error) {
      if (signal?.aborted || error.name === 'AbortError') throw cancelled();
      warnings.push(formatImportError({ field: '文件', line: i + 1, reason: `${name}：${error.message}` }));
    }
  }
  return { text: chunks.join('\n\n'), images, warnings };
}
