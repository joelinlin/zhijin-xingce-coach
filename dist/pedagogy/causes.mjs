const CAUSES_BY_MODULE = {
  "科学推理": {causes:["研究对象选错","原理条件遗漏","图示或单位读错","推导步骤跳过","超时未取舍"],calc:["单位换算错误","符号方向错误"]},
  "综合分析": {causes:["变量与对照混淆","步骤依赖遗漏","结论过度外推","约束遗漏","可行冒充最优","图表取数错误","超时未取舍"],calc:["重复计数","固定成本遗漏"]},
  /* V3.0.0 资料分析错因升级为四关两级（Q2 决议：旧错因清空待补填）；二级选项来自 lib-ziliao.js ZL_TRAPS */
  "资料分析": { causes: ["计算关", "单位关", "方向关", "知识空白"],
               calc: [] },
  "判断推理": { causes: ["规律识别错", "要件找漏找错", "方向搞反（加强削弱选反）", "二级辨析缺位", "审题错", "方法错", "积累不足"],
               calc: [] },
  "言语理解": { causes: ["主旨句找错", "提示词没看到", "词语辨析不足", "程度轻重没比出", "主体偷换没察觉", "审题错", "积累不足"],
               calc: [] },
  "数量关系": { causes: ["题型没识别", "公式错", "计算错", "设元不当", "审题错", "该放弃没放弃", "时间不够"],
               calc: ["进位忘加", "符号搞反", "估算失真", "数位不对齐"] },
  "常识判断": { causes: ["知识点没记", "记混了", "审题错", "时政没覆盖"],
               calc: [] },
  /* V3.7.0 政治理论升独立模块后必须有自己的错因字典：
     缺这一项时 openReviewForm 的 `CAUSES_BY_MODULE[mod] || CAUSES_BY_MODULE["资料分析"]`
     会让政治理论题错落到资料分析四关错因上，提交校验还会按资料分析口径索要二级原因。 */
  "政治理论": { causes: ["原理表述记反", "会议年份记混", "文件名称记不准", "概念张冠李戴", "审题错", "积累不足"],
               calc: [] }
};

/* V3.9.18 言语·按子题型细分的错因归类（对齐用户提供的羲和复盘规范；复盘表单 rv-cause 动态切换为此表）。
 * 与 POINT_KB（考点知识卡·坑层）/ 复盘要点(tipMap) 三处口径一致，无重复。 */
const YY_CAUSES = {
  "逻辑填空": ["通读全文再看选项", "没找空旁标志词", "没预判就代入选项", "近义词只背释义没记差异", "成语只看意思没看主语身份", "回读只看读着顺没扣呼应", "固定搭配没记住", "其他"],
  "主旨概括": ["通读全文被细节淹没", "开头背景没折叠当成并列", "只盯高频名词没抓谓语", "尾句修饰对象当成核心话题", "选项以偏概全没识别", "选项范围扩大没识别", "偷换主体没发现", "其他"],
  "意图判断": ["通读全文被细节淹没", "只盯高频名词没抓谓语", "推断过度选了没提的对策", "主旨和意图没分清", "选项以偏概全没识别", "偷换主体没发现", "其他"],
  "标题填入": ["被修辞性标题吸引", "把修饰对象当核心主体", "范围过大", "只沾一边（只有主体没观点/只有观点没主体）", "其他"],
  "细节判断": ["绝对化表述没识别", "偷换主体/概念", "无中生有", "张冠李戴", "没看清选对/选错", "其他"],
  "语句排序": ["自己硬排不利用选项", "首句特征没识别", "指代词捆绑没找", "转折/并列捆绑没找", "时间顺序没注意", "其他"],
  "语句填空": ["只看空前后没看全文话题", "段尾空选了偏离核心的对策", "段中空没承上启下", "段首空没概括全文", "其他"],
  "接语选择": ["没紧扣最后一句新话题", "选了前文已讲过的内容", "选了离题太远的", "其他"],
  "词句理解": ["没定位原文凭感觉猜", "只看本句没结合上下文", "指代对象找错了", "词语本意和文中意思搞混", "其他"]
};
function yyCausesForPoint(pt) {
  const p = String(pt || "");
  if (p.includes("逻辑填空")) return YY_CAUSES["逻辑填空"];
  if (p.includes("标题")) return YY_CAUSES["标题填入"];
  if (p.includes("细节")) return YY_CAUSES["细节判断"];
  if (p.includes("填空")) return YY_CAUSES["语句填空"];
  if (p.includes("接语")) return YY_CAUSES["接语选择"];
  if (p.includes("排序") || p.includes("语句")) return YY_CAUSES["语句排序"];
  if (p.includes("词句理解")) return YY_CAUSES["词句理解"];
  if (p.includes("意图")) return YY_CAUSES["意图判断"];   /* V3.9.18：意图判断与主旨概括错因不同，必须单独分流 */
  return YY_CAUSES["主旨概括"]; /* 中心理解-主旨 兜底 */
}

