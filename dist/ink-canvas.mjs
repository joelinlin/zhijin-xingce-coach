/* Fresh working is stored per question and attempt; previous attempts never bleed into redo. */
const STORE_PREFIX = 'zhijin.ink.v1:';
const COLORS = ['#cf4141', '#316ac1', '#394657'];
const WIDTHS = [2, 4, 7];
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const clone = value => JSON.parse(JSON.stringify(value));

export function normalizeInkSnapshot(value) {
  const strokes = Array.isArray(value?.strokes) ? value.strokes : [];
  return {
    version: 1,
    strokes: strokes.filter(stroke => ['pen', 'highlighter'].includes(stroke?.tool) && Array.isArray(stroke.points)).map(stroke => ({
      tool: stroke.tool,
      color: /^#[\da-f]{6}$/i.test(stroke.color || '') ? stroke.color : COLORS[2],
      width: Number.isFinite(stroke.width) ? clamp(stroke.width, 1, 30) : 4,
      points: stroke.points.filter(point => Number.isFinite(point?.x) && Number.isFinite(point?.y)).map(point => ({
        x: clamp(point.x, 0, 1), y: clamp(point.y, 0, 1),
        pressure: Number.isFinite(point.pressure) ? clamp(point.pressure, .1, 1) : .5
      }))
    })).filter(stroke => stroke.points.length)
  };
}

export function createInkHistory(initial) {
  let current = normalizeInkSnapshot(initial);
  const past = [], future = [];
  return {
    getSnapshot: () => clone(current),
    hasInk: () => current.strokes.length > 0,
    canUndo: () => past.length > 0,
    canRedo: () => future.length > 0,
    replaceStrokes(strokes) {
      const next = normalizeInkSnapshot({ strokes });
      if (JSON.stringify(next) === JSON.stringify(current)) return false;
      past.push(current); current = next; future.length = 0;
      return true;
    },
    clear() { return this.replaceStrokes([]); },
    undo() {
      if (!past.length) return false;
      future.push(current); current = past.pop(); return true;
    },
    redo() {
      if (!future.length) return false;
      past.push(current); current = future.pop(); return true;
    }
  };
}

function segmentDistance(point, start, end, width, height) {
  const px = point.x * width, py = point.y * height;
  const ax = start.x * width, ay = start.y * height;
  const dx = (end.x - start.x) * width, dy = (end.y - start.y) * height;
  const t = dx || dy ? clamp(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy), 0, 1) : 0;
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

/** Whole-stroke erasing stays reversible without erasing a material image underneath. */
export function eraseInkAt(strokes, point, radius, width, height) {
  return strokes.filter(stroke => {
    const points = stroke.points;
    if (!points.length) return false;
    const hitRadius = radius + stroke.width * width / 2000;
    if (points.length === 1) return segmentDistance(point, points[0], points[0], width, height) > hitRadius;
    for (let i = 1; i < points.length; i++) {
      if (segmentDistance(point, points[i - 1], points[i], width, height) <= hitRadius) return false;
    }
    return true;
  });
}

