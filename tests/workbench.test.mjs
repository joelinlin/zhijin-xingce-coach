import test from 'node:test';
import assert from 'node:assert/strict';
import { attemptEvidence, reviewCauseOptions, teachingModule, validResponse, responseMatches } from '../dist/redo-workbench.mjs';
import { recordOriginalReview } from '../dist/repetition.mjs';
import { REVIEW_PROMPTS, reviewPromptFor } from '../dist/pedagogy/lib-prompts.mjs';
import { ZL_POINTS, ZL_METHOD_CARDS, ZL_TRAPS } from '../dist/pedagogy/lib-ziliao.mjs';
import { TRAP_PRESET_KB } from '../dist/pedagogy/lib-trap-preset.mjs';

const q={id:'example',stem:'独立测试题',materialRequired:false,module:'资料分析',point:'基期比重',options:['1','2','3','4'],correctAnswer:'B',stage:3,status:'复习中',nextReview:'2026-01-01',cause:'单位关',calcCause:'亿 / 万 / 元 换算错'};
const draft=(overrides={})=>({attemptId:crypto.randomUUID(),fields:{canExplain:true,deep:false},committed:{answer:'B',mode:'independent',reason:'先统一单位，再列出分子与分母。',hasInk:false,seconds:60,...overrides}});
test('missing submission cannot be attributed or scored',()=>assert.throws(()=>attemptEvidence(q,{fields:{}}),/先提交/));
test('remembered correct answer cannot advance the third gate',()=>{
  const d=draft({mode:'remembered'}),attempt=attemptEvidence(q,d);
  const next=recordOriginalReview({wrongQuestions:[q],reviewRecords:[]},q.id,attempt);
  assert.equal(attempt.independent,false);assert.equal(attempt.explained,false);
  assert.equal(attempt.recallMode,'remembered');assert.equal(next.wrongQuestions[0].stage,3);assert.equal(next.reviewRecords[0].passed,false);
});
test('guessing and consulting hints are not independent evidence',()=>{
  for(const mode of ['guess','hinted','unfinished'])assert.equal(attemptEvidence(q,draft({mode})).independent,false);
  assert.equal(attemptEvidence(q,draft({mode:'hinted'})).recallMode,'assisted');
});
test('reason filled only after reveal cannot manufacture pre-answer evidence',()=>{
  const d=draft({reason:'',hasInk:false});d.fields.reason='看到答案后补的解析';
  assert.equal(attemptEvidence(q,d).explained,false);
  assert.equal(attemptEvidence(q,d).preAnswerExplanation,'');
});
test('fresh ink requires confirmation and can support an independent review',()=>{
  const d=draft({reason:'',hasInk:true});d.fields.canExplain=false;
  assert.equal(attemptEvidence(q,d).explained,false);d.fields.canExplain=true;
  assert.equal(attemptEvidence(q,d).explained,true);
});
test('unknown answer never advances a gate even with independent reasoning',()=>{
  const unknown={...q,correctAnswer:''},attempt=attemptEvidence(unknown,draft());
  const next=recordOriginalReview({wrongQuestions:[unknown],reviewRecords:[]},q.id,attempt);
  assert.equal(attempt.correct,false);assert.equal(next.wrongQuestions[0].stage,3);
  assert.equal(next.reviewRecords[0].answerNeedsReview,true);
});
test('fluent correct answer preserves the earlier cause instead of clearing history',()=>{
  const next=recordOriginalReview({wrongQuestions:[q],reviewRecords:[]},q.id,attemptEvidence(q,draft()));
  assert.equal(next.wrongQuestions[0].cause,'单位关');assert.equal(next.wrongQuestions[0].stage,5);
});
test('module remains unknown until user confirms it; language aliases normalize',()=>{
  assert.equal(teachingModule(''),'');assert.equal(teachingModule('言语理解与表达'),'言语理解');
});
test('preserves complete cards and two-level causes, with memory diagnosis available',()=>{
  assert.equal(ZL_METHOD_CARDS.length,41);assert.equal(new Set(ZL_METHOD_CARDS.map(c=>c.key)).size,41);
  assert.equal(Object.entries(ZL_POINTS).filter(([group])=>group!=="公式主类（细分待核）").flatMap(([,points])=>points).length,59);
  assert.deepEqual(ZL_POINTS["公式主类（细分待核）"],["基期量计算","增长量计算","增长率计算","增长贡献率与拉动"]);
  assert.equal(Object.keys(ZL_TRAPS).length,4);
  assert.ok(reviewCauseOptions('资料分析','基期比重','计算关').second.includes('减法：退位 / 符号错误'));
  assert.ok(reviewCauseOptions('判断推理','类比推理','过程未复现').second.includes('记住选项但未完整重做'));
});
test('retains the six-part structure for every review prompt',()=>{
  assert.ok(REVIEW_PROMPTS.length>=17);
  for(const p of REVIEW_PROMPTS)for(const field of ['input','goal','locate','conclusion','verify','improve'])assert.ok(p[field],`${p.id}: ${field}`);
  for(const mod of ['资料分析','判断推理','言语理解','数量关系','常识判断','政治理论'])assert.ok(reviewPromptFor(mod,''),mod);
});
test('known mathematical errors in old hints are corrected during preservation',()=>{
  const multiplication=TRAP_PRESET_KB['资料分析']['乘积增长率'];
  assert.ok(multiplication.pits.some(x=>x.includes('金额=单价×数量')));
  assert.ok(!JSON.stringify(multiplication).includes('进出口额=出口×进口'));
  assert.ok(TRAP_PRESET_KB['资料分析']['增长贡献率与拉动'].pits.some(x=>x.includes('可超过100%')));
});

