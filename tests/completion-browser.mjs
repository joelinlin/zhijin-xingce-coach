import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { chromium } from '/Users/jens/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs';
import { createServer } from '../server.mjs';
import { LocalStore } from '../backend/local-store.mjs';
import { DEFAULT_PROFILE, migrateState } from '../dist/engine.mjs';

const directory = await mkdtemp('/tmp/zhijin-completion-data-');
const artifacts = await mkdtemp('/tmp/zhijin-completion-results-');
const store = new LocalStore(directory);
const state = migrateState({ version: 1, profile: structuredClone(DEFAULT_PROFILE), records: [], completed: {}, verified: {}, exam: 'hainan' });
const material = '验收构造材料：2025年甲市收入120亿元，同比增长20%；乙市收入80亿元，同比增长10%。';
const materialId = 'completion-material', languageId = 'completion-language', textId = 'completion-confirm-text', missingId = 'completion-confirm-missing', unfinishedId = 'completion-unfinished';
const base = { stage: 2, status: '复习中', nextReview: '2020-01-01', createdAt: '2020-01-01', paper: '集成验收构造题', myAnswer: 'D' };
const findSession = { id: 'completion-find', type: 'find', date: '2026-11-28', correct: 0, total: 1, seconds: 9,
  items: [{ material, q: '2025年乙市收入为多少亿元？', options: ['120亿元', '80亿元', '20亿元', '10亿元'], answer: 1, explain: '直接定位乙市收入。' }],
  results: [{ index: 0, correct: false, answer: 0, seconds: 9 }] };
const calculationSession = { id: 'completion-calculate', type: 'calculate', kind: 'divide', date: '2026-11-28', correct: 0, total: 1, seconds: 6,
  items: [{ prompt: '25 ÷ 2', answer: 12.5, explanation: '25的一半为12.5。' }], results: [{ index: 0, correct: false, answer: '12', seconds: 6 }] };
