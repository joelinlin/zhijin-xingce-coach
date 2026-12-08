import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { chromium, browserExecutable } from './browser-runtime.mjs';
import { createServer } from '../server.mjs';
import { LocalStore } from '../backend/local-store.mjs';

const date = '2026-11-28';
const backupPath = process.env.LEGACY_BACKUP_PATH || '/Users/jens/Documents/行测/错题复盘备份_2026-10-26.json';
const hasReal = existsSync(backupPath);
const original = hasReal ? JSON.parse(await readFile(backupPath, 'utf8')) : { version: '3.9.0', wrongQuestions: [], reviewRecords: [], _images: {} };
const sourceBytes=hasReal?await readFile(backupPath):null;
const originalIds=new Set(original.wrongQuestions.map(q=>q.id));
const matchedOriginalLogs=original.reviewRecords.filter(r=>originalIds.has(r.wqid));
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const point = '仅测试隐藏考点：基期量';
const ids = ['independent', 'memory', 'wrong', 'unknown'].map(id => `workbench-fixture-${id}`);
const fixture = structuredClone(original);
fixture.wrongQuestions.push(...ids.map((id, index) => ({
  id, module: '资料分析', point, paper: '工作台验收构造题', qno: index + 1,
  stem: '现期产值为120亿元，同比增长20%。上期产值为多少亿元？',
  material: '本题为功能验证构造数据，独立于用户真实题目。',
  options: ['100', '110', '120', '144'], correctAnswer: index === 3 ? '' : 'A', myAnswer: 'D',
  notes: ['唯一旧笔记标记：先除以1.2'], analysis: '唯一解析标记：120÷1.2=100',
  steps: { time: '上一年', subject: '产值', qtype: '基期量' },
  stage: 2, status: '复习中', nextReview: '2026-10-01', createdAt: '2026-09-01',
})));
const dataDirectory = await mkdtemp('/tmp/zhijin-workbench-data-');
const outputDirectory = await mkdtemp('/tmp/zhijin-workbench-results-');
const store = new LocalStore(dataDirectory);
const server = createServer({ dataDirectory });
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const baseURL = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true, executablePath: browserExecutable() });
const context = await browser.newContext({ viewport: { width: 1194, height: 834 }, hasTouch: true, reducedMotion: 'reduce' });
const page = await context.newPage();
await page.clock.setFixedTime(new Date(`${date}T04:00:00Z`));
page.setDefaultTimeout(15000);
const errors = [];
page.on('pageerror', error => errors.push(error.message));
const archive = async () => (await store.get('local-user', 'legacy')).archive;
const state = () => page.evaluate(() => JSON.parse(localStorage.getItem('zhijin.study.v1')));
const button = (action, extra = '') => page.locator(`[data-redo="${action}"]${extra}`);
const inkButton = action => page.locator(`[data-ink="${action}"]`);
const draft = id => page.evaluate(id => JSON.parse(localStorage.getItem(`zhijin.redo.draft.v1:${id}`)), id);
const inkSnapshot = id => page.evaluate(id => {
  const draft = JSON.parse(localStorage.getItem(`zhijin.redo.draft.v1:${id}`));
  return JSON.parse(localStorage.getItem(`zhijin.ink.v1:${encodeURIComponent(`${id}:${draft.attemptId}`)}`));
}, id);
async function until(check, message) {
  const end = Date.now() + 18000;
  while (Date.now() < end) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 100)); }
  throw Error(message);
}
async function closeModal() {
  if (await page.locator('#modal').evaluate(el => el.open)) await page.locator('#modal [data-action="back"], #modal [data-action="close"]').first().click();
}
async function navigatePractice() {
  await closeModal();
  await page.goto(`${baseURL}/#practice`, { waitUntil: 'networkidle' });
  await page.locator('[name="queue-mode"]').selectOption('all');
  await page.locator('[name="queue-point"]').selectOption(point);
}
async function open(id) {
  await page.locator(`[data-action="study:original"][data-id="${id}"]`).click();
  await page.locator('.rw-workbench').waitFor();
}
async function choose(id, mode = 'independent', answer = 'A') {
  await open(id);
  await button('answer', `[data-answer="${answer}"]`).click();
  await page.locator('[name="mode"]').selectOption(mode);
  if (mode === 'independent') await page.locator('[name="reason"]').fill('增长率对应同一主体，基期=120÷(1+20%)=100，单位仍是亿元。');
  await button('commit').click();
  await page.locator('.rw-result').waitFor();
}
async function causeAndAction() {
  await page.locator('[name="cause"]').selectOption({ index: 1 });
  await page.locator('[name="calcCause"]').selectOption({ index: 1 });
  await page.locator('[name="fault"]').fill('将同比增长率直接作为除数，未区分增长部分与现期总量。');
  await page.locator('[name="nextAction"]').fill('看到基期量，先核对时间和主体，再写现期÷(1+增长率)，最后检验数量级。');
}
async function saveAndWait(id, count) {
  const working=page.locator('[data-redo="pane"][data-pane="working"]');if(await working.isVisible())await working.click();
  await button('save').click();
  await until(async () => (await archive()).reviewRecords.filter(r => r.wqid === id).length === count, 'Review was not persisted');
  await page.locator('#modal').waitFor({ state: 'hidden' });
}
async function step(name, run) { await run();console.log(`PASS ${name}`); }
async function layout(label) {
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const bounds = await page.evaluate(() => {
    const modal = document.querySelector('#modal');
    const style = getComputedStyle(modal);
    return { viewport: innerWidth, visualWidth: visualViewport?.width, visualHeight: visualViewport?.height, style: {width:style.width, height:style.height,minWidth:style.minWidth,maxWidth:style.maxWidth,maxHeight:style.maxHeight,position:style.position, margin:style.margin}, mobileQuery:matchMedia('(max-width:760px)').matches, document: document.documentElement.scrollWidth, modalClient: modal.clientWidth, modalScroll: modal.scrollWidth, modalLeft: modal.getBoundingClientRect().left, modalRight: modal.getBoundingClientRect().right, modalTop: modal.getBoundingClientRect().top, modalBottom: modal.getBoundingClientRect().bottom, height: innerHeight,
      workbench: [...document.querySelectorAll('.rw-layout,.rw-working,.rw-question,.ink-workspace,.ink-toolbar')].map(el => ({ className: el.className, client: el.clientWidth, scroll: el.scrollWidth })) };
  });
  assert.ok(bounds.document <= bounds.viewport + 1, `${label}: document overflow ${JSON.stringify(bounds)}`);
  assert.ok(bounds.modalScroll <= bounds.modalClient + 1, `${label}: modal overflow ${JSON.stringify(bounds)}`);
  assert.ok(bounds.modalLeft >= -1 && bounds.modalRight <= bounds.viewport + 1, `${label}: modal outside horizontal viewport ${JSON.stringify(bounds)}`);
  assert.ok(bounds.modalTop >= -1 && bounds.modalBottom <= bounds.height + 1, `${label}: modal outside viewport ${JSON.stringify(bounds)}`);
  for (const box of bounds.workbench) assert.ok(box.scroll <= box.client + 1, `${label}: ${box.className} overflow ${JSON.stringify(bounds)}`);
}
try {
  await page.goto(baseURL, { waitUntil: 'networkidle' });
  await page.locator('#sync-indicator').waitFor();
  await step('import preserves questions/images and matched logs; orphan log follows the documented migration rule', async () => {
    await page.locator('#legacy-input').setInputFiles({ name: 'workbench-isolated-fixture.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(fixture)) });
    await page.locator('[data-action="confirm-legacy"]').click();
    await until(async () => (await archive())?.wrongQuestions?.length === fixture.wrongQuestions.length, 'Archive import did not persist');
    const saved = await archive();
    assert.equal(digest(saved.wrongQuestions), digest(fixture.wrongQuestions));
    assert.equal(digest(saved.reviewRecords), digest(matchedOriginalLogs));
    const images=await store.getImages([...new Set(Object.values(saved._images))]);assert.equal(digest(Object.fromEntries(Object.entries(saved._images).map(([key,id])=>[key,images[id]||id]))),digest(original._images));
    if (hasReal) { assert.equal(original.wrongQuestions.length, 70); assert.equal(original.reviewRecords.length, 69); assert.equal(Object.keys(original._images).length, 30);assert.equal(matchedOriginalLogs.length,68); }
  });
  await navigatePractice();
  await step('real question material images load with zoom and direct annotation', async () => {
    const q = original.wrongQuestions.find(q => q.point && original._images[q.materialImageId || q.stemImageId]);
    if (!q) return;
    await page.locator('[name="queue-point"]').selectOption(q.point);
    const candidate = page.locator(`[data-action="study:original"][data-id="${q.id}"]`);
    while (!await candidate.count()) await page.locator('[data-action="study:queue-page"]').filter({ hasText: '下一页' }).click();
    await open(q.id);
    await page.locator('.rw-source-image img').first().waitFor();
    await page.waitForFunction(() => [...document.querySelectorAll('.rw-source-image img')].every(img => img.complete && img.naturalWidth > 0));
    await button('zoom').first().click();
    await page.locator('.rw-zoom:not([hidden])').waitFor();
    await button('zoom-in').click();
    assert.equal(await page.locator('.rw-zoom img').evaluate(img => img.style.width), '125%');
    await button('zoom-close').click();
    await button('annotate').first().click();
    assert.equal(await page.locator('[data-rw-question-surface]').isVisible(), true);
    await layout('real material with drawing background');
    await closeModal();
    await page.locator('[name="queue-point"]').selectOption(point);
  });
  await step('before submission there is no old answer, topic, note, explanation, method or trap content', async () => {
    await open(ids[0]);
    const text = await page.locator('.rw-workbench').innerText();
    assert.doesNotMatch(text, /唯一旧笔记标记|唯一解析标记|仅测试隐藏考点|正确答案 A|上次作答 D|考官预设坑点/);
    assert.equal(await page.locator('.rw-old-notes,.rw-pitfalls,.rw-prompt,[name="cause"]').count(), 0);
    await button('commit').click();
    assert.match(await page.locator('.rw-step .form-error').innerText(), /先选择/);
    assert.equal(await page.locator('.rw-result').count(), 0);
    await button('answer', '[data-answer="A"]').click();
    await page.locator('[name="mode"]').selectOption('independent');
    await button('commit').click();
    assert.match(await page.locator('.rw-step .form-error').innerText(), /关键依据|推导/);
    assert.equal(await page.locator('.rw-result').count(), 0);
  });
  await step('canvas pen, undo/redo, reversible clear and touch-versus-pen modes preserve vectors', async () => {
    await page.locator('.rw-ink-details > summary').click();
    const canvas = page.locator('.ink-sheet canvas');
    await canvas.scrollIntoViewIfNeeded();
    const box = await canvas.boundingBox();
    await page.mouse.move(box.x + box.width * .15, box.y + box.height * .3);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * .65, box.y + box.height * .5, { steps: 8 });
    await page.mouse.up();
    assert.equal((await inkSnapshot(ids[0])).strokes.length, 1);
    await inkButton('undo').click(); assert.equal((await inkSnapshot(ids[0])).strokes.length, 0);
    await inkButton('redo').click(); assert.equal((await inkSnapshot(ids[0])).strokes.length, 1);
    await inkButton('clear').click(); assert.equal((await inkSnapshot(ids[0])).strokes.length, 0);
    await inkButton('undo').click(); assert.equal((await inkSnapshot(ids[0])).strokes.length, 1);
    const before = digest(await inkSnapshot(ids[0]));
    await canvas.evaluate(el => {
      const b = el.getBoundingClientRect();
      for (const [type, offset] of [['pointerdown', .2], ['pointermove', .4], ['pointerup', .6]]) el.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 20, pointerType: 'touch', clientX: b.x + b.width * offset, clientY: b.y + b.height * .7, button: 0 }));
    });
    assert.equal(digest(await inkSnapshot(ids[0])), before, 'Default finger scroll drew unintended ink');
    await canvas.evaluate(el => {
      const b = el.getBoundingClientRect();
      for (const [type, offset] of [['pointerenter', .2], ['pointerdown', .2], ['pointermove', .4], ['pointerup', .6]]) el.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 21, pointerType: 'pen', pressure: .7, clientX: b.x + b.width * offset, clientY: b.y + b.height * .7, button: 0 }));
    });
    assert.equal((await inkSnapshot(ids[0])).strokes.length, 2);
    await inkButton('finger').click();
    await canvas.evaluate(el => {
      const b = el.getBoundingClientRect();
      for (const [type, offset] of [['pointerdown', .2], ['pointermove', .4], ['pointerup', .6]]) el.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 22, pointerType: 'touch', clientX: b.x + b.width * offset, clientY: b.y + b.height * .9, button: 0 }));
    });
    assert.equal((await inkSnapshot(ids[0])).strokes.length, 3);
  });
  await step('refresh restores the same independent attempt and canvas without exposing old feedback', async () => {
    await page.locator('[name="reason"]').fill('先找同一主体的现期量与增长率，再列式。');
    const before = await draft(ids[0]), picture = digest(await inkSnapshot(ids[0]));
    await page.reload({ waitUntil: 'networkidle' });
    await navigatePractice(); await open(ids[0]);
    assert.equal((await draft(ids[0])).attemptId, before.attemptId);
    assert.equal(digest(await inkSnapshot(ids[0])), picture);
    assert.equal(await page.locator('[name="reason"]').inputValue(), '先找同一主体的现期量与增长率，再列式。');
    assert.doesNotMatch(await page.locator('.rw-workbench').innerText(), /唯一旧笔记标记|唯一解析标记|仅测试隐藏考点/);
  });
  await step('iPad landscape/portrait/split widths and iPhone widths do not overflow or lose ink', async () => {
    const snapshot = digest(await inkSnapshot(ids[0]));
    for (const [width, height] of [[1194, 834], [834, 1194], [768, 1024], [390, 844], [430, 932]]) {
      await page.setViewportSize({ width, height });
      await layout(`${width}px independent workbench`);
      assert.equal(digest(await inkSnapshot(ids[0])), snapshot);
      await page.screenshot({ path: `${outputDirectory}/workbench-${width}.png`, fullPage: false });
    }
    await page.setViewportSize({ width: 1194, height: 834 });
  });
  await step('submitted answer is frozen and independent evidence advances the original gate once', async () => {
    await button('commit').click(); await page.locator('.rw-result').waitFor();
    assert.match(await page.locator('.rw-result').innerText(), /本次 A.*正确答案 A/);
    assert.equal(await button('answer', ':enabled').count(), 0);
    const submitted = (await draft(ids[0])).committed;
    await page.reload({ waitUntil: 'networkidle' }); await navigatePractice(); await open(ids[0]);
    assert.equal(await button('answer', ':enabled').count(), 0);
    assert.deepEqual((await draft(ids[0])).committed, submitted);
    await page.locator('[name="canExplain"]').check();
    await saveAndWait(ids[0], 1);
    const saved = await archive(), q = saved.wrongQuestions.find(q => q.id === ids[0]);
    assert.equal(q.stage, 3); assert.equal(q.nextReview, '2026-12-05');
    const log = saved.reviewRecords.find(r => r.wqid === ids[0]);
    assert.equal(log.passed, true); assert.equal(log.preAnswerEvidence.reason, submitted.reason); assert.equal(log.ink.strokes.length, 3);
    assert.equal((await state()).records.length, 0, 'An original redo incorrectly counted as unseen training');
    await open(ids[0]);
    assert.notEqual((await draft(ids[0])).attemptId, submitted.attemptId);
    assert.equal(await inkSnapshot(ids[0]), null, 'A fresh attempt displayed previous handwriting');
    await closeModal();
  });
  await step('remembering the correct answer records the attempt but never advances mastery', async () => {
    await choose(ids[1], 'remembered');
    assert.equal(await page.locator('[name="canExplain"]').isDisabled(), true);
    await causeAndAction(); await saveAndWait(ids[1], 1);
    const saved = await archive(), q = saved.wrongQuestions.find(q => q.id === ids[1]), log = saved.reviewRecords.find(r => r.wqid === ids[1]);
    assert.equal(q.stage, 2); assert.equal(log.correct, true); assert.equal(log.passed, false); assert.equal(log.independent, false); assert.equal(log.answerMode, 'remembered');
  });
  await step('wrong redo requires concrete attribution and creates one linked improvement action', async () => {
    await choose(ids[2], 'independent', 'B');
    await button('save').click();
    assert.match(await page.locator('.rw-step .form-error').innerText(), /错因|慢因/);
    assert.equal((await archive()).reviewRecords.filter(r => r.wqid === ids[2]).length, 0);
    await causeAndAction(); await saveAndWait(ids[2], 1);
    const saved = await archive(), q = saved.wrongQuestions.find(q => q.id === ids[2]), log = saved.reviewRecords.find(r => r.wqid === ids[2]);
    assert.equal(q.stage, 2); assert.equal(q.nextReview, '2026-12-01'); assert.equal(log.passed, false);
    await until(async () => (await state()).reviews.some(r => r.legacyId === ids[2]), 'Linked improvement action was not persisted');
    const actions = (await state()).reviews.filter(r => r.legacyId === ids[2]);
    assert.equal(actions.length, 1); assert.match(actions[0].action, /先核对时间和主体/);
    assert.equal(actions[0].sourceAttemptId, log.attemptId);
    await open(ids[2]);
    assert.equal(await page.locator('.rw-previous-review,.rw-previous-ink').count(), 0);
    assert.doesNotMatch(await page.locator('.rw-workbench').innerText(), /先核对时间和主体/);
    await button('answer', '[data-answer="A"]').click();
    await page.locator('[name="mode"]').selectOption('independent');
    await page.locator('[name="reason"]').fill('本轮重新列式：120÷1.2=100。');
    await button('commit').click();
    await page.locator('.rw-old-notes summary').first().click();
    assert.match(await page.locator('.rw-old-notes').innerText(), /先核对时间和主体/);
    await closeModal();
  });
  await step('unknown standard answers remain pending and cannot pass a gate', async () => {
    await choose(ids[3]);
    assert.match(await page.locator('.rw-result').innerText(), /尚无有效标准答案/);
    await page.locator('[name="canExplain"]').check();
    assert.equal(await page.locator('[name="deep"]').isChecked(), false, 'Unknown answers must not force an invented error diagnosis');
    for (const [width, height] of [[834, 1194], [390, 844]]) {
      await page.setViewportSize({ width, height });
      const working=page.locator('[data-redo="pane"][data-pane="working"]');if(await working.isVisible())await working.click();
      await layout(`${width}px deep attribution`);
      await page.screenshot({ path: `${outputDirectory}/attribution-${width}.png`, fullPage: false });
    }
    await saveAndWait(ids[3], 1);
    const saved = await archive(), q = saved.wrongQuestions.find(q => q.id === ids[3]), log = saved.reviewRecords.find(r => r.wqid === ids[3]);
    assert.equal(q.stage, 2); assert.equal(log.answerNeedsReview, true); assert.equal(log.passed, false);
  });
  await step('real archive originals remain unchanged after synthetic practice; no browser errors', async () => {
    const saved = await archive(), originalIds = new Set(original.wrongQuestions.map(q => q.id));
    assert.equal(digest(saved.wrongQuestions.filter(q => originalIds.has(q.id))), digest(original.wrongQuestions));
    assert.equal(digest(saved.reviewRecords.slice(0, matchedOriginalLogs.length)), digest(matchedOriginalLogs));
    const images=await store.getImages([...new Set(Object.values(saved._images))]);assert.equal(digest(Object.fromEntries(Object.entries(saved._images).map(([key,id])=>[key,images[id]||id]))),digest(original._images));
    assert.deepEqual(errors, []);if(hasReal)assert.deepEqual(await readFile(backupPath),sourceBytes);
  });
  console.log(`PASS workbench browser checks; artifacts: ${outputDirectory}`);
} catch (error) {
  await page.screenshot({ path: `${outputDirectory}/failure.png`, fullPage: false }).catch(() => {});
  await writeFile(`${outputDirectory}/failure.txt`, `${error.stack}\nBrowser errors: ${errors.join("; ")}\n\n${await page.locator('body').innerText().catch(() => '')}`);
  console.error(`Workbench browser failure artifacts: ${outputDirectory}`);
  throw error;
} finally {
  await context.close(); await browser.close();
  await new Promise(resolve => server.close(resolve));
  await rm(dataDirectory, { recursive: true, force: true });
}
