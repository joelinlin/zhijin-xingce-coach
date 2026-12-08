// 全局 X / Esc 退回上一步 + 补材料往返 + PDF 批次核对回退的端到端回归。
// 覆盖：根任务帧暂存、capture 帧回退、answerViewed 不误降级、批次 resumeBatch 复用、栈去重、破坏性确认不被劫持。
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { chromium, browserExecutable } from './browser-runtime.mjs';
import { createServer } from '../server.mjs';
import { LocalStore } from '../backend/local-store.mjs';
import { DEFAULT_PROFILE, migrateState } from '../dist/engine.mjs';

const directory = await mkdtemp('/tmp/zhijin-back-nav-');
const store = new LocalStore(directory);
const state = migrateState({ version: 1, profile: structuredClone(DEFAULT_PROFILE), records: [], completed: {}, verified: {}, exam: 'hainan' });
const base = { stage: 2, status: '复习中', nextReview: '2020-01-01', createdAt: '2020-01-01', paper: '导航验收卷', myAnswer: 'B' };
const fixture = {
  version: '4.1.3',
  wrongQuestions: [{ ...base, id: 'nav-q', qno: 1, module: '资料分析', point: '比重', materialRequired: false,
    stem: '导航验收题：总量120，分6组，每组多少？', options: ['20', '24', '30', '36'], correctAnswer: 'A' }],
  reviewRecords: [], rescreenRecords: [], _images: {},
};
await store.put('local-user', 'state', 0, state);
await store.put('local-user', 'legacy', 0, fixture);
const server = createServer({ dataDirectory: directory });
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true, executablePath: browserExecutable() });
const page = await browser.newPage({ viewport: { width: 1194, height: 834 } });
const errors = [];
page.on('pageerror', error => errors.push(error.message));
page.setDefaultTimeout(12000);
const X = () => page.locator('#modal .modal-header [data-action="back"]');
const draft = id => page.evaluate(id => JSON.parse(localStorage.getItem(`zhijin.redo.draft.v1:${id}`)), id);
const modalOpen = () => page.locator('#modal').evaluate(el => el.open);
async function openWorkbench() {
  if (await modalOpen()) { await X().click(); await page.waitForFunction(() => !document.querySelector('#modal').open); }
  await page.locator('[data-action="study:original"][data-id="nav-q"]').click();
  await page.locator('.rw-workbench').waitFor();
}
async function closeAllModals() {
  for (let guard = 0; guard < 5 && await modalOpen(); guard++) {
    await X().click();
    await page.waitForTimeout(150);
  }
}
async function step(name, work) { await work(); console.log(`PASS ${name}`); }
try {
  await page.goto(`${origin}/#practice`, { waitUntil: 'networkidle' });
  await page.locator('[name="queue-mode"]').selectOption('all');

  await step('路径1：工作台右上角 X = 暂存退回，草稿与计时落盘', async () => {
    await openWorkbench();
    assert.equal(await X().count(), 1, '右上角 X 必须改为 data-action="back"');
    await page.locator('[data-redo="answer"][data-answer="A"]').click();
    await page.locator('[name="mode"]').selectOption('independent');
    await page.locator('[name="reason"]').fill('总量除以组数，独立计算。');
    await X().click();
    await page.waitForFunction(() => !document.querySelector('#modal').open);
    const saved = await draft('nav-q');
    assert.equal(saved.fields.answer, 'A');
    assert.equal(saved.fields.mode, 'independent');
    assert.ok(saved.elapsedMs >= 0);
    assert.match(await page.locator('#toast').innerText(), /暂存/);
  });

  await step('路径2a：补材料往返未看标准答案 → 保持 independent', async () => {
    await openWorkbench();
    const before = await draft('nav-q');
    await page.locator('[data-redo="repair"]').first().click();
    await page.locator('#question-capture-form').waitFor();
    assert.equal(await page.locator('[data-capture-section="answer"]').evaluate(el => el.open), false, '补材料入口默认折叠标准答案区');
    await page.locator('[name="material"]').fill('只补材料，不看答案');
    await page.locator('[name="imageAnswerSafe"]').check();
    await page.locator('[name="contentConfirmed"]').check();
    await page.locator('#question-capture-form [type="submit"]').click();
    await page.locator('.rw-workbench').waitFor();
    const after = await draft('nav-q');
    assert.notEqual(after.fields.mode, 'hinted');
    assert.ok(!after.repairExposed);
    assert.equal(after.fields.reason, before.fields.reason);
    assert.equal(after.fields.answer, before.fields.answer);
    assert.ok(after.elapsedMs >= before.elapsedMs, '往返后计时不倒退');
  });

  await step('路径2b：展开标准答案区后补材料 → 降为 hinted', async () => {
    await page.locator('[data-redo="repair"]').first().click();
    await page.locator('#question-capture-form').waitFor();
    await page.locator('[data-capture-section="answer"] summary').click();
    assert.equal(await page.locator('[data-capture-section="answer"]').evaluate(el => el.open), true);
    await page.locator('[name="material"]').fill('看过答案后再补材料');
    await page.locator('[name="imageAnswerSafe"]').check();
    await page.locator('[name="contentConfirmed"]').check();
    await page.locator('#question-capture-form [type="submit"]').click();
    await page.locator('.rw-workbench').waitFor();
    const after = await draft('nav-q');
    assert.equal(after.fields.mode, 'hinted');
    assert.equal(after.repairExposed, true);
  });

  await step('路径2c：capture 帧 X 回工作台，不保存表单改动', async () => {
    await openWorkbench();
    await page.locator('[data-redo="repair-options"]').first().click();
    await page.locator('#question-capture-form').waitFor();
    await page.locator('[name="option0"]').fill('临时改动不应落盘');
    await X().click();
    await page.locator('.rw-workbench').waitFor();
    assert.equal(await page.locator('.rw-workbench').count(), 1, '连续回退不应叠出多个工作台');
    const archived = await page.evaluate(async () => (await (await fetch('/api/legacy')).json()).archive);
    assert.notEqual(archived.wrongQuestions.find(q => q.id === 'nav-q').options[0], '临时改动不应落盘');
  });

  await step('Esc 与右上角 X 同一路径：工作台 Esc = 暂存退回', async () => {
    const before = await draft('nav-q');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('#modal').open);
    const after = await draft('nav-q');
    assert.equal(after.fields.answer, before.fields.answer);
    assert.match(await page.locator('#toast').innerText(), /暂存/);
  });

  await step('栈去重：X 回工作台后立即再点 X，不循环、不丢草稿', async () => {
    await openWorkbench();
    await page.locator('[data-redo="repair"]').first().click();
    await page.locator('#question-capture-form').waitFor();
    await X().click();
    await page.locator('.rw-workbench').waitFor();
    await X().click();
    await page.waitForFunction(() => !document.querySelector('#modal').open);
    assert.ok((await draft('nav-q')).fields.answer);
    assert.deepEqual(errors, []);
  });

  await step('路径3：PDF/表格核对页 X 回来源页，resumeBatch 复用候选与勾选', async () => {
    await page.goto(`${origin}/#records`, { waitUntil: 'networkidle' });
    await page.locator('[data-action="study:batch"]').first().click();
    await page.locator('[data-action="study:route-questions"]').first().click();
    await page.locator('#capture-import-source').waitFor();
    await page.locator('[name="autoPrepare"]').uncheck();
    await page.locator('[name="paper"]').fill('批次验收卷');
    await page.locator('[name="text"]').fill('题干,材料,A,B,C,D,答案\n批次验收题,不需要材料,甲,乙,丙,丁,A');
    await page.locator('#capture-import-source [type="submit"]').click();
    await page.locator('#capture-import-preview').waitFor();
    const count = await page.locator('.capture-candidate').count();
    assert.ok(count >= 1, '应生成至少一道候选题');
    await page.locator('[name="0:selected"]').uncheck();
    await X().click();
    await page.locator('#capture-import-source').waitFor();
    await page.locator('[data-resume-batch-banner]').waitFor();
    assert.match(await page.locator('[data-resume-batch-banner]').innerText(), /已恢复上次核对的/);
    await page.locator('[data-resume-batch-continue]').click();
    await page.locator('#capture-import-preview').waitFor();
    assert.equal(await page.locator('.capture-candidate').count(), count, '回退后候选数不变，不重新解析');
    assert.equal(await page.locator('[name="0:selected"]').isChecked(), false, '勾选进度保留');
  });

  await step('破坏性确认：X 与 footer 取消都只关闭，不导航', async () => {
    await closeAllModals();
    await page.goto(`${origin}/#today`, { waitUntil: 'networkidle' });
    await page.locator('[data-action="start"]').first().click();
    await page.locator('[data-action="timer-discard"]').click();
    await page.locator('#modal [data-action="close"]').waitFor();
    const hash = await page.evaluate(() => location.hash);
    await X().click();
    await page.waitForFunction(() => !document.querySelector('#modal').open);
    assert.equal(await page.evaluate(() => location.hash), hash);
    await page.locator('[data-action="timer"]').first().click();
    await page.locator('[data-action="timer-discard"]').click();
    await page.locator('#modal [data-action="close"]').click();
    await page.waitForFunction(() => !document.querySelector('#modal').open);
    assert.equal(await page.evaluate(() => location.hash), hash);
    assert.deepEqual(errors, []);
  });
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
  await rm(directory, { recursive: true, force: true });
}
