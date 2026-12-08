import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { chromium, browserExecutable } from './browser-runtime.mjs';
import { createServer } from '../server.mjs';

const directory = await mkdtemp('/tmp/zhijin-redo-precheck-');
const server = createServer({ dataDirectory: directory });
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true, executablePath: browserExecutable() });
const page = await browser.newPage({ viewport: { width: 834, height: 1112 } });
const errors = [];
page.on('pageerror', error => errors.push(error.message));
page.setDefaultTimeout(12000);
await page.route('**/redo-precheck-harness', route => route.fulfill({ contentType: 'text/html', body: `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/redo-workbench.css"><dialog id="modal"></dialog><div id="result"></div><script type="module">
import { createRedoWorkbench } from '/redo-workbench.mjs';
const pixel = 'data:image/png;base64,iVBORw0KGgo=';
const base = { createdAt: '2026-11-28', paper: '自动初判验收卷', module: '资料分析', point: '比重', correctAnswer: 'A', myAnswer: 'B', stage: 2, status: '复习中', nextReview: '2026-01-01' };
window.raw = { wrongQuestions: [
  { ...base, id: 'whole', qno: 1, questionImageId: 'whole', options: ['', '', '', ''], regionReviewRequired: true },
  { ...base, id: 'gap', qno: 2, materialRequired: false, stem: '总量120分6组，每组多少？', options: ['20', '', '30', '36'] },
], reviewRecords: [], rescreenRecords: [], _images: { whole: pixel } };
window.calls = [];
window.workbench = createRedoWorkbench({
  getArchive: () => raw,
  openModal: (title, body) => { const d = document.querySelector('#modal'); d.innerHTML = '<h2>' + title + '</h2><div class="modal-body">' + body + '</div>'; if (!d.open) d.showModal(); },
  imageMarkup: (id, label) => id ? '<div class="test-image">' + label + '</div>' : '',
  notify: text => { document.querySelector('#result').textContent = text; },
  openQuestion: (id, options) => window.calls.push({ id, options }),
  onDraftChanged: () => {},
});
</script>` }));

const draft = id => page.evaluate(id => JSON.parse(localStorage.getItem(`zhijin.redo.draft.v1:${id}`)), id);
const redo = (action, extra = '') => page.locator(`[data-redo="${action}"]${extra}`);
async function answer(reason) {
  await redo('answer', '[data-answer="A"]').click();
  await page.locator('[name="mode"]').selectOption('independent');
  await page.locator('[name="reason"]').fill(reason);
  await redo('commit').click();
}
try {
  await page.goto(`${origin}/redo-precheck-harness`, { waitUntil: 'networkidle' });
  await page.evaluate(() => workbench.open(['whole']));
  await page.locator('.rw-workbench').waitFor();
  assert.equal(await page.locator('.rw-content-status').count(), 0, '整页兜底样张不应再强制确认');
  assert.equal(await page.locator('[name="contentChecked"]').count(), 0);
  assert.equal(await page.locator('[name="coverStem"]').count(), 0);
  assert.ok(await redo('repair').count() > 0, '补充材料应随时可主动触发');
  await answer('按整题原图逐项核对后计算。');
  await page.locator('.rw-result').waitFor();
  assert.equal((await draft('whole')).committed.contentComplete, true);
  console.log('PASS legacy whole-image question opens straight into redo and keeps full evidence');

  await page.evaluate(() => workbench.open(['gap']));
  assert.match(await page.locator('.rw-content-status').innerText(), /缺少选项 B/);
  assert.equal(await page.locator('[name="contentChecked"]').count(), 0);
  await answer('按已看到的三个选项核对计算。');
  await page.locator('.rw-result').waitFor();
  const committed = (await draft('gap')).committed;
  assert.equal(committed.contentComplete, false);
  assert.ok(committed.contentIssues.includes('缺少选项 B 的文字或图片'));
  console.log('PASS genuinely missing option shows a light hint and downgrades evidence after submit');

  await page.evaluate(() => { workbench.close(); localStorage.removeItem('zhijin.redo.draft.v1:gap'); workbench.open(['gap']); });
  await redo('repair').first().click();
  assert.deepEqual(await page.evaluate(() => window.calls.at(-1)), { id: 'gap', options: { section: 'material', returnTo: 'workbench' } });
  // 新语义：仅点补材料不再立即降级；未展开标准答案区 → 保持 independent。
  assert.notEqual((await draft('gap')).fields.mode, 'hinted');
  assert.ok(!(await draft('gap')).repairExposed);
  await page.evaluate(() => workbench.open(['gap']));
  await page.locator('.rw-workbench').waitFor();
  await answer('只补题面、未看答案，仍按独立提交。');
  assert.equal((await draft('gap')).committed.mode, 'independent');
  console.log('PASS repair alone keeps independent until standard answer is viewed');

  // 确实看过答案后由 markAnswerViewed 降级；commit 的独立提交守卫仍拦截。
  await page.evaluate(() => { workbench.close(); localStorage.removeItem('zhijin.redo.draft.v1:gap'); workbench.open(['gap']); workbench.markAnswerViewed('gap'); });
  assert.equal((await draft('gap')).fields.mode, 'hinted');
  assert.equal((await draft('gap')).repairExposed, true);
  await page.evaluate(() => workbench.open(['gap']));
  await page.locator('.rw-workbench').waitFor();
  await answer('看过答案后仍想按独立提交。');
  await page.locator('.rw-step .form-error').filter({ hasText: '打开过题目编辑' }).waitFor();
  assert.deepEqual(errors, []);
  console.log('PASS answerViewed-driven downgrade keeps anti-cheat guard, no page errors');
} finally {
  await browser.close();
  server.close();
}
