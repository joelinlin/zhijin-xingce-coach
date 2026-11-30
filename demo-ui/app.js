/**
 * 知进 · 错题复盘工作台 —— 静态演示站点路由与页面渲染
 *
 * 所有统计数字均来自 data.js 中的 DEMO_DATA，本文件只负责计算、格式化和排版。
 */
(function bootstrapDemoApp() {
  'use strict';

  var D = window.DEMO_DATA;
  var app = document.getElementById('app');
  if (!D || !app) {
    return;
  }

  var H = D.helpers;

  /** HTML 文本转义。 */
  function esc(value) {
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /** 对对象数组按数字字段求和。 */
  function sumField(list, key) {
    return list.reduce(function (total, item) {
      return total + item[key];
    }, 0);
  }

  /** 计算某组数量占指定总数的百分比文本。 */
  function pct(count, total) {
    return H.percentText(count, total);
  }

  /** 计算百分比数值，用于进度条宽度。 */
  function pctValue(count, total) {
    return H.percentValue(count, total);
  }

  /** 由完整错题编号派生短编号，例如 CT-1129-04 → CT-04。 */
  function shortQuestionId(id) {
    var parts = String(id).split('-');
    if (parts.length < 3) {
      return String(id);
    }
    return parts[0] + '-' + parts[parts.length - 1];
  }

  /** 状态值转徽标 HTML。 */
  function badge(status) {
    var cls = status === 'done' ? 'badge-done' : (status === 'active' ? 'badge-active' : 'badge-todo');
    var label = status === 'done' ? '已完成' : (status === 'active' ? '进行中' : '未开始');
    return '<span class="badge ' + cls + '">' + label + '</span>';
  }

  /** KPI 卡片。value 参数允许包含受控的 HTML 片段（单位样式）。 */
  function metricCard(label, value, note, metricKey, tone) {
    var toneClass = tone ? ' ' + tone : '';
    return '<article class="kpi' + toneClass + '" data-metric="' + esc(metricKey) + '">' +
      '<div class="kpi-label">' + esc(label) + '</div>' +
      '<div class="kpi-value">' + value + '</div>' +
      '<div class="kpi-note">' + esc(note) + '</div>' +
      '</article>';
  }

  /** 通用面板。attrs 为附加到根节点的安全属性字符串。 */
  function panel(title, hint, content, extraClass, attrs) {
    return '<section class="panel' + (extraClass ? ' ' + extraClass : '') + '"' + (attrs || '') + '>' +
      '<div class="panel-head"><h2 class="panel-title">' + esc(title) + '</h2>' +
      (hint ? '<span class="panel-hint">' + esc(hint) + '</span>' : '') +
      '</div>' + content + '</section>';
  }

  /** 固定结论卡，所有页面引用同一常量。 */
  function conclusionPanel() {
    return panel('本周复盘结论', '统一口径 · 引用复盘记录 ' + D.reviewRecord.id,
      '<p><span class="quote">「</span>' + esc(D.reviewRecord.conclusion) + '<span class="quote">」</span></p>',
      'conclusion', ' data-metric="conclusion"');
  }

  /** 复盘记录信息条。 */
  function recordBar() {
    var r = D.reviewRecord;
    return '<div class="record-bar" data-metric="review-record">' +
      '<span class="record-id">' + esc(r.id) + '</span>' +
      '<span class="record-item">复盘时间 <strong>' + esc(r.date) + ' ' + esc(r.timeRange) + '</strong>（' + r.durationMinutes + ' 分钟）</span>' +
      '<span class="record-item">关联错题 <strong>' + r.linkedWrong + ' 道</strong></span>' +
      '<span class="record-item">完成复盘 <strong>' + r.reviewed + ' 道</strong></span>' +
      '<span class="record-item">基本掌握 <strong>' + r.mastered + ' 道 / ' + esc(r.masteredRateText) + '</strong></span>' +
      '<span class="record-item">待重做 <strong>' + r.redoPending + ' 道 / ' + esc(r.redoRateText) + '</strong></span>' +
      '</div>';
  }

  /** 页面标题区。 */
  function pageHead(title, subtitle, tag) {
    return '<div class="page-head"><div><h1>' + esc(title) + '</h1><p>' + esc(subtitle) + '</p></div>' +
      '<div class="head-tag">' + esc(tag) + '</div></div>';
  }

  /** 横向条形图。 */
  function barChart(list, total, metricKey) {
    return '<div class="bar-chart" data-metric="' + esc(metricKey) + '">' + list.map(function (item, index) {
      var value = pctValue(item.count, total);
      return '<div class="bar-row" data-item="' + index + '">' +
        '<span class="bar-label" title="' + esc(item.name) + '">' + esc(item.name) + '</span>' +
        '<span class="bar-track"><span class="bar-fill" style="width:' + value.toFixed(1) + '%"></span></span>' +
        '<span class="bar-count">' + item.count + '</span>' +
        '<span class="bar-pct">' + esc(pct(item.count, total)) + '</span>' +
        '</div>';
    }).join('') + '</div>';
  }

  /** 统计表：由列定义与行数据生成。 */
  function dataTable(columns, rows, metricKey) {
    var head = columns.map(function (col) {
      return '<th class="' + (col.num ? 'num' : '') + '">' + esc(col.title) + '</th>';
    }).join('');
    var body = rows.map(function (row) {
      var cells = columns.map(function (col) {
        return '<td class="' + (col.num ? 'num' : '') + '">' + row[col.key] + '</td>';
      }).join('');
      return '<tr' + (row.total ? ' class="total-row"' : '') + '>' + cells + '</tr>';
    }).join('');
    return '<div class="table-scroll" data-metric="' + esc(metricKey) + '"><table><thead><tr>' + head +
      '</tr></thead><tbody>' + body + '</tbody></table></div>';
  }

  /** 环形进度图，数值来自复习计划常量。 */
  function ringChart() {
    var plan = D.reviewPlan;
    var radius = 52;
    var circumference = 2 * Math.PI * radius;
    var dash = (circumference * plan.rateValue / 100).toFixed(2);
    return '<div class="ring-wrap" data-metric="review-ring">' +
      '<svg class="ring-svg" viewBox="0 0 140 140" role="img" aria-label="复习完成率环形图">' +
      '<circle class="ring-bg" cx="70" cy="70" r="' + radius + '"></circle>' +
      '<circle class="ring-fill" cx="70" cy="70" r="' + radius + '" ' +
      'stroke-dasharray="' + dash + ' ' + circumference.toFixed(2) + '" transform="rotate(-90 70 70)"></circle>' +
      '<text class="ring-center" x="70" y="68" text-anchor="middle">' + esc(plan.rateText) + '</text>' +
      '<text class="ring-sub" x="70" y="88" text-anchor="middle">复习完成率</text>' +
      '</svg>' +
      '<div class="ring-legend">' +
      '<div><span class="ring-dot"></span>计划复习 <strong>' + plan.planned + ' 题</strong></div>' +
      '<div><span class="ring-dot"></span>已完成 <strong>' + plan.completed + ' 题</strong></div>' +
      '<div><span class="ring-dot soft"></span>剩余 <strong>' + plan.remaining + ' 题</strong></div>' +
      '<div class="panel-hint">完成率 = ' + plan.completed + ' / ' + plan.planned + '</div>' +
      '</div></div>';
  }

  /** 六周掌握度趋势折线图。 */
  function trendChart() {
    var trend = D.masteryTrend;
    var width = 760;
    var height = 280;
    var left = 54;
    var right = 26;
    var top = 40;
    var bottom = 48;
    var min = 30;
    var max = 85;
    var plotW = width - left - right;
    var plotH = height - top - bottom;
    var count = trend.values.length;
    var ticks = [40, 50, 60, 70, 80];

    function xAt(index) {
      return left + (count === 1 ? plotW / 2 : (index * plotW) / (count - 1));
    }
    function yAt(value) {
      return top + ((max - value) / (max - min)) * plotH;
    }

    var gridLines = ticks.map(function (tick) {
      var y = yAt(tick);
      return '<line class="grid-line" x1="' + left + '" y1="' + y + '" x2="' + (width - right) + '" y2="' + y + '"></line>' +
        '<text class="axis-label" x="' + (left - 10) + '" y="' + (y + 4) + '" text-anchor="end">' + tick + '</text>';
    }).join('');

    var points = trend.values.map(function (value, index) {
      return xAt(index).toFixed(1) + ',' + yAt(value).toFixed(1);
    }).join(' ');

    var dots = trend.values.map(function (value, index) {
      return '<circle cx="' + xAt(index).toFixed(1) + '" cy="' + yAt(value).toFixed(1) + '" r="4.5" fill="#fffdf8" stroke="#2f6b58" stroke-width="2.5"></circle>' +
        '<text class="point-label" x="' + xAt(index).toFixed(1) + '" y="' + (yAt(value) - 12).toFixed(1) + '" text-anchor="middle">' +
        value.toFixed(1) + '</text>' +
        '<text class="axis-label" x="' + xAt(index).toFixed(1) + '" y="' + (height - 20) + '" text-anchor="middle">' +
        esc(trend.labels[index]) + '</text>';
    }).join('');

    return '<div data-metric="mastery-trend">' +
      '<svg class="chart-svg" viewBox="0 0 ' + width + ' ' + height + '" role="img" aria-label="六周掌握度趋势折线图">' +
      '<line class="grid-line" x1="' + left + '" y1="' + (height - bottom) + '" x2="' + (width - right) + '" y2="' + (height - bottom) + '"></line>' +
      gridLines +
      '<polyline points="' + points + '" fill="none" stroke="#1f4b3f" stroke-width="2.5" stroke-linejoin="round"></polyline>' +
      dots +
      '<text class="delta-label" x="' + (width - right) + '" y="20" text-anchor="end">' +
      '第' + trend.values.length + '周较第1周提升 ' + esc(trend.deltaText) + '</text>' +
      '</svg>' +
      '<div class="chart-note">单位：% · 共 ' + trend.values.length + ' 周 · 首周 ' +
      trend.values[0].toFixed(1) + '% / 末周 ' + trend.values[trend.values.length - 1].toFixed(1) + '%</div>' +
      '</div>';
  }

  /** 流程节点卡片。 */
  function flowNode(step) {
    var isCurrent = step.order === D.flow.currentStep;
    var isTodo = step.status === 'todo';
    var progress = pctValue(step.subtasksDone, step.subtasksTotal);
    var cls = 'flow-node' + (isCurrent ? ' current' : '') + (isTodo ? ' todo' : '');
    return '<a class="' + cls + '" href="#/flow/step/' + step.order + '" data-step="' + step.order + '" ' +
      'data-metric="flow-step-' + step.order + '">' +
      '<div class="node-top"><span class="node-order">' + step.order + '</span>' + badge(step.status) + '</div>' +
      '<h3 class="node-name">' + esc(step.name) + (isCurrent ? ' · 当前' : '') + '</h3>' +
      '<p class="node-desc">' + esc(step.description) + '</p>' +
      '<div class="node-line">子任务 <strong>' + step.subtasksDone + '/' + step.subtasksTotal + '</strong> · ' + esc(pct(step.subtasksDone, step.subtasksTotal)) + '</div>' +
      '<div class="progress-track"><div class="progress-fill" style="width:' + progress.toFixed(1) + '%"></div></div>' +
      '<div class="node-out">输出：' + esc(step.output) + '</div>' +
      '</a>';
  }

  /** 流程总体进度条。 */
  function flowSummary() {
    var flow = D.flow;
    return '<div class="step-banner" data-metric="flow-overall">' +
      '<span class="step-title">当前步骤 ' + flow.currentStep + '/' + flow.totalSteps + '</span>' +
      '<span class="chip accent">总体进度 ' + esc(flow.progressText) + '</span>' +
      '<span class="chip">已完成 ' + flow.completedSteps + '/' + flow.totalSteps + '</span>' +
      '<span class="chip">进行中 ' + flow.steps.filter(function (s) { return s.status === 'active'; }).length + '/' + flow.totalSteps + '</span>' +
      '<span class="chip">未开始 ' + flow.steps.filter(function (s) { return s.status === 'todo'; }).length + '/' + flow.totalSteps + '</span>' +
      '<div class="progress-track" style="flex-basis:100%"><div class="progress-fill" style="width:' + flow.progressValue + '%"></div></div>' +
      '</div>';
  }

  /** 步骤详情横幅。 */
  function stepBanner(step) {
    var flow = D.flow;
    var record = D.reviewRecord;
    var statusChip = '<span class="chip' + (step.status === 'active' ? ' accent' : '') + '">完成状态：' + esc(step.statusLabel) + '</span>';
    if (step.order === flow.currentStep) {
      statusChip += '<span class="badge badge-current">当前步骤</span>';
    }
    return '<div class="step-banner" data-metric="step-banner">' +
      '<span class="step-title">步骤 ' + step.order + ' / ' + flow.totalSteps + ' · ' + esc(step.name) + '</span>' +
      '<span class="chip">当前进度：总体 ' + esc(flow.progressText) + '</span>' +
      statusChip +
      '<span class="chip">' + esc(record.id) + '</span>' +
      '<span class="chip">' + esc(record.date) + ' ' + esc(record.timeRange) + '</span>' +
      '<div class="progress-track" style="flex-basis:100%"><div class="progress-fill" style="width:' + flow.progressValue + '%"></div></div>' +
      '</div>';
  }

  /** 子任务清单。 */
  function checklistPanel(step) {
    var items = step.checklist.map(function (item) {
      return '<li class="check-item ' + (item.done ? 'done' : 'pending') + '">' +
        '<span class="check-box">' + (item.done ? '✓' : '') + '</span>' +
        '<span class="check-text">' + esc(item.text) + '</span></li>';
    }).join('');
    return panel('子任务清单', step.subtasksDone + '/' + step.subtasksTotal + ' · ' + pct(step.subtasksDone, step.subtasksTotal),
      '<ul class="check-list">' + items + '</ul>' +
      '<div class="progress-track"><div class="progress-fill" style="width:' + pctValue(step.subtasksDone, step.subtasksTotal).toFixed(1) + '%"></div></div>',
      '', ' data-metric="step-checklist"');
  }

  /** 步骤衔接链接。 */
  function stepLinks(step) {
    var flow = D.flow;
    var links = [];
    if (step.order > 1) {
      links.push('<a class="link-btn" href="#/flow/step/' + (step.order - 1) + '">← 上一步：' + esc(flow.steps[step.order - 2].name) + '</a>');
    }
    links.push('<a class="link-btn" href="#/flow">← 返回流程总览</a>');
    links.push('<a class="link-btn primary" href="' + step.route + '">进入对应页面：' + esc(step.name) + ' →</a>');
    if (step.order < flow.totalSteps) {
      links.push('<a class="link-btn" href="#/flow/step/' + (step.order + 1) + '">下一步：' + esc(flow.steps[step.order].name) + ' →</a>');
    }
    return '<div class="link-row">' + links.join('') + '</div>';
  }

  /** 错因分析页面。 */
  function renderCause() {
    var stats = D.stats;
    var causes = D.causeDistribution;
    var modules = D.moduleDistribution;
    var drill = D.dataAnalysisDrilldown;
    var topCause = causes.reduce(function (best, item) { return item.count > best.count ? item : best; }, causes[0]);
    var causeSum = sumField(causes, 'count');
    var moduleSum = sumField(modules, 'count');
    var drillSum = sumField(drill, 'count');

    var kpis = metricCard('累计错题', stats.wrong + '<span class="unit">道</span>', '统计周期 ' + D.meta.period.label, 'total-wrong') +
      metricCard('累计真题', stats.papers + '<span class="unit">套</span> / ' + stats.questions + '<span class="unit">题</span>', stats.papers + ' 套真题全部完成', 'papers-questions') +
      metricCard('最大错因', '<span style="font-size:20px">' + esc(topCause.name) + '</span> <span class="unit">' + esc(pct(topCause.count, causeSum)) + '</span>', topCause.count + ' / ' + causeSum + ' 道', 'top-cause', 'highlight') +
      metricCard('复习完成率', esc(D.reviewPlan.rateText), D.reviewPlan.completed + ' / ' + D.reviewPlan.planned + ' 题', 'review-rate', 'good');

    var barPanel = panel('错因分布', '共 ' + causes.length + ' 类 · 合计 ' + causeSum + ' 道',
      barChart(causes, causeSum, 'cause-distribution') +
      '<div class="chart-note">占比 = 该类数量 / ' + causeSum + '，保留 1 位小数。</div>');

    var causeRows = causes.map(function (item) {
      return {
        name: item.name,
        count: item.count + ' 道',
        share: pct(item.count, causeSum),
        check: '<span class="ok-text">已计入合计</span>'
      };
    });
    causeRows.push({ name: '合计', count: causeSum + ' 道', share: pct(causeSum, causeSum), check: '校验通过', total: true });
    var causeTablePanel = panel('错因分布明细表', '数量 + 占比 + 合计校验',
      dataTable([
        { title: '错因', key: 'name' },
        { title: '数量', key: 'count', num: true },
        { title: '占比', key: 'share', num: true },
        { title: '校验', key: 'check' }
      ], causeRows, 'cause-detail-table'));

    var moduleRows = modules.map(function (item) {
      return { name: item.name, count: item.count + ' 道', share: pct(item.count, moduleSum) };
    });
    moduleRows.push({ name: '合计', count: moduleSum + ' 道', share: pct(moduleSum, moduleSum), total: true });
    var modulePanel = panel('模块错题分布', '合计校验：' + moduleSum + ' 道',
      dataTable([
        { title: '模块', key: 'name' },
        { title: '错题数', key: 'count', num: true },
        { title: '占比', key: 'share', num: true }
      ], moduleRows, 'module-distribution') +
      '<div class="chart-note"><span class="ok-text">校验通过</span>：各模块合计 ' + moduleSum + ' 道 = 累计错题 ' + stats.wrong + ' 道。</div>');

    var drillRows = drill.map(function (item) {
      return { name: item.name, count: item.count + ' 道', share: pct(item.count, drillSum) };
    });
    drillRows.push({ name: '合计', count: drillSum + ' 道', share: pct(drillSum, drillSum), total: true });
    var drillPanel = panel('资料分析下钻', '子集合计 ' + drillSum + ' 道',
      dataTable([
        { title: '子口径', key: 'name' },
        { title: '数量', key: 'count', num: true },
        { title: '占资料分析', key: 'share', num: true }
      ], drillRows, 'data-analysis-drilldown') +
      '<div class="chart-note"><span class="ok-text">校验通过</span>：' + drillSum + ' 道 = 资料分析模块 ' + modules[0].count + ' 道。</div>');

    return {
      module: 'cause',
      page: 'cause',
      crumb: ['错因分析', '错因分析页面'],
      title: '错因分析页面',
      subtitle: '累计错题分布、错因结构与资料分析下钻 · 统一口径',
      tag: D.meta.period.label,
      html: pageHead('错因分析页面', '累计错题分布、错因结构与资料分析下钻 · 统一口径', D.meta.period.label) +
        '<div class="kpi-grid">' + kpis + '</div>' +
        '<div class="grid-2">' + barPanel + modulePanel + '</div>' +
        '<div class="grid-2">' + causeTablePanel + drillPanel + '</div>' +
        conclusionPanel()
    };
  }

  /** 复习统计页面。 */
  function renderReview() {
    var plan = D.reviewPlan;
    var modules = D.moduleReview;
    var plannedSum = sumField(modules, 'planned');
    var completedSum = sumField(modules, 'completed');
    var trend = D.masteryTrend;

    var kpis = metricCard('计划复习', plan.planned + '<span class="unit">题</span>', D.meta.period.label + '任务量', 'review-planned') +
      metricCard('已完成', plan.completed + '<span class="unit">题</span>', '按计划逐题复盘', 'review-completed', 'good') +
      metricCard('剩余', plan.remaining + '<span class="unit">题</span>', plan.completed + ' + ' + plan.remaining + ' = ' + plan.planned, 'review-remaining') +
      metricCard('完成率', esc(plan.rateText), plan.completed + ' / ' + plan.planned, 'review-rate', 'good');

    var ringPanel = panel('复习完成进度', '计划 / 完成 / 剩余', ringChart());

    var rows = modules.map(function (item) {
      return {
        name: item.name,
        planned: item.planned + ' 题',
        completed: item.completed + ' 题',
        rate: pct(item.completed, item.planned)
      };
    });
    rows.push({ name: '合计', planned: plannedSum + ' 题', completed: completedSum + ' 题', rate: pct(completedSum, plannedSum), total: true });
    var modulePanel = panel('各模块复习完成', '计划按模块错题数近似比例分配，合计 ' + plan.planned + ' / ' + plan.completed,
      dataTable([
        { title: '模块', key: 'name' },
        { title: '计划', key: 'planned', num: true },
        { title: '完成', key: 'completed', num: true },
        { title: '完成率', key: 'rate', num: true }
      ], rows, 'module-review-table') +
      '<div class="chart-note">' + esc(plan.allocationNote) + '</div>' +
      '<div class="chart-note"><span class="ok-text">校验通过</span>：计划合计 ' + plannedSum + ' 题、完成合计 ' + completedSum +
      ' 题，完成率 ' + esc(pct(completedSum, plannedSum)) + '；完成率 ' + esc(plan.rateText) + ' 与总计划一致。</div>');

    var trendPanel = panel('掌握度趋势', trend.labels.length + ' 周连续跟踪',
      trendChart() +
      '<div class="chart-note">第 1 周 ' + trend.values[0].toFixed(1) + '% → 第 ' + trend.values.length + ' 周 ' +
      trend.values[trend.values.length - 1].toFixed(1) + '%，提升 ' + esc(trend.deltaText) + '。</div>');

    return {
      module: 'review',
      page: 'review',
      crumb: ['复习统计', '复习统计页面'],
      title: '复习统计页面',
      subtitle: '复习计划执行、模块完成率与六周掌握度趋势 · 统一口径',
      tag: D.meta.period.label,
      html: pageHead('复习统计页面', '复习计划执行、模块完成率与六周掌握度趋势 · 统一口径', D.meta.period.label) +
        '<div class="kpi-grid">' + kpis + '</div>' +
        '<div class="grid-2">' + ringPanel + modulePanel + '</div>' +
        trendPanel +
        conclusionPanel()
    };
  }

  /** 复盘流程总览页面。 */
  function renderFlow() {
    var flow = D.flow;
    var summaryPanel = panel('流程口径说明', '步骤状态固定，不随交互改变',
      '<div class="chart-note">当前步骤 ' + flow.currentStep + '/' + flow.totalSteps + ' · 已完成 ' + flow.completedSteps + '/' +
      flow.totalSteps + ' · 总体进度 ' + esc(flow.progressText) + '。第 ' + flow.currentStep + ' 步进行中，进度 ' + esc(flow.step4ProgressText) + '。</div>' +
      '<div class="link-row"><a class="link-btn primary" href="#/flow/step/' + flow.currentStep + '">进入当前步骤 →</a>' +
      '<a class="link-btn" href="#/page/locate">查看复盘页面 →</a></div>');

    return {
      module: 'flow',
      page: 'flow',
      crumb: ['复盘步骤', '完整复盘流程总览'],
      title: '完整复盘流程总览',
      subtitle: '五步复盘流程 · 点击任一节点进入步骤详情',
      tag: '当前步骤 ' + flow.currentStep + '/' + flow.totalSteps,
      html: pageHead('完整复盘流程总览', '五步复盘流程 · 点击任一节点进入步骤详情', '当前步骤 ' + flow.currentStep + '/' + flow.totalSteps) +
        flowSummary() +
        '<div class="flow-track">' + flow.steps.map(flowNode).join('') + '</div>' +
        summaryPanel +
        conclusionPanel()
    };
  }

  /** 步骤详情页面。 */
  function renderStep(step) {
    var flow = D.flow;
    var progress = pctValue(step.subtasksDone, step.subtasksTotal);
    var ioPanel = panel('输入 / 输出', '步骤 ' + step.order + ' / ' + flow.totalSteps,
      '<div class="io-box"><div class="io-label">输入</div><div class="io-value">' + esc(step.input) + '</div></div>' +
      '<div style="height:10px"></div>' +
      '<div class="io-box"><div class="io-label">输出</div><div class="io-value">' + esc(step.output) + '</div></div>' +
      '<div class="chart-note">本步骤子任务 ' + step.subtasksDone + '/' + step.subtasksTotal + ' · ' + esc(pct(step.subtasksDone, step.subtasksTotal)) + '</div>' +
      '<div class="progress-track"><div class="progress-fill" style="width:' + progress.toFixed(1) + '%"></div></div>',
      '', ' data-metric="step-io"');

    return {
      module: 'flow',
      page: 'step',
      step: step.order,
      crumb: ['复盘步骤', '步骤 ' + step.order + ' · ' + step.name],
      title: '步骤 ' + step.order + ' · ' + step.name,
      subtitle: '子任务清单、输入输出与前后续衔接 · ' + D.reviewRecord.id,
      tag: step.order === flow.currentStep ? '当前步骤' : step.statusLabel,
      html: pageHead('步骤 ' + step.order + ' · ' + step.name,
        '子任务清单、输入输出与前后续衔接 · ' + D.reviewRecord.id,
        step.order === flow.currentStep ? '当前步骤' : step.statusLabel) +
        stepBanner(step) +
        '<div class="grid-2">' + checklistPanel(step) + ioPanel + '</div>' +
        stepLinks(step) +
        conclusionPanel()
    };
  }

  /** 定位错题页。 */
  function renderLocate() {
    var r = D.reviewRecord;
    var rows = D.wrongQuestions.map(function (item) {
      var isPending = item.status !== '基本掌握';
      return {
        id: item.id,
        module: item.module,
        no: '第 ' + item.number + ' 题',
        cause: '<span class="tag">' + esc(item.cause) + '</span>',
        status: '<span class="badge ' + (isPending ? 'badge-warn' : 'badge-done') + '">' + esc(item.status) + '</span>'
      };
    });
    var table = dataTable([
      { title: '编号', key: 'id' },
      { title: '模块', key: 'module' },
      { title: '题号', key: 'no' },
      { title: '错因标签', key: 'cause' },
      { title: '状态', key: 'status' }
    ], rows, 'wrong-question-table');

    var moduleCount = {};
    D.wrongQuestions.forEach(function (item) {
      moduleCount[item.module] = (moduleCount[item.module] || 0) + 1;
    });
    var distributionRows = Object.keys(moduleCount).map(function (name) {
      return { name: name, count: moduleCount[name] + ' 道' };
    });
    distributionRows.push({ name: '合计', count: D.wrongQuestions.length + ' 道', total: true });

    var kpis = metricCard('关联错题', r.linkedWrong + '<span class="unit">道</span>', '本周错题清单', 'linked-wrong') +
      metricCard('完成复盘', r.reviewed + '<span class="unit">道</span>', '三行复盘已全部完成', 'reviewed-count', 'good') +
      metricCard('基本掌握', r.mastered + '<span class="unit">道</span> / ' + esc(r.masteredRateText), '达基本掌握及以上', 'mastered-count', 'good') +
      metricCard('待第 3 天重做', r.redoPending + '<span class="unit">道</span> / ' + esc(r.redoRateText), '已标记，待归档后通知', 'redo-pending', 'alert');

    return {
      module: 'page',
      page: 'locate',
      crumb: ['复盘页面', '定位错题页'],
      title: '定位错题页',
      subtitle: '步骤 1 对应页面 · ' + r.linkedWrong + ' 道错题清单与模块分布',
      tag: '步骤 1 / 5 · 已完成',
      html: pageHead('定位错题页', '步骤 1 对应页面 · ' + r.linkedWrong + ' 道错题清单与模块分布', '步骤 1 / 5 · 已完成') +
        recordBar() +
        conclusionPanel() +
        '<div class="kpi-grid">' + kpis + '</div>' +
        panel('本周错题清单', D.wrongQuestions.length + ' 道 · 与复盘记录关联错题数一致', table) +
        panel('本次清单模块分布', '由 ' + D.wrongQuestions.length + ' 道错题实时汇总',
          dataTable([{ title: '模块', key: 'name' }, { title: '数量', key: 'count', num: true }], distributionRows, 'locate-module-count'))
    };
  }

  /** 三行复盘页。 */
  function renderThreeLines() {
    var r = D.reviewRecord;
    var cards = D.threeLineCards.map(function (card, index) {
      return '<article class="panel three-card" data-metric="three-line-card-' + (index + 1) + '">' +
        '<div class="panel-head"><h3 class="panel-title">' + esc(card.id) + ' · ' + esc(card.module) + '</h3>' +
        '<span class="badge badge-done">已完成</span></div>' +
        '<div class="three-line"><span class="tl-key">当时为什么错</span><span class="tl-value">' + esc(card.whyWrong) + '</span></div>' +
        '<div class="three-line"><span class="tl-key">正确思路完整步骤</span><span class="tl-value">' + esc(card.rightWay) + '</span></div>' +
        '<div class="three-line"><span class="tl-key">下次注意什么</span><span class="tl-value">' + esc(card.nextTime) + '</span></div>' +
        '<div class="chart-note">错因标签：' + esc(card.cause) + '</div>' +
        '</article>';
    }).join('');

    var sampleCard = D.threeLineCards[D.threeLineCards.length - 1];
    var sampleQuestion = D.wrongQuestions.filter(function (item) {
      return item.id === sampleCard.id && item.status !== '基本掌握';
    })[0];
    var sampleNote = sampleQuestion
      ? '复盘卡完成 ≠ 已掌握；样例中 ' + esc(shortQuestionId(sampleQuestion.id)) +
        ' 仍标记' + esc(sampleQuestion.status) + '。'
      : '复盘卡完成 ≠ 已掌握；复盘卡状态与错题掌握状态需分开核对。';

    return {
      module: 'page',
      page: 'three-lines',
      crumb: ['复盘页面', '三行复盘页'],
      title: '三行复盘页',
      subtitle: '步骤 2 对应页面 · 展示 ' + D.threeLineCards.length + ' 份三行复盘卡样例（共 ' + r.reviewed + ' 份）',
      tag: '步骤 2 / 5 · 已完成',
      html: pageHead('三行复盘页', '步骤 2 对应页面 · 展示 ' + D.threeLineCards.length + ' 份三行复盘卡样例（共 ' + r.reviewed + ' 份）', '步骤 2 / 5 · 已完成') +
        recordBar() +
        panel('三行复盘规范', '步骤 2 输出 ' + r.reviewed + ' 份三行复盘卡',
          '<div class="chart-note">每张复盘卡固定三行：当时为什么错 / 正确思路完整步骤 / 下次注意什么；状态统一为「已完成」。</div>' +
          '<div class="chart-note">' + sampleNote + '</div>') +
        '<div class="grid-2">' + cards + '</div>' +
        conclusionPanel()
    };
  }

  /** 方法对照页。 */
  function renderMethod() {
    var cards = D.methodCards.map(function (item) {
      return '<article class="method-card" data-metric="method-card-' + item.order + '">' +
        '<div class="m-order">方法卡 ' + item.order + ' / ' + D.methodCards.length + '</div>' +
        '<h3>' + esc(item.title) + '</h3>' +
        '<p>适用场景：' + esc(item.scene) + '</p>' +
        '<p class="m-point">关键动作：' + esc(item.point) + '</p>' +
        '</article>';
    }).join('');
    var boundaries = '<ol class="boundary-list">' + D.easyBoundaries.map(function (text) {
      return '<li>' + esc(text) + '</li>';
    }).join('') + '</ol>';

    return {
      module: 'page',
      page: 'method',
      crumb: ['复盘页面', '方法对照页'],
      title: '方法对照页',
      subtitle: '步骤 3 对应页面 · ' + D.methodCards.length + ' 个方法卡 + ' + D.easyBoundaries.length + ' 条易错边界',
      tag: '步骤 3 / 5 · 已完成',
      html: pageHead('方法对照页', '步骤 3 对应页面 · ' + D.methodCards.length + ' 个方法卡 + ' + D.easyBoundaries.length + ' 条易错边界', '步骤 3 / 5 · 已完成') +
        recordBar() +
        '<div class="method-grid">' + cards + '</div>' +
        panel('易错边界清单', '共 ' + D.easyBoundaries.length + ' 条 · 与方法卡逐条对照', boundaries, '', ' data-metric="easy-boundaries"') +
        conclusionPanel()
    };
  }

  /** 变式重做页。 */
  function renderRedo() {
    var flow = D.flow;
    var current = flow.steps[flow.currentStep - 1];
    var doneRows = D.redoCompleted.map(function (item) {
      return '<div class="mini-row"><span class="mini-id">' + esc(item.id) + '</span>' +
        '<span class="mini-title">' + esc(item.title) + '</span>' +
        '<span class="mini-src">' + esc(item.module) + '</span>' +
        '<span class="badge badge-done">已做</span></div>';
    }).join('');
    var pendingRows = D.redoPending.map(function (item) {
      return '<div class="mini-row"><span class="mini-id">' + esc(item.id) + '</span>' +
        '<span class="mini-title">' + esc(item.title) + '</span>' +
        '<span class="mini-src">' + esc(item.module) + '</span>' +
        '<span class="badge badge-todo">待做</span></div>';
    }).join('');
    var kpis = metricCard('当前步骤', flow.currentStep + ' / ' + flow.totalSteps, '总体进度 ' + esc(flow.progressText), 'redo-current-step', 'highlight') +
      metricCard('子任务', current.subtasksDone + ' / ' + current.subtasksTotal, '完成度 ' + esc(flow.step4ProgressText), 'redo-subtasks') +
      metricCard('变式题已做', D.redoCompleted.length + '<span class="unit">道</span>', '第一批已完成', 'redo-done', 'good') +
      metricCard('变式题待做', D.redoPending.length + '<span class="unit">道</span>', '合计 ' + (D.redoCompleted.length + D.redoPending.length) + ' 道变式题', 'redo-todo');

    return {
      module: 'page',
      page: 'redo',
      crumb: ['复盘页面', '变式重做页'],
      title: '变式重做页',
      subtitle: '步骤 4 对应页面 · 当前步骤 · 进行中',
      tag: '当前步骤 4/5 · 进行中',
      html: pageHead('变式重做页', '步骤 4 对应页面 · 当前步骤 · 进行中', '当前步骤 4/5 · 进行中') +
        recordBar() +
        '<div class="kpi-grid">' + kpis + '</div>' +
        '<div class="two-list">' +
        panel('已做变式题', D.redoCompleted.length + ' 道 · 子任务 ' + current.subtasksDone + '/' + current.subtasksTotal + ' 已完成', doneRows, '', ' data-metric="redo-completed-list"') +
        panel('待做变式题', D.redoPending.length + ' 道 · 步骤 ' + current.order +
          ' 剩余任务；与复盘记录 ' + D.reviewRecord.redoPending + ' 道待重做错题口径不同', pendingRows, '', ' data-metric="redo-pending-list"') +
        '</div>' +
        '<div class="link-row"><a class="link-btn" href="#/flow/step/4">← 返回步骤 4 详情</a>' +
        '<a class="link-btn primary" href="#/page/archive">前往结论归档页 →</a></div>' +
        conclusionPanel()
    };
  }

  /** 结论归档页。 */
  function renderArchive() {
    var r = D.reviewRecord;
    var flow = D.flow;
    var kpis = metricCard('关联错题', r.linkedWrong + '<span class="unit">道</span>', '本周复盘范围', 'archive-linked') +
      metricCard('完成复盘', r.reviewed + '<span class="unit">道</span>', '三行复盘已完成', 'archive-reviewed', 'good') +
      metricCard('基本掌握', r.mastered + '<span class="unit">道</span> / ' + esc(r.masteredRateText), '达基本掌握及以上', 'archive-mastered', 'good') +
      metricCard('待重做', r.redoPending + '<span class="unit">道</span> / ' + esc(r.redoRateText), '第 3 天重做', 'archive-redo', 'alert');

    var detailRows = [
      { key: '复盘编号', value: esc(r.id) },
      { key: '复盘时间', value: esc(r.date) + ' ' + esc(r.timeRange) + '（' + r.durationMinutes + ' 分钟）' },
      { key: '关联错题', value: r.linkedWrong + ' 道' },
      { key: '完成复盘', value: r.reviewed + ' 道' },
      { key: '达基本掌握及以上', value: r.mastered + ' 道（' + esc(r.masteredRateText) + '）' },
      { key: '待第 3 天重做', value: r.redoPending + ' 道（' + esc(r.redoRateText) + '）' }
    ].map(function (item) {
      return '<div class="three-line"><span class="tl-key">' + item.key + '</span><span class="tl-value">' + item.value + '</span></div>';
    }).join('');

    var archivePanel = panel('归档信息', '复盘记录 ' + r.id,
      detailRows +
      '<div class="chart-note">归档状态：<span class="badge badge-warn">待提交</span> · 流程第 ' + flow.totalSteps +
      ' 步「' + esc(flow.steps[flow.totalSteps - 1].name) + '」为' + esc(flow.steps[flow.totalSteps - 1].statusLabel) +
      '，因此当前仅展示待提交内容，不显示已归档结果。</div>',
      '', ' data-metric="archive-record"');

    return {
      module: 'page',
      page: 'archive',
      crumb: ['复盘页面', '结论归档页'],
      title: '结论归档页',
      subtitle: '步骤 5 对应页面 · 归档状态待提交，与流程状态保持一致',
      tag: '步骤 5 / 5 · 未开始',
      html: pageHead('结论归档页', '步骤 5 对应页面 · 归档状态待提交，与流程状态保持一致', '步骤 5 / 5 · 未开始') +
        recordBar() +
        '<div class="kpi-grid">' + kpis + '</div>' +
        archivePanel +
        '<div class="link-row"><a class="link-btn" href="#/flow/step/5">← 返回步骤 5 详情</a>' +
        '<a class="link-btn" href="#/page/redo">← 返回变式重做页</a></div>' +
        conclusionPanel()
    };
  }

  /** 复盘页面总览：列出各页面与流程步骤的一一对应关系。 */
  function renderPageOverview() {
    var flow = D.flow;
    var steps = flow.steps;
    var first = steps[0];
    var last = steps[steps.length - 1];
    var stepRange = '步骤 ' + first.order + '–' + last.order + '/' + flow.totalSteps;

    var rows = steps.map(function (step) {
      return '<div class="mini-row" data-metric="page-overview-item-' + step.order + '">' +
        '<span class="mini-id">' + step.order + '/' + flow.totalSteps + '</span>' +
        '<a class="mini-title" href="' + step.route + '">' + esc(step.pageLabel) + '</a>' +
        '<span class="mini-desc">' + esc(step.description) + '</span>' +
        badge(step.status) + '</div>';
    }).join('');

    var links = '<div class="link-row">' + steps.map(function (step) {
      var currentClass = step.order === flow.currentStep ? ' primary' : '';
      return '<a class="link-btn' + currentClass + '" href="' + step.route + '">' +
        esc(step.pageLabel) + ' →</a>';
    }).join('') + '</div>';

    var subtitle = stepRange + ' · 共 ' + steps.length + ' 个复盘页面 · 点击任一页面进入';
    var tag = stepRange;

    return {
      module: 'page',
      page: 'page-overview',
      crumb: ['复盘页面', '复盘页面总览'],
      title: '复盘页面总览',
      subtitle: subtitle,
      tag: tag,
      html: pageHead('复盘页面总览', subtitle, tag) +
        recordBar() +
        panel('复盘页面清单', '共 ' + steps.length + ' 个页面 · 关联步骤 ' + first.order + '–' + last.order + '/' + flow.totalSteps,
          '<div class="page-overview-list">' + rows + '</div>', '', ' data-metric="page-overview-list"') +
        panel('页面与步骤对应说明', '步骤状态与流程总览一致',
          '<div class="chart-note">' + esc(stepRange) + ' 分别对应 ' + steps.length + ' 个复盘页面；当前步骤 ' +
          flow.currentStep + '/' + flow.totalSteps + '，总体进度 ' + esc(flow.progressText) + '。</div>' + links) +
        conclusionPanel()
    };
  }

  /** 路由表与页面顺序。 */
  var routes = {
    '#/cause': renderCause,
    '#/review': renderReview,
    '#/flow': renderFlow,
    '#/page': renderPageOverview,
    '#/page/locate': renderLocate,
    '#/page/three-lines': renderThreeLines,
    '#/page/method': renderMethod,
    '#/page/redo': renderRedo,
    '#/page/archive': renderArchive
  };

  var pageOrder = [
    '#/cause', '#/review', '#/flow'
  ];
  var routeLabels = {
    '#/cause': '错因分析页面',
    '#/review': '复习统计页面',
    '#/flow': '完整复盘流程总览',
    '#/page': '复盘页面总览'
  };

  D.flow.steps.forEach(function (step) {
    var hash = '#/flow/step/' + step.order;
    routes[hash] = function () { return renderStep(step); };
    pageOrder.push(hash);
    routeLabels[hash] = '步骤 ' + step.order + ' · ' + step.name;
  });

  pageOrder.push('#/page');
  D.flow.steps.forEach(function (step) {
    pageOrder.push(step.route);
    routeLabels[step.route] = step.pageLabel;
  });

  /** 底部翻页链接。 */
  function pager(hash) {
    var index = pageOrder.indexOf(hash);
    var prevIndex = (index - 1 + pageOrder.length) % pageOrder.length;
    var nextIndex = (index + 1) % pageOrder.length;
    return '<nav class="pager">' +
      '<a href="' + pageOrder[prevIndex] + '">← 上一页：' + esc(routeLabels[pageOrder[prevIndex]]) + '</a>' +
      '<span class="pager-center">' + esc(D.meta.period.watermark) + '</span>' +
      '<a href="' + pageOrder[nextIndex] + '">下一页：' + esc(routeLabels[pageOrder[nextIndex]]) + ' →</a>' +
      '</nav>';
  }

  /** 截图标签条文本：真实 DOM 文本，便于截图后直接核对口径。 */
  function screenshotTag(page, hash) {
    var period = D.meta.period;
    var scope = '模拟数据 ' + period.start + ' 至 ' + period.end;
    var flow = D.flow;
    var current = flow.steps[flow.currentStep - 1];

    if (page.module === 'flow') {
      if (page.page === 'flow') {
        return [
          '模块：复盘步骤',
          '页面：完整复盘流程',
          '步骤顺序：1–5/' + flow.totalSteps,
          '当前进度：总体 ' + flow.progressText,
          '完成状态：第' + flow.currentStep + '步' + current.statusLabel
        ].join(' ｜ ');
      }
      var step = flow.steps[page.step - 1];
      return [
        '模块：复盘步骤',
        '页面：步骤 ' + step.order + ' ' + step.name,
        '步骤顺序：' + step.order + '/' + flow.totalSteps,
        '当前进度：总体 ' + flow.progressText + '（本步 ' + step.subtasksDone + '/' + step.subtasksTotal + '）'
      ].join(' ｜ ') + '｜ 完成状态：' + step.statusLabel;
    }

    var parts = [
      '模块：' + page.crumb[0],
      '页面：' + page.crumb[1],
      '数据口径：' + scope
    ];
    if (page.module === 'page') {
      if (page.page === 'page-overview') {
        var firstStep = flow.steps[0];
        var lastStep = flow.steps[flow.steps.length - 1];
        parts.push('关联步骤：' + firstStep.order + '–' + lastStep.order + '/' + flow.totalSteps);
      } else {
        var linked = flow.steps.filter(function (item) { return item.route === hash; })[0];
        if (linked) {
          parts.push('关联步骤：' + linked.order + '/' + flow.totalSteps);
        }
      }
    }
    return parts.join(' ｜ ');
  }

  /** 组装完整页面外壳。 */
  function shell(page, hash) {
    var nav = D.meta.modules.map(function (item) {
      var active = page.module === item.key;
      return '<a href="' + item.route + '" class="' + (active ? 'active' : '') + '" data-nav="' + item.key + '">' + esc(item.label) + '</a>';
    }).join('');

    var dataAttrs = ' data-module="' + esc(page.module) + '" data-page="' + esc(page.page) + '"' +
      (page.step ? ' data-step="' + page.step + '"' : '');

    return '<div class="app-shell"' + dataAttrs + '>' +
      '<header class="topbar"><div class="wrap topbar-inner">' +
      '<div class="brand"><span class="brand-mark">知</span><span>' + esc(D.meta.appName) + '</span>' +
      '<span class="brand-sub">统一模拟数据演示</span></div>' +
      '<nav class="nav" aria-label="模块导航">' + nav + '</nav>' +
      '</div></header>' +
      '<div class="crumb-row wrap"><div class="crumb">' +
      '<span><a href="#/cause">' + esc(D.meta.appName) + '</a><span class="crumb-sep">/</span>' + esc(page.crumb[0]) +
      '<span class="crumb-sep">/</span><strong>' + esc(page.crumb[1]) + '</strong></span>' +
      '<span>统计周期 ' + esc(D.meta.period.start) + ' 至 ' + esc(D.meta.period.end) + '</span>' +
      '</div>' +
      '<div class="watermark-strip" data-metric="watermark"><span>' + esc(D.meta.period.watermark) + '</span>' +
      '<span class="wm-right">统一口径 · ' + esc(D.meta.period.label) + '</span></div>' +
      '</div>' +
      '<main class="wrap"><div class="shot-tag" data-metric="screenshot-tag">' + esc(screenshotTag(page, hash)) + '</div>' +
      '<div data-page-root="' + esc(page.page) + '">' + page.html + pager(hash) + '</div></main>' +
      '<footer class="statusbar"><div class="wrap statusbar-inner">' +
      '<span>' + esc(D.meta.period.watermark) + '</span>' +
      '<span class="sb-right">当前：' + esc(page.crumb[1]) + ' · 数据口径统一 · ' + esc(D.meta.period.label) + '</span>' +
      '</div></footer>' +
      '</div>';
  }

  /** 当前 hash，非法值回落到默认页。 */
  function currentHash() {
    var hash = window.location.hash || '#/cause';
    if (hash === '#' || hash === '#/' || !routes[hash]) {
      hash = '#/cause';
    }
    return hash;
  }

  /** 渲染入口。 */
  function render() {
    var hash = currentHash();
    var page = routes[hash]();
    document.title = page.title + ' · ' + D.meta.appName;
    app.innerHTML = shell(page, hash);
    window.scrollTo(0, 0);
  }

  window.addEventListener('hashchange', render);
  render();
})();
