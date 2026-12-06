import { CAPTURE_SCALE, CAPTURE_INK_RATIO, CAPTURE_INK_MIN, captureSegmentPage, captureRowsFromItems, captureKindOf, capturePlanQuestion, capturePageBannerEnd, capturePageBannerStart, captureGraphicsBottom, captureStemTextBottom, captureInkOutsideText, captureQuestionEnd, captureTextBands, captureInkSegmentTop, captureInkRunNear, captureCompose, captureToBlob } from "./capture.mjs";
async function renderPdfPageToCanvas(pdf, pageNo, scale) {
 const page=await pdf.getPage(pageNo); const vp=page.getViewport({scale}); const canvas=document.createElement("canvas"); canvas.width=vp.width; canvas.height=vp.height; await page.render({canvasContext:canvas.getContext("2d"), viewport:vp}).promise; return canvas;
}
async function capturePdfCompositeImages(pdf, qs, qnoPage, perPageItems, perPageH, prefix, perPageW, saveImg, { onPageRendered } = {}) {
  const segs = perPageItems.map((items, p) =>
    captureSegmentPage(captureRowsFromItems(items), perPageH[p], CAPTURE_SCALE, (perPageW || [])[p]));
  /* V4.1.0：题号 → 页码改用「引擎口径 + 多页支持」的索引 + 顺序分配器。
     原口径是「题号 → 单页」字典：同题号跨套卷重号时，后面的题会拿到前面那题的页
     → 图与题错位；题号行没识别出来时，整题永远没图。
     外部传入的 qnoPage（行级口径）只作最后兜底。 */
  const qnoIndex = buildQnoPageIndexFromSegs(segs);
  const pageOf = alignQnoPagesByStem(qs, segs, assignQnoPages(qs, qnoIndex));
  const cache = new Map();
  const getCanvas = async (p) => {
    if (!cache.has(p)) {
      const canvas=await renderPdfPageToCanvas(pdf, p + 1, CAPTURE_SCALE);
      if(cache.size>=3){const first=cache.keys().next().value;const old=cache.get(first);old.width=old.height=1;cache.delete(first);}
      cache.set(p,canvas);
      await onPageRendered?.(p,canvas);
    }
    const canvas=cache.get(p);cache.delete(p);cache.set(p,canvas);return canvas;
  };
  let n = 0, skip = 0;
  /* V4.0.9：页顶横幅底部缓存（每页算一次）。
     粉笔 PDF 每页顶部都有横幅（实测固定 y=88..134，scale2 px），
     任何题的裁剪范围只要碰到它就会挂上蓝底条 → 统一裁掉。 */
  const bannerCache = {};
  const bannerOf = async (pageIdx) => {
    if (bannerCache[pageIdx] !== undefined) return bannerCache[pageIdx];
    let v = { end: null, start: null };
    try {
      const cv = await getCanvas(pageIdx);
      if (cv) {
        v.end = capturePageBannerEnd(cv);
        v.start = capturePageBannerStart(cv);
      }
    } catch (e) { v = { end: null, start: null }; }
    bannerCache[pageIdx] = v;
    return v;
  };
  for (let qIdx = 0; qIdx < qs.length; qIdx++) {
    const q = qs[qIdx];
    let p = pageOf[qIdx];
    /* 兜底：索引没给出页码时，退回行级口径（口径已统一，通常也能命中） */
    if (p == null && qnoPage && qnoPage[String(q.qno)] != null) p = qnoPage[String(q.qno)];
    if (p == null) continue;
    q.sourcePageNumbers = [p];
    const kind = captureKindOf(q);
    if (!kind) continue;
    /* V4.1.2：纯文字题不进截图引擎 —— 题干与四选项走文字识别/解析即可。
       图推(tuiti) / 资料分析(data) / 题干引用图形的题继续走下面全套，行为完全不变。 */
    if (!captureNeedsImage(q)) { skip++; continue; }
    /* V4.1.0-P21：plain 题（言语理解/定义类比，也可能被解析层误判的资料分析题）也要带材料。
       实测《资料分析.pdf》q17/q18 是资料分析题（材料=《2023年我国卫生健康事业发展统计公报》8 行），
       却被判成「言语理解」→ kind="plain" → 原口径 withMaterial 只对 kind==="data" 打开
       → capturePlanMaterial 根本没被调用 → 整题图里没有材料 → 用户没法做题。
       plain 题只认「本页」材料（samePageOnly）：绝不跨页继承，
       避免把上一题的尾巴当成本题材料（防图与题错位）。
       kind==="tuiti"（图推/数量图形）保持原样 —— 20/20、24/24 是硬红线，不碰。 */
    const plan = capturePlanQuestion(segs, p, q.qno, {
      withMaterial: kind === "data" || kind === "plain",
      samePageOnly: kind === "plain",
      stemKey: captureStemKeyOf(q)
    });
    if (!plan || plan.mode === "none" || !plan.blocks.length) { skip++; continue; }
    q.sourcePageNumbers = [...new Set(plan.blocks.map(block => block.page))];
    /* V4.0.9：块边界避开粉笔的**页顶 + 页底**横幅（对本题涉及的每一页都做）。
       页顶：块上界顶到横幅之下（y0=0 的跨页块、题号行紧贴页顶的极端排版都覆盖）。
       页底：块下界收到横幅之上（跨页题 stem 块延伸到页脚之前时，会把页底 logo 带进来）。 */
    for (const b of plan.blocks) {
      const bn = await bannerOf(b.page);
      if (bn.end != null && bn.end < b.y1 && b.y0 < bn.end) b.y0 = bn.end;
      if (bn.start != null && bn.start > b.y0 && b.y1 > bn.start) b.y1 = bn.start;
    }
    /* V4.0.9-P10：stem 块下界收紧 —— 消除「题干在页尾、图形在次页」时的大片空白。
       ① 本页 stem 之后有图形 → 下界收到图形底（保住页尾图形）；
       ② 本页 stem 之后没有图形 → 下界收到本题最后一行文本的底（题干文字底）。
       只动 stem 块：options/material 的下界由答案行/页脚严格约束，不能碰。 */
    for (const b of plan.blocks) {
      if (b.role !== "stem") continue;
      const sg = segs[b.page];
      if (!sg) continue;
      const sc = sg.scale || 1;
      const cv = await getCanvas(b.page);
      if (!cv) continue;
      /* 文本行区间（px）——用于把文字行从深色段里排除 */
      const bands = (sg.rows || []).map(r => [r.y0 * sc, r.y1 * sc]);
      const gBottom = captureGraphicsBottom(cv, b.y0, b.y1, bands);
      if (gBottom != null && gBottom < b.y1 && gBottom > b.y0) {
        b.y1 = gBottom;
      } else {
        const tBottom = captureStemTextBottom(sg, b.y0 / sc);
        if (tBottom != null) {
          const tb = tBottom * sc;
          if (tb < b.y1 && tb > b.y0) b.y1 = tb;
        }
      }
    }
    /* 普通模块：先用墨迹检测确认这题真含图（纯文字题不产图，避免无谓的图） */
    if (kind === "plain") {
      const seg = segs[p];
      const qi = seg.qnoRows.findIndex(x => x.qno === String(q.qno));
      if (qi < 0) { skip++; continue; }
      const y0 = seg.qnoRows[qi].y0, y1 = captureQuestionEnd(seg, qi);
      const cv = await getCanvas(p);
      const ink = captureInkOutsideText(cv, y0 * seg.scale, y1 * seg.scale, captureTextBands(seg, y0, y1));
      if (ink.ratio < CAPTURE_INK_RATIO && ink.count < CAPTURE_INK_MIN) { skip++; continue; }
    }
    /* V4.0.8 跨页图形顶探测：跨页 options 块上界原为 0（次页页顶），
       会把粉笔的页眉横幅（图形元素）一并截进来。
       这里用像素扫描，从次页「首个选项字母行」往上找连续墨迹段顶部作为上界，
       横幅与选项图形之间的空白自然把两者分开。 */
    if (plan.mode === "stacked") {
      const seg = segs[p];
      const qi = seg.qnoRows.findIndex(x => x.qno === String(q.qno));
      for (const b of plan.blocks) {
        if (b.role !== "options" || b.page === p) continue;
        const ns = segs[b.page];
        if (!ns) continue;
        const ncv = await getCanvas(b.page);
        if (!ncv) continue;
        /* 从本块下界（答案行前）往上扫连续墨迹段顶部 —— 对应本块内容，不受次页其他选项组干扰 */
        const top = captureInkSegmentTop(ncv, Math.round(b.y1), Math.round(24 * ns.scale));
        if (top != null && top > b.y0) b.y0 = top;
      }
    }
    /* V4.1.0-P16：末个 options 块按「墨迹」补回被切掉的图形尾部。
       粉笔图形选项是「字母在左、图在同一行右侧」，末个选项块按「字母行底」收口
       会把图形切掉一半（实测《资料分析.pdf》第 15 题的 D 选项只剩一个点）。
       判定：块下界紧邻处（±40px 内）真的有图形墨迹 → 下界延到墨迹真实底部；
             没有墨迹（纯文字选项）→ 一个像素都不动（口径不变）。
       只动最后一个 options 块：其余块的下界是「下一个字母行」，
       延它们会把下一题的图吃进来（防图与题错位）。 */
    const optBlocks = plan.blocks.filter(b => b.role === "options");
    if (optBlocks.length) {
      let lastB = optBlocks[0];
      optBlocks.forEach(b => {
        if (b.page > lastB.page || (b.page === lastB.page && b.y0 > lastB.y0)) lastB = b;
      });
      const lsg = segs[lastB.page];
      if (lsg) {
        const lsc = lsg.scale || 1;
        const lcv = await getCanvas(lastB.page);
        if (lcv) {
          const lbands = (lsg.rows || []).map(r => [r.y0 * lsc, r.y1 * lsc]);
          /* 护栏：只有「末块是按字母行底收口的短块」才补尾。
             长块（跨页分段末段）本身已经含图，误补会把下一题的文字/图吃进来
             （实测第 42 题：末块下方 40px 内有下一题材料文字的升部墨迹）。 */
          const tailCut = (lastB.y1 - lastB.y0) < 48;
          if (tailCut) {
            const ink = captureInkRunNear(lcv, lastB.y1 - 24, lastB.y1 + 120, lbands);
            if (ink && ink.top <= lastB.y1 + 40 && ink.bottom > lastB.y1 + 2) {
              lastB.y1 = Math.min(ink.bottom + 4, lastB.y1 + 120);
            }
          }
        }
      }
    }
    const canvas = await captureCompose(plan, getCanvas);
    if (!canvas) { skip++; continue; }
    const blob = await captureToBlob(canvas, kind);
    canvas.width=canvas.height=1;
    if (!blob) { skip++; continue; }
    const id = prefix + "c" + q.qno + "p" + p + (plan.mode === "continuous" ? "c" : "s");
    await saveImg(id, blob);
    q.questionImageId = id;
    q.captureMode = plan.mode;
    n++;
  }
  for(const canvas of cache.values())canvas.width=canvas.height=1;
  return { n: n, skip: skip };
}
function captureNeedsImage(q) {
  if (!q) return true;
  /* ① 引擎已判「必截」的两类，硬保图：图形推理/数量几何(tuiti)、资料分析(data) */
  let kind = null;
  try { kind = captureKindOf(q); } catch (e) { return true; }
  if (kind === "tuiti" || kind === "data") return true;
  /* ② 既有「整图保真 / 图形题」判定全部复用，避免分类口径分叉 */
  try {
    if (typeof isTuitiOriginal === "function" && isTuitiOriginal(q)) return true;
    if (typeof isGraphQuestion === "function" && isGraphQuestion(q)) return true;
    if (typeof isQuantityGraphQuestion === "function" && isQuantityGraphQuestion(q)) return true;
    if (typeof shouldPreserveWholeOriginal === "function" && shouldPreserveWholeOriginal(q, true)) return true;
  } catch (e) { return true; }
  const stem = String(q.stem || "");
  const mat = String(q.material || "");
  const txt = stem + "\n" + mat;
  /* ③ 题干或材料点名了图形 / 图表 / 表格 / 问号处 —— 不给图这题就没法做 */
  if (/折线图|柱状图|条形图|饼图|统计图|散点图|示意图|表格|表中|下表|如下表|图中|如图|下图|上图|左图|右图|图形|问号处|从所给的四个选项|展开图|折叠/.test(txt)) return true;
  /* ④ 材料是统计型（数字 + 统计单位 / 同比 / 占比）→ 资料分析图表题，保图。
        兜住「解析层把资料分析误判成言语/常识」的历史场景（V4.1.0 已修，此处保守留着）。 */
  if (/\d+(\.\d+)?\s*(亿元|万元|万吨|亿吨|亿千瓦时|万人次|万件|亿件|万人|万户|万辆|吨|%|个百分点)|同比|环比|比上年|增长率|增速|比重|占比|增量|规模以上/.test(mat)) return true;
  /* ⑤ 文字层不完整 → 可能要靠图补信息，保图。
        只在 options 字段确实存在时校验（老数据可能没存这个字段）；
        类比推理题干很短（如「水：凝华：冰花」）不算不完整，别用长度门槛误伤。 */
  if (Array.isArray(q.options) && q.options.length) {
    const letters = q.options.map(o => String(o).charAt(0));
    if (!["A", "B", "C", "D"].every(L => letters.includes(L))) return true;
  }
  if (stem.replace(/\s+/g, "").length < 3) return true;
  /* ⑥ 以上全不命中：定义判断 / 类比推理 / 逻辑判断 / 言语 / 常识 / 政治等纯文字题 */
  return false;
}

