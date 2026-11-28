import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { chromium } from '/Users/jens/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs';
import { createServer } from '../server.mjs';
import { STUDY_FILE_DEPENDENCIES } from '../dist/import-files.mjs';

// Generated fixture only: no user question, screenshot, or private workbook.
function twoPagePdf() {
  const texts = ['Report page 1: 17 of 20 correct', 'Report page 2: 25 minutes'];
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>'];
  for (let i = 0; i < texts.length; i++) {
    const stream = `BT /F1 12 Tf 50 750 Td (${texts[i]}) Tj ET`;
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 7 0 R >> >> /Contents ${4 + i * 2} 0 R >>`);
    objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  }
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  let pdf = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((object, i) => { offsets.push(Buffer.byteLength(pdf));pdf += `${i + 1} 0 obj\n${object}\nendobj\n`; });
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  return pdf + `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
}

const directory = await mkdtemp('/tmp/zhijin-import-browser-');
const server = createServer({ dataDirectory: directory });
await new Promise((resolve, reject) => { server.once('error', reject);server.listen(0, '127.0.0.1', resolve); });
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true, executablePath: existsSync(chromium.executablePath()) ? chromium.executablePath() : '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
const page = await browser.newPage();
page.setDefaultTimeout(30000);
const failedRequests = [];
page.on('requestfailed', request => failedRequests.push({ url: request.url(), reason: request.failure()?.errorText }));
try {
  await page.goto(`${origin}/index.html`, { waitUntil: 'networkidle' });
  assert.equal(await page.evaluate(() => document.characterSet), 'UTF-8');
  await page.addScriptTag({ url: STUDY_FILE_DEPENDENCIES.xlsx });
  const documents = await page.evaluate(async pdf => {
    const { readStudyFiles } = await import('/import-files.mjs');
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([]), '空表');
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['题号', '模块', '答案'], [1, '资料分析', 'A']]), '资料');
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['题号', '模块', '答案'], [2, '言语理解', 'B']]), '言语');
    return readStudyFiles([
      new File([XLSX.write(book, { type: 'array', bookType: 'xlsx' })], 'generated.xlsx'),
      new File([pdf], 'generated.pdf', { type: 'application/pdf' }),
    ]);
  }, twoPagePdf());
  if (documents.warnings.some(text => /组件下载失败/.test(text))) throw Error(`NETWORK_BLOCKED: ${documents.warnings.join('；')}`);
  assert.match(documents.text, /工作表「资料」[\s\S]*1\t资料分析\tA/);
  assert.match(documents.text, /工作表「言语」[\s\S]*2\t言语理解\tB/);
  assert.doesNotMatch(documents.text, /工作表「空表」/);
  assert.match(documents.text, /第1页[\s\S]*Report page 1: 17 of 20 correct/);
  assert.match(documents.text, /第2页[\s\S]*Report page 2: 25 minutes/);
  assert.deepEqual(documents.warnings, []);
  console.log('PASS actual SheetJS multi-sheet Chinese workbook and PDF.js two-page document');

  const imagePage = await browser.newPage({ viewport: { width: 1000, height: 430 } });
  await imagePage.setContent('<meta charset="utf-8"><main style="padding:30px;font:40px Arial,sans-serif;line-height:1.5;color:#000;background:#fff">资料分析<br>题量 20<br>答对 17<br>用时 25 分钟</main>');
  const png = await imagePage.screenshot();await imagePage.close();
  await page.evaluate(() => { const input = document.createElement('input');input.type = 'file';input.id = 'import-fixture';document.body.append(input); });
  await page.locator('#import-fixture').setInputFiles({ name: 'generated-report.png', mimeType: 'image/png', buffer: png });
  const ocr = await page.evaluate(async () => {
    const { readStudyFiles } = await import('/import-files.mjs');
    const controller = new AbortController(), timeout = setTimeout(() => controller.abort(), 60000);
    try { return await readStudyFiles(document.querySelector('#import-fixture').files, () => {}, controller.signal); }
    finally { clearTimeout(timeout); }
  });
  if (!ocr.text && ocr.warnings.some(text => /下载|网络|未能/.test(text))) throw Error(`NETWORK_BLOCKED: ${ocr.warnings.join('；')}`);
  assert.match(ocr.text, /20/);assert.match(ocr.text, /17/);assert.match(ocr.text, /25/);
  assert.equal(ocr.images.length, 1);assert.ok(ocr.images[0].blocks?.length>0,'Actual OCR must return coordinate blocks');
  assert.match(ocr.warnings.join('；'), /核对/);
  console.log('PASS actual generated screenshot OCR; source image preserved and review warning returned');
} catch (error) {
  if (/NETWORK_BLOCKED/.test(error.message) || failedRequests.length) {
    console.error('BLOCKED external import component or OCR network:', error.message, JSON.stringify(failedRequests));
    process.exitCode = 2;
  } else throw error;
} finally {
  await browser.close();await new Promise(resolve => server.close(resolve));
  await rm(directory, { recursive: true, force: true });
}
