import { createInkHistory, normalizeInkSnapshot, eraseInkAt } from './ink-canvas.mjs';

const STORE_PREFIX = 'zhijin.question-ink.v1:';
const COLORS = ['#cf4141', '#316ac1', '#394657'];
const WIDTHS = [2, 4, 7];
const SVG_NS = 'http://www.w3.org/2000/svg';
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function normalizeQuestionInkSnapshot(value) {
  const layoutWidth = Number.isFinite(value?.layoutWidth) && value.layoutWidth >= 200 && value.layoutWidth <= 2400 ? value.layoutWidth : 0;
  const layoutHeight = Number.isFinite(value?.layoutHeight) && value.layoutHeight > 0 && value.layoutHeight <= 100000 ? value.layoutHeight : 0;
  return { version: 1, layoutWidth, layoutHeight, strokes: layoutWidth && layoutHeight ? normalizeInkSnapshot(value).strokes : [] };
}

/** The existing question DOM is the paper. Its fixed layout and the ink scale together. */
export function createQuestionInk(container, { key, initialSnapshot, onChange, readOnly = false } = {}) {
  if (!container || (!key && !readOnly)) throw new Error('题面批注需要容器和独立的题目／本轮作答标识');
  const storageKey = `${STORE_PREFIX}${encodeURIComponent(String(key))}`;
  let local;
  try { if (!readOnly) local = JSON.parse(localStorage.getItem(storageKey) || 'null'); } catch { /* A blank paper is still usable. */ }
  const restored = normalizeQuestionInkSnapshot(initialSnapshot ?? local);
  const history = createInkHistory(restored);
  let layoutWidth = restored.layoutWidth || clamp(container.clientWidth || 600, 280, 1400);
  let layoutHeight = restored.layoutHeight || 0;
  let annotating = false, finger = false, tool = 'pen', color = COLORS[2], width = 4;
  let zoom = 1, scale = 1, ready = false, saveFailed = false, destroyed = false;
  let gesture = null, draft = null, frame = 0;
  const toolbar = document.createElement('section');
  toolbar.className = 'qi-toolbar';
  toolbar.setAttribute('aria-label', '题面批注工具');
  toolbar.innerHTML = `<div class="qi-heading"><strong>直接在原题上写</strong><button type="button" data-question-ink="mode" aria-pressed="false">开始批注</button><div class="qi-zoom"><button type="button" data-question-ink="zoom-out" aria-label="缩小题面">−</button><button type="button" data-question-ink="fit" aria-label="题面适应宽度">适宽</button><button type="button" data-question-ink="zoom-in" aria-label="放大题面">＋</button></div></div>
    <div class="qi-tools" role="toolbar" aria-label="批注笔与橡皮" hidden>
      <div class="qi-group"><button type="button" data-question-ink="undo" aria-label="撤销题面上一笔">↶ 撤销</button><button type="button" data-question-ink="redo" aria-label="重做题面上一笔">↷ 重做</button></div>
      <div class="qi-group">${[['pen', '画笔'], ['highlighter', '荧光'], ['eraser', '橡皮']].map(([value, label]) => `<button type="button" data-question-ink="tool" data-value="${value}" ${value === 'eraser' ? 'title="擦除整笔，可撤销"' : ''}>${label}</button>`).join('')}</div>
      <div class="qi-group">${COLORS.map((value, index) => `<button type="button" class="qi-color" data-question-ink="color" data-value="${value}" aria-label="${['红色', '蓝色', '深灰色'][index]}"><span style="background:${value}"></span></button>`).join('')}</div>
      <div class="qi-group">${WIDTHS.map((value, index) => `<button type="button" data-question-ink="width" data-value="${value}" aria-label="${['细笔', '中笔', '粗笔'][index]}">${['细', '中', '粗'][index]}</button>`).join('')}</div>
      <div class="qi-group"><button type="button" data-question-ink="finger" aria-pressed="false">指绘：关</button><button type="button" data-question-ink="clear">清空批注</button></div>
    </div><p class="qi-status" role="status"></p>`;
  const root = document.createElement('div');
  root.className = 'qi-root';
  root.innerHTML = '<div class="qi-viewport"><div class="qi-stage"><div class="qi-paper"></div></div></div>';
  const viewport = root.querySelector('.qi-viewport'), stage = root.querySelector('.qi-stage'), paper = root.querySelector('.qi-paper');
  const originalNodes = [...container.childNodes];
  paper.append(...originalNodes);
  paper.style.width = `${layoutWidth}px`;
  const overlay = document.createElementNS(SVG_NS, 'svg');
  overlay.classList.add('qi-overlay');
  overlay.setAttribute('aria-label', '材料、题干和选项上的批注层');
  overlay.setAttribute('tabindex', '0');
  paper.append(overlay);
  container.before(toolbar);
  container.append(root);
  const details = [...paper.querySelectorAll('details')];
  for (const detail of details) detail.open = true;
  const images = [...paper.querySelectorAll('img')];
  for (const image of images) image.loading = 'eager';

  const strokes = () => draft || history.getSnapshot().strokes;
  function getSnapshot() { return { version: 1, layoutWidth, layoutHeight: layoutHeight || Math.max(1, paper.offsetHeight), strokes: structuredClone(strokes()) }; }
  function syncControls() {
    toolbar.querySelector('[data-question-ink="mode"]').textContent = annotating ? '返回作答' : '开始批注';
    toolbar.querySelector('[data-question-ink="mode"]').setAttribute('aria-pressed', String(annotating));
    toolbar.querySelector('[data-question-ink="mode"]').disabled = !ready || readOnly;
    toolbar.querySelector('[data-question-ink="mode"]').hidden = readOnly;
    toolbar.querySelector('.qi-heading > strong').textContent = readOnly ? '当时的题面批注 · 只读' : '直接在原题上写';
    toolbar.querySelector('.qi-tools').hidden = !annotating;
    toolbar.querySelector('[data-question-ink="undo"]').disabled = !history.canUndo();
    toolbar.querySelector('[data-question-ink="redo"]').disabled = !history.canRedo();
    toolbar.querySelector('[data-question-ink="clear"]').disabled = !history.hasInk();
    toolbar.querySelector('[data-question-ink="zoom-out"]').disabled = zoom <= 1;
    toolbar.querySelector('[data-question-ink="zoom-in"]').disabled = zoom >= 3;
    for (const button of toolbar.querySelectorAll('[data-value]')) button.setAttribute('aria-pressed', String(button.dataset.questionInk === 'tool' ? button.dataset.value === tool : button.dataset.questionInk === 'color' ? button.dataset.value === color : Number(button.dataset.value) === width));
    const fingerButton = toolbar.querySelector('[data-question-ink="finger"]');
    fingerButton.textContent = `指绘：${finger ? '开' : '关'}`;
    fingerButton.setAttribute('aria-pressed', String(finger));
    root.classList.toggle('qi-annotating', annotating);
    overlay.style.touchAction = finger ? 'none' : 'pan-x pan-y pinch-zoom';
    toolbar.querySelector('.qi-status').textContent = !ready ? '正在加载题图，完成后可查看批注' : readOnly ? '保留当时的题面排版与笔迹，仅供复盘回看。' : saveFailed ? '本机暂未保存，请保持页面开启' : annotating ? `材料、题干、选项都能直接写；${finger ? '指绘开启，滚动请先返回作答' : '笔／鼠标书写，手指滚动'}。` : history.hasInk() ? '批注已保存 · 点选答案继续作答；题面保持原排版，可放大阅读。' : '先独立作答；需要圈条件、列式或排除选项时，点“开始批注”。';
  }
  function persist() {
    if (readOnly) return;
    const snapshot = getSnapshot();
    try { localStorage.setItem(storageKey, JSON.stringify(snapshot)); saveFailed = false; } catch { saveFailed = true; }
    syncControls();
    onChange?.(snapshot);
  }
  function paint() {
    frame = 0;
    if (destroyed) return;
    const fragment = document.createDocumentFragment();
    for (const stroke of strokes()) {
      const points = stroke.points;
      if (!points.length) continue;
      const base = stroke.width * layoutWidth / 1000;
      const weight = stroke.tool === 'highlighter' ? Math.max(8, base * 5) : Math.max(1, base * (.5 + points.reduce((sum, point) => sum + point.pressure, 0) / points.length));
      const path = document.createElementNS(SVG_NS, 'path');
      path.setAttribute('d', points.map((point, index) => `${index ? 'L' : 'M'}${point.x * layoutWidth} ${point.y * layoutHeight}`).join(' ') + (points.length === 1 ? ' l0.01 0' : ''));
      path.setAttribute('fill', 'none'); path.setAttribute('stroke', stroke.color);
      path.setAttribute('stroke-width', String(weight)); path.setAttribute('stroke-linecap', 'round'); path.setAttribute('stroke-linejoin', 'round');
      path.setAttribute('opacity', stroke.tool === 'highlighter' ? '.24' : '1');
      fragment.append(path);
    }
    overlay.replaceChildren(fragment);
  }
  function requestPaint() { if (!frame) frame = requestAnimationFrame(paint); }
  function layout() {
    if (destroyed || !container.clientWidth) return;
    const paperHeight = Math.max(1, paper.offsetHeight);
    if (!history.hasInk() && !gesture) layoutHeight = paperHeight;
    scale = Math.min(1, viewport.clientWidth / layoutWidth) * zoom;
    paper.style.transform = `scale(${scale})`;
    stage.style.width = `${layoutWidth * scale}px`;
    stage.style.height = `${paperHeight * scale}px`;
    overlay.setAttribute('viewBox', `0 0 ${layoutWidth} ${paperHeight}`);
    overlay.setAttribute('width', String(layoutWidth)); overlay.setAttribute('height', String(paperHeight));
    ready = images.every(image => image.complete) && document.fonts?.status !== 'loading';
    overlay.toggleAttribute('hidden', !ready);
    syncControls(); requestPaint();
  }
  function pointFrom(event) {
    const rect = paper.getBoundingClientRect();
    return { x: clamp((event.clientX - rect.left) / (layoutWidth * scale), 0, 1), y: clamp((event.clientY - rect.top) / (layoutHeight * scale), 0, 1), pressure: event.pointerType === 'pen' && event.pressure > 0 ? event.pressure : .5 };
  }
  function appendPoint(event) {
    if (!gesture || gesture.id !== event.pointerId) return;
    const point = pointFrom(event);
    if (gesture.tool === 'eraser') draft = eraseInkAt(draft, point, Math.max(12, width * 2) / scale, layoutWidth, layoutHeight);
    else {
      const points = draft.at(-1).points, previous = points.at(-1);
      if (!previous || Math.hypot((point.x - previous.x) * layoutWidth, (point.y - previous.y) * layoutHeight) > .4) points.push(point);
    }
  }
  function finishGesture() {
    if (!gesture) return;
    const pointerId = gesture.id; gesture = null;
    const changed = history.replaceStrokes(draft); draft = null;
    try { if (overlay.hasPointerCapture(pointerId)) overlay.releasePointerCapture(pointerId); } catch { /* Capture can already have ended. */ }
    if (changed) persist();
    requestPaint();
  }
  function pointerDown(event) {
    if (!annotating || !ready || gesture || event.button > 0 || (event.pointerType === 'touch' && !finger)) return;
    event.preventDefault();
    overlay.style.touchAction = 'none';
    gesture = { id: event.pointerId, tool };
    draft = history.getSnapshot().strokes;
    if (tool !== 'eraser') draft.push({ tool, color, width, points: [] });
    try { overlay.setPointerCapture(event.pointerId); } catch { /* Synthetic pointer events have no native capture. */ }
    appendPoint(event); requestPaint();
  }
  function pointerMove(event) {
    if (!gesture || gesture.id !== event.pointerId) return;
    event.preventDefault();
    const events = event.getCoalescedEvents?.() || [];
    for (const point of events.length ? events : [event]) appendPoint(point);
    requestPaint();
  }
  function pointerEnd(event) {
    if (!gesture || event.pointerId !== gesture.id) return;
    if (event.type === 'pointerup') appendPoint(event);
    finishGesture(); syncControls();
  }
  function pointerEnter(event) { if (!gesture) overlay.style.touchAction = event.pointerType === 'pen' || finger ? 'none' : 'pan-x pan-y pinch-zoom'; }
  function setAnnotating(value) {
    finishGesture();
    annotating = Boolean(value) && ready && !readOnly;
    for (const detail of details) detail.open = true;
    syncControls(); layout();
  }
  function click(event) {
    const button = event.target.closest('[data-question-ink]');
    if (!button || button.disabled) return;
    finishGesture();
    const action = button.dataset.questionInk;
    if (action === 'mode') setAnnotating(!annotating);
    if (action === 'tool') tool = button.dataset.value;
    if (action === 'color') color = button.dataset.value;
    if (action === 'width') width = Number(button.dataset.value);
    if (action === 'finger') finger = !finger;
    if (['undo', 'redo', 'clear'].includes(action) && history[action]()) persist();
    if (action === 'fit') { zoom = 1; viewport.scrollLeft = 0; }
    if (action === 'zoom-in') zoom = Math.min(3, zoom + .25);
    if (action === 'zoom-out') zoom = Math.max(1, zoom - .25);
    syncControls(); layout();
  }
  function keepMaterialOpen(event) {
    if (event.target.closest('summary')) event.preventDefault();
  }
  function keyboard(event) {
    if (!annotating || !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'z') return;
    if (event.target.closest('input,textarea,select')) return;
    event.preventDefault(); finishGesture();
    if (history[event.shiftKey ? 'redo' : 'undo']()) persist();
    requestPaint();
  }
  const observer = new ResizeObserver(layout);
  observer.observe(container); observer.observe(paper);
  toolbar.addEventListener('click', click);
  paper.addEventListener('click', keepMaterialOpen);
  root.addEventListener('keydown', keyboard); toolbar.addEventListener('keydown', keyboard);
  overlay.addEventListener('pointerdown', pointerDown);
  overlay.addEventListener('pointermove', pointerMove);
  overlay.addEventListener('pointerenter', pointerEnter);
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) overlay.addEventListener(type, pointerEnd);
  for (const image of images) { image.addEventListener('load', layout); image.addEventListener('error', layout); }
  window.addEventListener('pagehide', finishGesture);
  document.fonts?.ready.then(() => { if (!destroyed) layout(); });
  layout();
  return {
    getSnapshot, hasInk: () => strokes().length > 0, setAnnotating,
    destroy() {
      if (destroyed) return;
      finishGesture(); destroyed = true; observer.disconnect(); cancelAnimationFrame(frame);
      window.removeEventListener('pagehide', finishGesture);
      for (const image of images) { image.removeEventListener('load', layout); image.removeEventListener('error', layout); }
      paper.removeEventListener('click', keepMaterialOpen);
      container.append(...originalNodes); toolbar.remove(); root.remove();
    }
  };
}
