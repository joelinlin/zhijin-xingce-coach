import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { chromium } from '/Users/jens/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs';
import { createServer } from '../server.mjs';

const dataDirectory = await mkdtemp('/tmp/zhijin-action-data-');
const server = createServer({ dataDirectory });
let browser, context, page;
const errors = [];
async function step(name, action) { await action(); console.log(`PASS ${name}`); }
const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('zhijin.study.v1')));
const actionCard = id => page.locator('#content article.review-card').filter({ has: page.locator(`[data-action="edit-review"][data-id="${id}"]`) });
async function navigate(route) {
  await page.goto(`http://127.0.0.1:${server.address().port}/#${route}`, { waitUntil: 'networkidle' });
  await page.locator('#content h1').waitFor();
}
async function fill(form, values) {
  for (const [name, value] of Object.entries(values)) {
    const element = page.locator(`#${form} [name="${name}"]`);
    const type = await element.evaluate(el => el.type);
    if (type === 'checkbox') await element.setChecked(value);
    else if (await element.evaluate(el => el.tagName === 'SELECT')) await element.selectOption(String(value));
    else await element.fill(String(value));
  }
}
async function submit(form) {
  await page.locator(`#${form} button[type="submit"]`).click();
  await page.locator('#modal').waitFor({ state: 'hidden' });
}
async function createAction(topic) {
  await navigate('review');
  await page.locator('[data-action="new-review"]').first().click();
  await fill('review-form', {
    module: '资料分析', topic, cause: '未确认时间条件', evidence: '计算前没有辨别本期和上期',
    action: '列式前圈出时间条件并写明基期', condition: '同考点20道未见题，至少85%，25分钟以内',
    validationCount: 20, validationAccuracy: 85, validationMinutes: 25, status: 'corrected',
  });
  await submit('review-form');
  return (await saved()).reviews.at(-1);
}
async function recordAction(id, overrides = {}) {
  await navigate('review');
  await page.locator(`[data-action="record-action"][data-id="${id}"]`).click();
  assert.equal(await page.locator('#record-form [name="targetActionId"]').inputValue(), id);
  await fill('record-form', {
    source: 'QA 同考点动作验证', total: 20, correct: 17, unanswered: 0, guesses: 0, minutes: 25,
    familiarity: 'unseen', complete: true, ruleConfirmed: true, appliedAction: 'true',
    repeatedIssue: 'false', actionPreconfirmed: true, ...overrides,
  });
  await submit('record-form');
  return (await saved()).records.at(-1);
}
async function editRecord(id, values) {
  await navigate('records');
  await page.locator(`[data-action="edit-record"][data-id="${id}"]`).click();
  await fill('record-form', values);
  await submit('record-form');
  await navigate('review');
}

