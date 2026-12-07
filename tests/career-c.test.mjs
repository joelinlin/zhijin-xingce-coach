import test from 'node:test';
import assert from 'node:assert/strict';
import { CAREER_C_GUIDES, CAREER_C_OUTLINE } from '../web/career-c.mjs';
import { classifyQuestion } from '../web/question-classification.mjs';
import { parseQuestionSource } from '../web/question-files.mjs';
import { DEFAULT_PROFILE } from '../web/engine.mjs';
import { TOPIC_REGISTRY, topicPlan, examScope } from '../web/topic-system.mjs';
import { KNOWLEDGE_ENTRIES } from '../web/method-knowledge.mjs';
import { getReviewQueue } from '../web/repetition.mjs';
import { reviewInsights, reviewExportRows } from '../web/review-insights.mjs';
const classify=(stem,originalModule,material='')=>classifyQuestion({stem,originalModule,material,examProfile:'职测C'});
test('C档案独立90分钟150分，预算不重复计算数学/资料，A时限仍待确认',()=>{
 const c=DEFAULT_PROFILE.examSettings['career-c'];assert.equal(c.totalMinutes,90);assert.equal(CAREER_C_OUTLINE.fullScore,150);assert.equal(c.budgets.reduce((n,b)=>n+b.minutes,0)+c.cardMinutes,90);assert.equal(DEFAULT_PROFILE.examSettings['career-a'].totalMinutes,null);
});
test('C综合章节说明不冒充实验材料；题问优先区分目的、顺序与控制',()=>{
 const q=classify('至少需要多少天才能完成安排？','综合分析','本部分包括数学方法、策略制定、资料分析和实验设计四种类型的内容。');assert.equal(q.point,'边界构造与极值');assert.equal(q.originalModule,'综合分析');
 assert.equal(classify('实验步骤的目的是？','综合分析').point,'实验目的与原理');assert.equal(classify('上述实验步骤被打乱，正确顺序为？','综合分析').point,'实验步骤与操作顺序');assert.equal(classify('实验需要设置什么对照？','综合分析').point,'变量控制与对照');
});
test('C数量分析按题面映射，不按题号；材料不足不强判，原模块保留',()=>{
 for(const [stem,module] of [['2023年某市零售总额同比增长多少？','资料分析'],['商品定价多少元？','数量关系'],['如下图，选哪个？','']]){let q=classify(stem,'数量分析');assert.equal(q.module,module);assert.equal(q.originalModule,'数量分析');assert.equal(q.classification.reviewRequired,true);}
});
test('科学名词不把常识或定义题变成科学推理，人工确认分类不被覆盖',()=>{
 assert.equal(classify('关于电路，下列说法正确的是？','常识判断').module,'常识判断');assert.equal(classify('电路网络是指一类结构，根据上述定义哪项符合？','判断推理').module,'判断推理');const c=classify('电路开关断开后电流表如何变化？','判断推理');assert.equal(c.module,'科学推理');assert.equal(c.point,'电路与电功率');assert.equal(c.originalModule,'判断推理');
 const confirmed=classifyQuestion({stem:'电路变化',examProfile:'职测C',originalModule:'判断推理',module:'判断推理',point:'我的分类',classificationConfirmed:true});assert.equal(confirmed.point,'我的分类');assert.equal(confirmed.module,'判断推理');
});
test('文本和表格C考试身份统一，可核考点ID进入16条新流程且保留旧资源',()=>{
 const q=parseQuestionSource('考试档案,模块,题干,选项A,选项B,选项C,选项D\n职测C,综合分析,实验步骤的目的是？,甲,乙,丙,丁')[0];assert.equal(q.examProfile,'职测C');assert.ok(q.topicId);assert.equal(q.originalModule,'综合分析');assert.equal(classifyQuestion({examId:'career-c',stem:'实验步骤的目的是？',originalModule:'综合分析'}).examProfile,'职测C');
 assert.equal(CAREER_C_GUIDES.length,16);assert.equal(TOPIC_REGISTRY.length,186);for(const g of CAREER_C_GUIDES){const plan=topicPlan(g.module,g.title);assert.ok(plan);assert.equal(plan.steps.length,4);assert.equal(new Set(plan.causes.map(c=>c.category)).size,4);assert.match(plan.transferStandard,/未看过/);assert.ok(KNOWLEDGE_ENTRIES.some(e=>e.title===g.title));}
});
test('C筛选贯通重刷、模块考点错因统计与导出，A/行测/未知不混入',()=>{
 const base={module:'综合分析',point:'变量控制与对照',stage:2,status:'复习中',createdAt:'2026-12-07',nextReview:'2026-12-08',notes:[],options:[]};
 const raw={wrongQuestions:['职测C','职测A','行测','待确认'].map((examProfile,i)=>({...base,id:String(i),examProfile,originalModule:'综合分析'})),reviewRecords:[]};const before=JSON.stringify(raw);
 assert.equal(getReviewQueue(raw,'2026-12-07',{status:'all',exam:'职测C'}).length,1);const result=reviewInsights(raw,'2026-12-07',{exam:'职测C'},{});assert.equal(result.questions.length,1);assert.equal(result.modules.find(m=>m.module==='综合分析').count,1);const exported=reviewExportRows(result);assert.equal(exported['原题复盘'][1].at(-2),'职测C');assert.equal(exported['统计口径'][1][1],'职测C');assert.equal(JSON.stringify(raw),before);assert.equal(examScope({exam:'career-c'}),'职测C');
});
