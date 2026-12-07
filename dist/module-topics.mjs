// 模块-考点归类：唯一权威来源（single source of truth）。
// 结构：复盘体系考点（REVIEW_GUIDES）为第一组，其后按考情分组的细分考点（FINE_GROUPS）。
// 规则：
//  1. 每个考点只归属一个模块 / 一个分组；跨模块复用（如"政治理论与常识"）用并集，不重复登记。
//  2. 同义 / 重复考点在此处合并为一个规范名称，下拉层不再做字符串级合并。
//  3. 新增考点：在 FINE_GROUPS 对应分组追加；若该考点有专属复盘步骤，同步在 topic-review-steps.mjs 登记。
//  4. 旧 content-catalog.mjs（课程目录原文）不作为归类来源，仅供方法库知识条目使用。

import { CAREER_C_GUIDES } from './career-c.mjs';
import { REVIEW_GUIDES } from './review-guides.mjs';
import { ZL_POINTS } from './pedagogy/lib-ziliao.mjs';

// 按考情细分的考点分组：[分组名, [考点, ...]]。资料分析直接复用工作台 ZL_POINTS（与重做页考点下拉一致）。
const FINE_GROUPS = {
  ...Object.fromEntries(['科学推理','综合分析'].map(module=>[module,[...new Set(CAREER_C_GUIDES.filter(g=>g.module===module).map(g=>g.group))].map(group=>[group,CAREER_C_GUIDES.filter(g=>g.module===module&&g.group===group).map(g=>g.title)])])),
  '资料分析': Object.entries(ZL_POINTS).map(([group, topics]) => [group, topics]),
  '判断推理': [
    ['类比推理', ['全同与并列关系', '包含与组成关系', '交叉关系', '对应关系（功能/材料/因果/方式目的）', '语法关系与造句', '比喻象征义与成语']],
    ['定义判断', ['单定义要件拆解', '多定义辨析', '选非类定义']],
    ['图形推理', ['位置规律（平移/旋转/翻转）', '样式规律（叠加运算）', '属性规律（对称/曲直/封闭）', '数量规律（点线角面素）', '空间重构（六面体/四面体/三视图）']],
    ['逻辑判断 · 翻译与集合', ['翻译推理（假言与逆否）', '集合推理（所有/有些）', '朴素逻辑与综合推理']],
    ['逻辑判断 · 真假与排列', ['真假推理（矛盾与反对）', '组合排列（匹配与排序）']],
    ['逻辑判断 · 论证与结论', ['加强论证', '削弱论证', '前提假设', '解释矛盾', '日常结论']],
  ],
  '言语理解': [
    ['逻辑填空', ['实词辨析', '成语辨析', '关联词（虚词）', '语境分析与提示词定位']],
    ['片段阅读', ['中心理解（主旨概括）', '意图判断与对策文段', '细节判断', '词句理解', '标题选择']],
    ['语句表达', ['语句排序', '语句填空', '接语选择（推断下文）']],
  ],
  '数量关系': [
    ['数字推理', ['数字推理（递推/差分/分组）']],
    ['高频必拿', ['工程问题（合作/交替）', '经济利润（成本/利润率/分段计费）', '容斥原理（二集合/三集合）', '和差倍比', '年龄问题']],
    ['行程与几何', ['基础行程', '相遇与追及', '比例行程', '几何问题（周长/面积/体积）', '浓度问题']],
    ['计数与最值', ['排列组合', '概率问题', '最值问题（构造）', '周期与余数']],
    ['考场策略', ['关系式建模与取舍']],
  ],
  '常识判断': [
    ['领域主类（细分待核）', ['法律常识','政治常识','经济常识','历史人文','科技常识','地理常识','国防军事','时政热点']],
    ['法律常识', ['宪法与国家机构', '民法（民法典）', '刑法', '行政法与行政诉讼']],
    ['政治常识', ['政治制度与国家大政']],
    ['经济常识', ['宏观经济与货币政策', '微观经济与市场机制']],
    ['历史人文', ['中国古代史', '中国近现代史', '文学与文化常识']],
    ['科技常识', ['理化生基础', '科技前沿与生活应用']],
    ['地理常识', ['自然地理', '中国地理与世界地理']],
    ['时政热点', ['海南本地时政与省情', '重要会议与文件']],
  ],
  '政治理论': [
    ['主题主类（细分待核）', ['习近平新时代中国特色社会主义思想','党史党建','毛中特','时政']],
    ['原理与体系', ['马克思主义基本原理', '毛泽东思想', '中国特色社会主义理论体系']],
    ['会议与文件', ['党的二十大与重要全会精神', '年度重要讲话与文件']],
  ],
};

const UNION_MODULES = { '政治理论与常识': ['政治理论', '常识判断'] };

// 模块 → 分组考点（第一组为复盘体系考点，其余为考情细分；组内有序、已去重）。
export function topicGroupsForModule(mod) {
  const sources = UNION_MODULES[mod] || [mod];
  const groups = [{ group: '复盘体系', topics: [] }];
  for (const src of sources) {
    for (const title of REVIEW_GUIDES.filter(g => g.module === src).map(g => g.title)) {
      if (!groups[0].topics.includes(title)) groups[0].topics.push(title);
    }
  }
  for (const src of sources) {
    for (const [group, topics] of FINE_GROUPS[src] || []) {
      let target = groups.find(g => g.group === group && g !== groups[0]);
      if (!target) { target = { group, topics: [] }; groups.push(target); }
      for (const topic of topics) if (!target.topics.includes(topic) && !groups[0].topics.includes(topic)) target.topics.push(topic);
    }
  }
  return groups;
}

// 模块 → 扁平考点列表（复盘体系在前，分组细考在后，已去重）。
export function topicsForModule(mod) {
  return topicGroupsForModule(mod).flatMap(({ topics }) => topics);
}

// 考点 → 归属模块（未登记返回 ''）。
export function moduleOfTopic(topic) {
  for (const mod of Object.keys(FINE_GROUPS)) if (topicsForModule(mod).includes(topic)) return mod;
  for (const mods of Object.values(UNION_MODULES)) for (const mod of mods) if (topicsForModule(mod).includes(topic)) return mod;
  return '';
}

// 考点 → 所在分组名（未登记返回 ''）。
export function groupOfTopic(mod, topic) {
  return topicGroupsForModule(mod).find(({ topics }) => topics.includes(topic))?.group || '';
}

// 完整映射快照（测试与文档生成用）。
export const MODULE_TOPIC_MAP = Object.fromEntries(
  [...Object.keys(FINE_GROUPS), ...Object.keys(UNION_MODULES), '综合分析', '整卷模考'].map(mod => [mod, topicsForModule(mod)]),
);
