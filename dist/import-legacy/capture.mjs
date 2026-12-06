/* ============================================================================
 * V4.0.7 题目图片「自动截取 + 合成」引擎
 * ----------------------------------------------------------------------------
 * 目标：一次导入，每道含图题自动产出**一张**完整整题图，用户不再逐格粘贴。
 *
 * 统一产物：questionImageId —— 一张图里按阅读顺序含「材料 → 题干 → 全部选项」。
 *
 * 三级策略（按优先级自动降级，每级都有明确判定标准）：
 *   S1 continuous  同页内各块物理连续 → 一次矩形裁剪（零重排零失真，最优）
 *   S2 stacked     块跨页或被别题隔开 → 按块裁剪后纵向拼接（内容完整，次优）
 *   S3 page        定位失败 → 整页原图兜底（保真但含别题，UI 标注需人工修正）
 *
 * 设计铁律：
 *   ① 只截「属于本题的版面块」，绝不夹带邻题内容；宁可多留白，不可截断。
 *   ② 题底必须止于「正确答案/解析」标记行之前 —— 图片里绝不能带答案（零泄题铁律）。
 *   ③ 纯函数优先：版面分段 / 块规划 / 连续性判定全部无 DOM，可单测；
 *      像素级判定（墨迹检测）只在渲染后跑。
 *   ④ 本文件只管「图」，不碰题目文本、选项文本、模块考点识别。
 * ========================================================================== */

/* ---------------- 常量（输出规范，全局唯一定义处） ---------------- */
const CAPTURE_SCALE = 2;          /* PDF 页渲染倍率：scale1 → px，越大越清晰 */
const CAPTURE_GAP = 12;           /* 拼接块之间白边（px） */
const CAPTURE_PAD = 8;            /* 块四周边缘安全留白（px），防切掉图形边缘 */
const CAPTURE_MAX_H = 16000;      /* 合成图最大高度（px），超出按比例降倍率 */
const CAPTURE_MAX_BLOCKS = 12;    /* 单题最多拼接块数，超出判为定位失败 */
const CAPTURE_INK_RATIO = 0.015;  /* 墨迹判定阈值：非文本区内容占比 > 1.5% 判为「该题含图」 */
const CAPTURE_INK_MIN = 3000;     /* 墨迹判定阈值：非文本区内容像素数下限（防噪） */

/* ============================================================================
 * 1. 行聚类：文本项 → 有序行（带 y 区间）
 * ========================================================================== */

/* V4.0.8 选项行拆分标记 v3
   真实粉笔 PDF 的选项文本层有两种排版（实测）：
     ① 图形选项：「A.」与「A」是两个独立 item，中间夹空格 item
        {"str":"A.","x":68} {"str":"A","x":79.2} {"str":" ","x":87.1} {"str":"B.","x":182.9} ...
     ② 文字选项：四个选项挤在同一行，各占一个 item
        {"str":"A.①③⑤，②④⑥","x":43.2} {"str":" ","x":126.3} {"str":"B.①⑤⑥，②③④","x":170.4} ...
   两者若按整行处理，都只能匹配到行首第一个字母「A」→ 选项区边界丢失、
   题底误判、跨页判定失效（V4.0.7 实测缺陷）。

   v3 规则：按 x 升序扫描，识别「标记组」：
     · 形如「X.」或「X.内容」的 item → 新组起点（字母 X）
     · 紧跟的裸字母「X」（同字母）→ 归入当前组（图形标记的字母本体）
     · 组内字母必须互不重复，否则放弃拆分
   只有「整行全是标记」才拆（正文行含非标记项即放弃），避免误拆正文。 */
/* V4.1.0 纯函数：把「一个 text item 内含多个选项标记」的行拆成虚拟 item。
   实测《资料分析.pdf》p10 的选项行是「A.不到10%B.10%~15%之间」这种
   **一个 item 里塞了 2 个字母**；p9 的 q18 选项行是「A. | ①②③④ | B. | …」这种
   **标记与内容交替**的结构。原规则两种都拆不开 → 只认得首个字母 A。
   x 无法在 item 内精确插值（选项行的 x 不参与任何裁剪计算），沿用 item 的 x 即可。 */
function captureExpandMarkerItems(items) {
  const out = [];
  for (const it of (items || [])) {
    const s = String(it.str || "");
    const marks = [];
    const rx = /([A-D])\s*[．.、：:]/g;
    let m;
    while ((m = rx.exec(s)) != null) marks.push({ i: m.index, len: m[0].length });
    if (marks.length < 2) { out.push(it); continue; }
    for (let k = 0; k < marks.length; k++) {
      const start = marks[k].i;
      const end = (k + 1 < marks.length) ? marks[k + 1].i : s.length;
      const seg = s.slice(start, end);
      if (!seg.trim()) continue;
      out.push({ str: seg, x: it.x, y: it.y, cy: it.cy, h: it.h, w: it.w });
    }
  }
  return out;
}

function captureSplitOptionRow(items) {
  const its = captureExpandMarkerItems(
    (items || [])
      .filter(i => i && String(i.str || "").trim() !== "")
      .slice()
      .sort((a, b) => (a.x || 0) - (b.x || 0)));
  if (its.length < 2) return null;
  /* V4.1.0 规则升级：标记之间允许夹「内容项」。
     原 v3 规则要求每个 item 都以「X.」开头，遇到内容项就整行放弃拆分 ——
     实测《资料分析.pdf》的选项行是「A. | ①②③④ | B. | ①④②③ | …」这种
     「标记 + 内容」交替的结构（甚至 4 个选项挤在同一个 text item 里），
     原规则只能识别出首个字母 A → 选项区边界丢失 → 误判「本题没有选项」
     → 题干被拉到页底（大片空白）+ 假造跨页 options 块 → 图与题错位。 */
  const groups = [];
  let cur = null;
  for (const it of its) {
    const t = String(it.str || "").trim();
    const m = t.match(/^([A-D])\s*[．.、：:]/);
    if (m) {
      if (cur && cur.letter === m[1]) { cur.items.push(it); continue; }  /* 同字母重复 → 归入当前组 */
      cur = { letter: m[1], items: [it] };
      groups.push(cur);
    } else {
      /* 非标记项：必须已有当前组，否则整行不是多选项行（避免误拆正文） */
      if (!cur) return null;
      cur.items.push(it);
    }
  }
  if (groups.length < 2) return null;
  /* 字母必须互不重复且严格升序（A→B→C→D）：正文里偶然出现的「A.…B.…」不拆 */
  const seen = {};
  let prevIdx = -1;
  for (const g of groups) {
    if (seen[g.letter]) return null;         /* 字母重复 → 放弃拆分 */
    seen[g.letter] = 1;
    const idx = "ABCD".indexOf(g.letter);
    if (idx < 0 || idx <= prevIdx) return null;
    prevIdx = idx;
  }
  return groups.map(g => {
    const tops = g.items.map(it => (it.cy != null ? it.cy : it.y) - (it.h || 12) / 2);
    const bots = g.items.map(it => (it.cy != null ? it.cy : it.y) + (it.h || 12) / 2);
    const xs = g.items.map(it => (it.x == null ? 0 : it.x));
    return {
      text: g.letter + ".",
      x: Math.min.apply(null, xs),
      y0: Math.min.apply(null, tops),
      y1: Math.max.apply(null, bots)
    };
  });
}

/* V4.0.8 跨页选项分组 + 图形区顶部探测标记
   像素级：从「选项字母行」往上找连续墨迹段的顶部 —— 用作跨页 options 块的上界。
   目的：跨页 options 块若从页顶 0 开始，会把粉笔的**页眉横幅**（图形元素）一并截进来。
   横幅与选项图形之间通常有空白，往上扫描到墨迹中断即可自然分开。
   gapAllow（像素）：允许的连续空白行数；超过即认为墨迹段结束。
   返回 null 表示未找到（调用方回退页顶）。 */
function captureInkSegmentTop(canvas, yBottomPx, gapAllow) {
  const ctx = canvas.getContext("2d");
  const W = canvas.width;
  if (!W || !yBottomPx) return null;
  const top = Math.max(0, Math.floor(yBottomPx));
  const gap = gapAllow || 24;
  let data;
  try { data = ctx.getImageData(0, 0, W, top).data; } catch (e) { return null; }
  const rowHasInk = (y) => {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      if (data[i] < 245 || data[i + 1] < 245 || data[i + 2] < 245) return true;
    }
    return false;
  };
  /* V4.0.9 语义修正：返回「从 yBottomPx 往上遇到的**第一段连续墨迹**的顶部」。
     V4.0.8 实现是「空白段长度 > gap 时返回该空白段的下边界」——
     返回的其实是**下方**内容段的下边界，导致上方横幅被并进内容段整条保留。
     正确语义：从下往上先跳过尾部空白，落到第一行墨迹，
     再继续往上直到连续空白超过 gap（说明进入上一段），此时墨迹段顶部即为返回值。 */
  let y = top - 1;
  let blank = 0;
  /* ① 跳过尾部空白，落到本块的第一行墨迹 */
  while (y >= 0 && !rowHasInk(y)) { y--; blank++; }
  if (y < 0) return null;
  /* ② 从这行墨迹往上，连续墨迹（含 ≤ gap 的行间空白）都属于同一段 */
  let segTop = y;
  while (y > 0) {
    y--;
    if (rowHasInk(y)) { segTop = y; blank = 0; continue; }
    blank++;
    if (blank > gap) break;      /* 进入上一段 → 本段顶部已确定 */
  }
  return segTop;
}

