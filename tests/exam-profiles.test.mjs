import test from 'node:test';import assert from 'node:assert/strict';
import {EXAM_PROFILES,resolveExam,examScope} from '../web/exam-profiles.mjs';
import {DEFAULT_PROFILE,migrateState,validateBackup} from '../web/engine.mjs';
import {classifyQuestion} from '../web/question-classification.mjs';
import {parseQuestionTable,parseQuestionSource} from '../web/question-files.mjs';
import {reviewInsights,reviewExportRows,questionExportRows} from '../web/review-insights.mjs';
import {getReviewQueue} from '../web/repetition.mjs';
import {resolveTopic,topicQuestions,topicPlan} from '../web/topic-system.mjs';
test('卷型与地区有明确来源才拆分；A/C地名列表不冒充海南，未知旧行测不猜',()=>{
 const rows=[['2025国考副省级','national-provincial'],['2026年国家公务员地市级','national-prefecture'],['2022国考行政执法卷','national-enforcement'],['2025年海南省公务员行测','hainan'],['2026海南','hainan'],['广东省考2027','guangdong'],['2025年联考A类职业能力倾向测验（海南广东）','career-a'],['2025联考C类职业能力倾向测验','career-c']];
 for(const [paper,id] of rows)assert.equal(resolveExam({paper}).id,id);
 assert.equal(examScope({examProfile:'行测',stem:'广东人口增长多少'}),'行测（归属待确认）');assert.equal(resolveExam({examId:'hainan',paper:'国考副省级'}).id,'hainan');assert.equal(resolveExam({exam:'national'}).id,'national');
});
test('新默认时限分档，旧备份可恢复且自定义时限及记录原样保留',()=>{
 for(const e of EXAM_PROFILES)assert.equal(DEFAULT_PROFILE.examSettings[e.id].totalMinutes,e.minutes);
 const old={version:2,profile:structuredClone(DEFAULT_PROFILE),records:[],completed:{},verified:{},exam:'national'};
 for(const e of EXAM_PROFILES.filter(e=>e.addedIn)){delete old.profile.examSettings[e.id];delete old.profile.rules[e.id];}
 old.profile.examSettings['career-a'].totalMinutes=null;old.profile.examSettings.hainan.totalMinutes=130;const before=JSON.stringify(old);assert.deepEqual(validateBackup(old),[]);const next=migrateState(old);assert.equal(next.profile.examSettings['career-a'].totalMinutes,null);assert.equal(next.profile.examSettings.hainan.totalMinutes,130);assert.equal(next.profile.examSettings.guangdong.totalMinutes,90);assert.deepEqual(validateBackup(next),[]);assert.equal(JSON.stringify(old),before);
});
test('表格与文本复用卷型分类，旧确认标签和稳定考点ID不变',()=>{
 const stem='甲乙两组完成一项工程需要多少天？',base={stem,module:'数量关系',point:'工程问题（合作/交替）',classificationConfirmed:true};
 const ids=EXAM_PROFILES.map(e=>classifyQuestion({...base,examId:e.id}));assert.equal(new Set(ids.map(x=>x.topicId)).size,1);assert.ok(ids[0].topicId);assert.ok(ids.every(x=>x.point===base.point));
 const csv='考试档案,题干,A,B,C,D,正确答案\n国考·副省级,填入横线最恰当的一项,甲,乙,丙,丁,A';assert.equal(parseQuestionTable(csv)[0].examId,'national-provincial');
 assert.equal(parseQuestionSource('1. 填入横线最恰当的一项？\nA.甲\nB.乙\nC.丙\nD.丁','2026年海南省公务员题')[0].examId,'hainan');
});
test('各档案重刷、知识证据和导出精确隔离，未知旧卷不混入已知分母',()=>{
 const node=resolveTopic('资料分析','增长量计算');const raw={wrongQuestions:EXAM_PROFILES.map(e=>({id:e.id,examId:e.id,module:node.module,point:node.title,stage:2,status:'复习中',createdAt:'2026-12-07',options:[]})),reviewRecords:[]};
 for(const e of EXAM_PROFILES){const shown=reviewInsights(raw,'2026-12-07',{exam:e.scope});assert.equal(shown.questions.length,1);assert.equal(shown.questions[0].id,e.id);assert.equal(getReviewQueue(raw,'2026-12-07',{status:'all',exam:e.scope}).length,1);assert.equal(topicQuestions(raw.wrongQuestions,node,e.scope).length,1);assert.equal(reviewExportRows(shown)['原题复盘'][1].at(-2),e.scope);}
});

