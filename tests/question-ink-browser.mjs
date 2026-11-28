import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { chromium } from '/Users/jens/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs';
import { createServer } from '../server.mjs';

const dataDirectory = await mkdtemp('/tmp/zhijin-question-ink-');
const server = createServer({ dataDirectory });
let browser;
const picture = '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="220"><rect width="600" height="220" fill="#eef4ee"/><path d="M70 170V70h70v100m60 0V100h70v70m60 0V30h70v140" fill="#6f927c"/></svg>';
const fixture = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/redo-workbench.css"><link rel="stylesheet" href="/question-ink.css"><style>body{margin:0;padding:16px;background:#f5f7f3}.harness{height:calc(100dvh - 32px);overflow:auto;max-width:650px;background:white;margin:auto;padding:14px;box-sizing:border-box;--question-ink-top:0px}.qi-paper .rw-option-button{border:1px solid #cdd7ce;border-radius:8px}.marker{white-space:nowrap}.harness h3{font-size:15px}</style><main class="harness"><div id="surface"><details class="rw-material-section" open><summary>材料</summary><div class="rw-material">${'2025年某地区旅游数据，本题为批注功能测试。'.repeat(15)}<span class="marker" id="mark-material">材料时间单位</span></div><div class="rw-source-image"><img src="/late-question-ink.svg" alt="材料柱状图"></div></details><section class="rw-document-section"><h3>题干</h3><div class="rw-stem">根据材料，<span class="marker" id="mark-stem">哪个指标变化最大？</span>${'请核对材料中的时间和单位。'.repeat(8)}</div></section><section class="rw-document-section"><h3>完整选项</h3><div class="rw-answer-row">${['A','B','C','D'].map((letter,index)=>`<button type="button" class="rw-option-button" data-answer="${letter}"><b class="rw-option-letter">${letter}</b><span class="rw-option-content">${index === 1 ? '<span class="marker" id="mark-option">选项同比增量</span>' : '所给指标的原始数据'}${' · 同一主体，同一时间'.repeat(3)}</span></button>`).join('')}</div></section></div></main><script type="module">import {createQuestionInk} from '/question-ink.mjs';window.selected='';window.originalOption=document.querySelector('[data-answer=A]');document.querySelector('#surface').addEventListener('click',e=>{const b=e.target.closest('[data-answer]');if(b)window.selected=b.dataset.answer});window.changes=[];window.mount=(options={})=>{window.ink?.destroy();window.ink=createQuestionInk(document.querySelector('#surface'),{key:'fixture:attempt-1',onChange:s=>changes.push(s),...options})};mount();</script>`;

