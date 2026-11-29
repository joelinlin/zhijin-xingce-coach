import test from 'node:test';
import assert from 'node:assert/strict';
import {calculationItem,isCalculationCorrect} from '../dist/drills.mjs';
test('calculation drills use exact arithmetic including zero random boundary',()=>{for(const random of [()=>0,()=>0.999999,()=>0.5]){for(const kind of ['add','subtract','multiply','divide','percent']){const q=calculationItem(kind,random);assert.ok(Number.isFinite(q.answer));assert.ok(isCalculationCorrect(String(q.answer),q.answer));assert.ok(!isCalculationCorrect('',q.answer));assert.ok(!isCalculationCorrect(String(q.answer+1),q.answer));}}assert.equal(calculationItem('add',()=>0).answer,200);assert.equal(calculationItem('divide',()=>0).answer,12);assert.equal(calculationItem('percent',()=>0).answer,50);});

import {readFileSync} from 'node:fs';
import {CALCULATION_TYPES,calculationChoiceItem,prepareFindingItem,gradeDrillItem,summarizeDrill,importedCalculationItems,sampleDrillItems} from '../dist/drills.mjs';
const bank=JSON.parse(readFileSync(new URL('../dist/data/find-bank.json',import.meta.url),'utf8'));
test('五类选项题的数值可由材料独立回算，选项唯一且来源不是冒称真题',()=>{
 for(const random of [()=>0,()=>.5,()=>.999999])for(const [kind] of CALCULATION_TYPES){const q=calculationChoiceItem(kind,random),numbers=q.material.match(/\d+(?:\.\d+)?/g).map(Number);let expected;
  if(kind==='base')expected=numbers[1]/(1+numbers[2]/100);
  if(kind==='growth')expected=numbers[1]*numbers[2]/(100+numbers[2]);
  if(kind==='share')expected=numbers[2]/numbers[1]*100;
  if(kind==='average')expected=numbers[1]/numbers[2];
  if(kind==='mixed')expected=(numbers[1]*numbers[4]+numbers[2]*numbers[5])/(numbers[1]+numbers[2]);
  assert.equal(q.answerValue,Math.round(expected*10)/10,kind+JSON.stringify(numbers));assert.equal(parseFloat(q.options[q.answer]),q.answerValue);assert.equal(new Set(q.options).size,4);assert.equal(q.sourceKind,'simulated');assert.match(q.source,/不是真题/);
 }
});
test('12道旧找数保留材料选项，全部有匹配定位与三类识别',()=>{
 for(const [i,q] of bank.items.entries()){const item=prepareFindingItem(q,i);assert.deepEqual(item.options,q.options);assert.equal(item.material,q.material);assert.ok(item.identification.location==='missing'||item.passages[Number(item.identification.location)]);for(const key of ['time','unit','subject'])assert.ok(item.identifyOptions[key].includes(item.identification[key]));}
 assert.equal(prepareFindingItem(bank.items[5],5).identification.location,'missing');
});
test('正确率、定位完整、独立性与用时分别判定，空答案不当A',()=>{
 const q=prepareFindingItem(bank.items[0],0),good={answer:q.answer,seconds:12,mode:'independent',identification:q.identification};assert.equal(gradeDrillItem(q,good).qualified,true);
 for(const override of [{identification:{}},{mode:'guess'},{mode:'hinted'},{mode:'unknown'},{seconds:31},{seconds:null}]){const r=gradeDrillItem(q,{...good,...override});assert.equal(r.correct,true);assert.equal(r.qualified,false);}
 assert.equal(gradeDrillItem(q,{...good,timedOut:true}).correct,false);assert.equal(gradeDrillItem(q,{...good,answer:null}).correct,false);assert.equal(gradeDrillItem(q,{...good,answer:''}).correct,false);
 const calc=calculationChoiceItem();assert.equal(gradeDrillItem(calc,{answer:calc.answer,seconds:20,mode:'independent'}).qualified,false);assert.equal(gradeDrillItem(calc,{answer:calc.answer,seconds:20,mode:'independent',strategy:'直接计算'}).qualified,true);
 const summary=summarizeDrill([gradeDrillItem(q,good),gradeDrillItem(q,{...good,identification:{},mode:'guess',seconds:20})]);assert.equal(summary.correct,2);assert.equal(summary.qualified,1);assert.equal(summary.averageSeconds,16);assert.equal(summary.nonIndependent,1);assert.equal(summary.identificationMisses.unit,1);
});
test('原题入口仅接受完整文字题且保持原题来源和熟悉度，不暴露旧归因',()=>{
 const q={id:'real',module:'资料分析',point:'基期量',paper:'个人导入来源',stem:'求上年收入',material:'本年120，增长20%',options:['90','100','110','120'],correctAnswer:'B',cause:'旧提示',myAnswer:'C',sourceExplanation:'原解析'};
 const raw={wrongQuestions:[q,{...q,id:'simulation',basicDrill:true},{...q,id:'no-answer',correctAnswer:''},{...q,id:'missing',options:['','','','']},{...q,id:'suspect',materialSuspect:true}]};const rows=importedCalculationItems(raw);assert.equal(rows.length,1);assert.equal(rows[0].sourceQuestionId,'real');assert.equal(rows[0].source,'个人导入来源');assert.equal(rows[0].familiarity,'repeat');assert.equal(rows[0].cause,undefined);assert.equal(rows[0].myAnswer,undefined);assert.equal(sampleDrillItems(rows,10).length,1);
});