/* ---------- P1-3：错因辅助判读（Top-N 建议 + 一致率基线） ---------- */

const text = value => typeof value === 'string' ? value.trim() : '';
const MIN_TOP_N = 3;
const isEligible = question => !(question && (question.module === '判断推理' || question.module === '图形推理') && question.suspect === 'pending');

/**
 * 同一考点（可为空表示同模块）历史错因分布 → Top-N 候选错因建议。
 * 建议只作为提示，needsConfirmation 恒为 true，调用方必须人工确认，不自动写死。
 * 候选不足 N 时用模块错因字典补足（计数为 0），保证 N ≥ 3 的可建议项。
 */
export function suggestCauses({ questions = [], reviews = [], module = '', point = '', topN = MIN_TOP_N } = {}) {
  const size = Math.max(MIN_TOP_N, Number.isInteger(topN) ? topN : MIN_TOP_N);
  const eligible = (questions || []).filter(question => question && isEligible(question)
    && (!module || (question.module || '') === module) && (!point || (question.point || '') === point));
  const counts = new Map();
  for (const question of eligible) {
    const cause = text(question.cause) || text(question.calcCause) || '待补填';
    counts.set(cause, (counts.get(cause) || 0) + 1);
  }
  const candidates = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh'))
    .map(([cause, count]) => ({ cause, count, source: '历史分布' }));
  const dictionary = CAUSES_BY_MODULE[module]?.causes ?? [];
  for (const cause of dictionary) {
    if (candidates.length >= size) break;
    if (!counts.has(cause)) candidates.push({ cause, count: 0, source: '模块字典' });
  }
  return { module, point, topN: size, sampleCount: eligible.length, reviewCount: (reviews || []).length,
    candidates: candidates.slice(0, size), needsConfirmation: true, confirmed: false };
}

/** 按“每个考点的错因数 / 题目数”给出优先处理顺序，密度高的排前面。 */
export function rankPointsByCauseDensity({ questions = [], module = '' } = {}) {
  const groups = new Map();
  for (const question of questions || []) {
    if (!question || !isEligible(question) || (module && (question.module || '') !== module)) continue;
    const point = text(question.point) || '待核对';
    const group = groups.get(point) ?? { module: question.module || module, point, questionCount: 0, causeCount: 0, causes: new Map() };
    group.questionCount += 1;
    const cause = text(question.cause) || text(question.calcCause) || '待补填';
    group.causes.set(cause, (group.causes.get(cause) || 0) + 1);
    group.causeCount += 1;
    groups.set(point, group);
  }
  return [...groups.values()].map(group => {
    const causes = [...group.causes.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh'))
      .map(([cause, count]) => ({ cause, count }));
    return { module: group.module, point: group.point, questionCount: group.questionCount,
      causeCount: group.causeCount, density: group.questionCount ? group.causeCount / group.questionCount : 0, causes };
  }).sort((a, b) => b.density - a.density || b.causeCount - a.causeCount || a.point.localeCompare(b.point, 'zh'));
}

/**
 * 记录一次抽查结果：建议命中人工选项记为 hit，否则记为 miss；未确认仍留在待核对。
 */
export function recordConsistencySample(suggestion, humanCause, { sampleId = '', limit = 20 } = {}) {
  const candidates = (suggestion?.candidates || []).map(item => item.cause);
  const answer = text(humanCause);
  const hit = Boolean(answer) && candidates.includes(answer);
  return { sampleId: text(sampleId), module: suggestion?.module || '', point: suggestion?.point || '',
    suggested: candidates, humanCause: answer, hit, confirmed: Boolean(answer), limit };
}

/** 20 道已归因题的一致率基线；超出 limit 只取前 limit 条，避免样本口径漂移。 */
export function consistencyBaseline(samples = [], { limit = 20 } = {}) {
  const used = (samples || []).slice(0, limit).map(sample => ({
    sampleId: text(sample?.sampleId), hit: sample?.hit === true, confirmed: sample?.confirmed === true,
  }));
  const hitCount = used.filter(sample => sample.hit).length;
  return { sampleCount: used.length, hitCount, missCount: used.length - hitCount,
    rate: used.length ? hitCount / used.length : null, samples: used,
    pending: '连续使用 2 周后「归类待核对」下降绝对值属时间依赖指标，本轮无法闭环，列为遗留项。' };
}

export { CAUSES_BY_MODULE, YY_CAUSES, yyCausesForPoint };
