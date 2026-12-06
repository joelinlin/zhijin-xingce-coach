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

test('共享材料与设问的时间、平均数和比重口径分别判断',()=>{
 const data=stem=>classifyQuestion({stem,originalModule:'资料分析'}).point;
 assert.equal(data('2019年甲比重比同年乙比重高多少个百分点？'),'比重差');
 assert.equal(data('2019年甲占比比上年提高多少个百分点？'),'两期比重');
 assert.equal(data('2019年平均每家收入是另一类企业的多少倍？'),'平均数的倍数');
 assert.equal(data('2013年收入增速最高的年份，当年进口额同比增加多少亿元？'),'增长量计算');
 assert.equal(data('2016~2019年总额同比增量最大的年份是？'),'增长量比较');
 assert.equal(data('2016~2019年各项产量之和为多少？'),'加减法');
});
test('固定图形设问和类比填空不漏判；地理图表填空不当言语',()=>{
 assert.equal(classifyQuestion({stem:'从所给四个选项中选择最合适的一个填入问号处，使之呈现一定的规律性。'}).point,'图形推理');
 assert.equal(classifyQuestion({stem:'运河之于（ ）相当于词典之于（ ）'}).point,'类比推理');
 assert.equal(classifyQuestion({stem:'图示为中亚地理环境要素的内在联系，依次填入下列空白中正确的是？',originalModule:'常识判断'}).point,'地理常识');
 assert.equal(classifyQuestion({paper:'全国事业单位联考A类《职业能力倾向测验》',stem:'待补'}).examProfile,'职测A');
});

test('资料编号注释不冒充题号，不污染同号政治题的原模块',()=>{
 const text='一、政治理论\n2. 党史学习的重大意义包括什么？\nA.甲 B.乙 C.丙 D.丁\n正确答案：C\n你的答案：B\n五、资料分析\n2019年统计表与快递业务说明。\n2.部分数据因四舍五入的原因，存在总计与分项合计不等的情况。\n96.2020年东部快递业务量是西部多少倍？\nA.甲 B.乙 C.丙 D.丁\n正确答案：B\n你的答案：B';
 const rows=parseQuestionSource(text,'测试卷',{fromPdf:true});assert.deepEqual(rows.map(q=>q.qno),['2','96']);assert.equal(rows[0].originalModule,'政治理论');assert.equal(rows[1].originalModule,'资料分析');assert.ok(rows[1].material.includes('四舍五入'));assert.ok(!rows[1].stem.includes('四舍五入'));
});

test('收藏下载页眉不粘入跨页题的末个选项',()=>{
 const text='一、判断推理\n54. 上一题\nA.甲 B.乙 C.丙 D.丁\n正确答案：A\n你的答案：B\n55. 甲对于乙相当于丙对于丁\nA.第一组\nB.第二组\nC.第三组\nD.第四组\n行测-海南省考收藏下载92题\n正确答案：A\n你的答案：B';
 const [,q]=parseQuestionSource(text,'收藏卷',{fromPdf:true});assert.deepEqual(q.options,['第一组','第二组','第三组','第四组']);
});
test('明示的单定义、选非与立体题细分；不猜平面图形规律，保留明确考试档案',()=>{
 const single=classifyQuestion({stem:'光晕效应是指以某一突出特征影响总体判断。根据上述定义，下列符合光晕效应的是：'});assert.equal(single.point,'单定义要件拆解');
 const negative=classifyQuestion({stem:'光晕效应是指以某一特征影响总体判断。根据上述定义，下列不符合的是：'});assert.equal(negative.point,'选非类定义');
 const spatial=classifyQuestion({stem:'左图为多面体及外表面展开图，下列棱的对应关系正确的是：',originalModule:'判断推理'});assert.equal(spatial.point,'空间重构（六面体/四面体/三视图）');
 assert.equal(classifyQuestion({stem:'选择图形填入问号处使之呈现规律。',examProfile:'职测C'}).examProfile,'职测C');
 assert.equal(classifyQuestion({stem:'从四个图形中选择一个填入问号处。'}).point,'图形推理');
});