/* V4.0.9-P1：粉笔「页眉横幅」检测（跨页整题图混入横幅的根治手段）。
   实测（图形高分训练 PDF，9 页全部一致）：横幅固定在 y=88..134（scale2 px），
   横向跨度 0.886 页宽（近乎通栏的横条），而正文图形块只有 0.55~0.69 页宽。
   判定：页顶 CAPTURE_BANNER_SCAN 区域内，存在连续横条段，
        其「最大横向跨度 ≥ CAPTURE_BANNER_SPAN × 页宽」且「墨迹量 ≥ CAPTURE_BANNER_INK」
        → 认定为页眉横幅，返回该段底部（px）；无横幅返回 null。
   只看页顶，避免把正文里的宽表格误判成横幅。 */
const CAPTURE_BANNER_SCAN = 200;    /* 页顶/页底扫描高度（scale2 px） */
const CAPTURE_BANNER_SPAN = 0.78;   /* 通栏判定：横向跨度 ≥ 页宽 × 0.78 */
const CAPTURE_BANNER_ROW_COLOR = 0.35; /* 高彩色通栏行：彩色占比 ≥ 0.35（蓝底/蓝字特征） */
const CAPTURE_BANNER_NEAR = 60;     /* 通栏线与高彩色带的邻近距离（px） */
const CAPTURE_BANNER_TAIL = 10;     /* 横幅底线之下多切的余量（px），带掉底线本身 */

/* V4.0.9-P8：横幅行的公共判定（供页顶/页底共用）。
   bar       = 通栏横条行（横向跨度 ≥ CAPTURE_BANNER_SPAN × 页宽 且 墨迹量 ≥ 200）
   colorBar  = 高彩色通栏行（bar 且 彩色占比 ≥ CAPTURE_BANNER_ROW_COLOR）
   粉笔横幅 = 蓝底/蓝字的通栏带；正文图形是纯黑白 → 彩色占比是关键区分特征。 */
function captureBannerRowInfo(data, W, y0, y1) {
  const rows = [];
  for (let y = y0; y < y1; y++) {
    let ink = 0, col = 0, minx = -1, maxx = -1;
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      if (r < 245 || g < 245 || b < 245) {
        ink++;
        if (minx < 0) minx = x;
        maxx = x;
        if (Math.max(r, g, b) - Math.min(r, g, b) > 25) col++;
      }
    }
    const span = (minx < 0) ? 0 : (maxx - minx);
    const isBar = span >= CAPTURE_BANNER_SPAN * W && ink >= 200;
    const isColorBar = isBar && ink > 0 && (col / ink) >= CAPTURE_BANNER_ROW_COLOR;
    rows.push({ y: y, ink: ink, col: col, span: span, bar: isBar, colorBar: isColorBar });
  }
  return rows;
}

function capturePageBannerEnd(canvas) {
  const ctx = canvas.getContext("2d");
  const W = canvas.width, H = canvas.height;
  if (!W || !H) return null;
  const scan = Math.min(H, CAPTURE_BANNER_SCAN);
  let data;
  try { data = ctx.getImageData(0, 0, W, scan).data; } catch (e) { return null; }
  const rows = captureBannerRowInfo(data, W, 0, scan);
  /* 找出所有「通栏线 + 其上方有高彩色通栏带」的候选，取**最靠下**的作为横幅底边 */
  let best = null;
  for (const r of rows) {
    if (!r.bar) continue;
    /* 上方 CAPTURE_BANNER_NEAR px 内是否有高彩色通栏行 */
    let hasColor = false;
    for (let y = Math.max(0, r.y - CAPTURE_BANNER_NEAR); y <= r.y; y++) {
      if (rows[y] && rows[y].colorBar) { hasColor = true; break; }
    }
    if (!hasColor) continue;
    if (best == null || r.y > best) best = r.y;
  }
  if (best == null) return null;
  /* 返回横幅底线之下（多切 CAPTURE_BANNER_TAIL，把底线一并带走，
     否则 y=134 的通栏底线会残留成一条淡蓝细条）。 */
  return best + CAPTURE_BANNER_TAIL;
}

/* V4.0.9-P6：页底横幅检测（与页顶对称，方向相反）。
   实测页底横幅结构：y=1575 通栏顶线 + y=1594..1608 彩色 logo（无底线）。
   返回横幅**顶部**（px），无横幅返回 null。
   应用：块下界伸进横幅区间时 → 收到横幅顶部之上（淡蓝细条消失）。 */
function capturePageBannerStart(canvas) {
  const ctx = canvas.getContext("2d");
  const W = canvas.width, H = canvas.height;
  if (!W || !H) return null;
  const scan = Math.min(H, CAPTURE_BANNER_SCAN);
  const from = H - scan;
  let data;
  try { data = ctx.getImageData(0, from, W, scan).data; } catch (e) { return null; }
  const rows = captureBannerRowInfo(data, W, 0, scan);
  /* 找出所有「通栏线 + 其下方有高彩色通栏带」的候选，取**最靠上**的作为横幅顶边 */
  let best = null;
  for (const r of rows) {
    if (!r.bar) continue;
    let hasColor = false;
    for (let y = r.y; y <= Math.min(scan - 1, r.y + CAPTURE_BANNER_NEAR); y++) {
      if (rows[y] && rows[y].colorBar) { hasColor = true; break; }
    }
    if (!hasColor) continue;
    if (best == null || r.y < best) best = r.y;
  }
  if (best == null) return null;
  return from + best;
}

/* V4.0.7 纯函数：pdf.js 文本项 → 行（text + y0/y1，y 为 scale1 顶向下坐标）。
   聚类容差取行高的一半，跨栏文本按 y 自然聚成行；同一行内按 x 升序拼接。 */
function captureRowsFromItems(items) {
  const list = (items || []).filter(it => it && String(it.str || "").trim() !== "");
  if (!list.length) return [];
  const cyOf = it => (it.cy != null ? it.cy : it.y);
  const sorted = list.slice().sort((a, b) => cyOf(a) - cyOf(b));
  const buckets = [];
  let cur = null;
  for (const it of sorted) {
    const cy = cyOf(it);
    const h = it.h || 12;
    if (!cur || Math.abs(cy - cur.cy) > Math.max(3, h * 0.6)) {
      cur = { cy: cy, items: [it] };
      buckets.push(cur);
    } else {
      cur.cy = (cur.cy * cur.items.length + cy) / (cur.items.length + 1);
      cur.items.push(it);
    }
  }
  return buckets.map(b => {
    /* 图推的 4 个选项字母常排在同一行（A B C D），若并成一行会丢掉「选项区」边界。
       这里把「整桶都是单个字母」的拆成每字母一行（保留各自 x），供选项块定位使用。 */
    const isAllLetters = b.items.length >= 2 && b.items.every(i => /^[A-D]$/.test(String(i.str || "").trim()));
    /* V4.0.8 选项行拆分标记：真实粉笔图推 PDF 的选项是一行多个 item（"A.A B.B C.C D.D"
       或 "A.①③⑤… B.①⑤⑥…"），聚成一行后只按行首匹配只能拿到第一个字母「A」，
       导致选项区边界丢失 / 题底误判 / 跨页判定失效。
       这里把「一行内含 ≥2 个 X. 标记」的行按标记位置拆成多个选项锚点行。 */
    const optSplit = captureSplitOptionRow(b.items);
    if (optSplit) return optSplit;
    const mkRow = its => {
      const tops = its.map(i => cyOf(i) - (i.h || 12) / 2);
      const bots = its.map(i => cyOf(i) + (i.h || 12) / 2);
      const xs = its.map(i => (i.x == null ? 0 : i.x));
      return {
        text: its.map(i => String(i.str || "")).join(""),
        x: Math.min.apply(null, xs),
        y0: Math.min.apply(null, tops),
        y1: Math.max.apply(null, bots)
      };
    };
    if (isAllLetters) {
      return b.items.slice().sort((a, x) => (a.x || 0) - (x.x || 0)).map(it => mkRow([it]));
    }
    const its = b.items.slice().sort((a, x) => (a.x || 0) - (x.x || 0));
    return mkRow(its);
  }).flat();
}

/* V4.0.7 纯函数：OCR 行级 bbox → 行（text + y0/y1，与 OCR 缩放 canvas 同坐标系）。 */
function captureRowsFromBboxes(lines) {
  return (lines || [])
    .filter(l => l && String(l.text || "").trim() !== "")
    .map(l => ({
      text: String(l.text || ""),
      y0: (l.bbox && l.bbox.y0) || 0,
      y1: (l.bbox && l.bbox.y1) || ((l.bbox && l.bbox.y0) || 0)
    }))
    .sort((a, b) => a.y0 - b.y0);
}