test('广东多选与判断录入不截断答案，少选多选均不能冒充正确',async()=>{
 const {validResponse,responseMatches}=await import('../web/question-response.mjs');const {resolveQuestionContent}=await import('../web/question-content.mjs');
 const q=parseQuestionTable('考试档案,作答类型,题干,A,B,C,D,正确答案,我的答案\n广东省考,多选,测试下列说法正确的是,甲,乙,丙,丁,AC,CA')[0];assert.equal(q.correctAnswer,'AC');assert.equal(q.responseType,'multiple');assert.ok(responseMatches(q,'CA'));assert.equal(responseMatches(q,'A'),false);assert.equal(responseMatches(q,'ABC'),false);assert.equal(validResponse(q,'AA'),false);
 const binary=parseQuestionTable('考试档案,作答类型,题干,正确答案\n广东省考,判断题,这是隔离测试陈述不是真题,正确')[0];assert.equal(binary.correctAnswer,'A');assert.equal(resolveQuestionContent({},binary).options.length,2);assert.equal(resolveQuestionContent({},binary).complete,true);assert.ok(responseMatches(binary,'正确'));
 const parsed=parseQuestionSource('1. （多选题）下列陈述正确的是？\nA.甲\nB.乙\nC.丙\nD.丁\n正确答案：AC\n你的答案：A','广东省考隔离测试');assert.equal(parsed[0].correctAnswer,'AC');
});

test('广东科学推理与数字推理复用稳定考点，但保留原卷模块；大纲不冒充真题',()=>{
 const science=classifyQuestion({paper:'2027广东省考',originalModule:'判断推理',stem:'如图，杠杆静止，改变力臂后受力如何变化？'});
 assert.equal(science.examId,'guangdong');assert.equal(science.module,'科学推理');assert.ok(science.topicId);assert.equal(science.originalModule,'判断推理');
 const seq=classifyQuestion({paper:'2027广东省考',originalModule:'数量关系',stem:'-9，11，-13，15，-17，19，（ ）',options:['-21','-22','21','22']});
 assert.equal(seq.point,'数字推理（递推/差分/分组）');assert.ok(seq.topicId);
 const plan=topicPlan('数量关系',seq.point);assert.equal(plan.steps.length,4);assert.match(plan.steps[2].ask,/全部已知/);
});

test('表格往返保留考试、原卷模块、多选类型与答案，不截成单选',()=>{
 const q={id:'gd-export',examId:'guangdong',originalModule:'常识应用',module:'常识判断',point:'理化生基础',responseType:'multiple',stem:'选择满足条件的项目',options:['甲','乙','丙','丁'],correctAnswer:'AC',myAnswer:'AB',notes:[]};
 const rows=questionExportRows([q]);const parsed=parseQuestionTable(rows.map(r=>r.join('\t')).join('\n'));assert.equal(parsed.length,1);assert.equal(parsed[0].examId,'guangdong');assert.equal(parsed[0].originalModule,'常识应用');assert.equal(parsed[0].responseType,'multiple');assert.equal(parsed[0].correctAnswer,'AC');assert.equal(parsed[0].myAnswer,'AB');
});

test('连续题号和选项双证据恢复数字开头题干，不把材料小数切成题号',()=>{
 const text='69.前题\nA.甲 B.乙 C.丙 D.丁\n70.4人参加比赛，每2人对战一场，获胜概率如何？\nA.0.1 B.0.2 C.0.3 D.0.4\n71.后题\nA.甲 B.乙 C.丙 D.丁';
 const rows=parseQuestionSource(text,'2026国考副省级',{fromPdf:true});assert.deepEqual(rows.map(q=>q.qno),['69','70','71']);assert.match(rows[1].stem,/^4人/);assert.equal(rows[1].options.length,4);assert.doesNotMatch(rows[0].options.join(''),/4人/);
 const negative=parseQuestionSource('69.前题\nA.甲 B.乙 C.丙 D.丁\n2.2亿是材料数值，并非题号。\n71.后题\nA.甲 B.乙 C.丙 D.丁','构造题',{fromPdf:true});assert.ok(!negative.some(q=>q.qno==='2'));
});
test('多选和判断答案行同样截断原图，避免将答案带入题面',async()=>{
 const {answerLine}=await import('../web/question-layout.mjs');for(const s of ['正确答案：AC','你的答案：ABCD','参考答案：正确','我的答案：错误'])assert.equal(answerLine(s),true);assert.equal(answerLine('答案是A所以可以直接选择'),false);
});
test('广东常识应用章节保留原名，不能继承上一章政治理论',()=>{
 const text='一、政治理论\n1.政治理论测试题\nA.甲 B.乙 C.丙 D.丁\n二、常识应用\n2.这是常识章节中的测试题\nA.甲 B.乙 C.丙 D.丁';
 for(const content of [text,text.replace('二、常识应用','正确答案：A\n你的答案：B\n二、常识应用')+'\n正确答案：C\n你的答案：D']){
  const rows=parseQuestionSource(content,'2027广东省考',{fromPdf:true});assert.equal(rows.length,2);assert.equal(rows[1].originalModule,'常识应用');assert.equal(rows[1].module,'常识判断');assert.doesNotMatch(rows[0].options.join(''),/常识应用/);
 }
});
