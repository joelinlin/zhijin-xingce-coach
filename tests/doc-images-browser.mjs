// 浏览器实测：把指导文档单独复制到没有 screenshots/ 目录的位置，验证图片仍能加载。
import assert from 'node:assert/strict';
import { mkdtemp, copyFile, rm } from 'node:fs/promises';
import { chromium, browserExecutable } from './browser-runtime.mjs';

const isolated = await mkdtemp('/tmp/zhijin-doc-isolated-');
const artifacts = await mkdtemp('/tmp/zhijin-doc-results-');
const docPath = `${isolated}/知进-全流程使用文档.html`;
await copyFile('/Users/admin/WorkBuddy/xingce-coach/docs/知进-全流程使用文档.html', docPath);

const browser = await chromium.launch({ headless: true, executablePath: browserExecutable() });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const failures = [];
  page.on('requestfailed', request => failures.push(`${request.url()} :: ${request.failure()?.errorText}`));
  await page.goto(`file://${docPath}`, { waitUntil: 'load' });
  await page.waitForTimeout(300);

  const images = await page.evaluate(() => Array.from(document.images).map(image => ({
    file: image.dataset.file,
    naturalWidth: image.naturalWidth,
    naturalHeight: image.naturalHeight,
    complete: image.complete,
    isDataUri: image.currentSrc.startsWith('data:image/'),
  })));
  assert.equal(images.length, 9, '文档应包含 9 张截图');
  assert.deepEqual(failures, [], `独立打开时不应有失败请求：${failures.join('; ')}`);
  for (const image of images) {
    assert.equal(image.isDataUri, true, `${image.file} 未内联为 data URI`);
    assert.ok(image.naturalWidth > 0 && image.naturalHeight > 0, `${image.file} 未加载（naturalWidth=${image.naturalWidth}）`);
    assert.equal(image.complete, true, `${image.file} 未完成加载`);
  }
  await page.screenshot({ path: `${artifacts}/guide-doc-self-contained.png`, fullPage: true });
  console.log(`PASS 指导文档脱离 screenshots 目录独立打开，9 张截图 naturalWidth>0；截图：${artifacts}/guide-doc-self-contained.png`);
} finally {
  await browser.close();
  await rm(isolated, { recursive: true, force: true });
}