/* ============================================================================
 * 2. 版面锚点识别（纯函数）
 * ========================================================================== */

/* 答案/解析标记行：题底必须止于此行之前，否则图片会泄题。
   判定收紧：标记后必须为空，或只剩一个选项字母（"正确答案: A"）。
   "答案是 B" 这类题干正文不匹配（标记后是"是 B"，非空且非单字母）。 */
function captureIsStopRow(text) {
  const t = String(text || "").trim();
  if(/^(?:正确答案|参考答案)\s*[:：]?\s*[A-D]\s*(?:你的答案|我的答案)\s*[:：]?\s*(?:[A-D]|未作答|未答|—|-)?$/.test(t))return true;
  const m = t.match(/^(正确答案|你的答案|参考答案|答案|解析|【解析】|详解|思路点拨|点拨|考点分析|题目解析|答案解析)\s*[:：]?\s*(.*)$/);
  if (!m) return false;
  const rest = String(m[2] || "").trim();
  return rest === "" || /^[A-D]$/.test(rest) || /^[A-D]\s*[．.、]?$/.test(rest);
}

/* V4.0.8：粉笔页脚行识别（「· 本试卷由粉笔用户…生成」/「第 N 页，共 M 页」）。
   页脚是页底的硬边界：题底若无答案标记行，必须止于页脚之前，
   否则整页图会把页脚一起截进来（V4.0.7 实测缺陷）。 */
function captureIsFooterRow(text) {
  const t = String(text || "").trim();
  if (!t) return false;
  if (/^第\s*\d+\s*页[，,]\s*共\s*\d+\s*页$/.test(t)) return true;
  if (/本试卷由粉笔用户.*生成/.test(t)) return true;
  if (/^·\s*本试卷由粉笔用户/.test(t)) return true;
  return false;
}

/* 材料区起始标记行。 */
function captureIsMaterialTitle(text) {
  const t = String(text || "").trim();
  return /^(材料|阅读以下材料|阅读下面材料|阅读下列材料|根据以下资料|根据下列资料|以下资料|下列资料|资料|阅读材料)/.test(t);
}

/* V4.1.0 纯函数：行首题号识别。
   原口径 `^(\d{1,3})\s*[．.、](?!\d)` 的**负向前瞻**会把「题号后紧跟数字」的题全部漏掉 ——
   实测《资料分析.pdf》里「17.2023年，全国平均每家医院…」「26.2020年全国…」这类
   「题号 + 年份」开头的题干占了绝大多数，全部因 `(?!\d)` 被排除 →
   题号→页码映射缺失 → 整题永远没有图（实测 46 题只出图 16 题）。
   V4.1.0 口径：题号 + 标点后若紧跟数字，**仅当它是 4 位年份（19xx/20xx）**时才认；
   纯小数（1.5万元 / 12.3%）不会被误认 —— 宁可漏认，不可错认（错认 = 图与题错位）。 */
function captureMatchQno(text, opts) {
  const o = opts || {};
  const t = String(text || "");
  /* opts.allowParen：允许 ")" 作分隔符（V3.4.0 OCR 行级口径原本接受 "1)" 形态） */
  const re = o.allowParen ? /^\s*(\d{1,3})\s*[．.、)]\s*/ : /^\s*(\d{1,3})\s*[．.、]\s*/;
  const m = t.match(re);
  if (!m) return null;
  const rest = t.slice(m[0].length);
  if (/^\d/.test(rest) && !/^(19|20)\d{2}/.test(rest)) return null;
  return m[1];
}

/* V4.0.7 纯函数：行 → 版面锚点。
   qnoRows  题号行（^数字+句点）        —— 题干起点
   optRows  选项行（A. 内容 / 孤立字母 A）—— 选项区定位
   matTitleY 材料标题行 y               —— 材料区起点（无则 0）
   stopRows 答案/解析标记行 y            —— 题底下界（防泄题） */
function captureAnchors(rows, pageW) {
  const qnoRows = [], optRows = [], stopRows = [];
  let matTitleY = null;
  let prevY1 = null;          /* V4.0.8：上一个非空行的底部（答案行上界用） */
  (rows || []).forEach(r => {
    const t = String(r.text || "").trim();
    if (!t) return;
    const y0 = r.y0;
    /* 题号行：必须落在左缘（x < 35% 页宽），否则资料材料里的「1. 2023年…」编号列表会被误判 */
    const qno = captureMatchQno(t);
    if (qno && !(pageW && r.x != null && r.x > pageW * 0.35)) {
      qnoRows.push({ qno: qno, x: r.x, y0: y0, y1: r.y1 }); prevY1 = r.y1; return;
    }
    /* 选项行：带内容（A. xxx）或孤立字母（图形选项标记，字母排在图形下方） */
    const om = t.match(/^([A-D])\s*[．.、：:]\s*/);
    if (om) { optRows.push({ letter: om[1], y0: y0, y1: r.y1, hasText: t.length > om[0].length + 1 }); prevY1 = r.y1; return; }
    if (/^[A-D]$/.test(t)) { optRows.push({ letter: t, y0: y0, y1: r.y1, hasText: false }); prevY1 = r.y1; return; }
    /* 答案/解析标记行
       V4.0.8 prevY1 标记：记下「上一非空行的底部」——题底用它硬切，
       避免答案行的实际字顶（比行盒顶高若干 px）被裁进图里造成泄题。 */
    if (captureIsStopRow(t)) { stopRows.push({ y0: y0, y1: r.y1, kind: "answer", prevY1: prevY1 }); prevY1 = r.y1; return; }
    /* V4.0.8：页脚行也是硬边界（题底止于页脚之前，避免页脚混入整题图） */
    if (captureIsFooterRow(t)) { stopRows.push({ y0: y0, y1: r.y1, kind: "footer", prevY1: prevY1 }); prevY1 = r.y1; return; }
    /* 材料标题行 */
    if (matTitleY == null && captureIsMaterialTitle(t)) matTitleY = y0;
  });
  /* 同题号取最靠上的一行；整体按 y 升序 */
  const seen = {};
  const qs = [];
  qnoRows.sort((a, b) => a.y0 - b.y0);
  qnoRows.forEach(q => { if (seen[q.qno] == null) { seen[q.qno] = 1; qs.push(q); } });
  optRows.sort((a, b) => a.y0 - b.y0);
  stopRows.sort((a, b) => a.y0 - b.y0);
  return { qnoRows: qs, optRows: optRows, matTitleY: matTitleY, stopRows: stopRows };
}

/* V4.0.7 纯函数：单页版面分段。
   height  页高（scale1）
   scale   该页 1 个 scale1 单位对应多少 px（PDF=CAPTURE_SCALE，OCR=1） */
function captureSegmentPage(rows, height, scale, pageW) {
  const a = captureAnchors(rows, pageW);
  return {
    height: height,
    scale: scale || 1,
    qnoRows: a.qnoRows,
    optRows: a.optRows,
    matTitleY: a.matTitleY,
    stopRows: a.stopRows,
    rows: rows || []
  };
}

/* ============================================================================
 * 3. 块规划（纯函数）—— 本引擎的核心判定
 * ========================================================================== */

/* V4.1.0 纯函数：某位置之前「最后一行内容文本」的底（scale1）。
   答案行 / 页脚行不算内容（必须排除，否则会泄题 / 带进页脚）。 */
function captureTextEndBefore(seg, fromY) {
  let last = null;
  ((seg && seg.rows) || []).forEach(r => {
    if (r.y1 > fromY) return;
    const t = String(r.text || "").trim();
    if (!t) return;
    if (captureIsStopRow(t)) return;
    if (captureIsFooterRow(t)) return;
    if (last == null || r.y1 > last) last = r.y1;
  });
  return last;
}

/* V4.1.0 纯函数：上一页尾部（下一题的材料区，可能跨页）。
   起点 = 上一页最后一道题的内容结束（有材料标题行则取标题行），终点 = 上一页最后一行内容文本的底。 */
function capturePrevPageTail(segs, pIdx) {
  const prev = segs[pIdx - 1];
  if (!prev) return null;
  const lastContent = captureTextEndBefore(prev, prev.height);
  if (lastContent == null) return null;
  const qRows = prev.qnoRows || [];
  let startY = 0;
  if (qRows.length) {
    /* 上一页有题号：材料 = 上一页最后一道题的内容结束 → 最后一行内容文本的底 */
    const lastQ = qRows[qRows.length - 1];
    const optAfter = (prev.optRows || []).filter(o => o.y0 >= lastQ.y0);
    const lastOptY = optAfter.length ? optAfter[optAfter.length - 1].y1 : lastQ.y1;
    startY = (prev.matTitleY != null && prev.matTitleY > lastOptY) ? prev.matTitleY : lastOptY;
  } else if (prev.matTitleY != null) {
    /* 材料独占页（无题号 + 有材料标题）：整页作为材料（V4.0.7 口径） */
    return { page: pIdx - 1, y0: 0, y1: prev.height };
  } else if ((prev.optRows || []).length) {
    /* 无题号但有选项行（上一题的选项跨页到这里）：从最后一个选项之后算起 */
    const optRows = prev.optRows || [];
    startY = optRows[optRows.length - 1].y1;
  } else {
    return null;                     /* 封面 / 空白页 → 不是材料 */
  }
  /* V4.1.0 修正下边界：原来取「最后一条**文本行**的底」，
     但材料常常是**纯图表**（矢量图，无文字层）→ 图表整块落在最后一条文本行之后，
     用文本行做下边界会把整块图表材料漏掉（实测 p9：q18 选项底 ≈464，
     其后到页脚之前就是「社会融资规模」图表，文本行口径下 gap=0 → 材料判 null →
     q19/q20/q21 全部丢材料）。改用「页脚行之前」，页脚本身仍然排除。 */
  const footers = (prev.stopRows || []).filter(sr => sr.kind === "footer");
  const endY = footers.length ? Math.max(footers[0].y0 - 2, startY + 1) : prev.height;
  if (endY - startY < CAPTURE_MATERIAL_GAP) return null;
  return { page: pIdx - 1, y0: startY, y1: endY };
}

