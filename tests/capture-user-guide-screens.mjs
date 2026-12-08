// 生成用户使用文档所需的真实页面截图（本地服务 + 真实浏览器渲染）
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium, browserExecutable } from './browser-runtime.mjs';
import { createServer } from '../server.mjs';

const out = new URL('../docs/screenshots/', import.meta.url);
await mkdir(out, { recursive: true });
const dataDirectory = new URL('../.tmp-guide-data/', import.meta.url).pathname;
const server = createServer({ dataDirectory });
await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ executablePath: browserExecutable() });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
page.setDefaultTimeout(20000);

async function shot(name, hash, action) {
  await page.goto(`${origin}/${hash ? '#' + hash : ''}`, { waitUntil: 'networkidle' });
  await page.evaluate(() => { const d = document.querySelector('#modal'); if (d?.open) d.close(); });
  await page.locator('#content h1').first().waitFor().catch(() => {});
  await page.waitForTimeout(500);
  if (action) try { await action(); } catch (e) { console.log(`WARN ${name}: ${e.message.split('\n')[0]}`); }
  // 等弹窗打开动画（透明度过渡）播完再截图，避免拍到半透明中间态造成透底重影。
  await page.waitForFunction(() => {
    const modal = document.querySelector('#modal');
    if (!modal || !modal.open) return true;
    const card = modal.querySelector('.modal-card') || modal;
    const opacity = Number(getComputedStyle(card).opacity);
    return opacity >= 1;
  }).catch(() => {});
  await page.waitForTimeout(400);
  await page.screenshot({ path: new URL(`${name}.png`, out).pathname, fullPage: false });
  console.log(`SHOT ${name}`);
}

await shot('01-home', 'today');
await shot('02-practice', 'practice');
await shot('03-history', 'history');
await shot('04-causes', 'causes');
await shot('05-records', 'records');
await shot('06-review', 'review');
await shot('07-verify-modal', 'history', async () => {
  const btn = page.locator('[data-action="verify"]').first();
  if (await btn.count()) { await btn.click(); await page.locator('#verify-form').waitFor(); }
});
await shot('08-add-question', 'practice', async () => {
  await page.locator('[data-action="study:add-question"]').first().click();
  await page.locator('#question-capture-form').waitFor();
});
await shot('09-causes-insights', 'causes', async () => {
  const btn = page.locator('[data-action="study:insights"]').first();
  if (await btn.count()) { await btn.click(); await page.waitForTimeout(600); }
});

await browser.close();
await new Promise(r => server.close(r));
// 截图重生成后同步内联到文档，保证单个 HTML 仍可独立打开（不依赖同级 screenshots 目录）。
await import(fileURLToPath(new URL('../scripts/inline-guide-screens.mjs', import.meta.url)));
console.log('DONE');
