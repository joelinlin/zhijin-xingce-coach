import test from 'node:test';import assert from 'node:assert/strict';
import {normalizeInsightQuestion,buildModuleStats} from '../dist/module-insights.mjs';
const q=(id,module,point,cause,detail='',extra={})=>normalizeInsightQuestion({id,module,point,cause,calcCause:detail,...extra});
test('最新已提交归因优先、模块别名合并，原始对象保持不变',()=>{const old={id:'1',module:'言语理解与表达',point:'中心理解',cause:'计算错',workbenchReview:{fields:{point:'逻辑填空',cause:'提示词没看到',calcCause:'漏看转折'}}};const item=normalizeInsightQuestion(old);assert.equal(item.module,'言语理解');assert.equal(item.cause,'提示词没看到');assert.equal(item.point,'逻辑填空');assert.equal(old.cause,'计算错');});
test('六模块、全部已收录考点与自定义分类均保留，同名错因不跨模块混算',()=>{const s=buildModuleStats([q('1','资料分析','比重','审题错'),q('2','言语理解与表达','中心理解','审题错'),q('3','资料分析','自定义考点','单位关'),q('4','新模块','','')],[],{});assert.equal(s.modules.length,9);assert.equal(s.modules.find(m=>m.module==='资料分析').count,2);assert.equal(s.modules.find(m=>m.module==='言语理解').count,1);assert.equal(s.modules.find(m=>m.module==='数量关系').count,0);assert.equal(s.modules.find(m=>m.module==='资料分析').points.length,2);assert.equal(s.modules.find(m=>m.module==='新模块').points[0].point,'考点待确认');});
test('习惯复发只计明确记录同类错因的失败，成功与无归因日志不能冒充复发',()=>{const item=q('1','资料分析','比重','单位关');const logs=[{wqid:'1',correct:false,process:{cause:'单位关'}},{wqid:'1',correct:0,process:{cause:'单位关'}},{wqid:'1',correct:false,process:{cause:'计算关'}},{wqid:'1',correct:false},{wqid:'1',correct:true,process:{cause:'单位关'}}];const h=buildModuleStats([item],logs,{}).habits[0];assert.equal(h.failures,2);assert.equal(h.repeatIds.length,1);assert.equal(h.unconfirmed,1);});
test('写了动作、原题答对和旧标签均不自动等于习惯已纠正',()=>{const a=q('1','判断推理','类比','二级辨析缺位','',{workbenchReview:{fields:{cause:'二级辨析缺位',nextAction:'先造句再二级辨析'}}});const b=q('2','判断推理','定义','粗心');const s=buildModuleStats([a,b],[{wqid:'1',correct:true}],{});assert.equal(s.corrections[0].status,'awaiting');assert.equal(s.corrections[1].status,'undiagnosed');assert.equal(s.corrections[0].action,'先造句再二级辨析');});

import { reviewInsights, reviewExportRows } from '../dist/review-insights.mjs';
test('纠正状态只接受关联动作的合格未见题证据，导出与模块统计一致',()=>{
 const item=q('1','资料分析','基期量','时间看错','',{workbenchReview:{fields:{cause:'时间看错',nextAction:'先圈时间'}}});
 const validation={count:20,accuracy:85,minutes:25};
 const action={id:'a',legacyId:'1',module:'资料分析',topic:'基期量',exam:'hainan',createdAt:'2026-11-26',action:'先圈时间',cause:'时间看错',validation:{...validation,frozenAt:'2026-11-26T04:00:00Z'}};
 const record={id:'r',date:'2026-11-28',exam:'hainan',module:'资料分析',topic:'基期量',actionIds:['a'],familiarity:'unseen',validity:'valid',complete:true,appliedAction:true,repeatedIssue:false,actionValidation:{a:validation},total:20,correct:17,minutes:25};
 const state={reviews:[action],records:[record]};
 assert.equal(buildModuleStats([item],[],state).corrections[0].status,'passed');
 const unconfirmed=buildModuleStats([{...item,attributed:false}],[],state).corrections[0];assert.equal(unconfirmed.status,'undiagnosed');assert.match(unconfirmed.why,/尚未/);
 const changed={...item,workbenchReview:{...item.workbenchReview,attemptId:'new'}};assert.equal(buildModuleStats([changed],[],{...state,reviews:[{...action,sourceAttemptId:'old'}]}).corrections[0].status,'awaiting');
 assert.equal(buildModuleStats([item],[],{...state,records:[{...record,repeatedIssue:true}]}).corrections[0].status,'failed');
 assert.equal(buildModuleStats([item],[],{...state,records:[{...record,familiarity:'familiar'}]}).corrections[0].status,'awaiting');
 const shown=reviewInsights({wrongQuestions:[item,q('2','言语理解与表达','中心理解','主体丢失')]},'2026-11-29',{},state),sheets=reviewExportRows(shown);
 assert.equal(sheets['模块汇总'].slice(1).reduce((n,r)=>n+r[1],0),2);
 assert.equal(sheets['考点汇总'].length,3);assert.equal(sheets['1_资料分析'][1][3],1);
 assert.equal(sheets['纠正进展'][1][7],'本组新题验证通过');assert.equal(sheets['做题习惯'].length,3);
 const filtered=reviewInsights({wrongQuestions:shown.questions},'2026-11-29',{module:'言语理解与表达'},state);assert.equal(filtered.questions.length,1);assert.equal(reviewExportRows(filtered)['纠正进展'].length,2);
});

test('重刷日志参与模块失败和习惯核对，导出区分记录来源',()=>{const raw={wrongQuestions:[q('q','判断推理','类比','二级辨析缺位')],reviewRecords:[{wqid:'q',date:'2026-11-28',correct:false,cause:'二级辨析缺位'}],rescreenRecords:[{wqid:'q',date:'2026-11-29',correct:false,cause:'二级辨析缺位'}]};const s=reviewInsights(raw,'2026-11-29');assert.equal(s.habits[0].repeatIds.length,1);assert.equal(s.logs.length,2);assert.equal(reviewExportRows(s)['复习日志'][2][1],'错题重刷');assert.equal(reviewInsights(raw,'2026-11-28').logs.length,1);});

test('错空题库的题数和来源作答不能冒充完整卷正确率分母',()=>{
 const raw={wrongQuestions:Array.from({length:760},(_,i)=>({id:String(i),module:'资料分析',point:'识别与比重计算',sourceAttempts:[{id:'source-'+i,result:'错误',answer:'B',standardAnswer:'A',seconds:null,independent:null}]})),reviewRecords:[]};
 const model=reviewInsights(raw,'2026-12-06'),sheets=reviewExportRows(model);assert.equal(model.questions.length,760);assert.ok(model.modules.every(m=>m.evidence.accuracy===null));assert.ok(model.modules.every(m=>m.training.accuracy===null));assert.match(sheets['统计口径'].find(r=>r[0]==='错空题库分母')[1],/不能据此计算全卷正确率/);
});