/* 材料块规划（纯函数）：题在页 pIdx。
   主规则 —— 材料在题同页上方：材料区 = [材料标题y 或 页顶, 本页首个题号y)。
   扩展规则 —— 材料跨页：向上回溯「无题号的页」（材料独占页），最多 2 页，
     仅当「本页材料区几乎为空」时才回溯（否则本页材料已足够，避免误吞别页）。 */
const CAPTURE_MATERIAL_GAP = 40;   /* 材料间隙的最小高度（scale1 单位；约 3 行文字） */

function capturePlanMaterial(segs, pIdx, qi, depth, opts) {
  const blocks = [];
  const seg = segs[pIdx];
  if (!seg) return blocks;
  const d = depth || 0;
  if (d > 3) return blocks;                      /* 跨页回溯深度上限 */
  const qRows = seg.qnoRows || [];
  const myIdx = (qi == null || qi < 0) ? 0 : qi;
  const myRow = qRows[myIdx];
  if (!myRow) return blocks;
  /* V4.1.0-P19「只认本页」口径（samePageOnly）：
     给「言语理解 / 定义类比」这类**不是资料分析**的 plain 题用。
     它们被解析层误判时（实测 q17/q18 是资料分析题却挂着言语理解标签），
     整题图里必须有材料才做得出来；但普通言语理解题**不该**有材料，
     所以只认「本页顶部 → 本题题号行」这一段，且必须有真实文字，
     绝不跨页继承（跨页继承会把上一题的尾巴当成本题材料 → 图与题错位）。 */
  if (opts && opts.samePageOnly) {
    if (myIdx === 0) {
      const optAbove = (seg.optRows || []).filter(o => o.y0 < myRow.y0);
      const lastOptAbove = optAbove.length ? optAbove[optAbove.length - 1] : null;
      let hs = (seg.matTitleY != null && seg.matTitleY > 4) ? seg.matTitleY : 0;
      if (lastOptAbove && lastOptAbove.y1 > hs) hs = lastOptAbove.y1;   /* 避开上一题残留的选项行 */
      /* 材料块下界避开答案行/页脚行（图片里绝不能出现正确答案） */
      let endY = myRow.y0;
      (seg.stopRows || []).forEach(s => {
        if (s.y0 <= hs || s.y0 >= endY) return;
        const safe = (s.prevY1 != null)
          ? Math.max(s.prevY1 + 1.5, s.prevY1 + (s.y0 - s.prevY1) * 0.35) : s.y0;
        if (safe > hs && safe < endY) endY = safe;
      });
      const rowsIn = (seg.rows || []).filter(r => r.y0 >= hs && r.y1 <= endY).length;
      if (endY - hs >= CAPTURE_MATERIAL_GAP && rowsIn >= 2) {
        blocks.push({ page: pIdx, y0: hs, y1: endY, role: "material" });
      }
      return blocks;
    }
    /* 本页非首题：与上一题同组 → 共享上一题的材料 */
    return capturePlanMaterial(segs, pIdx, myIdx - 1, d + 1, opts);
  }

  /* 材料区归属（粉笔 PDF 实测）：
     · 材料（表格/趋势图）排在**题组之前**：可能在本页顶部、也可能在**上一页的尾部**；
     · 两道题之间那段「上一题内容结束 → 下一题题号行」的间隙，是**下一题的材料**。
     V4.0.7 原口径只看「本页顶部 → 本页首个题号」：
       ① 题组跨页时材料整块丢失（q12/q19 的材料在上一页尾部）；
       ② 本页第二题及以后的题拿不到材料（q13 的材料在上一页尾部）；
       ③ 下一题的图表被算进本题的选项块 → 图与题错位（实测 q57 吞了 q58 的柱线图）。 */
  for (let k = myIdx; k >= 0; k--) {
    const row = qRows[k];
    if (k === 0) {
      /* 本页首题：材料可能**横跨两页** —— 上一题的材料尾巴排在本页页尾，
         材料主体排在本页页顶。
           实测样本 A（资料分析 第27→28页）：第27页底部 694~799 是空白，
             第28页页顶是「J省限额以上社会消费品零售总额」表格，
             q53/q54 的材料就是这张表 —— 只认「上一页尾部」会把整张表丢掉。
           实测样本 B（快递题组 第25→26页）：第25页页尾是表标题，
             第26页上半是数据正文 —— 材料本来就横跨两页。
         → 材料 = 上一页尾部（若有）+ 本页顶部（若够大）。
         本页顶部太矮（< 页高 20%，实测约 98px 的页眉残块）时不算材料；
         两段都没有 → 与上一页最后一题同组，共享它的材料（同题组共享，跨页）。 */
      const tail = capturePrevPageTail(segs, pIdx);
      const headY = (seg.matTitleY != null && seg.matTitleY > 4) ? seg.matTitleY : 0;
      const headH = row.y0 - headY;
      const tinyHead = headH < seg.height * 0.2;
      if (tail) blocks.push({ page: tail.page, y0: tail.y0, y1: tail.y1, role: "material" });
      if (!tinyHead && headH >= CAPTURE_MATERIAL_GAP) {
        blocks.push({ page: pIdx, y0: headY, y1: row.y0, role: "material" });
        return blocks;
      }
      if (blocks.length) return blocks;
      /* 两段都没有 → 继承上一页最后一题的材料（同题组共享材料，跨页） */
      const prev = segs[pIdx - 1];
      if (prev && (prev.qnoRows || []).length) {
        const inherited = capturePlanMaterial(segs, pIdx - 1, prev.qnoRows.length - 1, d + 1);
        if (inherited.length) return inherited;
      }
      /* 继承不到 → 仍以本页顶部兜底（宁可多截空白，也不丢材料） */
      if (headH >= CAPTURE_MATERIAL_GAP) {
        blocks.push({ page: pIdx, y0: headY, y1: row.y0, role: "material" });
      }
      return blocks;
    }
    /* 同页非首题：本题之前的间隙（上一题结束 → 本题题号行）。
       V4.1.0 修正上边界口径：必须用「上一题的**最后一个选项行**的底」，
       不能用 captureTextEndBefore()（最后一条**文本行**的底）——
       资料分析的材料段落本身就是文本行，用文本行会把材料文字算成上一题的内容，
       间隙被压到十几 px → 材料整段丢失，还回退到页顶残块 → 图与题错位
       （实测 p26：q50 选项底 241 → 材料段 276~496 → q51 题号 531，
         原口径 startY=516、间隙只有 15px，q51/q52 只好错挂 q49 的页顶残块）。 */
    const prevRow = qRows[k - 1];
    const optAfter = (seg.optRows || []).filter(o => o.y0 >= prevRow.y0 && o.y0 < row.y0);
    const lastOpt = optAfter.length ? optAfter[optAfter.length - 1] : null;
    let startY = lastOpt ? lastOpt.y1 : captureTextEndBefore(seg, prevRow.y0);
    if (startY == null) startY = prevRow.y1;
    if (row.y0 - startY >= CAPTURE_MATERIAL_GAP) {
      blocks.push({ page: pIdx, y0: startY, y1: row.y0, role: "material" });
      return blocks;
    }
    /* 间隙太小 → 与上一题同组，共享上一题的材料（继续向前回溯） */
  }
  return blocks;
}

/* 题底判定：min(下一题号y, 答案/解析标记行y, 页底)。
   答案标记行优先 —— 图片里绝不能出现正确答案。 */
