/**
 * 知进 · 错题复盘工作台 —— 演示站点统一数据源
 *
 * 本文件是所有页面唯一的数据口径。任何页面数字都必须从这里的常量
 * 计算或格式化得到，禁止在其他文件中重复写死统计数字。
 */

(function installDemoData() {
  'use strict';

  /** 保留一位小数，避免浮点误差影响展示。 */
  function round1(value) {
    return Math.round((value + Number.EPSILON) * 10) / 10;
  }

  /** 由数量与总数计算百分比文本，例如 268 / 805 → "33.3%"。 */
  function percentText(count, total) {
    if (!total) {
      return '0.0%';
    }
    return round1((count / total) * 100).toFixed(1) + '%';
  }

  /** 由数量与总数计算不带符号的百分比数值，例如 108 / 125 → 86.4。 */
  function percentValue(count, total) {
    if (!total) {
      return 0;
    }
    return round1((count / total) * 100);
  }

  var meta = {
    appName: '知进 · 错题复盘工作台',
    period: {
      start: '2026-11-23',
      end: '2026-11-29',
      week: 6,
      label: '第 6 周'
    },
    modules: [
      { key: 'cause', label: '错因分析', route: '#/cause', prefix: '#/cause' },
      { key: 'review', label: '复习统计', route: '#/review', prefix: '#/review' },
      { key: 'flow', label: '复盘步骤', route: '#/flow', prefix: '#/flow' },
      { key: 'page', label: '复盘页面', route: '#/page', prefix: '#/page' }
    ]
  };
  meta.period.watermark = '模拟数据 · 统计周期 ' + meta.period.start + ' 至 ' + meta.period.end;

  var stats = {
    papers: 18,
    questions: 1841,
    wrong: 805
  };

  var moduleDistribution = [
    { name: '资料分析', count: 113 },
    { name: '判断推理', count: 203 },
    { name: '言语理解', count: 172 },
    { name: '常识判断', count: 218 },
    { name: '数量关系', count: 99 }
  ];

  var causeDistribution = [
    { name: '计算失误', count: 268 },
    { name: '审题偏差', count: 201 },
    { name: '概念混淆', count: 168 },
    { name: '方法不当', count: 101 },
    { name: '时间不足', count: 67 }
  ];

  var dataAnalysisDrilldown = [
    { name: '计算失误', count: 43 },
    { name: '审题偏差（含单位换算）', count: 38 },
    { name: '方法不当（含方向搞反）', count: 14 },
    { name: '概念混淆', count: 12 },
    { name: '时间不足', count: 6 }
  ];

  var reviewPlan = {
    planned: 125,
    completed: 108,
    remaining: 17
  };
  reviewPlan.rateValue = percentValue(reviewPlan.completed, reviewPlan.planned);
  reviewPlan.rateText = percentText(reviewPlan.completed, reviewPlan.planned);

  /**
   * 以最大余数法按比例分配总量：先按权重占比向下取整，再按小数余数从大到小
   * 补足差额，保证分配结果之和严格等于总量，避免四舍五入造成合计漂移。
   */
  function allocateByLargestRemainder(items, weightKey, total) {
    var weightSum = items.reduce(function (sum, item) {
      return sum + item[weightKey];
    }, 0);
    if (!weightSum || !total) {
      return items.map(function () { return 0; });
    }

    var quotas = items.map(function (item) {
      var exact = (item[weightKey] / weightSum) * total;
      var floor = Math.floor(exact + Number.EPSILON);
      return { value: floor, remainder: exact - floor };
    });
    var allocated = quotas.reduce(function (sum, quota) {
      return sum + quota.value;
    }, 0);
    var shortfall = total - allocated;
    var remainderOrder = quotas.map(function (quota, index) {
      return { index: index, remainder: quota.remainder };
    }).sort(function (a, b) {
      return b.remainder - a.remainder || a.index - b.index;
    });

    for (var i = 0; i < shortfall; i += 1) {
      quotas[remainderOrder[i % remainderOrder.length].index].value += 1;
    }
    return quotas.map(function (quota) { return quota.value; });
  }

  var plannedByModule = allocateByLargestRemainder(moduleDistribution, 'count', reviewPlan.planned);
  var completedByModule = allocateByLargestRemainder(moduleDistribution, 'count', reviewPlan.completed);
  var moduleReview = moduleDistribution.map(function (item, index) {
    return { name: item.name, planned: plannedByModule[index], completed: completedByModule[index] };
  });
  reviewPlan.allocationNote = '计划数与完成数按各模块错题数占累计错题 ' + stats.wrong +
    ' 道的近似比例分配（最大余数法），计划合计 ' + reviewPlan.planned +
    '、完成合计 ' + reviewPlan.completed + '。';

  var masteryTrend = {
    labels: ['第1周', '第2周', '第3周', '第4周', '第5周', '第6周'],
    values: [42.0, 50.5, 58.3, 65.1, 71.4, 76.8]
  };
  masteryTrend.deltaValue = round1(
    masteryTrend.values[masteryTrend.values.length - 1] - masteryTrend.values[0]
  );
  masteryTrend.deltaText = '+' + masteryTrend.deltaValue.toFixed(1) + 'pp';

  var reviewRecord = {
    id: 'RP-2026-1129-017',
    date: '2026-11-29',
    startTime: '21:30',
    endTime: '22:10',
    timeRange: '21:30–22:10',
    durationMinutes: 40,
    linkedWrong: 12,
    reviewed: 12,
    mastered: 9,
    redoPending: 3,
    conclusion:
      '单位换算与方向判断是本周主要失分点；按三行复盘规范完成 12 道复盘，其中 9 道已达基本掌握，3 道需第 3 天重做。'
  };
  reviewRecord.masteredRateText = percentText(reviewRecord.mastered, reviewRecord.reviewed);
  reviewRecord.redoRateText = percentText(reviewRecord.redoPending, reviewRecord.reviewed);

  var wrongQuestions = [
    { id: 'CT-1129-01', module: moduleDistribution[0].name, number: 42, cause: causeDistribution[0].name, status: '基本掌握' },
    { id: 'CT-1129-02', module: moduleDistribution[0].name, number: 57, cause: causeDistribution[1].name, status: '基本掌握' },
    { id: 'CT-1129-03', module: moduleDistribution[0].name, number: 63, cause: causeDistribution[3].name, status: '基本掌握' },
    { id: 'CT-1129-04', module: moduleDistribution[1].name, number: 18, cause: causeDistribution[2].name, status: '待第 3 天重做' },
    { id: 'CT-1129-05', module: moduleDistribution[1].name, number: 26, cause: causeDistribution[1].name, status: '基本掌握' },
    { id: 'CT-1129-06', module: moduleDistribution[2].name, number: 31, cause: causeDistribution[2].name, status: '基本掌握' },
    { id: 'CT-1129-07', module: moduleDistribution[2].name, number: 44, cause: causeDistribution[1].name, status: '基本掌握' },
    { id: 'CT-1129-08', module: moduleDistribution[3].name, number: 9, cause: causeDistribution[2].name, status: '基本掌握' },
    { id: 'CT-1129-09', module: moduleDistribution[3].name, number: 22, cause: causeDistribution[4].name, status: '待第 3 天重做' },
    { id: 'CT-1129-10', module: moduleDistribution[4].name, number: 15, cause: causeDistribution[0].name, status: '基本掌握' },
    { id: 'CT-1129-11', module: moduleDistribution[4].name, number: 27, cause: causeDistribution[3].name, status: '基本掌握' },
    { id: 'CT-1129-12', module: moduleDistribution[0].name, number: 71, cause: causeDistribution[4].name, status: '待第 3 天重做' }
  ];

  var threeLineCards = [
    {
      id: wrongQuestions[1].id,
      module: wrongQuestions[1].module,
      cause: wrongQuestions[1].cause,
      whyWrong: '把“同比增长 12%”的现期量直接当成基期量列式，又漏看表格单位是“亿元”，属于审题偏差。',
      rightWay: '① 先圈出时间与单位；② 由现期量 ÷（1 + 增长率）反推基期量；③ 按题目所求重新代入；④ 用量级复核结果。',
      nextTime: '先圈单位再列式；看到“百分点”与“百分比”先判断是否同一口径。'
    },
    {
      id: wrongQuestions[2].id,
      module: wrongQuestions[2].module,
      cause: wrongQuestions[2].cause,
      whyWrong: '题目问“较上期下降的方向”，却按上升方向套公式，方向搞反导致符号错误。',
      rightWay: '① 标出起点与终点；② 用箭头写出变化方向；③ 判断增减符号；④ 再套用对应公式并回读题干确认。',
      nextTime: '凡出现“反向/倒推/较上期”，先在草稿上画箭头，不直接心算。'
    },
    {
      id: wrongQuestions[3].id,
      module: wrongQuestions[3].module,
      cause: wrongQuestions[3].cause,
      whyWrong: '定义判断关键词没找全，只读了题干前半段，把必要条件当成充分条件，误选了看似合理但不满足全部要件的选项。',
      rightWay: '① 逐句圈出定义主体、条件与限定词，补齐全部关键词；② 把必要条件与充分条件分开写清楚；③ 逐项对照全部要件，缺一即排除；④ 回读题干确认问的是“符合”还是“不符合”。',
      nextTime: '定义判断先拆全关键词再比对选项；看到“只要……就……”先判断是充分条件还是必要条件。'
    }
  ];

  var methodCards = [
    { order: 1, title: '基期量反推法', scene: '已知现期量与增长率，求上一期数值。', point: '基期量 = 现期量 ÷（1 + 增长率）' },
    { order: 2, title: '单位换算三步法', scene: '表格单位与题干单位不一致时。', point: '圈单位 → 统一量级 → 回代计算' },
    { order: 3, title: '量与率区分法', scene: '题目同时出现增长量与增长率。', point: '先圈关键词，再选公式，最后核对量纲' },
    { order: 4, title: '方向判断四步法', scene: '出现反向、倒推或较上期变化。', point: '标起点 → 标终点 → 画箭头 → 定符号' },
    { order: 5, title: '区间估算法', scene: '选项间距较大、无需精算时。', point: '先估范围，再定位唯一落入区间的选项' },
    { order: 6, title: '时间预算法', scene: '整套题时间分配与收尾检查。', point: '单题限时 90 秒，超时标记后跳做' }
  ];

  var easyBoundaries = [
    '“同比增长”与“环比增长”基期不同，先读时间状语再列式。',
    '“个百分点”与“百分比”不可直接相加减，必须确认口径。',
    '方向判断先确定起点与终点，避免把 A→B 写成 B→A。',
    '选项间距很小时不可粗估，需回到题目做精算复核。'
  ];

  var redoCompleted = [
    { id: 'BX-1129-01', source: wrongQuestions[0].id, module: wrongQuestions[0].module, title: '基期量反推变式 A' },
    { id: 'BX-1129-02', source: wrongQuestions[1].id, module: wrongQuestions[1].module, title: '单位换算变式 A' },
    { id: 'BX-1129-03', source: wrongQuestions[2].id, module: wrongQuestions[2].module, title: '方向判断变式 A' },
    { id: 'BX-1129-04', source: wrongQuestions[4].id, module: wrongQuestions[4].module, title: '概念辨析变式 A' },
    { id: 'BX-1129-05', source: wrongQuestions[5].id, module: wrongQuestions[5].module, title: '审题标记变式 A' },
    { id: 'BX-1129-06', source: wrongQuestions[6].id, module: wrongQuestions[6].module, title: '量与率变式 A' },
    { id: 'BX-1129-07', source: wrongQuestions[9].id, module: wrongQuestions[9].module, title: '计算复核变式 A' },
    { id: 'BX-1129-08', source: wrongQuestions[10].id, module: wrongQuestions[10].module, title: '方法迁移变式 A' }
  ];

  var redoPending = [
    { id: 'BX-1129-09', source: wrongQuestions[3].id, module: wrongQuestions[3].module, title: '概念辨析变式 B' },
    { id: 'BX-1129-10', source: wrongQuestions[7].id, module: wrongQuestions[7].module, title: '方向与符号变式 B' },
    { id: 'BX-1129-11', source: wrongQuestions[8].id, module: wrongQuestions[8].module, title: '时间预算变式 B' },
    { id: 'BX-1129-12', source: wrongQuestions[11].id, module: wrongQuestions[11].module, title: '单位换算变式 B' },
    { id: 'BX-1129-13', source: wrongQuestions[1].id, module: wrongQuestions[1].module, title: '基期量反推变式 C' },
    { id: 'BX-1129-14', source: wrongQuestions[2].id, module: wrongQuestions[2].module, title: '方向判断变式 C' }
  ];

  var steps = [
    {
      order: 1,
      name: '定位错题',
      pageLabel: '定位错题页',
      status: 'done',
      statusLabel: '已完成',
      subtasksDone: 3,
      subtasksTotal: 3,
      input: '本周真题 ' + stats.papers + ' 套 / ' + stats.questions + ' 题',
      output: reviewRecord.linkedWrong + ' 道定位到的错题清单 + 模块分布',
      description: '从本周套题中筛出错题，按模块归类并生成待复盘清单。',
      route: '#/page/locate',
      checklist: [
        { text: '导出本周 ' + stats.papers + ' 套真题的作答记录', done: true },
        { text: '筛出累计错题 ' + stats.wrong + ' 道中的本周清单 ' + reviewRecord.linkedWrong + ' 道', done: true },
        { text: '按 ' + moduleDistribution.length + ' 个模块标注分布并编号', done: true }
      ]
    },
    {
      order: 2,
      name: '三行复盘',
      pageLabel: '三行复盘页',
      status: 'done',
      statusLabel: '已完成',
      subtasksDone: 4,
      subtasksTotal: 4,
      input: reviewRecord.linkedWrong + ' 道错题清单',
      output: reviewRecord.reviewed + ' 份三行复盘卡',
      description: '按“当时为什么错 / 正确思路完整步骤 / 下次注意什么”逐题复盘。',
      route: '#/page/three-lines',
      checklist: [
        { text: '逐题填写“当时为什么错”', done: true },
        { text: '写出正确思路完整步骤', done: true },
        { text: '提炼“下次注意什么”', done: true },
        { text: '完成 ' + reviewRecord.reviewed + ' 份三行复盘卡并自检', done: true }
      ]
    },
    {
      order: 3,
      name: '方法对照',
      pageLabel: '方法对照页',
      status: 'done',
      statusLabel: '已完成',
      subtasksDone: 5,
      subtasksTotal: 5,
      input: reviewRecord.reviewed + ' 份三行复盘卡',
      output: methodCards.length + ' 个方法卡 + ' + easyBoundaries.length + ' 条易错边界',
      description: '把错因归纳成可复用的方法卡，并标明易错边界。',
      route: '#/page/method',
      checklist: [
        { text: '归类错题中的共性错因', done: true },
        { text: '提炼 ' + methodCards.length + ' 个可复用方法卡', done: true },
        { text: '补齐每个方法卡的适用场景', done: true },
        { text: '整理 ' + easyBoundaries.length + ' 条易错边界', done: true },
        { text: '与方法卡逐条对照并签字确认', done: true }
      ]
    },
    {
      order: 4,
      name: '变式重做',
      pageLabel: '变式重做页',
      status: 'active',
      statusLabel: '进行中',
      subtasksDone: 2,
      subtasksTotal: 4,
      input: methodCards.length + ' 个方法卡 + ' + easyBoundaries.length + ' 条易错边界',
      output: redoCompleted.length + ' 道变式题已做，' + redoPending.length + ' 道待做（变式题合计 ' +
        (redoCompleted.length + redoPending.length) + ' 道，与复盘记录中 ' + reviewRecord.redoPending +
        ' 道待重做错题不是同一口径）',
      description: '用同方法变式题检验迁移效果，当前步骤正在进行中；变式题合计 ' +
        (redoCompleted.length + redoPending.length) + ' 道，与复盘记录中 ' + reviewRecord.redoPending +
        ' 道待重做错题口径不同。',
      route: '#/page/redo',
      checklist: [
        { text: '生成变式题清单 ' + (redoCompleted.length + redoPending.length) + ' 道', done: true },
        { text: '完成第一批变式题 ' + redoCompleted.length + ' 道', done: true },
        { text: '完成第二批变式题 ' + redoPending.length + ' 道', done: false },
        { text: '汇总变式重做正确率并标记待重做题', done: false }
      ]
    },
    {
      order: 5,
      name: '结论归档',
      pageLabel: '结论归档页',
      status: 'todo',
      statusLabel: '未开始',
      subtasksDone: 0,
      subtasksTotal: 3,
      input: redoCompleted.length + ' 道变式题结果 + ' + redoPending.length + ' 道待做清单',
      output: '待写入复盘记录 ' + reviewRecord.id,
      description: '汇总本周复盘结论并写入复盘记录，当前尚未开始。',
      route: '#/page/archive',
      checklist: [
        { text: '汇总复盘结论与关键数字', done: false },
        { text: '写入复盘记录 ' + reviewRecord.id, done: false },
        { text: '提交归档并通知第 3 天重做提醒', done: false }
      ]
    }
  ];

  var flow = {
    totalSteps: steps.length,
    currentStep: 4,
    completedSteps: steps.filter(function (step) { return step.status === 'done'; }).length,
    steps: steps
  };
  flow.progressValue = Math.round((flow.completedSteps / flow.totalSteps) * 100);
  flow.progressText = flow.progressValue + '%';
  flow.step4ProgressText = percentText(
    steps[3].subtasksDone,
    steps[3].subtasksTotal
  );

  var demoData = Object.freeze({
    meta: meta,
    stats: stats,
    moduleDistribution: moduleDistribution,
    causeDistribution: causeDistribution,
    dataAnalysisDrilldown: dataAnalysisDrilldown,
    reviewPlan: reviewPlan,
    moduleReview: moduleReview,
    masteryTrend: masteryTrend,
    reviewRecord: reviewRecord,
    wrongQuestions: wrongQuestions,
    threeLineCards: threeLineCards,
    methodCards: methodCards,
    easyBoundaries: easyBoundaries,
    redoCompleted: redoCompleted,
    redoPending: redoPending,
    flow: flow,
    helpers: Object.freeze({
      round1: round1,
      percentText: percentText,
      percentValue: percentValue
    })
  });

  if (typeof window !== 'undefined') {
    window.DEMO_DATA = demoData;
  }
})();