try {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  browser = await chromium.launch({ headless: true, executablePath: existsSync(chromium.executablePath()) ? chromium.executablePath() : '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
  const page = await browser.newPage({ viewport: { width: 1194, height: 834 }, hasTouch: true });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(10000);
  await page.route('**/question-ink-harness', route => route.fulfill({ contentType: 'text/html', body: fixture }));
  let releasePicture;
  const pendingPicture = new Promise(resolve => { releasePicture = resolve; });
  await page.route('**/late-question-ink.svg', async route => { await pendingPicture; await route.fulfill({ contentType: 'image/svg+xml', body: picture }); });
  await page.goto(`http://127.0.0.1:${server.address().port}/question-ink-harness`, { waitUntil: 'domcontentloaded' });
  const action = (name, value = '') => page.locator(`[data-question-ink="${name}"]${value ? `[data-value="${value}"]` : ''}`);
  await action('mode').waitFor();
  assert.equal(await action('mode').isDisabled(), true, 'Do not capture coordinates while images are still loading');
  releasePicture();
  await page.waitForFunction(() => !document.querySelector('[data-question-ink="mode"]').disabled);
  assert.equal(await page.evaluate(() => document.querySelector('[data-answer=A]') === window.originalOption), true, 'Keep actual question DOM and its event listeners');
  await page.locator('[data-answer=A]').click();
  assert.equal(await page.evaluate(() => window.selected), 'A');
  console.log('PASS image loading gates annotation; original material, stem and option DOM remain selectable');

  await action('mode').click();
  const anchors = ['mark-material', 'mark-stem', 'mark-option'];
  const offsets = [];
  for (const id of anchors) {
    await page.locator(`#${id}`).scrollIntoViewIfNeeded();
    offsets.push(await page.evaluate(id => {
      const anchor = document.getElementById(id).getBoundingClientRect(), overlay = document.querySelector('.qi-overlay');
      const x = anchor.left + 8, y = anchor.top + 8;
      const event = (type, clientX) => overlay.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 91, pointerType: 'pen', pressure: .7, clientX, clientY: y, buttons: type === 'pointerup' ? 0 : 1, button: 0 }));
      event('pointerdown', x); event('pointermove', x + 20); event('pointerup', x + 20);
      return { x: 8 / anchor.width, y: 8 / anchor.height };
    }, id));
  }
  await page.waitForFunction(() => document.querySelectorAll('.qi-overlay path').length === 3);
  assert.equal(await page.evaluate(() => ink.getSnapshot().strokes.length), 3);
  await page.locator('[data-answer=B]').scrollIntoViewIfNeeded();
  const b = await page.locator('[data-answer=B]').boundingBox();
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  assert.equal(await page.evaluate(() => window.selected), 'A', 'Drawing cannot accidentally choose an option');
  await action('undo').click();
  assert.equal(await page.evaluate(() => ink.getSnapshot().strokes.length), 3);
  console.log('PASS pen annotations cover material, stem and options; drawing does not select an answer');

  async function verifyAlignment(label) {
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const positions = await page.evaluate(ids => {
      const paths = [...document.querySelectorAll('.qi-overlay path')];
      return ids.map((id, index) => {
        const box = document.getElementById(id).getBoundingClientRect(), path = paths[index];
        const point = path.getPointAtLength(0).matrixTransform(path.getScreenCTM());
        return { x: (point.x - box.left) / box.width, y: (point.y - box.top) / box.height };
      });
    }, anchors);
    for (let index = 0; index < positions.length; index++) {
      assert.ok(Math.abs(positions[index].x - offsets[index].x) < .002, `${label} x drift: ${JSON.stringify(positions)}`);
      assert.ok(Math.abs(positions[index].y - offsets[index].y) < .015, `${label} y drift: ${JSON.stringify(positions)}`);
    }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${label}: no page overflow`);
  }
  await verifyAlignment('tablet landscape');
  for (const [width, height] of [[390,844], [844,390], [834,1112]]) {
    await page.setViewportSize({ width, height });
    await page.locator('#mark-option').scrollIntoViewIfNeeded();
    await verifyAlignment(`${width} × ${height}`);
  }
  await action('zoom-in').click(); await action('zoom-in').click();
  await page.locator('.qi-viewport').evaluate(el => { el.scrollLeft = 180; });
  await verifyAlignment('zoom and horizontal pan');
  await action('mode').click();
  await page.locator('[data-answer=C]').click();
  assert.equal(await page.evaluate(() => window.selected), 'C');
  await verifyAlignment('return to answering');
  console.log('PASS scrolling, phone rotation, tablet resize, zoom/pan and read/write mode preserve ink alignment');

  const saved = await page.evaluate(() => ink.getSnapshot());
  await page.evaluate(() => mount());
  await page.waitForFunction(() => document.querySelectorAll('.qi-overlay path').length === 3);
  assert.deepEqual(await page.evaluate(() => ink.getSnapshot()), saved);
  await verifyAlignment('restored same attempt');
  await page.evaluate(() => mount({ key: 'fixture:attempt-2' }));
  assert.equal(await page.evaluate(() => ink.hasInk()), false);
  await page.evaluate(snapshot => mount({ key: 'fixture:remote-attempt', initialSnapshot: snapshot }), saved);
  await page.waitForFunction(() => document.querySelectorAll('.qi-overlay path').length === 3);
  await verifyAlignment('cross-device snapshot');
  console.log('PASS same-attempt local restore and remote snapshot restore; new attempt starts without old ink');

  await action('mode').click();
  await action('clear').click();
  assert.equal(await page.evaluate(() => ink.hasInk()), false);
  await action('undo').click();
  assert.equal(await page.evaluate(() => ink.getSnapshot().strokes.length), 3);
  await action('redo').click();
  assert.equal(await page.evaluate(() => ink.hasInk()), false);
  await action('undo').click();
  await action('tool','eraser').click();
  await page.locator('#mark-stem').scrollIntoViewIfNeeded();
  await page.evaluate(() => {
    const overlay = document.querySelector('.qi-overlay'), path = overlay.querySelectorAll('path')[1], point = path.getPointAtLength(0).matrixTransform(path.getScreenCTM());
    for (const type of ['pointerdown','pointerup']) overlay.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 92, pointerType: 'pen', clientX: point.x, clientY: point.y, button: 0 }));
  });
  assert.equal(await page.evaluate(() => ink.getSnapshot().strokes.length), 2);
  await action('undo').click();
  assert.equal(await page.evaluate(() => ink.getSnapshot().strokes.length), 3);
  await action('tool','highlighter').click(); await action('color','#cf4141').click(); await action('width','7').click();
  await page.evaluate(() => {
    const overlay = document.querySelector('.qi-overlay'), box = document.querySelector('.qi-paper').getBoundingClientRect();
    const event = (type, pointerType) => overlay.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 94, pointerType, clientX: box.left + 40, clientY: box.top + 25, button: 0 }));
    event('pointerdown','touch'); event('pointerup','touch');
  });
  assert.equal(await page.evaluate(() => ink.getSnapshot().strokes.length), 3, 'Default touch should not draw');
  await action('finger').click();
  await page.evaluate(() => {
    const overlay = document.querySelector('.qi-overlay'), box = document.querySelector('.qi-paper').getBoundingClientRect();
    for (const type of ['pointerdown','pointerup']) overlay.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 94, pointerType: 'touch', clientX: box.left + 40, clientY: box.top + 25, button: 0 }));
  });
  const last = await page.evaluate(() => ink.getSnapshot().strokes.at(-1));
  assert.equal(last.tool, 'highlighter'); assert.equal(last.color, '#cf4141'); assert.equal(last.width, 7);
  console.log('PASS clear/undo/redo, whole-stroke eraser, highlighter/color/width and explicit finger drawing');

  const changedBefore = await page.evaluate(() => changes.length);
  await page.evaluate(snapshot => mount({ key: 'read-only-preview', initialSnapshot: snapshot, readOnly: true }), saved);
  await page.waitForFunction(() => document.querySelectorAll('.qi-overlay path').length === 3);
  assert.equal(await action('mode').isVisible(), false);
  await page.evaluate(() => ink.setAnnotating(true));
  assert.equal(await page.locator('.qi-root').evaluate(el => el.classList.contains('qi-annotating')), false);
  await action('zoom-in').click();
  assert.equal(await page.evaluate(() => localStorage.getItem('zhijin.question-ink.v1:read-only-preview')), null);
  assert.equal(await page.evaluate(() => changes.length), changedBefore);
  await page.evaluate(() => ink.destroy());
  assert.equal(await page.locator('.qi-toolbar').count(), 0);
  assert.equal(await page.evaluate(() => document.querySelector('[data-answer=A]') === originalOption), true);
  assert.deepEqual(errors, []);
  console.log('PASS read-only history never writes a draft; teardown restores original question nodes; no browser errors');
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
  await rm(dataDirectory, { recursive: true, force: true });
}
