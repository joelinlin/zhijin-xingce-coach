import test from 'node:test';import assert from 'node:assert/strict';
import {parseQuestionSource} from '../dist/question-files.mjs';import {detectModuleFromText} from '../dist/import-legacy/parsers.mjs';
import {comparisonPrompt,validateComparison} from '../dist/method-comparison.mjs';import {diagnosticClues} from '../dist/study.mjs';
import {reviewInsights,reviewExportRows,learningExportRows} from '../dist/review-insights.mjs';import {TOPIC_CATALOG} from '../dist/content-catalog.mjs';
test('repeated language prompts survive and wrapped option text stays with its option',()=>{
 const qs=parseQuestionSource('1.第一段材料有一处空白。\n依次填入画横线部分最恰当的一项是：\nA.第一行\n续行文字\nB.第二项\nC.第三项\nD.第四项\n正确答案：A\n你的答案：B\n2.第二段材料有一处空白。\n依次填入画横线部分最恰当的一项是：\nA.甲\nB.乙\nC.丙\nD.丁\n正确答案：C\n你的答案：A');
 assert.equal(qs.length,2);assert.equal(qs[0].options[0],'第一行续行文字');assert.ok(qs.every(q=>q.stem.includes('依次填入')&&q.module==='言语理解'));assert.ok(!qs[0].stem.includes('续行文字'));
});
test('language asks override political or scientific topic words',()=>{for(const s of ['作者对基因编辑技术的态度是：','下列说法与原文表达意思不相符的是：','党的建设需要____。依次填入画横线部分最恰当的一项是：'])assert.equal(detectModuleFromText(s),'言语理解');});
test('comparison requires applicability and verification only when adopted, prompt avoids personal history',()=>{
 assert.deepEqual(validateComparison({comparisonDecision:'candidate',aiCandidate:'未经核验'}),[]);assert.equal(validateComparison({comparisonDecision:'adopt'}).length,3);
 assert.equal(validateComparison({originalSeconds:'-1'}).length,1);assert.equal(validateComparison({referenceSeconds:'abc'}).length,1);assert.deepEqual(validateComparison({originalSeconds:'',referenceSeconds:'23.5'}),[]);
 assert.deepEqual(validateComparison({comparisonDecision:'adopt',alternativeMethod:'差分',methodConditions:'分母均为正且差距足够',methodVerification:'代回计算核验'}),[]);
 const prompt=comparisonPrompt({module:'资料分析',notes:['私人笔记']},{material:{text:'材料'},stem:{text:'题干'},options:[{letter:'A',text:'选项'}]},{originalMethod:'直算'});assert.match(prompt,/最多两种候选/);assert.doesNotMatch(prompt,/私人笔记/);
});
test('old topic knowledge is discoverable and diagnosis remains an evidence hint',()=>{
 assert.ok(TOPIC_CATALOG.filter(x=>x.module==='常识判断').length>=7);assert.ok(TOPIC_CATALOG.some(x=>x.module==='判断推理'&&x.lines.length));
 const clues=diagnosticClues({wrongQuestions:[{id:'a',module:'资料分析',point:'比重'}],reviewRecords:[{wqid:'a',correct:false},{wqid:'a',correct:false}]});assert.equal(clues[0].smallSample,true);assert.equal(clues[0].repeated,1);assert.equal(clues[0].unconfirmed,1);assert.equal(clues[0].confirmedCause,undefined);
});
test('export filters apply to questions and logs and separate personal knowledge sheets',()=>{
 const raw={wrongQuestions:[{id:'1',module:'资料分析',status:'待复盘',point:'基期比重',cause:'单位',createdAt:'2026-11-20'},{id:'2',module:'判断推理',status:'复习中',createdAt:'2026-11-20'}],reviewRecords:[{wqid:'1',date:'2026-11-21',correct:false},{wqid:'2',date:'2026-11-21',correct:false}],idioms:[{text:'旧摘录'}],wordNotes:[{term:'词语'}],knowledgeCards:[{prompt:'知识'}]};
 const selected=reviewInsights(raw,'2026-11-28',{module:'资料分析',status:'待复盘',point:'基期',cause:'单位'});assert.equal(selected.questions.length,1);assert.equal(selected.logs.length,1);assert.equal(reviewExportRows(selected)['模块汇总'][1][1],1);assert.equal(learningExportRows(raw)['旧词汇摘录'][1][2],'旧摘录');
});
