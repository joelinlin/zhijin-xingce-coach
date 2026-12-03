import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { layoutRows, ocrLayoutItems, planQuestionRegions, answerLine, footerLine,
  scanAnswerMarkers, splitScreenshotQuestions, cropQuestionRegions } from '../dist/question-layout.mjs';
import { resolveQuestionContent } from '../dist/question-content.mjs';

const item = (text, y, x = 20, w = 200) => ({ text, x0: x, y0: y, x1: x + w, y1: y + 15 });
const page = (items, id = 'page') => ({ id, width: 600, height: 800, items });
// 区域 bottom 换算回像素：rect.y/rect.height 是页面百分比。
const bottomPx = (region, pageHeight = 800) => (region.rect.y + region.rect.height) * pageHeight / 100;
const src = name => fs.readFileSync(new URL(`../dist/${name}`, import.meta.url), 'utf8');

// ---------------- 基线 6 条（不回归） ----------------
test('single image with multiple questions yields separate bounds and excludes answer lines', () => {
  const p = page([item('1. 选择合适的图形', 50), ...Array.from('ABCD', (l, i) => item(l + '.', 180, 20 + i * 140, 20)), item('正确答案：B', 340), item('2. 另一道图形题', 430), ...Array.from('ABCD', (l, i) => item(l + '.', 550, 20 + i * 140, 20))]);
  const plans = planQuestionRegions([p], [{ qno: '1', stem: '选择合适的图形' }, { qno: '2', stem: '另一道图形题' }]);
  assert.equal(plans.length, 2); assert.equal(plans[0].regions.filter(r => r.target.startsWith('option')).length, 4);
  const whole = plans[0].regions.find(r => r.target === 'whole');
  assert.ok(whole.rect.y + whole.rect.height < 340 / 8); assert.ok(plans[1].regions[0].rect.y > 50);
  const options = plans[0].regions.filter(r => r.target.startsWith('option'));
  for (let i = 0; i < 3; i++) assert.ok(options[i].rect.x + options[i].rect.width <= options[i + 1].rect.x + .01);
});
test('cross-page options remain attached to the same question and not the next one', () => {
  const pages = [page([item('1. 题干跨页', 600), item('A. 一', 660), item('B. 二', 720)], 'p1'), page([item('C. 三', 50), item('D. 四', 120), item('2. 新题', 260), item('A. 甲', 310)], 'p2')];
  const regions = planQuestionRegions(pages, [{ qno: '1', stem: '题干跨页' }])[0].regions;
  assert.equal(regions.find(r => r.target === 'optionC').page.id, 'p2');
  assert.ok(regions.find(r => r.target === 'optionD').rect.y + regions.find(r => r.target === 'optionD').rect.height < 260 / 8);
});
test('material is shared only when explicit question range matches', () => {
  const p = page([item('根据以下资料，回答1-2题', 20), item('某市统计表', 80), item('1. 第一题', 200), item('A. 甲 B. 乙 C. 丙 D. 丁', 250), item('2. 第二题', 400), item('A. 甲 B. 乙 C. 丙 D. 丁', 450), item('3. 独立题', 600)]);
  const results = planQuestionRegions([p], [{ qno: '1', stem: '第一题' }, { qno: '2', stem: '第二题' }, { qno: '3', stem: '独立题' }]);
  assert.deepEqual(results[0].regions.find(r => r.target === 'material')?.rect, results[1].regions.find(r => r.target === 'material')?.rect);
  assert.ok(results[0].regions.some(r => r.target === 'material'));
  assert.equal(results[2].regions.some(r => r.target === 'material'), false);
});
test('unresolved duplicate numbers are not silently paired', () => {
  const result = planQuestionRegions([page([item('1. 甲题', 40), item('1. 乙题', 400)])], [{ qno: '1', stem: '无法对齐的题干' }])[0];
  assert.equal(result.regions.length, 0);
});
test('OCR hierarchy is converted to positioned words and ordered rows', () => {
  const items = ocrLayoutItems([{ paragraphs: [{ lines: [{ words: [{ text: '1.', bbox: { x0: 10, y0: 50, x1: 20, y1: 65 } }, { text: '图形题', bbox: { x0: 30, y0: 50, x1: 80, y1: 65 } }] }] }] }]);
  assert.equal(items.length, 2); assert.equal(layoutRows(items)[0].text, '1. 图形题');
});
test('no layout coordinates means no fabricated crop', () => {
  assert.deepEqual(planQuestionRegions([page([])], [{ stem: 'OCR文字但没有坐标' }])[0].regions, []);
});

