// 回归：Service Worker 不得吞掉跨源解析组件（PDF.js CDN），否则 PWA 端无法导入 PDF。
// 只使用生成的极简 PDF 夹具与隔离数据目录，不含任何私人资料。
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { chromium, browserExecutable } from './browser-runtime.mjs';
import { createServer } from '../server.mjs';

function minimalPdf() {
  const text = 'Report page 1: 17 of 20 correct';
  const stream = `BT /F1 12 Tf 50 750 Td (${text}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 6 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((object, i) => { offsets.push(Buffer.byteLength(pdf)); pdf += `${i + 1} 0 obj\n${object}\nendobj\n`; });
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  return pdf + `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
}

const directory = await mkdtemp('/tmp/zhijin-sw-pdf-');
const server = createServer({ dataDirectory: directory });
await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true, executablePath: browserExecutable() });
const page = await browser.newPage();
page.setDefaultTimeout(30000);
const failed = [];
page.on('requestfailed', request => failed.push({ url: request.url(), reason: request.failure()?.errorText }));
try {
  await page.goto(`${origin}/index.html`, { waitUntil: 'networkidle' });
  // 真实注册 Service Worker 并等待其接管页面，模拟用户开启提醒后的 PWA 形态。
  await page.evaluate(async () => {
    await navigator.serviceWorker.register('/notification-worker.js');
    await navigator.serviceWorker.ready;
  });
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), null, { timeout: 10000 });

  const result = await page.evaluate(async pdf => {
    const { readStudyFiles } = await import('/import-files.mjs');
    return readStudyFiles([new File([pdf], 'generated.pdf', { type: 'application/pdf' })]);
  }, minimalPdf());
  assert.match(result.text, /Report page 1/, 'Service Worker 接管后 PDF 文字仍应可读');
  assert.deepEqual(result.warnings, [], 'PDF 读取不应产生警告');
  assert.deepEqual(failed.filter(x => /cdn\.jsdelivr\.net/.test(x.url)), [], '跨源解析组件请求不应被拦截');

  // 同源静态资源仍由 Worker 缓存（回归保护：不能因为放行跨源而破坏应用壳缓存）。
  const cached = await page.evaluate(async () => {
    const keys = await caches.keys();
    return keys.some(key => key.startsWith('zhijin-shell-'));
  });
  assert.equal(cached, true, '应用壳缓存应仍存在');
  console.log('PASS PWA Service Worker 接管后跨源 PDF.js 正常加载，PDF 导入主流程可用，应用壳缓存未受影响');
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
  await rm(directory, { recursive: true, force: true });
}