function captureQuestionEnd(seg, qi) {
  const nextQ = qi + 1 < seg.qnoRows.length ? seg.qnoRows[qi + 1].y0 : seg.height;
  let end = nextQ;
  let footerY = null;
  (seg.stopRows || []).forEach(s => {
    if (s.y0 < seg.qnoRows[qi].y0) return;         /* 本题之前 → 不属于本题 */
    if (s.kind === "footer") {
      if (footerY == null || s.y0 < footerY) footerY = (s.prevY1 != null)
        ? Math.max(s.prevY1 + 1.5, s.prevY1 + (s.y0 - s.prevY1) * 0.35) : s.y0;
      return;
    }
    /* 答案/解析行：最近的优先 —— 图片里绝不能出现答案。
       V4.0.8：题底取 prevY1（答案行上一行的底部）而非答案行盒顶，
       因为实际字顶比行盒顶高若干 px，直接用 y0 会把答案字顶裁进来（泄题）。 */
    if (s.y0 < end) {
      /* V4.0.8：取「上一行盒底」与「答案行盒顶」的**中点** —— 落在两行之间的空隙里，
         既不会切掉上一行（如 "A.A B.B" 选项标记行）的字底，
         也不会带进答案行的字顶（实测字顶比行盒顶还高约 7px）。 */
      /* 取间隙的 35% 处（而非中点）：字顶比行盒顶高约 7px（实测），
         中点仍可能擦到答案字顶；35% 处落在「上一行盒底」与「答案字顶」之间的安全带。
         同时不低于 prevY1 + 1.5（保证不切进上一行的字底）。 */
      end = (s.prevY1 != null)
        ? Math.max(s.prevY1 + 1.5, s.prevY1 + (s.y0 - s.prevY1) * 0.35)
        : s.y0;
    }
  });
  /* V4.0.8：本页无答案行时，止于页脚之前（页脚是页面硬边界） */
  if (end >= nextQ - 1e-6 && footerY != null && footerY < end) end = footerY;
  return end;
}

/* V4.1.0 纯函数：按 y 定位的题底（题号行识别失败、靠题干首句兜底定位时用）。
   口径与 captureQuestionEnd 一致：止于「下一个题号行 / 答案解析行 / 页脚行」之前。 */
function captureQuestionEndFromY(seg, fromY0) {
  let end = seg.height;
  (seg.qnoRows || []).forEach(r => { if (r.y0 > fromY0 && r.y0 < end) end = r.y0; });
  (seg.stopRows || []).forEach(s => {
    if (s.y0 <= fromY0) return;
    if (s.kind === "footer") {
      const fy = (s.prevY1 != null)
        ? Math.max(s.prevY1 + 1.5, s.prevY1 + (s.y0 - s.prevY1) * 0.35) : s.y0;
      if (fy < end) end = fy;
      return;
    }
    if (s.y0 < end) {
      end = (s.prevY1 != null)
        ? Math.max(s.prevY1 + 1.5, s.prevY1 + (s.y0 - s.prevY1) * 0.35)
        : s.y0;
    }
  });
  return end;
}

/* V4.0.7 纯函数：规划某题的合成块。
   opts.withMaterial  是否需要并入材料块（资料分析等）
   返回 { mode:'continuous'|'stacked'|'none', blocks:[{page,y0,y1,role}] }
   —— blocks 的 y 已换算成该页 canvas 像素坐标。 */
