import test from 'node:test';
import assert from 'node:assert/strict';
import { MODULES } from '../dist/engine.mjs';
import { REVIEW_GUIDES } from '../dist/review-guides.mjs';
import { ZL_POINTS } from '../dist/pedagogy/lib-ziliao.mjs';
import { MODULE_TOPIC_MAP, topicsForModule, topicGroupsForModule, moduleOfTopic, groupOfTopic } from '../dist/module-topics.mjs';
import { topicGuideFor, TOPIC_STEPS } from '../dist/topic-review-steps.mjs';

test('映射只覆盖行测模块，且主要模块考点库非空', () => {
  for (const mod of Object.keys(MODULE_TOPIC_MAP)) assert.ok(MODULES.includes(mod), `未知模块：${mod}`);
  for (const mod of ['资料分析', '判断推理', '言语理解', '数量关系', '常识判断', '政治理论', '政治理论与常识']) {
    assert.ok(MODULE_TOPIC_MAP[mod].length > 0, `${mod} 考点库为空`);
  }
});

test('每个模块考点库无重复、无空串、无旧目录残留，且按分组组织', () => {
  for (const [mod, topics] of Object.entries(MODULE_TOPIC_MAP)) {
    assert.equal(new Set(topics).size, topics.length, `${mod} 存在重复考点`);
    for (const topic of topics) {
      assert.ok(topic.trim(), `${mod} 存在空考点`);
      assert.doesNotMatch(topic, /^[(（]\s*[一二三四五六七八九十]/, `${mod} 残留课程目录式条目：${topic}`);
      assert.doesNotMatch(topic, /\bP\d+/, `${mod} 残留页码条目：${topic}`);
      assert.doesNotMatch(topic, /^第?[一二三四五六七八九十0-9]+讲/, `${mod} 残留讲次条目：${topic}`);
    }
  }
  const groups = topicGroupsForModule('判断推理');
  assert.equal(groups[0].group, '复盘体系');
  assert.ok(groups.length > 3, '判断推理应有多个考情分组');
});

test('资料分析：复盘体系考点在前，细分考点与工作台 ZL_POINTS 一致', () => {
  const topics = MODULE_TOPIC_MAP['资料分析'];
  for (const required of ['资料通用 · 审题到验算', '基期平均数与基期比重']) assert.ok(topics.includes(required), `缺少：${required}`);
  const zl = Object.values(ZL_POINTS).flat();
  for (const topic of zl) assert.ok(topics.includes(topic), `ZL_POINTS 考点未入库：${topic}`);
  for (const topic of topics.filter(t => !REVIEW_GUIDES.some(g => g.title === t))) assert.ok(zl.includes(topic), `资料分析出现库外考点：${topic}`);
});

test('每个考点都有可执行的复盘步骤（细分步骤库或复盘指南）', () => {
  for (const [mod, topics] of Object.entries(MODULE_TOPIC_MAP)) {
    for (const topic of topics) {
      const guide = topicGuideFor(mod, topic);
      assert.ok(guide.steps?.length, `${mod} / ${topic} 无复盘步骤`);
      assert.ok(guide.chain, `${mod} / ${topic} 无触发链`);
    }
  }
  for (const step of TOPIC_STEPS) {
    assert.ok(REVIEW_GUIDES.some(g => g.id === step.base), `${step.topic} 的父指南 ${step.base} 不存在`);
    assert.ok(moduleOfTopic(step.topic), `步骤库考点 ${step.topic} 未登记在考点库`);
  }
});

test('复盘体系每个考点都出现在归属模块的考点库中', () => {
  for (const guide of REVIEW_GUIDES) {
    assert.ok(topicsForModule(guide.module).includes(guide.title), `${guide.module} 缺少复盘考点：${guide.title}`);
    assert.equal(groupOfTopic(guide.module, guide.title), '复盘体系');
  }
});

test('常识判断不再混入类比推理式考点，跨模块条目各自归属清晰', () => {
  for (const topic of MODULE_TOPIC_MAP['常识判断']) assert.doesNotMatch(topic, /位置关系|职业关系|命名方式|并列关系/);
  assert.equal(moduleOfTopic('类比推理'), '判断推理');
  assert.equal(moduleOfTopic('宪法与国家机构'), '常识判断');
  assert.equal(groupOfTopic('常识判断', '宪法与国家机构'), '法律常识');
  assert.equal(moduleOfTopic('基期平均数与基期比重'), '资料分析');
  assert.equal(moduleOfTopic('海南本地时政与省情'), '常识判断');
  assert.equal(moduleOfTopic('不存在考点'), '');
});

test('聚合模块取并集且不引入额外条目，整卷级模块不做归类', () => {
  const union = MODULE_TOPIC_MAP['政治理论与常识'];
  assert.deepEqual([...new Set([...MODULE_TOPIC_MAP['政治理论'], ...MODULE_TOPIC_MAP['常识判断']])].sort(), [...union].sort());
  assert.equal(MODULE_TOPIC_MAP['综合分析'].length, 8);
  assert.equal(MODULE_TOPIC_MAP['科学推理'].length, 8);
  assert.deepEqual(MODULE_TOPIC_MAP['整卷模考'], []);
});

test('细分步骤动态匹配：精确命中优先，未登记考点回退复盘指南', () => {
  const fine = topicGuideFor('判断推理', '全同与并列关系');
  assert.equal(fine.title, '全同与并列关系');
  assert.equal(fine.base, 'analogy');
  const coarse = topicGuideFor('判断推理', '类比推理');
  assert.equal(coarse.id, 'analogy');
  const fallback = topicGuideFor('判断推理', '自定义未登记考点');
  assert.ok(fallback.steps.length, '未登记考点应回退模块兜底指南');
});