const fixture = { version: '4.1.3', wrongQuestions: [
  { ...base, id: materialId, qno: 1, module: '资料分析', point: '基期量', material, stem: '甲市2024年收入为多少亿元？', options: ['100亿元', '110亿元', '120亿元', '144亿元'], correctAnswer: 'A', notes: ['旧解析不得在重做前显示'] },
  { ...base, id: languageId, qno: 2, module: '言语理解', point: '逻辑填空', materialRequired: false, stem: '评价工作时，要以事实为依据，不能凭空____。', options: ['臆断', '推敲', '论证', '说明'], correctAnswer: 'A', workbenchReview: { fields: { step_contrast: '旧辨析内容，不能覆盖本轮修改' } } },
  ...[textId, missingId, unfinishedId].map((id, index) => ({ ...base, id, qno: index + 3, module: '资料分析', point: '独立计算题', materialRequired: false, contentConfirmed: id === unfinishedId,
    stem: '验收构造题：一组数据的总量是120，分为6组，每组平均为多少？', options: ['20', id === missingId ? '' : '24', '30', '36'], correctAnswer: 'A' })),
], reviewRecords: [], rescreenRecords: [], findRecords: [findSession], trainRecords: [calculationSession], _images: {} };
await store.put('local-user', 'state', 0, state);
await store.put('local-user', 'legacy', 0, fixture);
const server = createServer({ dataDirectory: directory });
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const url = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true, executablePath: existsSync(chromium.executablePath()) ? chromium.executablePath() : '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
const contexts = [], errors = [], statePuts = [];
let page;
const api = async kind => { const response = await fetch(`${url}/api/${kind}`); assert.equal(response.status, 200); return response.json(); };
const archive = async () => (await api('legacy')).archive;
async function until(check, message) { const end = Date.now() + 18000; while (Date.now() < end) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 100)); } throw Error(message); }
async function newDevice(viewport) {
  const context = await browser.newContext({ viewport, hasTouch: true, reducedMotion: 'reduce' }); contexts.push(context);
  const device = await context.newPage(); device.setDefaultTimeout(12000); device.on('pageerror', error => errors.push(error.message));
  device.on('request', request => { if (request.method() === 'PUT' && request.url().endsWith('/api/state')) statePuts.push(request.postDataJSON()); });
  await device.goto(`${url}/#practice`, { waitUntil: 'networkidle' }); await device.locator('[name="queue-mode"]').selectOption('all');
  return { context, page: device };
}
const redo = (action, extra = '') => page.locator(`[data-redo="${action}"]${extra}`);
const draft = id => page.evaluate(id => JSON.parse(localStorage.getItem(`zhijin.redo.draft.v1:${id}`)), id);
const ink = id => page.evaluate(id => { const d = JSON.parse(localStorage.getItem(`zhijin.redo.draft.v1:${id}`)); return d ? JSON.parse(localStorage.getItem(`zhijin.ink.v1:${encodeURIComponent(`${id}:${d.attemptId}`)}`)) : null; }, id);
async function pane(name) { if (await redo('pane', `[data-pane="${name}"]`).isVisible()) await redo('pane', `[data-pane="${name}"]`).click(); }
async function closeModal() { if (await page.locator('#modal').evaluate(el => el.open)) await page.locator('#modal [data-action="close"]').first().click(); }
async function route(hash) { await closeModal(); await page.goto(`${url}/#${hash}`, { waitUntil: 'networkidle' }); if (hash === 'practice') await page.locator('[name="queue-mode"]').selectOption('all'); }
async function open(id) { await page.locator(`[data-action="study:original"][data-id="${id}"]`).click(); await page.locator('.rw-workbench').waitFor(); }
async function draw() {
  if(!await page.locator('.rw-ink-details').evaluate(el=>el.open))await page.locator('.rw-ink-details > summary').click();
  const canvas = page.locator('.ink-sheet canvas'); await canvas.scrollIntoViewIfNeeded();
  const box = await canvas.boundingBox(); assert.ok(box?.width && box?.height, 'Canvas must be visible for an actual stroke');
  await page.mouse.move(box.x + box.width * .15, box.y + box.height * .3); await page.mouse.down();
  await page.mouse.move(box.x + box.width * .7, box.y + box.height * .6, { steps: 7 }); await page.mouse.up();
}
async function step(name, work) { await work(); console.log(`PASS ${name}`); }
try {
  let device = await newDevice({ width: 1194, height: 834 }); page = device.page;
  let attemptId, firstInk;
  await step('unsubmitted answer and vector ink sync through the real state API', async () => {
    await open(materialId); assert.match(await page.locator('.rw-material').innerText(), /甲市收入120亿元/);
    assert.match(await redo('answer', '[data-answer="A"]').innerText(), /100亿元/);
    await redo('answer', '[data-answer="A"]').click(); await page.locator('[name="mode"]').selectOption('independent');
    await page.locator('[name="reason"]').fill('先确定2024年为基期，再计算120÷1.2=100亿元。'); await draw();
    attemptId = (await draft(materialId)).attemptId; firstInk = await ink(materialId); assert.equal(firstInk.strokes.length, 1);
    await redo('pause').first().click();
    await until(async () => (await api('state')).state.reviewDrafts?.[materialId]?.ink?.strokes?.length === 1, 'Unsubmitted draft with ink did not reach the server');
    const remote = (await api('state')).state.reviewDrafts[materialId];
    assert.equal(remote.draft.attemptId, attemptId); assert.equal(remote.draft.committed, null); assert.equal(remote.draft.fields.answer, 'A');
    assert.ok(statePuts.some(body => body.state?.reviewDrafts?.[materialId]?.ink?.strokes?.length === 1));
    await device.context.close();
  });
  device = await newDevice({ width: 390, height: 844 }); page = device.page;
  await step('a separate iPhone browser context restores the same draft and switches panes without data loss', async () => {
    assert.equal(await draft(materialId), null, 'The second device unexpectedly shared localStorage');
    await open(materialId); assert.equal((await draft(materialId)).attemptId, attemptId);
    assert.equal(await redo('answer', '[data-answer="A"]').getAttribute('aria-pressed'), 'true');
    await pane('working'); assert.match(await page.locator('[name="reason"]').inputValue(), /120÷1.2=100/);
    assert.deepEqual((await ink(materialId)).strokes, firstInk.strokes); await draw();
    const secondInk = await ink(materialId); assert.equal(secondInk.strokes.length, 2);
    await pane('question'); assert.equal(await redo('answer', '[data-answer="A"]').getAttribute('aria-pressed'), 'true');
    await pane('working'); assert.deepEqual((await ink(materialId)).strokes, secondInk.strokes);
    await page.screenshot({ path: `${artifacts}/phone-restored-canvas.png` });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
  });
  await step('finishing a restored review removes its shared draft and records the ink once', async () => {
    await redo('commit').click(); await page.locator('.rw-result').waitFor(); await page.locator('[name="canExplain"]').check(); await redo('save').click();
    await until(async () => (await archive()).reviewRecords.some(record => record.attemptId === attemptId), 'Restored review was not saved');
    await until(async () => !(await api('state')).state.reviewDrafts?.[materialId], 'Completed draft remained on the server');
    const records = (await archive()).reviewRecords.filter(record => record.attemptId === attemptId);
    assert.equal(records.length, 1); assert.equal(records[0].passed, true); assert.equal(records[0].ink.strokes.length, 2);
    assert.equal(await draft(materialId), null); assert.equal((await api('state')).state.records.length, 0);
  });
  await page.setViewportSize({ width: 1194, height: 834 });
  await step('find-number mistake return carries full material and real options and deduplicates', async () => {
    await route('causes'); await page.locator('[data-action="study:drill-return"][data-id="completion-find"]').click(); await page.locator('.rw-workbench').waitFor();
    assert.equal(await page.locator('.rw-material').innerText(), material);
    assert.match(await page.locator('.rw-stem').innerText(), /乙市收入/); assert.equal(await redo('answer').count(), 4);
    assert.match(await redo('answer', '[data-answer="B"]').innerText(), /80亿元/);
    const first = (await archive()).wrongQuestions.filter(q => q.sourceTrainingId === findSession.id);
    assert.equal(first.length, 1); assert.equal(first[0].basicDrill, true); assert.equal(first[0].correctAnswer, 'B');
    await redo('pause').first().click(); await route('causes'); await page.locator('[data-action="study:drill-return"][data-id="completion-find"]').click(); await page.locator('.rw-workbench').waitFor();
    assert.equal((await archive()).wrongQuestions.filter(q => q.sourceTrainingId === findSession.id).length, 1);
  });
  await step('calculation mistake return accepts a numeric result without fabricating choices and deduplicates', async () => {
    await route('causes'); await page.locator('[data-action="study:drill-return"][data-id="completion-calculate"]').click(); await page.locator('.rw-workbench').waitFor();
    assert.equal(await redo('answer').count(), 0); assert.match(await page.locator('.rw-stem').innerText(), /25 ÷ 2/);
    const returned = (await archive()).wrongQuestions.filter(q => q.sourceTrainingId === calculationSession.id);
    assert.equal(returned.length, 1); assert.equal(returned[0].responseType, 'number'); assert.deepEqual(returned[0].options, ['', '', '', '']);
    await page.locator('[name="answer"]').fill('12.50'); await page.locator('[name="mode"]').selectOption('independent');
    await page.locator('[name="reason"]').fill('先取24的一半12，剩余1的一半0.5，合计12.5。'); await redo('commit').click();
    assert.match(await page.locator('.rw-result').innerText(), /正确答案 12.5/); await page.locator('[name="canExplain"]').check(); await redo('save').click();
    await until(async () => (await archive()).reviewRecords.some(record => record.wqid === returned[0].id), 'Numeric review did not save');
    const log = (await archive()).reviewRecords.find(record => record.wqid === returned[0].id); assert.equal(log.correct, true); assert.equal(log.passed, true);
    await route('causes'); await page.locator('[data-action="study:drill-return"][data-id="completion-calculate"]').click(); await page.locator('.rw-workbench').waitFor();
    assert.equal((await archive()).wrongQuestions.filter(q => q.sourceTrainingId === calculationSession.id).length, 1);
  });
  await step('learning capture inherits current contrast and saves one linked personal card', async () => {
    await route('practice'); await open(languageId); await redo('answer', '[data-answer="B"]').click();
    await page.locator('[name="mode"]').selectOption('independent'); await page.locator('[name="reason"]').fill('先定位凭空这一限定词，再判断选项动作是否缺少依据。'); await redo('commit').click();
    const contrast = '臆断：缺乏依据地下结论；推敲：反复斟酌，不等于凭空猜测。';
    await page.locator('[name="step_contrast"]').fill(contrast); await redo('capture-learning').click(); await page.locator('#learning-card-form').waitFor();
    assert.equal(await page.locator('#learning-card-form [name="contrast"]').inputValue(), contrast);
    assert.match(await page.locator('#learning-card-form [name="context"]').inputValue(), /凭空/);
    await page.locator('#learning-card-form [name="term"]').fill('臆断／推敲'); await page.locator('#learning-card-form [name="meaning"]').fill('臆断强调无根据；推敲强调反复考虑。');
    await page.locator('#learning-card-form [type="submit"]').click();
    await until(async () => (await archive()).wordNotes?.length === 1, 'Learning card did not save');
    const card = (await archive()).wordNotes[0]; assert.equal(card.contrast, contrast); assert.deepEqual(card.questionIds, [languageId]);
    const pending = await draft(languageId); assert.ok(pending.committed); assert.equal(pending.fields.step_contrast, contrast);
    assert.equal((await archive()).reviewRecords.some(record => record.wqid === languageId), false, 'Capturing a card must not silently complete review');
  });
  await step('text-only imported questions can be confirmed before answering without revealing feedback', async () => {
    await route('practice'); await open(textId); assert.equal(await page.locator('[name="contentChecked"]').count(), 1);
    assert.equal(await page.locator('.rw-result').count(), 0); await redo('answer', '[data-answer="A"]').click();
    await page.locator('[name="mode"]').selectOption('independent'); await page.locator('[name="reason"]').fill('总量120除以组数6，平均每组20。');
    await redo('commit').click(); assert.match(await page.locator('.rw-step .form-error').innerText(), /题面尚未完整|核对题面/);
    assert.equal(await page.locator('.rw-result').count(), 0); await page.locator('[name="contentChecked"]').click();
    assert.equal(await page.locator('.rw-content-status').count(), 0); assert.equal(await page.locator('.rw-old-notes').count(), 0);
    assert.equal(await page.locator('[name="reason"]').inputValue(), '总量120除以组数6，平均每组20。');
    await redo('commit').click(); await page.locator('.rw-result').waitFor(); await page.locator('[name="canExplain"]').check(); await redo('save').click();
    await until(async () => (await archive()).reviewRecords.some(record => record.wqid === textId), 'Confirmed text review did not save');
    const saved = await archive(); assert.equal(saved.wrongQuestions.find(q => q.id === textId).contentConfirmed, true);
    assert.equal(saved.reviewRecords.find(record => record.wqid === textId).passed, true);
  });
  await step('confirmation cannot bypass genuinely missing options', async () => {
    await route('practice'); await open(missingId); await page.locator('[name="contentChecked"]').click();
    assert.match(await page.locator('.rw-content-status').innerText(), /缺少选项 B/);
    await redo('answer', '[data-answer="A"]').click(); await page.locator('[name="mode"]').selectOption('independent');
    await page.locator('[name="reason"]').fill('虽然知道120除以6为20，但未看到B选项。'); await redo('commit').click();
    assert.match(await page.locator('.rw-step .form-error').innerText(), /缺少选项 B/); assert.equal(await page.locator('.rw-result').count(), 0);
    assert.equal((await archive()).reviewRecords.some(record => record.wqid === missingId), false); await redo('pause').first().click();
  });
  await step('unfinished attempts preserve a real blank answer without inventing a selection or advancing mastery', async () => {
    await route('practice'); await open(unfinishedId); await page.locator('[name="mode"]').selectOption('unfinished'); await redo('commit').click();
    assert.match(await page.locator('.rw-result').innerText(), /本次 未作答/); assert.equal(await page.locator('[name="canExplain"]').isDisabled(), true);
    await redo('save').click(); await until(async () => (await archive()).reviewRecords.some(record => record.wqid === unfinishedId), 'Blank unfinished attempt did not save');
    const saved = await archive(), log = saved.reviewRecords.find(record => record.wqid === unfinishedId);
    assert.equal(log.answer, ''); assert.equal(log.correct, false); assert.equal(log.independent, false); assert.equal(log.passed, false);
    assert.equal(saved.wrongQuestions.find(q => q.id === unfinishedId).stage, 2);
  });
  assert.deepEqual(errors, []); console.log(`PASS completion browser checks; artifacts: ${artifacts}`);
} catch (error) {
  await page?.screenshot({ path: `${artifacts}/failure.png` }).catch(() => {});
  await writeFile(`${artifacts}/failure.txt`, `${error.stack}\n\n${await page?.locator('body').innerText().catch(() => '')}`);
  console.error(`Completion browser artifacts: ${artifacts}`); throw error;
} finally {
  for (const context of contexts) await context.close().catch(() => {});
  await browser.close(); await new Promise(resolve => server.close(resolve)); await rm(directory, { recursive: true, force: true });
}