/* V4.1.0 纯函数：题干首句检索键（用于「题号没识别出来」时的兜底定位）。
   去掉题号前缀与空白，取前 12 个字 —— 12 字足以区分同页相邻题目。 */
function captureStemKeyOf(q) {
  let s = String((q && q.stem) || "");
  s = s.replace(/^\s*\d{1,3}\s*[．.、]\s*/, "");
  s = s.replace(/\s+/g, "");
  return s.slice(0, 12);
}

/* V4.1.0 纯函数：题号 → 页码数组（复用截取引擎的项级口径 seg.qnoRows）。
   为什么不再用行级正则另起一套：行级口径（buildQnoPageFromLines）与引擎口径
   （captureAnchors）历史上各写各的，题号识别率不一致 → 某些题永远建不起
   「题号→页码」映射 → 整题永远没图。
   V4.1.0 统一到引擎口径，并支持「一个题号出现在多页」——本 PDF 是多套卷拼接，
   题号会重号（实测第 2 题在 p1 与 p22 各出现一次），单值字典必然错配。 */
function buildQnoPageIndexFromSegs(segs) {
  const index = {};
  (segs || []).forEach((s, p) => {
    ((s && s.qnoRows) || []).forEach(r => {
      const key = String(r.qno);
      if (!index[key]) index[key] = [];
      if (index[key].indexOf(p) < 0) index[key].push(p);
    });
  });
  return index;
}