function capturePlanQuestion(segs, pIdx, qno, opts) {
  opts = opts || {};
  const seg = segs[pIdx];
  if (!seg) return { mode: "none", blocks: [] };
  let qi = seg.qnoRows.findIndex(q => q.qno === String(qno));
  let qRow = null, qEnd = null;
  if (qi >= 0) {
    qRow = seg.qnoRows[qi];
    qEnd = captureQuestionEnd(seg, qi);
  } else if (opts.stemKey) {
    /* V4.1.0-P2 兜底：题号行没识别出来时，用「题干首句」在页面行里定位本题起点。
       定位不到就放弃（宁可没图，也不要图与题错位）。 */
    const r = (seg.rows || []).find(x => String(x.text || "").indexOf(opts.stemKey) >= 0);
    if (r) { qRow = { qno: String(qno), x: r.x, y0: r.y0, y1: r.y1 }; qEnd = captureQuestionEndFromY(seg, r.y0); }
  }
  if (!qRow) return { mode: "none", blocks: [] };
  if (!(qEnd > qRow.y0)) return { mode: "none", blocks: [] };

  /* 选项行：落在本题区间内 */
  const optIn = (seg.optRows || []).filter(o => o.y0 >= qRow.y0 - 2 && o.y0 < qEnd);
  const letters = {};
  optIn.forEach(o => { if (letters[o.letter] == null) letters[o.letter] = o; });
  const nLetters = Object.keys(letters).length;

  /* 题干块：题号行 → 首个选项行；无选项行则到题底 */
  const stemEnd = (nLetters >= 2 && optIn.length) ? optIn[0].y0 : qEnd;
  const blocks = [];
  if (opts.withMaterial) {
    /* V4.1.0：材料区按「上一题内容结束 → 本题题号行」的间隙归属（qi 决定回溯起点） */
    const mb = capturePlanMaterial(segs, pIdx, qi, 0, opts);
    // 材料可能位于上一题答案之后。越过最后一条答案标记，留足合成器顶部padding；
    // 未知版式仍保持人工核对，不因此自动标记题面安全。
    for (const b of mb) {
      const answers=(segs[b.page].stopRows||[]).filter(r=>r.kind==='answer'&&r.y0>=b.y0&&r.y0<b.y1);
      if(answers.length)b.y0=Math.max(b.y0,...answers.map(r=>r.y1+CAPTURE_PAD/(segs[b.page].scale||1)+1));
      if(b.y1-b.y0>=CAPTURE_MATERIAL_GAP)blocks.push(b);
    }
  }
  blocks.push({ page: pIdx, y0: qRow.y0, y1: Math.max(qRow.y0 + 4, stemEnd), role: "stem" });

  /* V4.0.8 跨页块标记：题干在页尾、选项在次页（粉笔 PDF 常见排版）。
     本页选项不足 2 个时，到下一页找「属于本题」的选项行（位于次页首个题号之前、
     答案标记行之前）并追加为 options 块。 */
  let crossPage = null;
  /* V4.1.1-P23：补齐型跨页续接标记（true = 本页字母未集齐 ABCD，缺失字母排在次页页顶） */
  let crossComplete = false;
  if (nLetters < 2) {
    const nxt = segs[pIdx + 1];
    if (nxt) {
      const nextFirstQ = nxt.qnoRows.length ? nxt.qnoRows[0].y0 : nxt.height;
      /* V4.1.0 跨页选项分组：次页「首个题号行」之前的**全部**选项行都属于上一页那题
         —— 每道题都以题号行开头，V4.1.0 修好题号识别后这个边界是可靠的，
         下一题的选项必然在它自己的题号行之后，不会被捞进来。
         原口径只取「最靠前的一组」（2.2 倍行高内）：
         图形选项的字母纵向拉开（A@98 / B@179 / C@263 / D@342）时整组会被漏掉
         → 跨页 options 整块丢失（实测 q42 的四个折线图选项全丢）。 */
      const allOpt = (nxt.optRows || []).filter(o => o.y0 < nextFirstQ);
      const uniqC = [];
      const seenC = {};
      allOpt.forEach(o => { if (seenC[o.letter] == null) { seenC[o.letter] = 1; uniqC.push(o); } });
      const nOpt = (uniqC.length >= 2 && uniqC.length <= 8) ? uniqC : [];
      if (nOpt.length >= 2) {
        const lastOptY = nOpt[nOpt.length - 1].y1;
        /* 结束边界 = 该组选项之后、下一个题号之前的最近答案/页脚行 */
        let end = nextFirstQ;
        let endPrev = null;
        (nxt.stopRows || []).forEach(sr => {
          if (sr.y0 <= lastOptY) return;              /* 选项行之前 → 不是本题的 */
          if (sr.y0 >= nextFirstQ) return;            /* 下一个题号之后 → 别的题 */
          if (sr.y0 < end) { end = sr.y0; endPrev = sr.prevY1; }
        });
        /* 用与题底一致的 35% 安全带收缩（答案字顶比行盒顶高约 7px） */
        if (endPrev != null) end = Math.max(endPrev + 1.5, endPrev + (end - endPrev) * 0.35);
        crossPage = { seg: nxt, opts: nOpt, end: end };
      }
    }
  } else {
    /* V4.1.1-P23「补齐型」跨页续接：本题横跨两页 —— 本页排了部分字母（A/B），
       剩下的字母正好排在**次页页顶**（实测《资料分析.pdf》q29 的 C/D、q44 的 D，
       《判断推理.pdf》q4 的 C/D、q18/q45 的 D，《数量.pdf》q4 的 D）。
       原口径「本页字母 < 2」把这类题整个排除 → 整题图只剩 A/B，用户没法作答。

       归属校验（四条全满足才续接 —— 宁可不给，也不要接错题）：
         ① 本页字母必须是 ABCD 的**前缀**（A / A,B / A,B,C）：有洞说明本页字母识别不全；
         ② 本题必须是本页**最后一道题**：次页页顶的选项只属于「上一页最后一道题」；
         ③ 次页必须有题号行：没有题号行 →「次页页顶」这个边界不可靠；
         ④ 次页页顶字母集合必须**正好等于**缺失字母集合（不重叠、连续、不多不少）：
              本页 A,B + 次页 C,D → 续接；本页 A,B + 次页只有 D → **不续接**（中间缺 C）。 */
    const OPT_CANON = ["A", "B", "C", "D"];
    const localKeys = Object.keys(letters);
    const localCanon = OPT_CANON.filter(x => letters[x] != null);
    const isPrefix = localCanon.length === localKeys.length
      && localCanon.join("") === OPT_CANON.slice(0, localCanon.length).join("");
    const isLastOnPage = qi >= 0 && qi === (seg.qnoRows || []).length - 1;
    const missing = OPT_CANON.slice(localCanon.length);
    if (isPrefix && isLastOnPage && missing.length > 0) {
      const nxt = segs[pIdx + 1];
      if (nxt && (nxt.qnoRows || []).length) {
        const nextFirstQ = nxt.qnoRows[0].y0;
        const allOpt = (nxt.optRows || []).filter(o => o.y0 < nextFirstQ);
        const uniqC = [];
        const seenC = {};
        allOpt.forEach(o => { if (seenC[o.letter] == null) { seenC[o.letter] = 1; uniqC.push(o); } });
        const nxtLetters = uniqC.map(o => o.letter);
        const exact = nxtLetters.length === missing.length
          && missing.every((L, i) => nxtLetters[i] === L);
        if (exact) {
          crossPage = { seg: nxt, opts: uniqC, end: nextFirstQ, complete: true };
          crossComplete = true;
        }
      }
    }
  }

  /* 选项块：
     纵向排布（字母各占一行、逐行下移）→ 逐字母切块；
     横向排布（字母排在图形下方同一行）→ 整段一块，避免把字母行拆成 4 段错乱。 */
  if (nLetters >= 2) {
    const uniq = [];
    const seenL = {};
    optIn.forEach(o => { if (seenL[o.letter] == null) { seenL[o.letter] = 1; uniq.push(o); } });
    const ys = uniq.map(o => o.y0);
    const spread = Math.max.apply(null, ys) - Math.min.apply(null, ys);
    const rowH = Math.max(6, (uniq[0].y1 - uniq[0].y0));
    const horizontal = spread < rowH * 2.2;   /* 字母基本在同一行 */
    if (horizontal) {
      /* V4.1.0：下界取「最后一行选项的底 + 2」——
         原口径 y1=qEnd（下一个题号行）会把**下一题的材料图表**整段吞进本题的选项块
         （实测 p28 的 q57 吞了 q58 的柱线图、p7 的 q13 吞了 q14/q15 的两张图）。
         +2 是余量，避免切掉字底（题底仍停在答案行之前，零泄题口径不变）。 */
      const lastOpt = uniq[uniq.length - 1];
      blocks.push({ page: pIdx, y0: uniq[0].y0, y1: lastOpt.y1 + 2, role: "options" });
    } else {
      uniq.forEach((o, i) => {
        const y1 = i + 1 < uniq.length ? uniq[i + 1].y0 : uniq[uniq.length - 1].y1 + 2;
        blocks.push({ page: pIdx, y0: o.y0, y1: Math.max(o.y0 + 4, y1), role: "options" });
      });
    }
  }

  /* V4.0.8：追加跨页选项块（次页）。
     跨页块边界重构：
       · 上界 = 次页页顶（0）—— 字母行**上方**就是选项图形，必须从页顶开始截；
       · 下界 = 次页答案行之前（35% 安全带）—— 绝不带答案。
     同时：本题在本页的 stem 块要延伸到「本页最后一个 stopRow 之前」（=页底），
     否则本页尾部的图形（题干图形跨页排版时在页尾）会被截掉。 */
  if (crossPage) {
    const co = crossPage.opts;
    const cu = [];
    const seenC = {};
    co.forEach(o => { if (seenC[o.letter] == null) { seenC[o.letter] = 1; cu.push(o); } });
    if (crossComplete) {
      /* V4.1.1-P23 补齐型续接：按字母逐个切段（与 V4.0.0-P15 纵向分段同一套语义），
         但**边界直接取字母行盒**，不给「+60 图形余量」：
         次页字母行下面紧跟着的往往是**下一题的材料**
         （实测《资料分析.pdf》p22：D 选项下面就是 q45 的整张「分地区快递业务量」表格图；
           一路开到下一个题号行会把 q45 的整张表吞进 q44 的图 → 图与题错位）。

         role 用 "optionsFixed" 而不是 "options"：
         app.js 对 role==="options" 的跨页块会做两件事 ——
           ① 「跨页图形顶探测」：把块顶抬到墨迹段顶部；
           ② 「末个 options 块按墨迹补尾」：把块底延到墨迹真实底部（最多 +120px）。
         这两条是给「边界靠猜」的旧跨页块用的；补齐型续接的边界是**字母行盒**，本来就是准的，
         再让这两条插手就会把**下一题**的内容吞进来
         （实测 q29 底部混进 q30 题干半行、q44 底部混进 q45 的表格标题）→ 图与题错位。
         故补齐型块用独立 role，不参与这两条后处理。 */
      const M = 4;                                        /* scale1：字母行顶上方 4 单位余量 */
      cu.forEach((o, i) => {
        const y0 = Math.max(0, o.y0 - M);
        const y1 = (i + 1 < cu.length) ? (cu[i + 1].y0 - M) : (o.y1 + 2);
        blocks.push({
          page: pIdx + 1, role: "optionsFixed",
          y0: y0, y1: Math.max(y0 + 4, y1)
        });
      });
    } else {
      const cys = cu.map(o => o.y0);
      const cspread = Math.max.apply(null, cys) - Math.min.apply(null, cys);
      const crowH = Math.max(6, (cu[0].y1 - cu[0].y0));
      if (cspread < crowH * 2.2) {
        /* 横向排布：字母在同一行（图形选项并排）→ 一整块，块顶由墨迹探测收紧 */
        blocks.push({ page: pIdx + 1, y0: 0, y1: crossPage.end, role: "options" });
      } else {
        /* V4.1.0-P15 纵向排布重切：按「字母行」把次页选项区切成**互不重叠的连续段**。
           实测《资料分析.pdf》粉笔排版：字母在左、图在同一行右侧
           （字母 A@seg98 / B@175 / C@253 / D@330，图分别落在 seg100~148 / 172~225 / 256~304 / 329~374），
           所以段 i = [字母_i 顶 - 余量, 字母_{i+1} 顶 - 余量] → 段内正好是「字母 + 它自己的图」。
           原口径 [上一个字母的底, 下一个字母的顶] 会把**上一段的图形**切进本段
           → 同一张折线图被截两遍（实测第 3 题、第 42 题：每个选项的图都出现两次）。
           末段下界 = min(整组结束界, 末字母行底 + 图形余量, 下一个文本行顶)：
           下一个文本行之后就是下一题的材料，必须挡住（防图与题错位）。 */
        const M = 4;                                      /* scale1：字母行顶上方 4 单位余量 */
        const lastL = cu[cu.length - 1];
        let bound = Math.min(crossPage.end, lastL.y1 + 60); /* scale1：末字母行底 + 图形深度余量 */
        (crossPage.seg.rows || []).forEach(r => {
          if (r.y0 > lastL.y0 && r.y0 < bound) bound = r.y0; /* 下一个文本行 = 下一题内容起点 */
        });
        cu.forEach((o, i) => {
          const y0 = (i === 0) ? 0 : cu[i].y0 - M;
          const y1 = (i + 1 < cu.length) ? cu[i + 1].y0 - M : bound;
          blocks.push({ page: pIdx + 1, y0: y0, y1: Math.max(y0 + 4, y1), role: "options" });
        });
      }
    }
    /* V4.0.8 跨页页底延伸标记：本页 stem 延伸到「页脚行之前」（保住页尾图形）。
       本页题干行与页脚行之间是**无文本的图形区**，stopRow 的 prevY1 会跳过它，
       所以必须直接用页脚行 y0 作为界（页脚本身仍被排除）。
       V4.1.1-P23 护栏：**只在「本页没有本地选项块」时**才延伸。
       补齐型续接的题本页已经有 A/B 选项块（nLetters>=2），再延伸到页底会与本地选项块重叠
       → 同一段选项被截两遍（重复出图）。原口径 nLetters<2 恒满足 → 行为完全不变。 */
    const hasLocalOptBlk = blocks.some(b => b.role === "options" && b.page === pIdx);
    if (!hasLocalOptBlk) {
      const stemBlk = blocks.find(b => b.role === "stem" && b.page === pIdx);
      if (stemBlk) {
        const footers = (seg.stopRows || []).filter(sr => sr.kind === "footer" && sr.y0 > stemBlk.y0);
        const pageEnd = footers.length ? footers[0].y0 - 2 : seg.height;
        if (pageEnd > stemBlk.y1) stemBlk.y1 = pageEnd;
      }
    }
  }

  /* 换算到各页像素坐标 */
  const pxBlocks = blocks.map(b => {
    const s = segs[b.page] || seg;
    return {
      page: b.page, role: b.role,
      y0: Math.round(b.y0 * s.scale),
      y1: Math.round(b.y1 * s.scale)
    };
  }).filter(b => b.y1 - b.y0 >= 6);
  if (!pxBlocks.length) return { mode: "none", blocks: [] };

  /* 连续性判定：同页 + 相邻块间隙 < 页高 2.5% → 合并成单矩形（零重排） */
  const gapTol = Math.max(20, (seg.height * s_of(pxBlocks[0].page, segs) * 0.025));
  let continuous = true;
  for (let i = 1; i < pxBlocks.length; i++) {
    if (pxBlocks[i].page !== pxBlocks[i - 1].page) { continuous = false; break; }
    if (pxBlocks[i].y0 - pxBlocks[i - 1].y1 > gapTol) { continuous = false; break; }
  }
  if (pxBlocks.length === 1) return { mode: "continuous", blocks: pxBlocks };
  if (continuous) {
    const merged = {
      page: pxBlocks[0].page, role: "full",
      y0: pxBlocks[0].y0,
      y1: pxBlocks[pxBlocks.length - 1].y1
    };
    return { mode: "continuous", blocks: [merged] };
  }
  if (pxBlocks.length > CAPTURE_MAX_BLOCKS) return { mode: "none", blocks: [] };
  return { mode: "stacked", blocks: pxBlocks };
}
/* 辅助：取某页 scale（缺页回退用） */
function s_of(page, segs) {
  const s = segs && segs[page];
  return s ? (s.scale || 1) : 1;
}