export function createInkCanvas(container, { key, background = '', initialSnapshot, onChange } = {}) {
  if (!container || !key) throw new Error('画布需要容器和独立的题目／本轮作答标识');
  const storageKey = `${STORE_PREFIX}${encodeURIComponent(String(key))}`;
  let restored;
  try { restored = JSON.parse(localStorage.getItem(storageKey) || 'null'); } catch { /* Empty drawing remains usable when storage is unavailable. */ }
  const history = createInkHistory(restored ?? initialSnapshot);
  let tool = 'pen', color = COLORS[2], width = 4, finger = false, collapsed = false;
  let gesture = null, draft = null, destroyed = false, saveFailed = false;
  const root = document.createElement('section');
  root.className = 'ink-workspace';
  root.setAttribute('aria-label', '本轮独立演算画布');
  root.innerHTML = `<div class="ink-heading"><strong>本轮演算</strong><span class="ink-status" role="status"></span><button type="button" data-ink="collapse" aria-expanded="true">收起画布</button></div>
    <div class="ink-body">
      <div class="ink-toolbar" role="toolbar" aria-label="画布工具">
        <div class="ink-tool-group"><button type="button" data-ink="undo" aria-label="撤销上一笔">↶ 撤销</button><button type="button" data-ink="redo" aria-label="重做上一笔">↷ 重做</button></div>
        <div class="ink-tool-group">${[['pen', '画笔'], ['highlighter', '荧光'], ['eraser', '橡皮']].map(([value, label]) => `<button type="button" data-ink="tool" data-value="${value}" aria-pressed="${value === tool}" ${value === 'eraser' ? 'title="擦除整笔，支持撤销"' : ''}>${label}</button>`).join('')}</div>
        <div class="ink-tool-group" aria-label="画笔颜色">${COLORS.map((value, i) => `<button type="button" class="ink-color" data-ink="color" data-value="${value}" aria-label="${['红色', '蓝色', '深灰色'][i]}" aria-pressed="${value === color}"><span style="background:${value}"></span></button>`).join('')}</div>
        <div class="ink-tool-group" aria-label="笔划粗细">${WIDTHS.map((value, i) => `<button type="button" data-ink="width" data-value="${value}" aria-label="${['细笔', '中笔', '粗笔'][i]}" aria-pressed="${value === width}">${['细', '中', '粗'][i]}</button>`).join('')}</div>
        <div class="ink-tool-group"><button type="button" data-ink="finger" aria-pressed="false">指绘：关</button><button type="button" data-ink="clear">清空</button></div>
      </div>
      <div class="ink-sheet"><img class="ink-background" alt="演算底图" hidden><canvas tabindex="0" aria-label="演算画布。使用触控笔或鼠标书写；手指书写需打开指绘。"></canvas></div>
      <p class="ink-help">触控笔／鼠标直接写，手指默认滚动。橡皮擦除整笔，可撤销；草稿随本轮保存。</p>
    </div>`;
  container.append(root);
  const canvas = root.querySelector('canvas'), sheet = root.querySelector('.ink-sheet');
  const image = root.querySelector('.ink-background'), ctx = canvas.getContext('2d');
  const status = root.querySelector('.ink-status');
  if (!ctx) { root.remove(); throw new Error('当前浏览器未能建立演算画布'); }

  function syncButtons() {
    root.querySelector('[data-ink="undo"]').disabled = !history.canUndo();
    root.querySelector('[data-ink="redo"]').disabled = !history.canRedo();
    root.querySelector('[data-ink="clear"]').disabled = !history.hasInk();
    for (const button of root.querySelectorAll('[data-ink="tool"], [data-ink="color"], [data-ink="width"]')) {
      const selected = button.dataset.ink === 'tool' ? button.dataset.value === tool : button.dataset.ink === 'color' ? button.dataset.value === color : Number(button.dataset.value) === width;
      button.setAttribute('aria-pressed', String(selected));
    }
    root.querySelector('[data-ink="finger"]').textContent = `指绘：${finger ? '开' : '关'}`;
    root.querySelector('[data-ink="finger"]').setAttribute('aria-pressed', String(finger));
    status.textContent = saveFailed ? '本机未能保存草稿，请勿关闭页面' : history.hasInk() ? '草稿已保存在此设备' : '独立推导，不展示旧笔迹';
    status.classList.toggle('ink-save-error', saveFailed);
  }

  function persist() {
    try { localStorage.setItem(storageKey, JSON.stringify(history.getSnapshot())); saveFailed = false; }
    catch { saveFailed = true; }
    syncButtons();
    onChange?.(history.getSnapshot());
  }

  function drawStroke(stroke, cssWidth, cssHeight) {
    const points = stroke.points, base = stroke.width * cssWidth / 1000;
    if (!points.length) return;
    ctx.strokeStyle = stroke.color; ctx.fillStyle = stroke.color;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.globalAlpha = stroke.tool === 'highlighter' ? .24 : 1;
    if (stroke.tool === 'highlighter') {
      ctx.lineWidth = Math.max(8, base * 5);
      ctx.beginPath(); ctx.moveTo(points[0].x * cssWidth, points[0].y * cssHeight);
      for (const point of points.slice(1)) ctx.lineTo(point.x * cssWidth, point.y * cssHeight);
      if (points.length === 1) ctx.lineTo(points[0].x * cssWidth + .01, points[0].y * cssHeight);
      ctx.stroke();
    } else if (points.length === 1) {
      ctx.beginPath(); ctx.arc(points[0].x * cssWidth, points[0].y * cssHeight, Math.max(.7, base * (.5 + points[0].pressure) / 2), 0, Math.PI * 2); ctx.fill();
    } else {
      for (let i = 1; i < points.length; i++) {
        ctx.lineWidth = Math.max(1, base * (.5 + (points[i - 1].pressure + points[i].pressure) / 2));
        ctx.beginPath(); ctx.moveTo(points[i - 1].x * cssWidth, points[i - 1].y * cssHeight); ctx.lineTo(points[i].x * cssWidth, points[i].y * cssHeight); ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
  }

  function render() {
    if (destroyed || collapsed) return;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 3);
    const pixelsWide = Math.round(rect.width * ratio), pixelsHigh = Math.round(rect.height * ratio);
    if (canvas.width !== pixelsWide || canvas.height !== pixelsHigh) { canvas.width = pixelsWide; canvas.height = pixelsHigh; }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, rect.width, rect.height);
    for (const stroke of draft || history.getSnapshot().strokes) drawStroke(stroke, rect.width, rect.height);
  }

  function pointFrom(event) {
    const rect = canvas.getBoundingClientRect();
    return { x: clamp((event.clientX - rect.left) / rect.width, 0, 1), y: clamp((event.clientY - rect.top) / rect.height, 0, 1), pressure: event.pointerType === 'pen' && event.pressure > 0 ? event.pressure : .5 };
  }

  function appendPoint(event) {
    if (!gesture || event.pointerId !== gesture.id) return;
    const point = pointFrom(event), rect = canvas.getBoundingClientRect();
    if (gesture.tool === 'eraser') draft = eraseInkAt(draft, point, Math.max(12, width * 2), rect.width, rect.height);
    else {
      const points = draft.at(-1).points, previous = points.at(-1);
      if (!previous || Math.hypot((point.x - previous.x) * rect.width, (point.y - previous.y) * rect.height) > .5) points.push(point);
    }
  }

  function finishGesture() {
    if (!gesture) return;
    const pointerId = gesture.id;
    gesture = null;
    if (history.replaceStrokes(draft)) persist();
    draft = null;
    try { if (canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId); } catch { /* Pointer may already have ended. */ }
    render();
  }

  function pointerDown(event) {
    if (gesture || event.button > 0 || (event.pointerType === 'touch' && !finger)) return;
    event.preventDefault();
    canvas.style.touchAction = 'none';
    gesture = { id: event.pointerId, tool };
    draft = history.getSnapshot().strokes;
    if (tool !== 'eraser') draft.push({ tool, color, width, points: [] });
    try { canvas.setPointerCapture(event.pointerId); } catch { /* Some test browsers do not implement capture. */ }
    appendPoint(event); render();
  }

  function pointerMove(event) {
    if (!gesture || event.pointerId !== gesture.id) return;
    event.preventDefault();
    const events = event.getCoalescedEvents?.() || [];
    for (const item of events.length ? events : [event]) appendPoint(item);
    render();
  }

  function pointerEnd(event) {
    if (!gesture || event.pointerId !== gesture.id) return;
    if (event.type === 'pointerup') appendPoint(event);
    finishGesture();
    canvas.style.touchAction = finger ? 'none' : 'pan-y pinch-zoom';
  }

  function pointerEnter(event) { if (!gesture) canvas.style.touchAction = event.pointerType === 'pen' || finger ? 'none' : 'pan-y pinch-zoom'; }
  function pointerLeave() { if (!gesture) canvas.style.touchAction = finger ? 'none' : 'pan-y pinch-zoom'; }
  function click(event) {
    const button = event.target.closest('[data-ink]');
    if (!button || button.disabled) return;
    finishGesture();
    const action = button.dataset.ink;
    if (action === 'tool') tool = button.dataset.value;
    if (action === 'color') color = button.dataset.value;
    if (action === 'width') width = Number(button.dataset.value);
    if (action === 'finger') { finger = !finger; canvas.style.touchAction = finger ? 'none' : 'pan-y pinch-zoom'; }
    if (action === 'collapse') {
      collapsed = !collapsed; root.querySelector('.ink-body').hidden = collapsed;
      button.textContent = collapsed ? '展开画布' : '收起画布'; button.setAttribute('aria-expanded', String(!collapsed));
    }
    if (['undo', 'redo', 'clear'].includes(action) && history[action]()) persist();
    syncButtons(); render();
  }
  function keyboard(event) {
    if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'z') return;
    event.preventDefault(); finishGesture();
    if (history[event.shiftKey ? 'redo' : 'undo']()) persist();
    render();
  }
  function setBackground(url = '') {
    image.hidden = !url;
    if (url) image.src = url; else image.removeAttribute('src');
    sheet.classList.toggle('ink-has-background', !!url);
  }
  const observer = new ResizeObserver(render);
  observer.observe(sheet);
  root.addEventListener('click', click);
  canvas.addEventListener('pointerdown', pointerDown);
  canvas.addEventListener('pointermove', pointerMove);
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(event, pointerEnd);
  canvas.addEventListener('pointerenter', pointerEnter);
  canvas.addEventListener('pointerleave', pointerLeave);
  canvas.addEventListener('keydown', keyboard);
  window.addEventListener('pagehide', finishGesture);
  setBackground(background); syncButtons(); render();
  return {
    hasInk: () => (draft || history.getSnapshot().strokes).length > 0,
    getSnapshot: () => normalizeInkSnapshot({ strokes: draft || history.getSnapshot().strokes }),
    clear() { finishGesture(); if (history.clear()) persist(); render(); },
    setBackground,
    destroy() {
      if (destroyed) return;
      finishGesture(); destroyed = true; observer.disconnect();
      window.removeEventListener('pagehide', finishGesture); root.remove();
    }
  };
}