// ---------------- N-3 八条验收断言 ----------------

// 断言 1：整页截图含 2 道题 + 答案区 → 自动切出 2 个候选题且题号边界正确。
test('N3-1 整页截图自动切出 2 个候选题且题号边界正确', () => {
  const rows = [item('1. 选择合适的图形', 50), ...Array.from('ABCD', (l, i) => item(l + '.', 180, 20 + i * 140, 20)),
    item('正确答案：B', 340), item('2. 另一道图形题', 430), ...Array.from('ABCD', (l, i) => item(l + '.', 550, 20 + i * 140, 20))];
  const split = splitScreenshotQuestions(rows, 800);
  assert.equal(split.questions.length, 2, '候选数应等于题数');
  assert.deepEqual(split.questions.map(q => q.qno), ['1', '2'], '题号边界应按题号行切出');
  assert.equal(split.questions[0].y0, 50);
  assert.equal(split.questions[1].y0, 430);
  assert.equal(split.questions[0].options.length, 4, '每题应切出四个选项');
  assert.equal(split.answerDetected, true, '答案标记行应被代码检出');
  assert.ok(split.questions[0].crop.y1 <= 340, '8px 余量不得越过答案行顶（零泄题）');
});

// 断言 2：定位失败样张 → UI 明示「整页兜底，请手动框选」且 regionReviewRequired=true、PDF 路径 contentConfirmed=false。
test('N3-2 定位失败样张显式降级 S3 且两标记落位', () => {
  const failed = planQuestionRegions([page([])], [{ stem: 'OCR文字但没有坐标' }])[0];
  assert.equal(failed.degrade, 'S3');
  assert.ok(failed.warnings.some(w => w.includes('整页兜底，请手动框选')), 'UI 必须明示整页兜底');
  assert.equal(failed.regionReviewRequired, true);
  assert.equal(failed.contentConfirmed, false);
  // 兜底样张提交前必须人工确认（question-content 的 requiresConfirmation）。
  const check = resolveQuestionContent({}, { stem: '完整题干文字', options: ['甲', '乙', '丙', '丁'], regionReviewRequired: true });
  assert.equal(check.requiresConfirmation, true);
  // PDF 路径：定位失败兜底 candidate 与 questionImageId 路径都显式 contentConfirmed=false（源码级契约）。
  const pdfSrc = src('question-files.mjs');
  assert.match(pdfSrc, /stem:'',qno:'',sourcePageNumbers:\[pageNo\][\s\S]{0,160}contentConfirmed:false/);
  assert.match(pdfSrc, /q\.imageAnswerSafe\s*=\s*false;\s*q\.contentConfirmed\s*=\s*false/);
});

// 断言 3：含「正确答案」标记行的截图 → imageAnswerSafe=false 且必须人工核对。
test('N3-3 答案标记行触发 imageAnswerSafe=false 且强制人工核对', () => {
  assert.deepEqual(scanAnswerMarkers('题干\nA. 甲\n正确答案：B\n解析：略'), [{ line: 2, text: '正确答案：B' }]);
  const flagged = { stem: '题干', options: ['甲', '乙', '丙', '丁'], imageAnswerSafe: false, regionReviewRequired: true };
  const check = resolveQuestionContent({}, flagged);
  assert.equal(flagged.imageAnswerSafe, false);
  assert.equal(check.requiresConfirmation, true, '必须人工核对后才可独立作答');
  // 勾选框不是防线：提交时 regionReviewRequired=true 强制 imageAnswerSafe=false（源码级契约）。
  const captureSrc = src('question-capture.mjs');
  assert.match(captureSrc, /if \(pendingRefs\.regionReviewRequired === true\) patch\.imageAnswerSafe = false/);
  assert.match(captureSrc, /if \(base\.regionReviewRequired === true\) q\.imageAnswerSafe = false/);
});