/* V4.0.9-P9：图形段底边探测（修跨页题中间大片空白）。
   textBandsPx = 文本行区间数组（px），用于把「文字行」从深色段里排除。
   图形判据：深色段（灰度 < 200）内 max 单行深色像素 ≥ CAPTURE_GRAPH_MAX
             或累计 ≥ CAPTURE_GRAPH_SUM；
             粉笔水印很淡（实测 max=30）→ 被排除；真图形很实（实测 max=230~740）。
   返回该区间内最后一个图形段的底边（px）；无图形返回 null。 */
const CAPTURE_GRAPH_MAX = 150;   /* 图形段：单行深色像素数下限 */
const CAPTURE_GRAPH_SUM = 2000;  /* 图形段：区间累计深色像素数下限 */
const CAPTURE_GRAPH_GAP = 4;     /* 深色段允许的行间断（px） */

function captureGraphicsBottom(canvas, y0Px, y1Px, textBandsPx) {
  const ctx = canvas.getContext("2d");
  const W = canvas.width, H = canvas.height;
  if (!W || !H) return null;
  const ya = Math.max(0, Math.floor(y0Px));
  const yb = Math.min(H, Math.floor(y1Px));
  if (yb - ya < 12) return null;
  /* 逐行深色像素数 */
  const rowDark = new Array(yb - ya);
  for (let y = ya; y < yb; y++) {
    let dark = 0;
    try {
      const d = ctx.getImageData(0, y, W, 1).data;
      for (let x = 0; x < W; x++) {
        const i = x * 4;
        if (d[i] < 200 && d[i + 1] < 200 && d[i + 2] < 200) dark++;
      }
    } catch (e) { return null; }
    rowDark[y - ya] = dark;
  }
  /* 找连续深色段（允许 ≤ CAPTURE_GRAPH_GAP 行间断） */
  const segs = [];
  let cur = null, gap = 0;
  for (let i = 0; i < rowDark.length; i++) {
    if (rowDark[i] > 3) {
      if (!cur) cur = { y0: ya + i, y1: ya + i, sum: 0, max: 0 };
      cur.y1 = ya + i;
      cur.sum += rowDark[i];
      cur.max = Math.max(cur.max, rowDark[i]);
      gap = 0;
    } else if (cur) {
      gap++;
      if (gap > CAPTURE_GRAPH_GAP) { segs.push(cur); cur = null; gap = 0; }
    }
  }
  if (cur) segs.push(cur);
  /* 排除与文字行重叠的段（那是文字，不是图形） */
  const bands = textBandsPx || [];
  const isTextSeg = (sg) => {
    if (!bands.length) return false;
    const h = Math.max(1, sg.y1 - sg.y0);
    let overlap = 0;
    bands.forEach(b => {
      const ov = Math.min(sg.y1, b[1]) - Math.max(sg.y0, b[0]);
      if (ov > 0) overlap += ov;
    });
    return overlap / h >= 0.6;
  };
  let bottom = null;
  segs.forEach(sg => {
    if (isTextSeg(sg)) return;
    if (sg.max < CAPTURE_GRAPH_MAX && sg.sum < CAPTURE_GRAPH_SUM) return;
    if (bottom == null || sg.y1 > bottom) bottom = sg.y1;
  });
  return bottom;
}

/* V4.1.0-P15：区间内「第一段非文本墨迹」的顶与底（scale2 px）。
   用途：粉笔的图形选项是「字母在左、图在同一行右侧」，末个选项块若按「字母行底」收口
        会把图形切掉一半（实测《资料分析.pdf》第 15 题的 D 选项只剩一个点）。
   只认「不在文本行带里」的深色行（阈值 200，浅灰水印 225~254 不算），
   所以文字行不会被误判成图形；找不到返回 null（纯文字选项 → 调用方不动下界）。 */
function captureInkRunNear(canvas, y0Px, y1Px, textBandsPx) {
  const ctx = canvas.getContext("2d");
  const W = canvas.width, H = canvas.height;
  if (!W || !H) return null;
  const ya = Math.max(0, Math.floor(y0Px));
  const yb = Math.min(H, Math.floor(y1Px));
  if (yb - ya < 6) return null;
  const bands = textBandsPx || [];
  const inText = (y) => {
    for (let i = 0; i < bands.length; i++) if (y >= bands[i][0] && y < bands[i][1]) return true;
    return false;
  };
  /* ① 找第一行「非文本行带 + 有深色像素」的行 */
  let top = -1;
  for (let y = ya; y < yb && top < 0; y++) {
    if (inText(y)) continue;
    let dark = 0;
    try {
      const d = ctx.getImageData(0, y, W, 1).data;
      for (let x = 0; x < W; x += 2) {
        const i = x * 4;
        if (d[i] < 200 && d[i + 1] < 200 && d[i + 2] < 200) dark++;
      }
    } catch (e) { return null; }
    if (dark >= 2) top = y;
  }
  if (top < 0) return null;
  /* ② 同一段：连续深色行（允许 ≤ 10 行间断） */
  let bottom = top, gap = 0;
  for (let y = top + 1; y < yb; y++) {
    if (inText(y)) { gap++; if (gap > 10) break; continue; }
    let dark = 0;
    try {
      const d = ctx.getImageData(0, y, W, 1).data;
      for (let x = 0; x < W; x += 2) {
        const i = x * 4;
        if (d[i] < 200 && d[i + 1] < 200 && d[i + 2] < 200) dark++;
      }
    } catch (e) { break; }
    if (dark >= 2) { bottom = y; gap = 0; continue; }
    gap++;
    if (gap > 10) break;
  }
  return { top: top, bottom: bottom + 1 };
}

/* V4.0.9-P9：本题在页面上的「最后一行文本」的底边（scale1）。
   用于「本页 stem 之后没有任何图形」时，把 stem 块收到题干文字底，
   而不是空拉一页。答案行 / 页脚行不算内容（必须排除，否则会泄题 / 带进页脚）。 */
function captureStemTextBottom(seg, fromY1) {
  const rows = (seg && seg.rows) || [];
  let best = null;
  rows.forEach(r => {
    const t = String(r.text || "").trim();
    if (!t) return;
    if (r.y1 <= fromY1) return;                 /* 题号行之前的不算 */
    if (captureIsStopRow(t)) return;            /* 答案行 → 排除（防泄题） */
    if (captureIsFooterRow(t)) return;          /* 页脚行 → 排除 */
    if (best == null || r.y1 > best) best = r.y1;
  });
  return best;
}

/* ============================================================================
 * 4. 墨迹检测（像素级）—— 判定「本题是否含图」，用于非图推类模块
 * ========================================================================== */

/* V4.0.7：统计区间内「文本行带之外」的内容像素占比。
   纯文字题 → 近乎 0；含图表题 → 图形区有大量深色像素。
   只用于「要不要给这题截图」的判断，不参与裁剪边界计算。 */
function captureInkOutsideText(canvas, y0, y1, textBands) {
  const ctx = canvas.getContext("2d");
  const sy = Math.max(0, Math.floor(y0));
  const ey = Math.min(canvas.height, Math.ceil(y1));
  if (ey - sy < 12 || canvas.width < 8) return { ratio: 0, count: 0 };
  let data;
  try { data = ctx.getImageData(0, sy, canvas.width, ey - sy).data; }
  catch (e) { return { ratio: 0, count: 0 }; }
  const W = canvas.width, H = ey - sy;
  const bands = (textBands || [])
    .map(b => [Math.floor(b.y0) - sy, Math.ceil(b.y1) - sy])
    .filter(b => b[1] > b[0]);
  const inText = (y) => {
    for (let i = 0; i < bands.length; i++) if (y >= bands[i][0] && y < bands[i][1]) return true;
    return false;
  };
  const step = 2;
  let outAll = 0, outHit = 0;
  for (let y = 0; y < H; y++) {
    const t = inText(y);
    if (t) continue;                       /* 文本行带不算「额外图形」 */
    for (let x = 0; x < W; x += step) {
      const i = (y * W + x) * 4;
      outAll++;
      /* 深色像素：min(r,g,b) < 210（浅灰水印不计） */
      const mn = data[i] < data[i + 1] ? (data[i] < data[i + 2] ? data[i] : data[i + 2])
                                      : (data[i + 1] < data[i + 2] ? data[i + 1] : data[i + 2]);
      if (mn < 210) outHit++;
    }
  }
  if (!outAll) return { ratio: 0, count: 0 };
  return { ratio: outHit / outAll, count: outHit };
}

