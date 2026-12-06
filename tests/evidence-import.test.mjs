import test from 'node:test';import assert from 'node:assert/strict';
import {mergeArchives} from '../web/repetition.mjs';import{prepareLegacyImport}from'../web/legacy-adapter.mjs';import{parseLegacy}from'../web/legacy.mjs';import{filterOriginalQuestions}from'../web/collection-filters.mjs';
const attempt={id:'source-hash:7:answer-vector',result:'错误',answer:'B',standardAnswer:'A',seconds:null,independent:null};
const q={id:'import-1',paper:'试卷',qno:7,stem:'独立题面',options:['甲','乙','丙','丁'],module:'资料分析',point:'现期平均数',notes:['混淆笔记：分子与分母待核'],tags:['已见原题','错因待确认'],trainingPriority:'基础优先（待验证）',status:'待复盘',stage:0,sourceQuestionKey:'hash:7',sourceAttempts:[attempt],importEvidence:[{id:'hint:7',priority:'基础优先（待验证）',tags:['已见原题'],note:'时间主体单位需独立复核'}]};
const incoming={kind:'zhijin-evidence-import',wrongQuestions:[q],reviewRecords:[],_images:{}};
const empty={wrongQuestions:[],reviewRecords:[],_images:{}};
test('历史包预检、重复导入与序列化重载不重复记账',()=>{const prepared=prepareLegacyImport(incoming).archive;const first=mergeArchives(empty,prepared);assert.equal(first.summary.addedQuestions,1);assert.equal(first.summary.addedSourceAttempts,1);const second=mergeArchives(JSON.parse(JSON.stringify(first.archive)),prepared);assert.equal(second.summary.addedQuestions,0);assert.equal(second.summary.addedSourceAttempts,0);assert.deepEqual(second.archive,first.archive);assert.deepEqual(empty.wrongQuestions,[]);assert.equal(second.archive.reviewRecords.length,0)});
test('同卷同号同题关联已有题，保留确认分类、笔记、错因与三关',()=>{const old={...q,id:'legacy-7',sourceQuestionKey:undefined,sourceAttempts:[],importEvidence:[],stage:3,status:'复习中',classificationConfirmed:true,point:'原确认考点',cause:'原确认错因',notes:['原笔记']};const archive={...empty,wrongQuestions:[old]};const result=mergeArchives(archive,incoming);assert.equal(result.summary.addedQuestions,0);assert.equal(result.summary.addedSourceAttempts,1);assert.equal(result.archive.wrongQuestions[0].id,'legacy-7');for(const key of ['stage','status','point','cause','notes','classificationConfirmed'])assert.deepEqual(result.archive.wrongQuestions[0][key],old[key]);assert.equal(old.sourceAttempts.length,0)});
test('同号异题、同作答编号冲突不覆盖原记录',()=>{const wrong={...q,stem:'不同图形内容',id:'other',sourceQuestionKey:'different'};assert.equal(mergeArchives({...empty,wrongQuestions:[wrong]},incoming).summary.skippedQuestions,1);const conflict=structuredClone(incoming);conflict.wrongQuestions[0].sourceAttempts[0].answer='C';const r=mergeArchives(incoming,conflict);assert.equal(r.archive.wrongQuestions[0].sourceAttempts[0].answer,'B');assert.equal(r.summary.conflicts.length,1)});
test('分类、标签、混淆笔记与优先级可组合筛选',()=>{const parsed=parseLegacy(incoming).questions;assert.equal(filterOriginalQuestions(parsed,{module:'资料分析',topic:'现期平均数',priority:'基础优先（待验证）',query:'错因待确认 分子'}).length,1);assert.equal(filterOriginalQuestions(parsed,{priority:'战略暂缓'}).length,0)});
test('不能把猜测时长或错误答案关系混入历史证据',()=>{for(const patch of [{seconds:60},{independent:true},{answer:'A',result:'错误'},{standardAnswer:''}]){const bad=structuredClone(incoming);Object.assign(bad.wrongQuestions[0].sourceAttempts[0],patch);assert.throws(()=>mergeArchives(empty,bad));}});

test('旧版带字母选项与新版分离选项同题；短图形设问不凭文字合并',()=>{const old={...q,id:'old',sourceQuestionKey:undefined,options:q.options.map((x,i)=>'ABCD'[i]+'. '+x),sourceAttempts:[]};assert.equal(mergeArchives({...empty,wrongQuestions:[old]},incoming).summary.retainedQuestions,1);const graph={...q,id:'g1',sourceQuestionKey:undefined,stem:'如下图',options:['','','','']};const next={...graph,id:'g2'};assert.equal(mergeArchives({...empty,wrongQuestions:[graph]},{...incoming,wrongQuestions:[next]}).summary.skippedQuestions,1)});

test('图片冲突导致新增题跳过时，不计入历史作答和待核新增数',()=>{const data={...incoming,wrongQuestions:[{...q,questionImageId:'image-1'}],_images:{'image-1':'new'}};const r=mergeArchives({...empty,_images:{'image-1':'old'}},data);assert.equal(r.summary.skippedQuestions,1);assert.equal(r.summary.addedSourceAttempts,0);assert.equal(r.summary.pendingClassification,0);assert.equal(r.archive.wrongQuestions.length,0)});

test('相同PDF题号从解析和历史包进入时仅记一次，冲突保留原证据',()=>{
 const original={...q,sourceAttempts:[{...attempt,sourceHash:'pdfhash',questionNumber:7}]};
 const daily={...original,sourceAttempts:[{...original.sourceAttempts[0],id:'pdf:pdfhash:7'}]};
 const first={...empty,wrongQuestions:[original]};
 const second=mergeArchives(first,{...incoming,wrongQuestions:[daily]});
 assert.equal(second.summary.addedSourceAttempts,0);assert.equal(second.archive.wrongQuestions[0].sourceAttempts.length,1);
 daily.sourceAttempts[0].answer='C';assert.equal(mergeArchives(first,{...incoming,wrongQuestions:[daily]}).summary.conflicts.length,1);
 daily.sourceAttempts[0].answer='B';daily.sourceAttempts[0].seconds=60;assert.throws(()=>mergeArchives(first,{...incoming,wrongQuestions:[daily]}));
 assert.equal(original.sourceAttempts[0].answer,'B');
});

test('同题第二份来源保留独立历史作答，重复导入不重复记账且不动三关',()=>{
 const old={...q,stage:3,status:'复习中',classificationConfirmed:true,notes:['已确认笔记'],sourceAttempts:[{...attempt,sourceHash:'source-one',questionNumber:7}]};
 const newer={...q,id:'second-source-id',sourceQuestionKey:'source-two:7',sourceAttempts:[{...attempt,id:'second-source-attempt',sourceHash:'source-two',questionNumber:7}]};
 const first=mergeArchives({...empty,wrongQuestions:[old]},{...incoming,wrongQuestions:[newer]});assert.equal(first.summary.addedQuestions,0);assert.equal(first.summary.addedSourceAttempts,1);assert.equal(first.archive.wrongQuestions[0].sourceAttempts.length,2);
 const twice=mergeArchives(first.archive,{...incoming,wrongQuestions:[newer]});assert.equal(twice.summary.addedSourceAttempts,0);assert.equal(twice.archive.wrongQuestions[0].stage,3);assert.deepEqual(twice.archive.wrongQuestions[0].notes,old.notes);assert.equal(twice.archive.wrongQuestions[0].classificationConfirmed,true);
});
