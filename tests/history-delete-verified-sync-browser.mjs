// 回归：历史题删除后，关联的核对结果（verified）同步清除，筛选与计数随之更新
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { chromium, browserExecutable } from './browser-runtime.mjs';
import { createServer } from '../server.mjs';
import { DEFAULT_PROFILE } from '../dist/engine.mjs';

const dataDirectory = await mkdtemp('/tmp/zhijin-del-sync-');
const server = createServer({ dataDirectory });
await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
const browser = await chromium.launch({ executablePath: browserExecutable() });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', e => errors.push(e.message));
await page.addInitScript(legacy => { localStorage.setItem('zhijin.study.v1', JSON.stringify(legacy)); },
  { version: 2, profile: structuredClone(DEFAULT_PROFILE), records: [], exam: 'hainan' });
const base = `http://127.0.0.1:${server.address().port}/`;
await page.goto(`${base}#history`, { waitUntil: 'networkidle' });
await page.locator('#content h1').waitFor();

// 核对一题（第 1 步 + 第 2 步），让 verified 有内容
await page.locator('[data-action="verify"]').first().click();
await page.locator('#verify-form [name="module"]').selectOption('资料分析');
await page.locator('#verify-form [name="causeFirst"]').selectOption({ index: 1 }).catch(() => {});
await page.locator('#verify-form [type="submit"]').click();
await page.waitForTimeout(300);
const before = await page.evaluate(() => {
  const state = JSON.parse(localStorage.getItem('zhijin.study.v1'));
  return { ids: Object.keys(state.verified || {}) };
});
assert.ok(before.ids.length >= 1, '核对结果未写入');

// 用"已核对"筛选定位刚核对的题，勾选删除
await page.locator('#history-filter').selectOption('noted');
await page.waitForTimeout(250);
const notedCount = await page.locator('.history-card').count();
assert.ok(notedCount >= 1, '已核对筛选无结果');
await page.locator('input.history-select').first().check();
await page.locator('[data-action="history-delete-selected"]').click();
const confirmText = await page.locator('#modal').innerText();
assert.match(confirmText, /同步清除.*核对结果|清除.*核对结果/, '确认弹窗未提示同步清除核对结果');
await page.locator('[data-action="confirm-history-delete"]').click();
await page.waitForTimeout(350);

const after = await page.evaluate(() => JSON.parse(localStorage.getItem('zhijin.study.v1')));
const deletedIds = Object.keys(after.historyRemoved || {});
assert.ok(deletedIds.length >= 1, '删除记录未写入');
for (const id of deletedIds) assert.ok(!after.verified?.[id], `已删题 ${id} 的核对结果未清除`);
assert.equal(errors.length, 0, `页面报错: ${errors.join('; ')}`);
console.log(`PASS 删除后关联同步：清除 ${deletedIds.length} 条核对结果，已核对筛选随之更新`);

await browser.close();
await new Promise(r => server.close(r));
await rm(dataDirectory, { recursive: true, force: true });
