import test from 'node:test';
import assert from 'node:assert/strict';
import { REVIEW_GUIDES, reviewGuideFor } from '../dist/review-guides.mjs';

test('review paths distinguish formal logic, argument, analogy and unknown topics',()=>{
  for(const [point,id] of [['翻译推理','translate'],['真假推理','truth'],['组合排列','arrangement'],['削弱选非','argument'],['类比推理','analogy'],['定义判断','definition'],['图形推理','figure'],['解释矛盾','explain'],['日常结论','daily'],['逻辑判断','pending']]) assert.equal(reviewGuideFor('判断推理',point).id,id);
  assert.equal(reviewGuideFor('判断推理','待确认').id,'pending');
  assert.equal(reviewGuideFor('判断推理','翻译推理').steps.some(s=>s.key==='claim'),false);
});
test('language paths resolve real topic aliases without defaulting to logical cloze',()=>{
  for(const [point,id] of [['中心理解','main'],['语句排序','sort'],['逻辑填空 / 词义侧重','fill'],['语句填空','sentence'],['细节判断','detail'],['标题选择','title'],['词句理解','word']]) assert.equal(reviewGuideFor('言语理解与表达',point).id,id);
});
test('specific ratio and quantitative topics beat generic paths',()=>{
  assert.equal(reviewGuideFor('资料分析','基期比重增长率').id,'base-average');
  assert.equal(reviewGuideFor('资料分析','年均增长率').id,'growth');
  assert.equal(reviewGuideFor('资料分析','直接找数').id,'data');
  for(const [point,id] of [['工程问题','engineering'],['相遇追及','travel'],['经济利润','profit'],['概率问题','counting'],['最值问题','extreme'],['未知题型','quantity']]) assert.equal(reviewGuideFor('数量关系',point).id,id);
});
test('every selectable title round trips and preserves unique evidence fields',()=>{
  assert.equal(new Set(REVIEW_GUIDES.map(g=>g.id)).size,REVIEW_GUIDES.length);
  for(const g of REVIEW_GUIDES){assert.equal(reviewGuideFor(g.module,g.title).id,g.id);assert.ok(g.steps.length>=4);assert.equal(new Set(g.steps.map(s=>s.key)).size,g.steps.length);assert.ok(g.pitfall&&g.pass&&g.chain);}
  assert.equal(reviewGuideFor('政治理论与常识','').id,'knowledge');
});
