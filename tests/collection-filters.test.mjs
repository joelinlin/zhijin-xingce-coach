import test from 'node:test';
import assert from 'node:assert/strict';
import {collectionValues,collectionPage,filterTrainingRecords,filterOriginalQuestions,filterReviewActions,filterLearningCards,PAGE_SIZES,normalizePageSize,pageSizeSelect} from '../dist/collection-filters.mjs';
import {saveLearningCard} from '../dist/learning-cards.mjs';

test('训练筛选同时应用考试、模块、日期、熟悉度和多关键词，不污染训练证据',()=>{
  const rows=[{id:'a',exam:'hainan',module:'资料分析',date:'2026-11-28',familiarity:'unseen',validity:'valid',source:'粉笔专项',topic:'基期比重'},
    {id:'b',exam:'hainan',module:'资料分析',date:'2026-11-29',familiarity:'repeat',validity:'valid',source:'粉笔专项',topic:'基期比重'},
    {id:'c',exam:'national',module:'资料分析',date:'2026-11-28',familiarity:'unseen',validity:'valid',source:'粉笔专项',topic:'基期比重'}];
  const before=structuredClone(rows),filters={exam:'hainan',module:'资料分析',from:'2026-11-28',to:'2026-11-28',query:'粉笔 比重',familiarity:'unseen',validity:'valid'};
  assert.deepEqual(filterTrainingRecords(rows,filters).map(r=>r.id),['a']);assert.deepEqual(rows,before);
  assert.equal(filterTrainingRecords(rows,{...filters,from:'2026-11-29'}).length,0);
  assert.deepEqual(filterTrainingRecords(rows,{exam:'hainan'}).map(r=>r.id),['b','a']);
});
test('原题组合筛选覆盖材料与错因，空状态可以单独核对',()=>{
  const rows=[{id:'q1',module:'资料分析',topic:'基期比重',cause:'单位混淆',material:'金额单位万元',raw:{status:'复习中'}},
    {id:'q2',module:'资料分析',topic:'基期比重',cause:'公式错误',material:'金额单位万元',raw:{}}];
  assert.deepEqual(filterOriginalQuestions(rows,{module:'资料分析',topic:'基期比重',cause:'单位混淆',status:'复习中',query:'万元'}).map(q=>q.id),['q1']);
  assert.deepEqual(filterOriginalQuestions(rows,{status:'待核对'}).map(q=>q.id),['q2']);
  assert.equal(filterOriginalQuestions(rows,{cause:'未出现的错因'}).length,0);
});
test('改进动作按复测日期排序，到期筛选不把缺失日期当成已到期',()=>{
  const rows=[{id:'later',module:'言语理解',status:'corrected',topic:'中心理解',dueDate:'2026-12-02'},
    {id:'due',module:'言语理解',status:'corrected',topic:'中心理解',dueDate:'2026-11-28',action:'圈出转折'},
    {id:'unknown',module:'言语理解',status:'corrected',topic:'中心理解'}];
  assert.deepEqual(filterReviewActions(rows,{module:'言语理解',status:'corrected',due:'due',query:'中心 转折'},'2026-11-29').map(r=>r.id),['due']);
  assert.deepEqual(filterReviewActions(rows).map(r=>r.id),['due','later','unknown']);
});
test('分类筛选分页可访问尾页，条件变化收缩页码，无结果可恢复第一页',()=>{
  const rows=Array.from({length:25},(_,i)=>({id:i,module:i%2?'言语理解':'资料分析'}));
  assert.deepEqual(collectionPage(rows,3).items.map(r=>r.id),[20,21,22,23,24]);
  assert.equal(collectionPage(rows.slice(0,2),3).page,1);
  assert.deepEqual(collectionPage([],99),{items:[],page:1,pages:1,total:0,size:10});
  assert.equal(collectionPage(rows,-2).page,1);
  assert.deepEqual(collectionValues([...rows,{module:''}], 'module').sort(),['言语理解','资料分析'].sort());
});
test('每页数量可选项统一为 10/50/100/500/1000，默认 10，非法值回退 10',()=>{
  assert.deepEqual(PAGE_SIZES,[10,50,100,500,1000]);
  assert.equal(normalizePageSize('50'),50);
  assert.equal(normalizePageSize(500),500);
  assert.equal(normalizePageSize(undefined),10);
  assert.equal(normalizePageSize(12),10);
  assert.equal(normalizePageSize(-1),10);
  const rows=Array.from({length:25},(_,i)=>({id:i}));
  assert.equal(collectionPage(rows,1,50).pages,1);
  assert.equal(collectionPage(rows,1,1000).items.length,25);
  assert.equal(collectionPage(rows,1,'100').size,100);
  assert.equal(collectionPage(rows,1).size,10);
  const select=pageSizeSelect('data-page-size="test"',50);
  assert.match(select,/data-page-size="test"/);
  assert.match(select,/value="50" selected/);
  assert.match(pageSizeSelect('data-page-size="t"',12),/value="10" selected/);
  for(const n of PAGE_SIZES)assert.match(select,new RegExp(`value="${n}"`));
});
test('个人积累支持主题、模块、来源和回忆阶段组合，老卡进入未分类',()=>{
  const rows=[{id:'new',term:'因地制宜',category:'条件变化',module:'言语理解',stage:0,source:'专项讲义'},
    {id:'due',term:'因时制宜',category:'条件变化',module:'言语理解',stage:2,nextReview:'2026-11-28',source:'专项讲义'},
    {id:'later',term:'因势利导',category:'条件变化',module:'言语理解',stage:3,nextReview:'2026-12-10'},
    {id:'old',term:'随遇而安'}];
  assert.deepEqual(filterLearningCards(rows,{category:'条件变化',module:'言语理解',scope:'due',query:'讲义'},'2026-11-29').map(c=>c.id),['new','due']);
  assert.deepEqual(filterLearningCards(rows,{scope:'remembered'}).map(c=>c.id),['later']);
  assert.deepEqual(filterLearningCards(rows,{category:'未分类'}).map(c=>c.id),['old']);
  const result=saveLearningCard({wordNotes:[]},'words',{id:'w',term:'因地制宜',meaning:'依据地方条件',category:' 条件变化 ',module:'言语理解'},'2026-11-29');
  const revised=saveLearningCard(result.archive,'words',{...result.card,category:'成语·条件变化'},'2026-11-29');
  assert.equal(result.card.category,'条件变化');assert.equal(revised.card.category,'成语·条件变化');
});
