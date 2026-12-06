import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyQuestion,confirmQuestionClassification} from '../web/question-classification.mjs';
import {parseQuestionSource,parseQuestionTable,mapQuestionTable} from '../web/question-files.mjs';
import {moduleOfTopic} from '../web/module-topics.mjs';
import {addQuestions} from '../web/repetition.mjs';
const options=['甲','乙','丙','丁'];
test('缺文不再默认科技常识，图形只到主类',()=>{
 assert.equal(classifyQuestion({stem:''}).module,'');
 assert.equal(classifyQuestion({stem:'待补',originalModule:'常识判断'}).point,'');
 const q=classifyQuestion({stem:'把下面六个图形分为两类',originalModule:'判断推理'});
 assert.equal(q.point,'图形推理');assert.equal(q.classification.finePointPending,true);
});
test('正文词不抢设问；数字科普是言语，引用法律定义是判断',()=>{
 assert.equal(classifyQuestion({stem:'研究支持原观点，但以下哪项最能削弱上述结论？'}).point,'削弱论证');
 assert.equal(classifyQuestion({stem:'这段文字意在说明什么？',material:'2022年进口3100亿元，同比增长8%'}).module,'言语理解');
 assert.equal(classifyQuestion({stem:'刑法定义如下。根据上述定义，下列不属于的是？'}).module,'判断推理');
});
test('共享统计材料辅助模块，但单独年份不冒充基期',()=>{
 const a=classifyQuestion({stem:'该行业收入约多少亿元？',material:'统计显示，2024年总收入同比增长8%'});
 assert.equal(a.module,'资料分析');assert.equal(a.point,'');
 assert.equal(classifyQuestion({stem:'2020年甲占乙的比重为多少？',originalModule:'资料分析'}).point,'识别与比重计算');
});
test('原卷模块冲突保留原值；表格同义词统一；已确认分类不被改写',()=>{
 const conflict=classifyQuestion({stem:'这段文字意在说明什么？',originalModule:'常识判断'});
 assert.equal(conflict.module,'常识判断');assert.equal(conflict.classification.conflict,true);assert.equal(conflict.point,'');
 assert.equal(classifyQuestion({stem:'略',module:'判断',point:'论证削弱'},{provided:true}).point,'削弱论证');
 const q={stem:'以下哪项最能削弱？',module:'常识判断',point:'个人确认考点',classificationConfirmed:true,stage:2,cause:'原错因'};const before=structuredClone(q);
 assert.equal(classifyQuestion(q).point,'个人确认考点');assert.deepEqual(q,before);
});
test('文本、表格映射和CSV分类经过同一服务，原卷章节保留',()=>{
 const q=parseQuestionSource('一、判断推理\n1. 以下哪项最能削弱上述观点？\nA.甲 B.乙 C.丙 D.丁')[0];
 assert.equal(q.originalModule,'判断推理');assert.equal(q.point,'削弱论证');
 const csv=parseQuestionTable('题干,模块,考点\n题面,判断,论证削弱')[0];
 const mapped=mapQuestionTable({source:'表',rows:[['题面','判断','论证削弱']]},['stem','module','point'])[0];
 assert.equal(csv.point,q.point);assert.equal(mapped.point,q.point);assert.equal(csv.originalPoint,'论证削弱');
});
test('A类证据不能确定C类特有细分；须明确确认分类',()=>{
 const q=classifyQuestion({stem:'某实验的设计哪项更合适？',paper:'职业能力倾向测验C类'});
 assert.equal(q.examProfile,'职测C');assert.equal(q.module,'');assert.ok(q.warnings.some(x=>x.includes('C类')));
 assert.equal(confirmQuestionClassification(q,'资料分析','').classificationConfirmed,false);
 assert.equal(confirmQuestionClassification(q,'资料分析','识别与比重计算').classificationConfirmed,true);
});
test('新题归档保留分类证据，不改变已有作答、关卡或错因',()=>{
 const old={id:'old',module:'判断推理',point:'类比推理',stage:2,status:'闭环',cause:'二级辨析遗漏'};
 const raw={wrongQuestions:[old],reviewRecords:[{id:'r',questionId:'old'}],_images:{}};const snapshot=structuredClone(raw);
 const classified=classifyQuestion({stem:'以下哪项最能削弱上述观点？'});
 const next=addQuestions(raw,[{id:'new',createdAt:'2026-12-06',stem:'以下哪项最能削弱上述观点？',options,...classified}]);
 assert.deepEqual(raw,snapshot);assert.deepEqual(next.wrongQuestions[0],old);assert.deepEqual(next.reviewRecords,raw.reviewRecords);assert.equal(next.wrongQuestions[1].classification.source,'题面候选');
});

test('候选考点与学习目录同名并可定位',()=>{for(const [originalModule,stem] of [['常识判断','关于法律下列说法正确的是？'],['政治理论','习近平新时代的重要思想'],['资料分析','2018年甲占乙的比重是多少？'],['判断推理','以下哪项最能削弱上述结论？']]){const q=classifyQuestion({originalModule,stem});assert.equal(moduleOfTopic(q.point),q.module);}});
