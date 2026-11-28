import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { chromium } from '/Users/jens/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs';
import { createServer } from '../server.mjs';
import { LocalStore } from '../backend/local-store.mjs';

const pixel = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2ioAAAAASUVORK5CYII=';
const original = { version: '4.1.3', wrongQuestions: [1, 2].map(n => ({
  id: `attachment-${n}`, createdAt: '2026-09-01', module: '资料分析', point: '基期量', paper: '测试题', qno: String(n),
  stem: '测试题干', material: '测试材料', options: ['甲', '乙', '丙', '丁'], correctAnswer: 'A', myAnswer: 'B',
  cause: '自定义错因', calcCause: '', notes: ['原笔记'], steps: { time: '上年', subject: '测试主体', qtype: '基期量' },
  status: '复习中', stage: 2, nextReview: '2026-11-20', materialImageId: 'material-old', stemImageId: 'stem-old',
  noteImageIds: { 0: 'note-old' }, optionImageIds: { A: 'option-old', B: 'missing-option' },
})), reviewRecords: [], rescreenRecords: [], findRecords: [], trainRecords: [],
  _images: { 'material-old': pixel, 'stem-old': pixel, 'note-old': pixel, 'option-old': pixel }, _imgCount: 4 };
const directory = await mkdtemp('/tmp/zhijin-addition-test-'), store = new LocalStore(directory);
const server = createServer({ dataDirectory: directory });
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const browser = await chromium.launch({ headless: true, executablePath: existsSync(chromium.executablePath()) ? chromium.executablePath() : '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
const page = await browser.newPage({ viewport: { width: 834, height: 1112 } });
const base = `http://127.0.0.1:${server.address().port}`, errors = [];
page.on('pageerror', error => errors.push(error.message));
page.setDefaultTimeout(10000);
const action = name => page.locator(`[data-action="study:${name}"]`);
const archive = async () => (await store.get('local-user', 'legacy')).archive;
const waitFor = async (predicate, message) => {
  for (let i = 0; i < 100; i++) { if (await predicate()) return; await new Promise(resolve => setTimeout(resolve, 50)); }
  throw Error(message);
};
const close = async () => { if (await page.locator('#modal').evaluate(el => el.open)) await page.locator('#modal [data-action="close"]').first().click(); };
try {
  await page.clock.install({ time: new Date('2026-11-28T04:00:00Z') });
  await page.goto(base, { waitUntil: 'networkidle' });
  await page.locator('#legacy-input').setInputFiles({ name: 'fixture.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(original)) });
  await page.locator('[data-action="confirm-legacy"]').click();
  await waitFor(async () => (await archive())?.wrongQuestions?.length === 2, 'Archive import failed');
  await page.goto(`${base}/#practice`, { waitUntil: 'networkidle' });

  await action('edit-question').first().click();
  const png = { name: 'attachment.png', mimeType: 'image/png', buffer: Buffer.from(pixel.split(',')[1], 'base64') };
  await page.locator('[name="materialImage"]').setInputFiles(png);
  await page.locator('[name="noteImages"]').setInputFiles(png);
  await page.locator('#study-question-form [type="submit"]').click();
  await waitFor(async () => (await archive()).wrongQuestions[0].materialImageIds?.length === 1, 'New material attachment was not saved');
  const saved = await archive(), q = saved.wrongQuestions[0];
  assert.equal(q.materialImageId, 'material-old');
  assert.equal(q.stemImageId, 'stem-old');
  assert.equal(q.noteImageIds[0], 'note-old');
  assert.equal(Object.values(q.noteImageIds).length, 2);
  assert.ok(saved._images[q.materialImageIds[0]]);
  assert.ok(saved._images[q.noteImageIds[1]]);
  assert.deepEqual(q.optionImageIds, original.wrongQuestions[0].optionImageIds);
  for (const [id, image] of Object.entries(original._images)) assert.equal(saved._images[id], image);
  assert.equal(Object.keys(saved._images).length, 6);
  console.log('PASS appended material/note images preserve original references and image bytes');

  await action('original').first().click();
  assert.equal(await page.locator('#modal img[alt="材料图片"]').count(), 2);
  assert.equal(await page.locator('#modal img[alt="选项A图片"]').count(), 1);
  assert.equal(await page.locator('#modal img[alt="复盘笔记图片"]').count(), 0);
  assert.match(await page.locator('#modal').innerText(), /missing-option/);
  await action('choose-answer').filter({ hasText: /^A/ }).click();
  await page.locator('[name="original-answer"]').selectOption('B');
  await action('reveal-original').click();
  assert.match(await page.locator('#modal').innerText(), /本次选择 B/);
  assert.equal(await page.locator('[name="cause"]').inputValue(), '自定义错因');
  assert.equal(await page.locator('#modal img[alt="复盘笔记图片"]').count(), 2);
  assert.match(await page.locator('#modal').innerText(), /时间条件：上年/);
  await close();
  await page.locator('[name="queue-mode"]').selectOption('rescreen');
  await action('queue-start').click();
  await action('skip-original').click();
  await action('choose-answer').filter({ hasText: /^A/ }).click();
  await action('reveal-original').click();
  await page.locator('[name="independent"]').check();
  await page.locator('[name="explanation"]').fill('先定位时间，再按主体选择原数据。');
  await page.locator('#study-original-form [type="submit"]').click();
  await waitFor(async () => (await archive()).rescreenRecords.length === 1, 'Skipping reset rescreen mode');
  assert.equal((await archive()).reviewRecords.length, 0);
  assert.equal((await archive()).wrongQuestions[1].stage, 2);
  assert.equal((await archive()).wrongQuestions[1].nextReview, '2026-11-20');
  console.log('PASS answer correction, custom cause, image reveal and rescreen skip preserve semantics');

  await action('find').click();
  await page.locator('#drill-countdown').waitFor();
  await page.clock.fastForward(10000);
  assert.match(await page.locator('#drill-countdown').innerText(), /20/);
  for (let index = 0; index < 5; index++) {
    await page.clock.fastForward(index ? 30000 : 20000);
    assert.match(await page.locator('#drill-result').innerText(), /本题超时/);
    assert.equal(await page.locator('[data-action="study:drill-answer"]:disabled').count(), 4);
    await page.evaluate(() => { const button = document.querySelector('[data-action="study:drill-next"]'); button.click(); button.click(); });
  }
  await waitFor(async () => (await archive()).findRecords.length === 1, 'Timed-out finding group was not saved');
  const result = (await archive()).findRecords[0];
  assert.equal(result.correct, 0); assert.equal(result.total, 5); assert.equal(result.seconds, 150);
  assert.equal(result.results.length, 5); assert.ok(result.results.every(item => item.timedOut === true));
  await close();
  await action('find').click();await page.locator('#drill-countdown').waitFor();
  await close();await action('add-question').first().click();
  await page.clock.fastForward(31000);
  assert.equal(await page.locator('#study-question-form').count(), 1);
  assert.equal((await archive()).findRecords.length, 1);
  await close();await action('find').click();await page.locator('#drill-countdown').waitFor();
  await page.evaluate(() => document.querySelector('[data-action="study:add-question"]').click());
  await page.clock.fastForward(31000);
  assert.equal(await page.locator('#study-question-form').count(), 1);
  assert.equal((await archive()).findRecords.length, 1);
  console.log('PASS visible countdown, automatic timeout, one submission and modal cancellation');

  await close();await page.goto(`${base}/#records`, { waitUntil: 'networkidle' });
  await action('batch').first().click();
  await page.locator('#study-batch-source [name="source"]').fill('批量测试来源');
  await page.locator('#study-batch-source [name="text"]').fill('模块\t题量\t答对\t分钟\n资料分析\t20\t17\t25\n言语理解\t30\t21\t28');
  await page.locator('#study-batch-source [type="submit"]').click();
  await page.locator('[name="1:selected"]').uncheck();
  assert.equal(await page.locator('[name="1:unanswered"]').isDisabled(), true);
  await page.locator('[name="0:module"]').selectOption('整卷模考');
  assert.equal(await page.locator('[name="0:paperScore"]').isVisible(), true);
  assert.equal(await page.locator('[name="0:paperScore"]').isDisabled(), false);
  for (const [name, value] of [['0:unanswered', '0'], ['0:guesses', '0'], ['0:paperScore', '70'], ['0:scoreSource', '已核对实际报告']])
    await page.locator(`[name="${name}"]`).fill(value);
  await page.locator('#study-batch-confirm [type="submit"]').click();
  await waitFor(async () => page.evaluate(() => JSON.parse(localStorage.getItem('zhijin.study.v1'))?.records?.length === 1), 'Unchecked incomplete candidate blocked batch save');
  const rows = await page.evaluate(() => JSON.parse(localStorage.getItem('zhijin.study.v1')).records);
  assert.equal(rows[0].module, '整卷模考');assert.equal(rows[0].paperScore, 70);
  assert.deepEqual(errors, []);
  console.log('PASS unchecked candidates and dynamically corrected whole-paper fields');
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
  await rm(directory, { recursive: true, force: true });
}