/* V4.1.0 纯函数：顺序分配器 —— 把 qs 里同题号的多个题按出现顺序依次消费候选页。
   返回与 qs 等长的数组（页码或 null），第 i 个元素对应 qs[i]。
   语义：同题号第 1 题 → 候选页第 1 个；同题号第 2 题 → 候选页第 2 个。 */
function assignQnoPages(qs, index) {
  const used = {};
  return (qs || []).map(q => {
    const key = String(q.qno);
    const cand = (index && index[key]) || [];
    const n = used[key] || 0;
    used[key] = n + 1;
    return n < cand.length ? cand[n] : null;
  });
}

/* V4.1.0-P2 纯函数：题号识别失败时的兜底对齐 —— 用题干首句在页面文本里定位。
   保守原则（宁可给不出，也别给错页 —— 错页 = 图与题错位，比没图更糟）：
     ① 只在「前后已定位题目的页码区间」内找；
     ② 题干首句须**唯一**命中某一页，否则放弃。 */
function alignQnoPagesByStem(qs, segs, assigned) {
  const out = (assigned || []).slice();
  const pageText = (segs || []).map(s =>
    (s.rows || []).map(r => String(r.text || "").replace(/\s+/g, "")).join(""));
  for (let i = 0; i < (qs || []).length; i++) {
    if (out[i] != null) continue;
    let lo = -1, hi = -1;
    for (let j = i - 1; j >= 0; j--) { if (out[j] != null) { lo = out[j]; break; } }
    for (let j = i + 1; j < out.length; j++) { if (out[j] != null) { hi = out[j]; break; } }
    if (lo < 0 && hi < 0) continue;
    if (lo < 0) lo = hi;
    if (hi < 0) hi = lo;
    const key = captureStemKeyOf(qs[i]);
    if (!key || key.length < 6) continue;
    const hits = [];
    for (let p = lo; p <= hi; p++) {
      if (pageText[p] && pageText[p].indexOf(key) >= 0) hits.push(p);
    }
    if (hits.length === 1) out[i] = hits[0];
  }
  return out;
}


export { capturePdfCompositeImages };