// 断言 4：含「详解：…」但无「正确答案」的行 → 整题图 bottom 止于该行之上。
test('N3-4 详解标记行截断整题图', () => {
  assert.equal(answerLine('详解：'), true, '「详解」须被识别为答案标记行（旧版词表漏检项）');
  assert.equal(answerLine('正确答案：A'), true, '对照项：标准标记行仍应识别');
  const p = page([item('1. 判断推理', 50), item('A. 甲', 180), item('详解：', 340)]);
  const result = planQuestionRegions([p], [{ qno: '1', stem: '判断推理' }])[0];
  const whole = result.regions.find(r => r.target === 'whole');
  assert.ok(bottomPx(whole) <= 340 - 4 + .01, `整题图 bottom(${bottomPx(whole)}) 必须止于详解行 y0-4`);
});

// 断言 5：含「答案是 B」的题干正文行 → 不得被当作答案行截断。
test('N3-5 答案是B 类题干正文 0 误判', () => {
  assert.equal(answerLine('答案是 B'), false);
  assert.equal(answerLine('正确答案是 B'), false);
  const p = page([item('1. 判断推理', 50), item('答案是 B，因此排除', 120), item('A. 甲', 180), item('第 1 页，共 2 页', 760)]);
  const result = planQuestionRegions([p], [{ qno: '1', stem: '判断推理' }])[0];
  const whole = result.regions.find(r => r.target === 'whole');
  assert.ok(bottomPx(whole) > 340, '题干正文行不得触发截断（只在页脚处收底）');
  assert.ok(bottomPx(whole) <= 760 - 4 + .01, '仍须止于页脚之前');
});

// 断言 6：本页末题 + 无答案行 + 页脚「第 1 页，共 2 页」→ bottom ≤ 页脚行 y0 − 余量。
test('N3-6 本页末题无答案行时止于页脚之上', () => {
  assert.equal(footerLine('第 1 页，共 2 页'), true);
  const p = page([item('1. 末题', 50), item('A. 甲', 200), item('第 1 页，共 2 页', 760)]);
  const result = planQuestionRegions([p], [{ qno: '1', stem: '末题' }])[0];
  const whole = result.regions.find(r => r.target === 'whole');
  assert.ok(bottomPx(whole) <= 760 - 4 + .01, `bottom(${bottomPx(whole)}) ≤ 页脚 y0−4`);
});

// 断言 7：跨页题的中间页 + 该页有页脚 → bottom 同样 ≤ 页脚行 y0 − 余量。
test('N3-7 跨页题中间页止于页脚之上', () => {
  const pages = [page([item('1. 题干跨页', 50), item('A. 一', 200), item('第 1 页，共 2 页', 780)], 'p1'),
    page([item('B. 二', 60), item('2. 新题', 260), item('第 2 页，共 2 页', 780)], 'p2')];
  const result = planQuestionRegions(pages, [{ qno: '1', stem: '题干跨页' }])[0];
  const wholeP1 = result.regions.find(r => r.target === 'whole' && r.page.id === 'p1');
  assert.ok(wholeP1, '中间页应保留整题图区域');
  assert.ok(bottomPx(wholeP1) <= 780 - 4 + .01, `中间页 bottom(${bottomPx(wholeP1)}) ≤ 页脚 y0−4`);
  assert.equal(result.degrade, 'S2', '跨页拼接应为 S2');
});

