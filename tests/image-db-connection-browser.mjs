// 浏览器实测：图片外置的 IndexedDB 连接必须常驻复用。
// 回归背景：旧实现在每次事务后 close 连接，但连接被 imageDbPromise 缓存复用，
// 第二次事务抛 "Failed to execute 'transaction' on 'IDBDatabase': The database connection is closing"，
// 导致核对候选题弹窗保存失败。本测试走真实导入→看图→再导入序列验证修复。
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { chromium, browserExecutable } from './browser-runtime.mjs';
import { createServer } from '../server.mjs';
import { LocalStore } from '../backend/local-store.mjs';

const pixelA = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2ioAAAAASUVORK5CYII=';
const pixelB = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const buildArchive = (suffix, imageData) => ({
  version: '3.9.0',
  wrongQuestions: [{
    id: `image-db-${suffix}`, module: '资料分析', point: '基期量', paper: '图片外置回归测试', qno: 1,
    stem: '现期120，同比增长20%，基期是多少？', material: '用于验证图片外置连接复用。',
    options: ['100', '110', '120', '144'], correctAnswer: 'A', myAnswer: 'B',
    notes: [], steps: { time: '现期', subject: '总量', qtype: '基期量' },
    materialImageId: `src-${suffix}`, status: '待复盘', stage: 0,
    nextReview: null, createdAt: '2026-09-01',
  }],
  reviewRecords: [], findRecords: [], trainRecords: [], _images: { [`src-${suffix}`]: imageData },
});

const dataDirectory = await mkdtemp('/tmp/zhijin-image-db-data-');
const store = new LocalStore(dataDirectory);
const server = createServer({ dataDirectory });
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const baseURL = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true, executablePath: browserExecutable() });
try {
  const context = await browser.newContext({ viewport: { width: 1194, height: 834 }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  await page.clock.setFixedTime(new Date('2026-11-28T04:00:00Z'));
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const archive = async () => (await store.get('local-user', 'legacy'))?.archive ?? null;
  const externalized = archiveData => Object.values(archiveData._images || {}).every(value => /^img-/.test(value));
  async function until(check, message) {
    const end = Date.now() + 15000;
    while (Date.now() < end) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 100)); }
    throw Error(message);
  }
  async function importArchive(archiveData, questionCount) {
    await page.locator('#legacy-input').setInputFiles({ name: 'image-db-regression.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(archiveData)) });
    await page.locator('[data-action="confirm-legacy"]').click();
    await until(async () => (await archive())?.wrongQuestions?.length === questionCount, `导入后归档应有 ${questionCount} 道题`);
    return archive();
  }

  await page.goto(baseURL, { waitUntil: 'networkidle' });
  await page.locator('#sync-indicator').waitFor();

  // 第 1 步：导入带图题库（写事务 #1 + 立即读事务 #1，同一连接）。
  const savedFirst = await importArchive(buildArchive('first', pixelA), 1);
  assert.equal(externalized(savedFirst), true, '第一次导入后图片应外置为内容哈希引用，而不是留在 base64');
  console.log(`PASS 第一次导入：图片外置成功（写+读同连接连续事务）`);

  // 第 2 步：打开原题弹窗看图（读事务 #2）。
  await page.locator('[data-action="study:original"]').first().click();
  await page.locator('#modal .question-image').first().waitFor();
  await page.waitForFunction(() => [...document.querySelectorAll('#modal img.question-image')].every(el => el.complete && el.naturalWidth > 0));
  console.log('PASS 弹窗看图：第三次事务仍成功，图片正常加载');

  // 第 3 步：再导入一批带新图的题库（写事务 #4）——旧 bug 在这里必现 "connection is closing"。
  const savedSecond = await importArchive(buildArchive('second', pixelB), 2);
  assert.equal(externalized(savedSecond), true, '第二次导入后图片应外置成功；若失败说明连接复用被破坏');
  console.log('PASS 第二次导入：连接复用仍然可用，合并后 2 道题、图片全部外置');

  const closing = errors.filter(error => /connection is closing|IDBDatabase/i.test(error));
  assert.deepEqual(closing, [], `不应出现 IndexedDB 连接关闭错误：${closing.join('; ')}`);
  assert.deepEqual(errors, [], `不应有任何页面错误：${errors.join('; ')}`);
  console.log('PASS 图片外置 IndexedDB 连接常驻复用回归测试全部通过');
} finally {
  await browser.close();
  server.close();
  await rm(dataDirectory, { recursive: true, force: true });
}
