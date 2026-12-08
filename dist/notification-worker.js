/* 线上版离线可用（P2-2）：应用壳预缓存 + 带指纹资源 immutable 缓存 + 断网降级本机模式。
 * 既有 push / notificationclick 处理器保持不变。构建时 scripts/build.mjs 会把两个占位符
 * 替换为实际的应用壳版本与资源清单；未构建的源码仍通过 node --check 且可安全运行。 */
const SHELL_VERSION = '17c2f715234c8ddc';
const SHELL_ASSETS_JSON = '["/index.html","/icon.ac202ebed106.svg","/apple-touch-icon.dcac3838da2a.png","/manifest.65d1a474b250.webmanifest","/styles.5f64cc2c5148.css","/redo-workbench.20ca48585652.css","/ink-canvas.0f310af07e71.css","/question-ink.d74f91e662c1.css","/question-capture.6f2563c17208.css","/learning-cards.b309cfdde03b.css","/theme.ee3c1c9ca653.css","/app.3d4ed431e082.js"]';
const SHELL_ASSETS = SHELL_ASSETS_JSON.startsWith('__') ? ['/index.html'] : JSON.parse(SHELL_ASSETS_JSON);
const SHELL_CACHE = `zhijin-shell-${SHELL_VERSION}`;
const RUNTIME_CACHE = `zhijin-runtime-${SHELL_VERSION}`;
const FINGERPRINT = /\.[a-f0-9]{12}\.(js|mjs|css|png|svg|webmanifest|json)$/;
const OFFLINE_JSON = JSON.stringify({ error: '当前离线，未发起网络请求', offline: true });

const isFingerprinted = url => FINGERPRINT.test(new URL(url).pathname);
const offlineText = () => new Response('离线不可用，请先联网打开一次知进督学。', {
  status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-cache' },
});

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    await cache.addAll(SHELL_ASSETS);
    await self.skipWaiting();
  })().catch(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter(key => key.startsWith('zhijin-') && key !== SHELL_CACHE && key !== RUNTIME_CACHE)
      .map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  let url;
  try { url = new URL(request.url); } catch { return; }
  // 跨源解析组件（PDF.js / SheetJS / Tesseract CDN）交由浏览器原生处理：
  // 这里若 respondWith 空 503，PWA 端会拦截并吞掉组件下载，导致 PDF/Excel/截图导入全部失败。
  // 真正离线时由页面侧 navigator.onLine 与组件加载失败提示兜底，不需要 Worker 伪造响应。
  if (url.origin !== self.location.origin) return;
  // API 请求不缓存；断网时直接返回本地错误体，让上层切换到本机模式。
  if (url.pathname.startsWith('/api/')) {
    event.respondWith((async () => {
      try { return await fetch(request); }
      catch {
        return new Response(OFFLINE_JSON, {
          status: 503, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache' },
        });
      }
    })());
    return;
  }
  // 导航：联网时网络优先并刷新应用壳；断网时用缓存壳并注入 ?offline 供 detectMode() 判定。
  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        if (response.ok) {
          const cache = await caches.open(SHELL_CACHE);
          await cache.put('/index.html', response.clone());
        }
        return response;
      } catch {
        const cache = await caches.open(SHELL_CACHE);
        const shell = await cache.match('/index.html');
        if (!shell) return offlineText();
        if (/\boffline\b/i.test(url.search)) return shell;
        const html = (await shell.text()).replace('</head>',
          '<script>history.replaceState(null,"",location.pathname+"?offline"+location.hash)</script></head>');
        return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' } });
      }
    })());
    return;
  }
  // 带指纹资源：cache-first（immutable）；其余资源：network-first，断网回落缓存。
  event.respondWith((async () => {
    const fingerprinted = isFingerprinted(url);
    const cache = await caches.open(fingerprinted ? SHELL_CACHE : RUNTIME_CACHE);
    const hit = await cache.match(request);
    if (fingerprinted && hit) return hit;
    try {
      const response = await fetch(request);
      if (response.ok && response.type === 'basic') await cache.put(request, response.clone());
      return response;
    } catch {
      return hit || new Response('', { status: 503, statusText: 'Offline' });
    }
  })());
});

self.addEventListener('push', event => {
  let data = {};
  try { data = event.data?.json() || {}; } catch {}
  event.waitUntil(self.registration.showNotification(data.title || '知进 · 今日复习', {
    body: data.body || '打开应用继续今天的学习。',
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    tag: 'zhijin-daily',
    data: { url: '/#practice' },
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await clients.matchAll({ type: 'window', includeUncontrolled: true });
    const page = windows.find(w => new URL(w.url).origin === self.location.origin);
    if (page) { await page.navigate('/#practice'); return page.focus(); }
    return clients.openWindow('/#practice');
  })());
});