try {
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  browser = await chromium.launch({ headless: true, executablePath: existsSync(chromium.executablePath()) ? chromium.executablePath() : '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
  context = await browser.newContext({ viewport: { width: 1194, height: 834 }, reducedMotion: 'reduce' });
  page = await context.newPage();
  page.setDefaultTimeout(12000);
  await page.clock.setFixedTime(new Date('2026-11-28T04:00:00Z'));
  page.on('pageerror', error => errors.push(error.message));
  await navigate('review');
  assert.equal((await saved())?.reviews.length ?? 0, 0);
  assert.equal((await saved())?.records.length ?? 0, 0);
  let validAction, validRecord, otherAction;

  await step('新建动作的三个数值条件共同保存，缺少任一项不能通过校验', async () => {
    await page.locator('[data-action="new-review"]').first().click();
    await fill('review-form', { topic: 'QA 基期量', cause: '时间条件混淆', validationCount: 20 });
    await page.locator('#review-form button[type="submit"]').click();
    assert.match(await page.locator('#review-form .form-error').innerText(), /验证条件/);
    assert.equal((await saved())?.reviews.length ?? 0, 0);
    await fill('review-form', {
      evidence: '误用现期数据', action: '列式前圈出时间条件', condition: '20道同考点未见题，85%且25分钟内',
      validationAccuracy: 85, validationMinutes: 25, status: 'corrected',
    });
    await submit('review-form');
    validAction = (await saved()).reviews.at(-1);
    assert.equal(validAction.validation.count, 20);
    assert.equal(validAction.validation.accuracy, 85);
    assert.equal(validAction.validation.minutes, 25);
    assert.match(await actionCard(validAction.id).innerText(), /尚无对应验证记录/);
  });

  await step('同考点未见题满足预先条件、已执行且未复发时显示本组动作验证通过', async () => {
    validRecord = await recordAction(validAction.id);
    assert.equal(validRecord.topic, validAction.topic);
    assert.deepEqual(validRecord.actionIds, [validAction.id]);
    assert.deepEqual(validRecord.actionValidation[validAction.id], validAction.validation);
    assert.equal(validRecord.appliedAction, true);
    assert.equal(validRecord.repeatedIssue, false);
    await navigate('review');
    assert.match(await actionCard(validAction.id).innerText(), /本组动作验证通过/);
    assert.match(await actionCard(validAction.id).innerText(), /仍需后续保持及整卷验证/);
  });

  await step('已有验证快照后阈值只读，编辑文字和刷新不会改变原数值', async () => {
    await page.locator(`[data-action="edit-review"][data-id="${validAction.id}"]`).click();
    for (const name of ['validationCount', 'validationAccuracy', 'validationMinutes'])
      assert.equal(await page.locator(`#review-form [name="${name}"]`).evaluate(el => el.readOnly), true);
    assert.match(await page.locator('#review-form').innerText(), /已有训练按该标准验证/);
    await fill('review-form', { evidence: '补充了原题的时间条件依据' });
    await submit('review-form');
    assert.deepEqual((await saved()).reviews.find(item => item.id === validAction.id).validation, validAction.validation);
    await page.reload({ waitUntil: 'networkidle' });
    assert.match(await actionCard(validAction.id).innerText(), /本组动作验证通过/);
  });

  await step('模块相同但考点不同，即使分数和时间达标也不算该动作通过', async () => {
    otherAction = await createAction('QA 两期比重');
    const record = await recordAction(otherAction.id, { topic: 'QA 平均数', source: 'QA 不同考点的高分结果', correct: 20, minutes: 10 });
    assert.equal(record.module, otherAction.module);
    assert.notEqual(record.topic, otherAction.topic);
    await navigate('review');
    assert.match(await actionCard(otherAction.id).innerText(), /尚无对应验证记录/);
    assert.doesNotMatch(await actionCard(otherAction.id).innerText(), /本组动作验证通过/);
  });

  await step('未预先确认、未执行或仍复发的结果分别保留为待补证据或未通过', async () => {
    const record = await recordAction(otherAction.id, { source: 'QA 动作门禁核对', actionPreconfirmed: false });
    assert.deepEqual(record.actionValidation, {});
    await navigate('review');
    assert.match(await actionCard(otherAction.id).innerText(), /缺少训练前确认的条件快照/);
    await editRecord(record.id, { actionPreconfirmed: true, appliedAction: 'false' });
    assert.match(await actionCard(otherAction.id).innerText(), /本组未执行该改进动作/);
    await editRecord(record.id, { appliedAction: 'true', repeatedIssue: 'true' });
    assert.match(await actionCard(otherAction.id).innerText(), /本组验证未通过/);
    assert.match(await actionCard(otherAction.id).innerText(), /原问题仍复发/);
    await editRecord(record.id, { repeatedIssue: 'false' });
    assert.match(await actionCard(otherAction.id).innerText(), /本组动作验证通过/);
  });

  await step('批量简要复查只标记清单已确认的正确流畅题，排除错、空、猜、慢题', async () => {
    await navigate('records');
    await page.locator(`[data-action="review-record"][data-id="${validRecord.id}"]`).click();
    assert.equal(await page.locator('[data-action="quick-review-all"]').count(), 0);
    await page.locator('#modal [data-action="close"]').first().click();
    await page.locator('[data-action="record"]').first().click();
    await fill('record-form', { source: 'QA 全题复查范围', total: 20, correct: 17, unanswered: 1, guesses: 2, minutes: 25, familiarity: 'unseen', complete: true });
    await page.locator('#record-form details').filter({ has: page.locator('summary', { hasText: '题号清单与全题复盘' }) }).locator('summary').click();
    await fill('record-form', { wrongQuestions: '1,2', blankQuestions: '3', guessQuestions: '4,5', slowQuestions: '6', listsConfirmed: true });
    await submit('record-form');
    const record = (await saved()).records.at(-1);
    await page.locator(`[data-action="review-record"][data-id="${record.id}"]`).click();
    await page.locator(`[data-action="quick-review-all"][data-id="${record.id}"]`).click();
    const reviewed = (await saved()).records.find(item => item.id === record.id).reviewedQuestions;
    assert.deepEqual(reviewed, Array.from({ length: 14 }, (_, index) => index + 7));
    assert.equal(await page.locator('#modal [data-action="quick-review"]').count(), 14);
    assert.equal(await page.locator('#modal [data-action="question-review"][data-trigger="wrong"]').count(), 3);
    assert.equal(await page.locator('#modal [data-action="question-review"][data-trigger="guess"]').count(), 2);
    assert.equal(await page.locator('#modal [data-action="question-review"][data-trigger="slow"]').count(), 1);
    await page.locator(`[data-action="quick-review-all"][data-id="${record.id}"]`).click();
    assert.equal((await saved()).records.find(item => item.id === record.id).reviewedQuestions.length, 14);
  });

  assert.deepEqual(errors, []);
  console.log('PASS 无浏览器脚本错误；所有测试数据使用独立临时目录');
} catch (error) {
  if (page) {
    const failure = '/tmp/zhijin-action-browser-failure.png';
    await page.screenshot({ path: failure, fullPage: true }).catch(() => {});
    console.error(`Failure screenshot: ${failure}`);
  }
  throw error;
} finally {
  if (context) await context.close();
  if (browser) await browser.close();
  if (server.listening) await new Promise(resolve => server.close(resolve));
  await rm(dataDirectory, { recursive: true, force: true });
}