test('incomplete presentation cannot become independent evidence or move a gate',()=>{
  const d=draft({contentComplete:false,contentIssues:['缺少本题需要的材料文字或材料图']}),attempt=attemptEvidence(q,d);
  assert.equal(attempt.correct,true);assert.equal(attempt.independent,false);assert.equal(attempt.explained,false);
  assert.equal(attempt.contentComplete,false);assert.equal(attempt.contentIssues.length,1);
  const next=recordOriginalReview({wrongQuestions:[q],reviewRecords:[]},q.id,attempt);
  assert.equal(next.wrongQuestions[0].stage,3);assert.equal(next.reviewRecords[0].passed,false);
});
test('current missing material still blocks a previously complete draft',()=>{
  const missing={...q,materialRequired:true},attempt=attemptEvidence(missing,draft({contentComplete:true}));
  const next=recordOriginalReview({wrongQuestions:[missing],reviewRecords:[]},q.id,attempt);
  assert.equal(next.wrongQuestions[0].stage,3);assert.equal(next.reviewRecords[0].contentComplete,false);
});
test('numeric drill results use numeric comparison without invented choice options',()=>{
  const numeric={...q,responseType:'number',basicDrill:true,correctAnswer:'12.50',options:[]};
  assert.equal(validResponse(numeric,'12.5'),true);assert.equal(responseMatches(numeric,'12.500'),true);
  for(const invalid of ['', 'A', 'NaN', 'Infinity', '12个', '1/2'])assert.equal(validResponse(numeric,invalid),false);
  assert.equal(validResponse(q,'12.5'),false);assert.equal(responseMatches(numeric,'12.4'),false);
  const attempt=attemptEvidence(numeric,draft({answer:'12.5',contentComplete:true}));
  assert.equal(attempt.correct,true);assert.equal(attempt.independent,true);
  const next=recordOriginalReview({wrongQuestions:[numeric],reviewRecords:[]},q.id,attempt);
  assert.equal(next.reviewRecords[0].passed,true);assert.equal(next.wrongQuestions[0].stage,5);
});
