import test from 'node:test';
import assert from 'node:assert/strict';
import { splitQuestionText, parseQuestionSource, parseQuestionTable, questionFingerprint, matchImageRepair } from '../dist/question-files.mjs';
import { captureRowsFromItems, captureSegmentPage, capturePlanQuestion } from '../dist/import-legacy/capture.mjs';

test('整段粘贴拆分全角与同行选项，将答案解析隔离在题干之外', () => {
  const q = splitQuestionText('下列说法正确的是：\nＡ．甲 B.乙\nC、丙 D：丁\n正确答案：B\n你的答案：C\n解析：不能在重做时展示');
  assert.equal(q.stem,'下列说法正确的是：');
  assert.deepEqual(q.options,['甲','乙','丙','丁']);
  assert.equal(q.correctAnswer,'B'); assert.equal(q.myAnswer,'C');
  assert.match(q.sourceExplanation,/不能在重做时展示/);
  assert.doesNotMatch(q.stem + q.options.join(''),/正确答案|解析/);
});
test('CSV保留带换行及逗号的题干，多工作表表头不被误导入为题目', () => {
  const q = parseQuestionTable('【来源：工作表一】\n题干,模块,A,B,C,D,正确答案\n"第一行,含逗号\n第二行",资料分析,甲,乙,丙,丁,B\n【来源：工作表二】\n题干,模块,A,B,C,D,正确答案\n另一题,判断推理,一,二,三,四,D');
  assert.equal(q.length,2); assert.equal(q[0].stem,'第一行,含逗号\n第二行'); assert.equal(q[1].correctAnswer,'D');
});
test('标准题号文本切成多题，保留未核对答案为空', () => {
  const qs = parseQuestionSource('1. 张三比李四大五岁，请问谁更大？\nA.张三 B.李四 C.同岁 D.不知道\n2. 以下选项中最能削弱上述观点的是？\nA.甲 B.乙 C.丙 D.丁','专项');
  assert.equal(qs.length,2); assert.equal(qs[0].qno,'1'); assert.equal(qs[1].qno,'2'); assert.equal(qs[0].correctAnswer,''); assert.deepEqual(qs[1].options,['甲','乙','丙','丁']);
});
test('长题干不再沿用旧版600字截断；无法定位题号的PDF不塞成一题', () => {
  const long = '阅读材料'.repeat(250);
  const qs = parseQuestionSource(`1. ${long}\nA.甲 B.乙 C.丙 D.丁`,'长题');
  assert.equal(qs[0].stem,long);
  assert.deepEqual(parseQuestionSource('这是多页整份文件但没有题号或选项，不能整个塞进一道题','扫描版',{fromPdf:true}),[]);
});
test('补图只接受同卷同题干的唯一匹配，防止重号图片错挂', () => {
  const q={paper:'卷一',qno:'2',stem:'同一题',options:['甲','乙','丙','丁']};
  assert.equal(matchImageRepair(q,[{...q,id:'match'}]),'match');
  assert.equal(matchImageRepair(q,[{...q,id:'match'},{...q,id:'second'}]),null);
  assert.equal(matchImageRepair(q,[{...q,id:'other',stem:'另一题'}]),null);
  assert.notEqual(questionFingerprint(q),questionFingerprint({...q,options:['乙','甲','丙','丁']}));
});
test('PDF跨页规划拼接选项并在正确答案标记前终止', () => {
  const item=(str,cy,x=30)=>({str,cy,y:-cy,x,w:120,h:12});
  const pages=[
    captureSegmentPage(captureRowsFromItems([item('1. 从所给的四个选项中选择正确图形',100)]),200,2,500),
    captureSegmentPage(captureRowsFromItems([item('A.甲',30),item('B.乙',55),item('C.丙',80),item('D.丁',105),item('正确答案：B',135),item('2.另一题',170)]),200,2,500)
  ];
  const plan=capturePlanQuestion(pages,0,'1',{});
  assert.equal(plan.mode,'stacked');
  assert.ok(plan.blocks.some(b=>b.page===1&&b.role==='options'));
  assert.ok(plan.blocks.filter(b=>b.page===1).every(b=>b.y1<=258),'不得截入答案行');
});