// 断言 8：同页同时有答案行和页脚 → bottom ≤ 答案行 y0（页脚不得影响答案行优先级）。
test('N3-8 同页答案行优先于页脚', () => {
  const p = page([item('1. 本题', 50), item('A. 甲', 180), item('正确答案：B', 336), item('第 1 页，共 2 页', 760)]);
  const result = planQuestionRegions([p], [{ qno: '1', stem: '本题' }])[0];
  const whole = result.regions.find(r => r.target === 'whole');
  assert.ok(bottomPx(whole) <= 336 - 4 + .01, `bottom(${bottomPx(whole)}) ≤ 答案行 y0−4，页脚不得覆盖答案行`);
  assert.ok(bottomPx(whole) < 760 - 4, '不得因页脚而砍在答案行下方（否则丢解析配图）');
});

// ---------------- 补充：13 词覆盖、命中率、三态 ----------------
test('N3-词表 13 个答案标记词 + 冒号可选 + 页脚两类格式', () => {
  const marks = ['正确答案：B', '参考答案: A', '你的答案', '我的答案', '答案解析', '【解析】', '解析：', '答案', '详解：B', '思路点拨', '点拨', '考点分析', '题目解析'];
  for (const m of marks) assert.equal(answerLine(m), true, `应识别：${m}`);
  assert.equal(answerLine('答案是 B'), false);
  assert.equal(footerLine('第 1 页，共 2 页'), true);
  assert.equal(footerLine('第3页,共10页'), true);
  assert.equal(footerLine('· 本试卷由粉笔用户 138****0000 生成'), true);
  assert.equal(footerLine('本试卷由粉笔用户生成'), true);
});

test('N3-命中率 样张集自动切题命中率 ≥90%', () => {
  // 10 份样张，每份含 2—4 道题与答案区，题号含 第N题 / N) 等格式。
  const samples = Array.from({ length: 10 }, (_, s) => {
    const n = 2 + (s % 3);
    const rows = [];
    let y = 40;
    for (let i = 1; i <= n; i++) {
      rows.push(item(`${s % 2 ? '第' + i + '题' : i + ')'} 第${i}题题干`, y)); y += 90;
      rows.push(...Array.from('ABCD', (l, k) => item(l + '. 选项', y + k * 12, 20, 60))); y += 90;
      if (i < n) rows.push(item('正确答案：B', y)); y += 40;
    }
    return { rows, n, h: y + 40 };
  });
  let hit = 0;
  for (const sample of samples) {
    const split = splitScreenshotQuestions(sample.rows, sample.h);
    if (split.questions.length === sample.n && split.questions.every((q, i) => q.qno === String(i + 1))) hit++;
  }
  const rate = hit / samples.length;
  assert.ok(rate >= .9, `自动切题命中率 ${(rate * 100).toFixed(0)}% 应 ≥90%（${hit}/${samples.length}）`);
});

test('N3-三态 S1/S2/S3 覆盖 100%', () => {
  const single = planQuestionRegions([page([item('1. 同页题', 50), item('A. 甲', 180)])], [{ qno: '1', stem: '同页题' }])[0];
  const cross = planQuestionRegions([page([item('1. 跨页题', 600), item('A. 甲', 660)], 'p1'), page([item('B. 乙', 60), item('2. 新题', 260)], 'p2')], [{ qno: '1', stem: '跨页题' }])[0];
  const fallback = planQuestionRegions([page([])], [{ stem: '无坐标' }])[0];
  const states = new Set([single.degrade, cross.degrade, fallback.degrade]);
  assert.deepEqual([...states].sort(), ['S1', 'S2', 'S3'], '三态必须全部可达');
  for (const plan of [single, cross, fallback]) {
    assert.equal(plan.regionReviewRequired, true);
    assert.equal(plan.contentConfirmed, false);
  }
  // 每个 plan 都带显式 degrade（100% 覆盖）。
  for (const plan of [single, cross, fallback]) assert.ok(['S1', 'S2', 'S3'].includes(plan.degrade));
});
