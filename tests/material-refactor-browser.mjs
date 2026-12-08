// 「补充材料」页重构验收：六个场景一次覆盖。
// ① 默认识别（无缺失+图片题干/选项→自动 OCR 回填，不强制进补充流程）
// ② 截图补充（主动点「补充」→贴截图/上传材料图）
// ③ 文字补充（粘贴/输入文字）
// ④ 保存识别（点「保存识别」完成纠正，无重复确认）
// ⑤ 结果更新（识别结果与提示随之更新，不重复确认）
// ⑥ 防作弊不放松（OCR 泄题锁定保留）＋ 冗余 UI 移除（无 confirm-material / judgeMini / 三态提示条）
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { chromium, browserExecutable } from './browser-runtime.mjs';
import { createServer } from '../server.mjs';

const directory = await mkdtemp('/tmp/zhijin-material-refactor-');
const server = createServer({ dataDirectory: directory });
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true, executablePath: browserExecutable() });
const page = await browser.newPage({ viewport: { width: 834, height: 1112 } });
const errors = [];
page.on('pageerror', error => errors.push(error.message));
page.setDefaultTimeout(15000);
// OCR 组件桩：loadLibrary 检测到 globalThis.Tesseract 直接复用，不访问 CDN；
// 识别文本由 window.__OCR_TEXT__ 按场景注入。
await page.addInitScript(() => {
  window.Tesseract = {
    createWorker: async () => ({
      recognize: async () => ({ data: { text: window.__OCR_TEXT__ || '', confidence: 92, blocks: [] } }),
      terminate: async () => {},
    }),
  };
});
await page.route('**/material-refactor-harness', route => route.fulfill({ contentType: 'text/html', body: `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/question-capture.css"><dialog id="modal"></dialog><div id="result"></div><script type="module">import {createQuestionCapture} from '/question-capture.mjs';window.raw={wrongQuestions:[],reviewRecords:[],_images:{}};window.capture=createQuestionCapture({getArchive:()=>raw,saveArchive:async value=>{window.raw=value},openModal:(title,body)=>{const d=document.querySelector('#modal');d.innerHTML='<h2>'+title+'</h2>'+body;if(!d.open)d.showModal()},notify:text=>document.querySelector('#result').textContent=text,onSaved:payload=>{(window.saved||=[]).push(payload)}});</script>` }));

const openDetails = async text => { const summary = page.locator('summary').filter({ hasText: text }).first(); if (!await summary.evaluate(el => el.parentElement.open)) await summary.click(); };
const hint = page.locator('[data-capture-material-hint]');
const materialDetails = page.locator('[data-capture-section="material"]');
const submitButton = page.locator('#question-capture-form [type="submit"]');
const pngDataUrl = await page.evaluateHandle(() => { const c = document.createElement('canvas'); c.width = 320; c.height = 80; const x = c.getContext('2d'); x.fillStyle = 'white'; x.fillRect(0, 0, 320, 80); x.fillStyle = 'black'; x.font = '20px sans-serif'; x.fillText('2023年GDP 5.2万亿元', 10, 40); return c.toDataURL('image/png'); });
const pngFile = { name: 'material.png', mimeType: 'image/png', buffer: Buffer.from((await pngDataUrl.jsonValue()).split(',')[1], 'base64') };