test('短设问的句末冒号不是类比证据，二期平均数保留量率复核边界',()=>{
 assert.equal(classifyQuestion({stem:'下列与民法相关的说法，正确的是：'}).module,'常识判断');
 assert.equal(classifyQuestion({stem:'中国共产党相关历史的说法正确的是：'}).module,'政治理论');
 assert.equal(classifyQuestion({stem:'医生：听诊器'}).module,'判断推理');
 assert.equal(classifyQuestion({stem:'少年：青年：老年'}).point,'类比推理');
 assert.equal(classifyQuestion({originalModule:'资料分析',stem:'平均每家企业的销售额比上年增加多少万元？'}).point,'两期平均数');
});

test('比上年同期约的占比所求为两期变化，不能误标基期比重',()=>{
 assert.equal(classifyQuestion({originalModule:'资料分析',stem:'民营企业出口量占同期全市总量比上年同期约：',options:['提升5个百分点','下降5个百分点','提升8个百分点','下降8个百分点']}).point,'两期比重');
 assert.equal(classifyQuestion({originalModule:'资料分析',stem:'上年同期民营企业出口量占全市总量的比重约为：'}).point,'基期比重');
 assert.equal(classifyQuestion({originalModule:'资料分析',stem:'甲比重比同年乙高多少个百分点？'}).point,'比重差');
});
test('明确全会与三视图线索可定位，普通日期和空间词仍不乱猜',()=>{
 assert.equal(classifyQuestion({stem:'党的二十届三中全会指出，以下不属于相关举措的是？'}).point,'党的二十大与重要全会精神');
 assert.equal(classifyQuestion({stem:'已知组合体主视图和左视图，下列哪项可能为其俯视图？'}).point,'空间重构（六面体/四面体/三视图）');
 assert.equal(classifyQuestion({stem:'某会议在周三举行。'}).module,'');
 const geometry=classifyQuestion({originalModule:'数量关系',stem:'某梯形区域的俯视图如下，已知总面积120亩，问阴影区域面积为多少亩？'});assert.equal(geometry.module,'数量关系');assert.match(geometry.point,/几何/);
});

test('结构证据补足条件推断、多定义和图形父类，不猜图片末端规律',()=>{
 const logical=classifyQuestion({stem:'只有甲参加乙才参加。如果乙参加则丙参加。以下哪项一定为真？'});assert.equal(logical.module,'判断推理');assert.equal(logical.point,'翻译推理（假言与逆否）');assert.ok(logical.classification.evidence.some(x=>x.includes('条件命题')));
 assert.equal(classifyQuestion({stem:'所有甲都是乙，有的乙是丙。以下哪项必然为真？'}).point,'集合推理（所有/有些）');
 assert.equal(classifyQuestion({stem:'甲、乙、丙坐在三个座位，若甲坐左边则乙坐右边。以下可以确定的是？'}).point,'组合排列（匹配与排序）');
 assert.equal(classifyQuestion({stem:'甲是指满足条件一的行为。乙是指满足条件二的行为。根据上述定义，下列属于甲的是？'}).point,'多定义辨析');
 const shape=classifyQuestion({stem:'从所给四个选项中选择一个填入问号，使之呈现一定的规律性。'});assert.equal(shape.module,'判断推理');assert.equal(shape.point,'图形推理');assert.equal(shape.classification.finePointPending,true);
 assert.equal(classifyQuestion({stem:'如果遇到天气变化就调整安排。下列关于气候的说法正确的是？'}).module,'常识判断');
});
test('资料基期需材料单一时期与增长证据，表内已给去年数据不能推成基期计算',()=>{
 const q={originalModule:'资料分析',stem:'2022年该市产值约为多少亿元？',material:'2023年该市产值120亿元，同比增长20%。'};assert.equal(classifyQuestion(q).point,'基期量计算');
 assert.notEqual(classifyQuestion({...q,material:q.material+'2022年产值100亿元。'}).point,'基期量计算');
 assert.equal(classifyQuestion({stem:'党的十九大报告指出新时代的发展理念。下列说法正确的是？'}).point,'习近平新时代中国特色社会主义思想');
 const confirmed={...q,classificationConfirmed:true,module:'资料分析',point:'用户已确认考点',stage:3};assert.equal(classifyQuestion(confirmed).point,confirmed.point);
});