/* ============================================================================
 * 5. 合成（DOM）
 * ========================================================================== */

/* V4.0.7：裁掉块上下完全空白的行（安全：含图表的行必有墨迹，不会误裁图形）。
   用于去掉拼进图里的无用白边（题底到页底、题顶到材料标题之间的空白）。 */
function captureTrimBlank(canvas) {
  const ctx = canvas.getContext("2d");
  const W = canvas.width, H = canvas.height;
  if (H < 8 || W < 8) return canvas;
  let data;
  try { data = ctx.getImageData(0, 0, W, H).data; } catch (e) { return canvas; }
  let top = 0, bot = H - 1;
  const rowHasInk = (y) => {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      if (data[i] < 245 || data[i + 1] < 245 || data[i + 2] < 245) return true;
    }
    return false;
  };
  while (top < bot && !rowHasInk(top)) top++;
  while (bot > top && !rowHasInk(bot)) bot--;
  if (top === 0 && bot === H - 1) return canvas;
  const out = document.createElement("canvas");
  out.width = W; out.height = bot - top + 1;
  out.getContext("2d").drawImage(canvas, 0, top, W, bot - top + 1, 0, 0, W, bot - top + 1);
  return out;
}

/* V4.0.7：按块裁剪 → 纵向拼接为一张 canvas。
   getCanvas(page) 需返回该页已渲染的 canvas（page 为 0 基）。
   拼接规范：块间白边 CAPTURE_GAP px；块上下缘留 CAPTURE_PAD px 安全边；
   背景纯白；每块先裁掉上下纯空白行；总高超限判失败（交整页兜底）。 */
async function captureCompose(plan, getCanvas) {
  const blocks = (plan && plan.blocks) || [];
  if (!blocks.length) return null;
  const pieces = [];
  for (const b of blocks) {
    const cv = await getCanvas(b.page);
    if (!cv) return null;
    const sy = Math.max(0, Math.floor(b.y0 - CAPTURE_PAD));
    /* V4.0.8：下界**硬切**（-1px），不再 +CAPTURE_PAD。
       块下界常是「答案标记行 / 页脚」的顶边，加 8px 安全边会把答案行顶部带进图 → 泄题。
       上界仍保留 CAPTURE_PAD（防切掉图形顶边），下界由「硬边界语义」保证不越界。 */
    const ey = Math.min(cv.height, Math.max(sy + 8, Math.ceil(b.y1 - 1)));
    if (ey - sy < 8) continue;
    const piece = document.createElement("canvas");
    piece.width = cv.width;
    piece.height = ey - sy;
    const pc = piece.getContext("2d");
    pc.fillStyle = "#ffffff";
    pc.fillRect(0, 0, piece.width, piece.height);
    pc.drawImage(cv, 0, sy, cv.width, ey - sy, 0, 0, cv.width, ey - sy);
    const trimmed = captureTrimBlank(piece);
    if (trimmed.height < 8) continue;      /* 整块空白 → 跳过 */
    pieces.push(trimmed);
  }
  if (!pieces.length) return null;

  const W = Math.max.apply(null, pieces.map(p => p.width));
  let H = pieces.reduce((s, p) => s + p.height, 0) + CAPTURE_GAP * (pieces.length - 1);
  if (H > CAPTURE_MAX_H) return null;      /* 过长 → 判定位失败，交整页兜底 */

  const out = document.createElement("canvas");
  out.width = W; out.height = H;
  const ctx = out.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, W, H);
  let y = 0;
  for (const p of pieces) {
    ctx.drawImage(p, 0, y);
    y += p.height;
    if (y < H) { y += CAPTURE_GAP; }
  }
  return out;
}

/* V4.0.7：canvas → Blob。
   图形类（线条/网格）用 PNG（无损、边缘锐利、体积反而更小）；
   资料分析整题图用 JPEG q0.85（长图体积可控）。 */
function captureToBlob(canvas, kind) {
  const type = (kind === "data") ? "image/jpeg" : "image/png";
  const q = (kind === "data") ? 0.85 : 1;
  return new Promise(res => {
    try { canvas.toBlob(b => res(b || null), type, q); }
    catch (e) { res(null); }
  });
}

/* V4.0.7：blob → Image */
function captureLoadImage(blob) {
  return new Promise((res, rej) => {
    let url = "";
    try { url = URL.createObjectURL(blob); } catch (e) { rej(e); return; }
    const im = new Image();
    im.onload = () => { try { URL.revokeObjectURL(url); } catch (e) {} res(im); };
    im.onerror = (e) => { try { URL.revokeObjectURL(url); } catch (e) {} rej(e); };
    im.src = url;
  });
}

/* V4.0.7：把若干 blob 纵向拼接为一张 blob（OCR 路径：材料图 + 题目图）。
   规范与 captureCompose 一致：块间白边 CAPTURE_GAP、背景纯白、超高判失败。 */
async function captureStackBlobs(blobs, kind) {
  const list = (blobs || []).filter(Boolean);
  if (!list.length) return null;
  if (list.length === 1) return list[0];
  const imgs = [];
  for (const b of list) {
    try { imgs.push(await captureLoadImage(b)); } catch (e) { /* 坏图跳过 */ }
  }
  if (!imgs.length) return null;
  const W = Math.max.apply(null, imgs.map(i => i.width));
  const H = imgs.reduce((s, i) => s + i.height, 0) + CAPTURE_GAP * (imgs.length - 1);
  if (H > CAPTURE_MAX_H) return null;
  const cv = document.createElement("canvas");
  cv.width = W; cv.height = H;
  const ctx = cv.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, W, H);
  let y = 0;
  for (const im of imgs) { ctx.drawImage(im, 0, y); y += im.height + CAPTURE_GAP; }
  return captureToBlob(cv, kind);
}

/* ============================================================================
 * 6. 统一入口：按题规划 + 合成 + 落库
 * ========================================================================== */

/* V4.0.7：某题是否属于「已知含图」类别（必截，不依赖墨迹检测）。
   kind: 'tuiti' 图形类（线条锐利，PNG）｜ 'data' 资料分析（JPEG）｜ 'plain' 其他待检测 */
function captureKindOf(q) {
  if (!q) return null;
  const mod = q.module || "";
  const stem = q.stem || "";
  if (mod === "判断推理" && /图形|图推/.test(q.point || "")) return "tuiti";
  if (mod === "数量关系" && /图形|如图|立体|立方体|多面体|视图|几何图/.test(stem)) return "tuiti";
  if (mod === "资料分析") return "data";
  if (mod === "判断推理" && /定义判断|类比推理|逻辑判断/.test(q.point || "")) return "plain";
  if (mod === "言语理解") return "plain";
  /* V4.1.0 兜底：模块被解析层误判，但**题干明确引用了图形** → 这题确实需要图。
     粉笔错题集是多套卷拼接，解析层会把资料分析题判成「常识判断」（实测《资料分析.pdf》
     13 道、《数量.pdf》4 道），这些题就永远拿不到图 —— 用户看到题干说「以下折线图中…」
     却看不到图，题根本没法做。
     保守原则（不为了刷出图率硬造图）：
       ① 题干点名了**图表类型** → 按资料分析处理（这类图形通常排在题号行之前，要带材料区）；
       ② 题干只说「如图/下图/…」 → 按普通图形题处理，走墨迹检测：
          真有图就出图，没有图就跳过（纯文字题口径完全不变）。 */
  if (/折线图|柱状图|条形图|饼图|统计图|表中|下表|如下表/.test(stem)) return "data";
  if (/如图|下图|上图|左图|右图|图中|示意图/.test(stem)) return "plain";
  return null;
}

/* V4.0.7：文本行带（供墨迹检测排除文本区），page 为 0 基，y 为像素坐标 */
function captureTextBands(seg, y0, y1) {
  const bands = [];
  (seg.rows || []).forEach(r => {
    if (r.y1 < y0 || r.y0 > y1) return;
    bands.push({ y0: r.y0 * (seg.scale || 1), y1: r.y1 * (seg.scale || 1) });
  });
  return bands;
}

export { CAPTURE_SCALE, CAPTURE_INK_RATIO, CAPTURE_INK_MIN, captureSegmentPage, captureRowsFromItems, captureKindOf, capturePlanQuestion, capturePageBannerEnd, capturePageBannerStart, captureGraphicsBottom, captureStemTextBottom, captureInkOutsideText, captureQuestionEnd, captureTextBands, captureInkSegmentTop, captureInkRunNear, captureCompose, captureToBlob };