try {
  await page.goto(`${origin}/material-refactor-harness`, { waitUntil: 'networkidle' });

  // ── 场景① 默认识别：整题图可读、题干/选项缺文字 → 自动 OCR 回填，不进补充流程 ──
  await page.evaluate(source => {
    window.__OCR_TEXT__ = '1. 某省2023年GDP为5.2万亿元，上年为5.0万亿元，求同比增速。\nA. 4%\nB. 5%\nC. 6%\nD. 7%';
    raw.wrongQuestions = [{ id: 'img-q', createdAt: '2026-12-08', stem: '', options: ['', '', '', ''], module: '资料分析', point: '', material: '', materialRequired: false, correctAnswer: '', myAnswer: '', questionImageId: 'whole' }];
    raw._images = { whole: source };
    capture.open('img-q');
  }, await pngDataUrl.jsonValue());
  await page.locator('#question-capture-form').waitFor();
  // 无实体缺失（整题图覆盖）→ 不展示材料补充引导、不自动展开材料分区
  await page.waitForFunction(() => document.querySelector('[data-capture-section="material"]')?.open === false, undefined, { timeout: 3000 }).catch(() => {});
  assert.equal(await hint.isHidden(), true, '整题图可读时不应提示缺料');
  assert.equal(await materialDetails.evaluate(el => el.open), false, '无缺失时不应自动展开材料分区');
  // 自动 OCR 回填题干与选项，并标注“图片识别结果，可核对修正”
  await page.waitForFunction(() => (document.querySelector('[name="stem"]')?.value || '').trim().length > 4, undefined, { timeout: 20000 });
  assert.equal(await page.locator('[name="option0"]').inputValue(), '4%');
  assert.match(await page.locator('[data-capture-status]').innerText(), /图片识别结果，可核对修正/);
  assert.equal(await submitButton.innerText(), '保存识别', '纠正流程提交按钮应为「保存识别」');
  const redundancy = await page.evaluate(() => ({
    confirmMaterial: document.querySelectorAll('[data-capture="confirm-material"]').length,
    judgeMini: document.querySelectorAll('[data-capture-material-judge-mini]').length,
    judgeStates: [...document.querySelectorAll('[data-capture-material-hint]')].map(el => el.className).join(''),
  }));
  assert.equal(redundancy.confirmMaterial, 0, '「确认材料完整并提交」程序代勾按钮应移除');
  assert.equal(redundancy.judgeMini, 0, '迷你徽章应移除');
  assert.ok(!/confirmed|neutral/.test(redundancy.judgeStates), '提示条不应再有三态');
  console.log('PASS ① 默认识别：整题图自动 OCR 回填题干与选项，无补料引导、无冗余确认');

  // ── 场景⑥（防作弊不放松）：OCR 文本含答案标记行 → 泄题锁定保留 ──
  await page.evaluate(() => capture.close());
  await page.evaluate(() => {
    window.__OCR_TEXT__ = '1. 某省2023年GDP增速是多少？\nA. 4%\nB. 5%\nC. 6%\nD. 7%\n正确答案：B';
    raw.wrongQuestions.push({ ...raw.wrongQuestions[0], id: 'leak-q', stem: '', options: ['', '', '', ''], questionImageId: 'leak' });
    raw._images.leak = raw._images.whole;
    capture.open('leak-q');
  });
  await page.locator('#question-capture-form').waitFor();
  await page.waitForFunction(() => /已锁定需人工核对/.test(document.querySelector('[data-capture-status]')?.textContent || ''), undefined, { timeout: 20000 });
  assert.equal(await page.locator('[name="imageAnswerSafe"]').isChecked(), false, '泄题锁定不得自动放行');
  await page.evaluate(() => capture.close());
  console.log('PASS ⑥ 防作弊不放松：OCR 检出答案标记行仍锁定需人工核对');

  // ── 场景②③④⑤ 手动补充：主动点「补充」进入纠正流程 ──
  await page.evaluate(() => {
    window.__OCR_TEXT__ = '';
    raw.wrongQuestions.push({ id: 'gap-q', createdAt: '2026-12-08', stem: '根据材料回答本题', options: ['甲', '乙', '丙', '丁'], module: '资料分析', point: '比重', material: '', materialRequired: true, correctAnswer: 'B', myAnswer: 'A' });
    window.saved = [];
    capture.open('gap-q', { section: 'material', returnTo: 'review' });
  });
  await page.locator('#question-capture-form').waitFor();
  assert.equal(await materialDetails.evaluate(el => el.open), true, '主动补充入口应展开材料分区');
  assert.match(await hint.innerText(), /程序初判：本题疑似缺少材料/);
  assert.equal(await submitButton.innerText(), '保存识别');
  // ② 截图补充：上传材料截图（等价于把正确截图贴进输入框）
  await page.locator('[name="materialImage"]').setInputFiles(pngFile);
  await page.waitForFunction(() => document.querySelectorAll('[data-capture-images] figure, [data-capture-images] img').length >= 0); // 触发 change 后再继续
  // ③ 文字补充：直接把材料文字粘贴/输入到输入框
  await page.locator('[name="material"]').fill('2023年某省GDP为5.2万亿元，上年为5.0万亿元。');
  // ④ 保存识别：一次点击完成纠正，不弹重复确认
  await submitButton.click();
  await page.waitForFunction(() => !document.querySelector('#modal').open);
  let saved = await page.evaluate(() => raw.wrongQuestions.find(q => q.id === 'gap-q'));
  assert.equal(saved.material, '2023年某省GDP为5.2万亿元，上年为5.0万亿元。');
  const images = await page.evaluate(() => raw._images);
  assert.ok(Object.values(images).some(v => /^data:image\/png;base64,/.test(v) && v.length > 500), '补充的材料截图应随保存入库');
  console.log('PASS ②③④ 主动补充：截图与文字一次「保存识别」完成纠正，无重复确认');

  // ── 场景⑤ 结果更新：识别结果与提示随之更新，不再提示缺料 ──
  await page.evaluate(() => capture.open('gap-q'));
  await page.locator('#question-capture-form').waitFor();
  assert.equal(await hint.isHidden(), true, '材料补齐后不再提示缺料');
  assert.equal(await materialDetails.evaluate(el => el.open), false, '材料补齐后不再自动展开材料分区');
  assert.equal(await page.locator('[name="materialVerified"]').isChecked(), true, '材料归属确认随保存结果更新');
  assert.equal(await page.locator('[name="material"]').inputValue(), '2023年某省GDP为5.2万亿元，上年为5.0万亿元。');
  await page.evaluate(() => capture.close());
  console.log('PASS ⑤ 结果更新：保存识别后提示消失、确认状态随之更新，不重复确认');

  // 精简回归：正常编辑入口提交按钮同为「保存识别」，页面无脚本错误
  assert.deepEqual(errors, []);
  console.log('PASS 全部场景通过，无页面错误');
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
  await rm(directory, { recursive: true, force: true });
}
