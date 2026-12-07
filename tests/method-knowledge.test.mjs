import { CAREER_C_GUIDES } from '../dist/career-c.mjs';
import { EVIDENCE_LEARNING } from '../dist/evidence-learning.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { KNOWLEDGE_ENTRIES, filterKnowledge, knowledgeBranches, relatedKnowledge } from '../dist/method-knowledge.mjs';
import { TOPIC_CATALOG } from '../dist/content-catalog.mjs';
import { REVIEW_GUIDES } from '../dist/review-guides.mjs';
import { ZL_METHOD_CARDS } from '../dist/pedagogy/lib-ziliao.mjs';
test('knowledge navigation retains every existing topic, walkthrough and formula without changing source content',()=>{
 assert.equal(KNOWLEDGE_ENTRIES.length,TOPIC_CATALOG.length+REVIEW_GUIDES.length+ZL_METHOD_CARDS.length+EVIDENCE_LEARNING.length+CAREER_C_GUIDES.length);assert.equal(new Set(KNOWLEDGE_ENTRIES.map(e=>e.id)).size,KNOWLEDGE_ENTRIES.length);
 for(const topic of TOPIC_CATALOG)assert.deepEqual(KNOWLEDGE_ENTRIES.find(e=>e.id===topic.id).lines,topic.lines);
 for(const card of ZL_METHOD_CARDS)assert.deepEqual(KNOWLEDGE_ENTRIES.find(e=>e.card?.key===card.key).card,card);
 for(const guide of REVIEW_GUIDES)assert.deepEqual(KNOWLEDGE_ENTRIES.find(e=>e.guide?.id===guide.id).guide,guide);
});
test('figure 3+3 keeps all original branch paths and links only same-module related content',()=>{
 const rows=filterKnowledge({source:'图形推理 · 刘义恒「3+3」'});assert.equal(rows.length,15);assert.equal(new Set(rows.map(e=>e.section)).size,5);assert.ok(rows.every(e=>e.family==='图形推理 · 3+3'));
 for(const row of rows)assert.ok(relatedKnowledge(row).every(e=>e.id!==row.id&&e.module===row.module&&e.family===row.family));
});
test('combined source chapter kind and multi-keyword search keeps correct ancestry',()=>{
 const results=filterKnowledge({module:'资料分析',kind:'formula',query:'基期 平均数'});assert.ok(results.some(e=>e.card.key==='pjs_jiqi'));assert.ok(results.every(e=>e.module==='资料分析'));
 assert.equal(filterKnowledge({module:'判断推理',kind:'formula'}).length,0);assert.equal(filterKnowledge({query:'不存在xyz'}).length,0);
 const entry=KNOWLEDGE_ENTRIES.find(e=>e.card?.key==='pjs_jiqi');assert.equal(entry.family,'平均数');assert.ok(filterKnowledge({source:entry.source,section:entry.section}).includes(entry));
});
test('outline reconstruction retains deep leaves and siblings, including skipped depth levels',()=>{
 const lines=[{title:'根',depth:0},{title:'一',depth:1},{title:'深层',depth:4},{title:'二',depth:1},{title:'另一根',depth:0}];const tree=knowledgeBranches(lines);
 assert.equal(tree[0].children[0].children[0].title,'深层');assert.equal(tree[0].children[1].title,'二');assert.equal(tree[1].title,'另一根');
 const flatten=nodes=>nodes.flatMap(n=>[n.title,...flatten(n.children)]);for(const entry of TOPIC_CATALOG)assert.deepEqual(flatten(knowledgeBranches(entry.lines)),entry.lines.map(l=>l.title));
});

test("题面辨析条目可按模块与关键词找到，保留适用边界及未见题验证",()=>{const rows=filterKnowledge({source:"题面辨析与验证"});assert.equal(rows.length,9);assert.ok(filterKnowledge({module:"资料分析",query:"比重 时间"}).some(r=>r.id==="evidence-share"));assert.ok(rows.every(r=>r.note.pitfalls.length&&r.note.verify.length));});
