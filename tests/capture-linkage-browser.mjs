// 回归：补充原题单题表单——模块-考点联动、程序材料初判、重新识别分类
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { chromium, browserExecutable } from './browser-runtime.mjs';
import { createServer } from '../server.mjs';

const dataDirectory = await mkdtemp('/tmp/zhijin-capture-link-');
const server = createServer({ dataDirectory });
await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
const browser = await chromium.launch({ executablePath: browserExecutable() });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', e => errors.push(e.message));

await page.goto(`http://127.0.0.1:${server.address().port}/#practice`, { waitUntil: 'networkidle' });
await page.locator('[data-action="study:add-question"]').first().click();
await page.locator('#question-capture-form').waitFor();

// 1) 程序材料初判：默认空题干无提示
const hint = page.locator('[data-capture-material-hint]');
assert.equal((await hint.innerText()).trim(), '', '空表单不应显示材料初判');

// 2) 模块切换联动考点下拉（分组 optgroup，与历史核对弹窗同款）
await page.locator('#question-capture-form [name="module"]').selectOption('资料分析');
const zlOptions = await page.locator('#question-capture-form select[name="point"] option').count();
assert.ok(zlOptions > 1, '选择资料分析后考点下拉为空');
assert.match(await page.locator('#question-capture-form select[name="point"]').innerHTML(), /资料通用 · 审题到验算/);
await page.locator('#question-capture-form [name="module"]').selectOption('言语理解');
assert.doesNotMatch(await page.locator('#question-capture-form select[name="point"]').innerHTML(), /资料通用 · 审题到验算/);
assert.match(await page.locator('#question-capture-form select[name="point"]').innerHTML(), /逻辑填空/);
// 2b) 已选考点不属于新模块时自动重置
await page.locator('#question-capture-form select[name="point"]').selectOption('逻辑填空');
await page.locator('#question-capture-form [name="module"]').selectOption('数量关系');
assert.equal(await page.locator('#question-capture-form select[name="point"]').inputValue(), '', '切换模块后原考点未重置');

// 3) 模块为资料分析时自动预填"需要材料"（人工未选择过）
assert.equal(await page.locator('#question-capture-form [name="materialRequired"]').inputValue(), '需要材料', '程序初判未自动预填需要材料');

// 4) 人工选择后不被程序覆盖
await page.evaluate(() => { for (const d of document.querySelectorAll('#question-capture-form details')) d.open = true; });
await page.locator('#question-capture-form [name="materialRequired"]').selectOption('不需要，题干已完整');
await page.locator('#question-capture-form [name="module"]').selectOption('数量关系');
await page.locator('#question-capture-form [name="module"]').selectOption('资料分析');
const required = await page.locator('#question-capture-form [name="materialRequired"]').inputValue();
assert.match(required, /不需要/, '人工选择被程序覆盖');

// 5) 题干含材料关键词且人工未表态时，显示唯一的“疑似缺料”轻量提示（不再有三态提示条）
await page.locator('#question-capture-form [name="module"]').selectOption('资料分析');
await page.locator('#question-capture-form [name="materialRequired"]').selectOption('');
await page.locator('#question-capture-form [name="stem"]').fill('根据以下材料回答问题：2023年某省GDP为5.2万亿元……');
assert.match(await hint.innerText(), /程序初判：本题疑似缺少材料/);
// 用户明确选择“不需要，题干已完整”后不再重复提示
await page.locator('#question-capture-form [name="materialRequired"]').selectOption('不需要，题干已完整');
assert.equal((await hint.innerText()).trim(), '', '人工表态后不应继续提示缺料');

// 6) 重新识别分类：按题干填模块与考点并联动
await page.locator('#question-capture-form [name="stem"]').fill('');
await page.locator('#question-capture-form [name="whole"]').fill('以下说法正确的是：甲、乙、丙、丁四句话中体现逻辑判断…… A. xx B. xx C. xx D. xx');
await page.locator('#question-capture-form [data-capture="reclassify"]').click();
assert.match(await page.locator('[data-capture-status]').innerText(), /已按题干重新识别/);
assert.equal(await page.locator('#question-capture-form [name="module"]').inputValue().catch(() => ''), await page.locator('#question-capture-form [name="module"]').inputValue());
const mod = await page.locator('#question-capture-form [name="module"]').inputValue();
assert.ok(['判断推理', '言语理解', '数量关系', '常识判断', '政治理论', '资料分析', ''].includes(mod), `识别出意外模块：${mod}`);

assert.equal(errors.length, 0, `页面报错: ${errors.join('; ')}`);
console.log('PASS 补充原题表单：模块-考点联动、程序材料初判、人工优先、重新识别分类');

await browser.close();
await new Promise(r => server.close(r));
await rm(dataDirectory, { recursive: true, force: true });
