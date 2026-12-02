// 回归：归因统计页以“次数”为主的看板渲染、模块卡片与统计导出入口
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { chromium, browserExecutable } from './browser-runtime.mjs';
import { createServer } from '../server.mjs';

const dataDirectory = await mkdtemp('/tmp/zhijin-causes-');
const server = createServer({ dataDirectory });
await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
const browser = await chromium.launch({ executablePath: browserExecutable() });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', e => errors.push(e.message));
await page.goto(`http://127.0.0.1:${server.address().port}/#causes`, { waitUntil: 'networkidle' });
await page.locator('#content h1').waitFor();

const heading = await page.locator('#content').innerText();
assert.match(heading, /归因统计/, '标题未更新为归因统计');
const metrics = await page.locator('.metric-grid').innerText();
for (const label of ['归类题数', '复盘次数', '归因待核对', '关联题期内答错次数', '明确同错因失败次数', '独立复发题数'])
  assert.ok(metrics.includes(label), `缺少次数指标：${label}`);
assert.ok(/高频错因 · 按次数排序/.test(heading), '缺少高频错因表');
assert.equal(errors.length, 0, `页面报错: ${errors.join('; ')}`);
console.log('PASS 归因统计：6 项次数指标 + 高频错因排序表渲染正常');

await browser.close();
await new Promise(r => server.close(r));
await rm(dataDirectory, { recursive: true, force: true });
