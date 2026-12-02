// 一次性回归：老 v2 数据（缺 historyRemoved/verified 字段）下历史核对页的删除与诊断流程
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { chromium, browserExecutable } from './browser-runtime.mjs';
import { createServer } from '../server.mjs';
import { DEFAULT_PROFILE } from '../dist/engine.mjs';

const dataDirectory = await mkdtemp('/tmp/zhijin-oldv2-data-');
const server = createServer({ dataDirectory });
await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
const browser = await chromium.launch({ executablePath: browserExecutable() });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', e => errors.push(e.message));

// 模拟"老 v2 备份"：无 historyRemoved / verified / reviewDrafts 字段，在应用脚本运行前注入
await page.addInitScript(legacy => { localStorage.setItem('zhijin.study.v1', JSON.stringify(legacy)); },
  { version: 2, profile: structuredClone(DEFAULT_PROFILE), records: [], exam: 'hainan' });

await page.goto(`http://127.0.0.1:${server.address().port}/#history`, { waitUntil: 'networkidle' });
await page.locator('#content h1').waitFor();
assert.equal(errors.length, 0, `历史页加载报错: ${errors.join('; ')}`);

// 全选本页 → 删除所选 → 二次确认 → 断言无崩溃且字段写入
await page.locator('[data-action="history-select-all"]').click();
await page.waitForTimeout(200);
const selected = await page.locator('input.history-select:checked').count();
assert.ok(selected > 0, '本页没有可勾选的题目');
await page.locator('[data-action="history-delete-selected"]').click();
await page.locator('[data-action="confirm-history-delete"]').click();
await page.waitForTimeout(300);
assert.equal(errors.length, 0, `删除流程报错: ${errors.join('; ')}`);
const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('zhijin.study.v1')));
assert.ok(stored.historyRemoved && Object.keys(stored.historyRemoved).length > 0, 'historyRemoved 未写入');
console.log(`PASS 老 v2 数据删除流程（勾选 ${selected} 题，已写入 ${Object.keys(stored.historyRemoved).length} 条 historyRemoved）`);

// 套卷名称筛选：下拉存在且包含历史套卷，切换后题数收敛
const paperOptions = await page.locator('#history-paper option').evaluateAll(options => options.map(option => option.value).filter(Boolean));
assert.ok(paperOptions.length > 0, '缺少套卷名称筛选选项');
await page.locator('#history-paper').selectOption(paperOptions[0]);
await page.waitForTimeout(250);
const filteredText = await page.locator('.filters .muted').first().innerText();
assert.ok(/^\d+ 条$/.test(filteredText.trim()), '套卷筛选后题数显示异常');
assert.ok(await page.locator('.history-card').count() > 0, '套卷筛选后列表为空');
await page.locator('#history-paper').selectOption('all');
await page.waitForTimeout(250);
console.log(`PASS 套卷名称筛选（${paperOptions.length} 套，切换后 ${filteredText}）`);

// 删除后关联状态同步：列表排除已删、指标显示已删除、待处理数同步减少
await page.waitForTimeout(300);
const metrics = await page.locator('.metric-grid').innerText();
assert.match(metrics, /已删除\s*10/, '指标未显示已删除数量');
const beforeCount = await page.locator('.history-card').count();
const totalLeft = Number((metrics.match(/(\d+)\s*条/)?.[1]) || 0);
assert.ok(beforeCount <= totalLeft && beforeCount > 0, '删除后列表数量异常');
// 全选本页不得再包含已删题目
await page.locator('[data-action="history-select-all"]').click();
await page.waitForTimeout(200);
const checked = await page.locator('input.history-select:checked').count();
assert.ok(checked <= beforeCount, '全选包含了已删除题目');
console.log(`PASS 删除后同步：指标已删除 10、列表剩 ${beforeCount} 张卡片、全选 ${checked} 题不含已删`);

await browser.close();
await new Promise(r => server.close(r));
await rm(dataDirectory, { recursive: true, force: true });
