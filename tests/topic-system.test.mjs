import test from 'node:test';
import assert from 'node:assert/strict';
import {TOPIC_REGISTRY,topicPlan,topicIdentity,resolveTopic,topicQuestions,topicStudyEvidence,topicLibraryEntries} from '../web/topic-system.mjs';
import {topicDetail,topicMatches} from '../web/topic-library-view.mjs';
import {KNOWLEDGE_ENTRIES} from '../web/method-knowledge.mjs';
import {reviewCauseOptions} from '../web/redo-workbench.mjs';

test('登记考点ID唯一，别名统一而自定义与未知考点不强归',()=>{
 assert.equal(TOPIC_REGISTRY.length,187);assert.equal(new Set(TOPIC_REGISTRY.map(t=>t.id)).size,187);
 assert.equal(topicIdentity({module:'资料',point:'基期平均数'}).topicId,resolveTopic('资料分析','基期平均数').id);
 assert.equal(topicIdentity({module:'资料分析',point:'我的自定义'}).topicId,'');
});
test('六模块路径均含四类错因、动作和核验；不把末步对照选项误标为超时',()=>{
 for(const node of TOPIC_REGISTRY){const p=topicPlan(node.module,node.title);assert.ok(p.steps.length>=3,node.title);assert.deepEqual(new Set(p.causes.map(c=>c.category)),new Set(['knowledge','process','reading','time']));assert.ok(p.causes.every(c=>c.action&&c.check));}
 const p=topicPlan('判断推理','包含与组成关系');assert.equal(p.steps.at(-1).category,'process');assert.match(p.guide.steps[1].ask,/不能倒/);
});
test('比重口径单独走查，细粒度错因与复盘下拉一致',()=>{
 const same=topicPlan('资料分析','比重差'),change=topicPlan('资料分析','两期比重');assert.match(same.boundary,/同年/);assert.match(change.formula,/1\+a/);
 for(const c of change.causes)assert.ok(reviewCauseOptions('资料分析','两期比重',c.categoryTitle).second.includes(c.label));
 assert.equal(change.steps.length,5);assert.match(change.steps[0].ask,/时间/);assert.match(change.transferStandard,/猜蒙/);
});
test('考试档案分开、重复作答去重、旧数据只读，C类不冒用A类证据',()=>{
 const node=resolveTopic('资料分析','基期平均数');const qs=[{id:'a',module:node.module,point:node.title,examProfile:'职测A',stage:2,notes:'自定义笔记',sourceAttempts:[{id:'one',result:'错误'}]},{id:'b',module:node.module,point:node.title,examProfile:'行测',sourceAttempts:[{id:'one',result:'错误'}]}];const before=JSON.stringify(qs);
 assert.equal(topicQuestions(qs,node,'职测A').length,1);assert.equal(topicQuestions(qs,node,'职测C').length,0);assert.equal(topicStudyEvidence(qs,node).history,1);
 assert.match(topicDetail(node.id,qs,KNOWLEDGE_ENTRIES,'职测C'),/C类保留原卷五部分/);assert.equal(JSON.stringify(qs),before);
 assert.match(topicDetail(node.id,qs,KNOWLEDGE_ENTRIES,'职测A'),/自定义笔记/);assert.ok(topicMatches('资料分析','基期 平均数').some(n=>n.id===node.id));
});

test('细分路径能回到其原始题型走查，不丢失父方法',()=>{const node=resolveTopic('判断推理','包含与组成关系');assert.ok(topicLibraryEntries(KNOWLEDGE_ENTRIES,node).some(e=>e.id==='guide-analogy'));});

test('旧资料章节路径解析为稳定考点ID，不改已确认标签，并关联增长量方法',()=>{
 const q={module:'资料分析',point:'3 增长量 / 给现期和增长率（核心）',classificationConfirmed:true,stage:3,notes:['原笔记']},before=JSON.stringify(q);
 const node=resolveTopic(q.module,q.point);assert.ok(node);assert.equal(node.id,resolveTopic(q.module,'给现期和增长率（核心）').id);assert.equal(topicIdentity(q).topicId,node.id);
 const plan=topicPlan(q.module,q.point);assert.match(plan.formula,/现期.*r/);assert.ok(plan.card);assert.ok(topicLibraryEntries(KNOWLEDGE_ENTRIES,node).some(e=>e.card?.key===plan.card.key));assert.equal(topicQuestions([q],node).length,1);assert.equal(JSON.stringify(q),before);assert.equal(resolveTopic('资料分析','我的章节 / 给现期和增长率（核心）'),null);
});
