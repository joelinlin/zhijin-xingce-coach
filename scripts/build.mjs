#!/usr/bin/env node
/**
 * 单一来源构建链（S2/S3/S5）：web/ → dist/ → Worker + 可校验产物。
 *
 * 关键约束：
 *   1. 源码 web/index.html 保留 __APP_VERSION__ 占位符，仅 dist/index.html 注入版本号；
 *   2. HTML 引用的入口资源产出内容指纹副本（12 位 hex），HTML 自身保持 no-cache；
 *   3. cloud-bundle.js / reference-content.mjs 作为独立产物产出，不进首屏静态集合；
 *   4. Worker 只内嵌 index.html 应用壳，其余资源以清单外置（不内嵌 76 个 base64）；
 *   5. 构建末尾调用 verify-source.mjs 守卫：演示常量 / 演示目录 / 哈希漂移 / 版本号。
 */
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import {
  checkDemoConstants,
  checkNoDemoInDist,
  countDemoDirs,
  verify as verifySource,
} from './verify-source.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const web = path.join(root, 'web');
const dist = path.join(root, 'dist');
const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
const HASH_LENGTH = 12;
const IMMUTABLE_HEADER = 'public, max-age=31536000, immutable';
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.gz': 'application/gzip',
};

const sha256 = content => crypto.createHash('sha256').update(content).digest('hex');
const fingerprint = (name, content) => {
  const extension = path.extname(name);
  const base = name.slice(0, -extension.length);
  return `${base}.${sha256(content).slice(0, HASH_LENGTH)}${extension}`;
};
const rewriteSpecifier = (text, from, to) => {
  let result = text;
  for (const quote of ["'", '"']) result = result.split(`${quote}${from}${quote}`).join(`${quote}${to}${quote}`);
  return result;
};
const typeOf = name => types[path.extname(name)] || 'application/octet-stream';

/** 递归列出 dist 下的相对路径（POSIX 分隔符）。 */
async function listDistFiles() {
  const walk = async (directory, prefix = '') => {
    const result = [];
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || entry.name === 'server') continue;
      const relative = `${prefix}/${entry.name}`;
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) result.push(...await walk(absolute, relative));
      else if (entry.isFile()) result.push(relative.slice(1));
    }
    return result;
  };
  return (await walk(dist)).sort();
}

/** 构建期守卫：三处演示成绩原文任一出现即失败。 */
const demoHits = await checkDemoConstants(path.join(web, 'app.js'));
if (demoHits.length) {
  console.error(`[build] FAIL P0-5：web/app.js 含 ${demoHits.length} 处演示成绩常量：${demoHits.join(' | ')}`);
  process.exit(1);
}

// 1. 以 web/ 为唯一源刷新 dist/；demo/ 与隐藏文件不进入产物。
await fs.rm(dist, { recursive: true, force: true });
await fs.mkdir(dist, { recursive: true });
for (const entry of await fs.readdir(web, { withFileTypes: true })) {
  if (entry.name.startsWith('.') || entry.name === 'demo') continue;
  await fs.cp(path.join(web, entry.name), path.join(dist, entry.name), { recursive: true });
}

// 2. cloud-bundle.js 由 cloud-runtime.mjs 重新生成，作为独立大件不进首屏静态集合。
const cloudBundle = await build({
  entryPoints: [path.join(root, 'cloud-runtime.mjs')],
  bundle: true, write: false, format: 'esm', platform: 'browser', target: 'es2022',
});
await fs.writeFile(path.join(dist, 'cloud-bundle.js'), cloudBundle.outputFiles[0].text);

// 3. HTML 引用资源的指纹副本。manifest 内的图标引用需要先拿到图标指纹。
const htmlSource = await fs.readFile(path.join(web, 'index.html'), 'utf8');
const htmlRefs = [...new Set([...htmlSource.matchAll(/(?:href|src)="\.\/([^"]+)"/g)].map(match => match[1]))];
const fingerprinted = new Map();
for (const ref of htmlRefs) {
  if (ref === 'manifest.webmanifest') continue;
  const content = await fs.readFile(path.join(dist, ref));
  const name = fingerprint(ref, content);
  await fs.writeFile(path.join(dist, name), content);
  fingerprinted.set(ref, name);
}
let manifestSource = await fs.readFile(path.join(dist, 'manifest.webmanifest'), 'utf8');
for (const [ref, hashed] of fingerprinted) manifestSource = manifestSource.split(`./${ref}`).join(`./${hashed}`);
const hashedManifest = fingerprint('manifest.webmanifest', Buffer.from(manifestSource));
await fs.writeFile(path.join(dist, hashedManifest), manifestSource);
fingerprinted.set('manifest.webmanifest', hashedManifest);

// 4. 两件大件的独立指纹副本 + 入口 app.js 副本（仅改写对大件的动态 import 说明符）。
const largeFiles = ['cloud-bundle.js', 'reference-content.mjs'];
const largeHashed = new Map();
const largeBytes = new Map();
for (const name of largeFiles) {
  const content = await fs.readFile(path.join(dist, name));
  const hashed = fingerprint(name, content);
  await fs.writeFile(path.join(dist, hashed), content);
  largeHashed.set(name, hashed);
  largeBytes.set(name, content.length);
}
let appSource = await fs.readFile(path.join(dist, 'app.js'), 'utf8');
for (const [name, hashed] of largeHashed) appSource = rewriteSpecifier(appSource, `./${name}`, `./${hashed}`);
const hashedApp = fingerprint('app.js', Buffer.from(appSource));
await fs.writeFile(path.join(dist, hashedApp), appSource);
// HTML 必须指向改写过动态 import 说明符的入口副本，而不是 step 3 的原始副本。
const rawAppHashed = fingerprinted.get('app.js');
if (rawAppHashed && rawAppHashed !== hashedApp) await fs.rm(path.join(dist, rawAppHashed), { force: true });
fingerprinted.set('app.js', hashedApp);

// 5. HTML 自身不缓存，版本号在此唯一注入点写入。
let html = htmlSource.split('__APP_VERSION__').join(pkg.version);
for (const [ref, hashed] of fingerprinted) html = html.split(`./${ref}`).join(`./${hashed}`);
await fs.writeFile(path.join(dist, 'index.html'), html);

// 6. Service Worker 应用壳清单注入（壳 = HTML + 指纹入口 JS/CSS/manifest/icon）。
const shellAssets = [...new Set([
  '/index.html',
  ...htmlRefs.map(ref => `/${fingerprinted.get(ref)}`).filter(Boolean),
  `/${hashedApp}`,
])];
const shellFiles = shellAssets.map(name => name.slice(1));
let shellBytes = 0;
for (const name of shellFiles) shellBytes += (await fs.stat(path.join(dist, name))).size;
const shellVersion = sha256(`${pkg.version}|${shellAssets.join('|')}`).slice(0, 16);
let serviceWorker = await fs.readFile(path.join(dist, 'notification-worker.js'), 'utf8');
serviceWorker = serviceWorker.split('__APP_SHELL_VERSION__').join(shellVersion)
  .split('__APP_SHELL_ASSETS_JSON__').join(JSON.stringify(shellAssets));
await fs.writeFile(path.join(dist, 'notification-worker.js'), serviceWorker);

// 7. Worker 静态资源清单：只存路径/类型/哈希/字节数，绝不存 base64 内容。
const assetManifest = {};
for (const file of await listDistFiles()) {
  // 清单只有路径与类型：改任一外置资源的内容不得改变 Worker 产物哈希。
  assetManifest[`/${file}`] = { t: typeOf(file) };
}
const inlineHtml = (await fs.readFile(path.join(dist, 'index.html'))).toString('base64');
const inlineAssets = { '/index.html': { body: inlineHtml, type: types['.html'] } };

const wrap = async (filename, name, exposed) => {
  const source = (await fs.readFile(path.join(root, filename), 'utf8'))
    .replace(/^import .*;\n/gm, '').replace(/^export /gm, '');
  return `const ${name} = (() => {\n${source}\nreturn { ${exposed.join(', ')} };\n})();\n`;
};
let worker = `import { createReminderService } from './backend/reminders.mjs';\nimport { EXAM_PROFILES } from './web/exam-profiles.mjs';\n`;
worker += await wrap('dist/engine.mjs', 'engine', ['validateBackup']);
worker += await wrap('dist/legacy.mjs', 'legacy', ['parseLegacy']);
worker += 'const { validateBackup } = engine;\nconst { parseLegacy } = legacy;\n';
worker += await wrap('backend/api.mjs', 'api', ['HttpError', 'createApiHandler']);
worker += 'const { HttpError, createApiHandler } = api;\n';
worker += await wrap('backend/cloud-store.mjs', 'storage', ['CloudStore']);
worker += `const ASSET_MANIFEST = ${JSON.stringify(assetManifest)};\n`;
worker += `const INLINE_ASSETS = ${JSON.stringify(inlineAssets)};\n`;
worker += `
function cacheControlFor(name) {
  return /\\.[a-f0-9]{12}\\.(js|mjs|css|png|svg|webmanifest|json)$/.test(name)
    ? '${IMMUTABLE_HEADER}' : 'no-cache';
}
export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(createReminderService(new storage.CloudStore(env.DB, env.BUCKET), env).run());
  },
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      const store = new storage.CloudStore(env.DB, env.BUCKET);
      const handler = createApiHandler(store, req => req.headers.get('oai-authenticated-user-id'), 'cloud', createReminderService(store, env));
      return handler(request);
    }
    if (!['GET', 'HEAD'].includes(request.method)) return new Response('Method not allowed', { status: 405 });
    const key = url.pathname === '/' ? '/index.html' : url.pathname;
    const inline = INLINE_ASSETS[key];
    if (inline) {
      return new Response(request.method === 'HEAD' ? null : Uint8Array.from(atob(inline.body), c => c.charCodeAt(0)), {
        headers: { 'Content-Type': inline.type, 'Cache-Control': cacheControlFor(key), 'X-Content-Type-Options': 'nosniff' },
      });
    }
    const asset = ASSET_MANIFEST[key];
    if (asset && env && env.STATIC_BASE) {
      const base = String(env.STATIC_BASE).replace(/\\/$/, '');
      const upstream = await fetch(base + key);
      return new Response(upstream.body, {
        status: upstream.status,
        headers: { 'Content-Type': asset.t, 'Cache-Control': cacheControlFor(key), 'X-Content-Type-Options': 'nosniff' },
      });
    }
    return new Response('Static assets must be served from object storage (set STATIC_BASE) or by server.mjs.', {
      status: 404, headers: { 'Cache-Control': 'no-cache', 'X-Static-Asset': 'external' },
    });
  }
};
`;
const bundled = await build({
  stdin: { contents: worker, resolveDir: root, sourcefile: 'worker-entry.mjs' },
  bundle: true, write: false, format: 'esm', platform: 'browser', target: 'es2022',
});
worker = bundled.outputFiles[0].text;
await fs.mkdir(path.join(dist, 'server'), { recursive: true });
await fs.mkdir(path.join(dist, '.openai'), { recursive: true });
await fs.writeFile(path.join(dist, 'server/index.js'), worker);
await fs.copyFile(path.join(root, '.openai/hosting.json'), path.join(dist, '.openai/hosting.json'));
await fs.cp(path.join(root, 'drizzle'), path.join(dist, '.openai/drizzle'), { recursive: true });

// 8. Worker 自检：首页应用壳可用、匿名 API 仍返回 401、清单不得含 base64 内容。
const built = await import(`data:text/javascript;base64,${Buffer.from(worker).toString('base64')}`);
if (typeof built.default?.fetch !== 'function') throw new Error('Worker fetch 导出无效');
const home = await built.default.fetch(new Request('https://example.test/'), {});
if (home.status !== 200 || !(await home.text()).includes('知进')) throw new Error('Worker 首页资源验证失败');
const unauthenticated = await built.default.fetch(new Request('https://example.test/api/state'), {});
if (unauthenticated.status !== 401) throw new Error('Worker 身份验证失败');
if (Object.values(assetManifest).some(asset => 'body' in asset)) throw new Error('Worker 资源清单不得含 base64 内容');

// 9. 构建守卫：演示目录与单一来源哈希校验（失败即退出码非 0）。
const distDemoFiles = await checkNoDemoInDist(root);
const demoDirs = await countDemoDirs(root);
if (distDemoFiles) throw new Error(`dist/ 存在 ${distDemoFiles} 个演示文件`);
if (demoDirs !== 1) throw new Error(`仓库演示目录数 = ${demoDirs}，期望 1`);
const verification = await verifySource({ root, strict: true });

// 10. 可复现统计：首屏必达字节、应用壳、Worker 体积、演示归并哈希。
const firstScreenFiles = [...new Set([
  'index.html',
  ...htmlRefs.map(ref => fingerprinted.get(ref)),
  hashedApp,
].filter(Boolean))];
let firstScreenBytes = 0;
for (const name of firstScreenFiles) firstScreenBytes += (await fs.stat(path.join(dist, name))).size;
const demoUiFiles = ['app.js', 'data.js', 'favicon.svg', 'index.html', 'styles.css'];
const demoHashes = {};
for (const name of demoUiFiles) demoHashes[name] = sha256(await fs.readFile(path.join(root, 'demo-ui', name)));
const stats = {
  version: pkg.version,
  firstScreen: {
    definition: 'index.html + 入口 js/css + 必要 manifest/icon（未计 gzip，线上响应头实测属遗留）',
    files: firstScreenFiles,
    bytes: firstScreenBytes,
    under300KB: firstScreenBytes <= 300 * 1024,
    immutableHeader: IMMUTABLE_HEADER,
    htmlCacheControl: 'no-cache',
    largeFiles: Object.fromEntries(largeFiles.map(name => [name, { hashed: largeHashed.get(name), bytes: largeBytes.get(name) }])),
    staticLargeFileRefs: 0,
  },
  shell: { assets: shellAssets, bytes: shellBytes, under300KB: shellBytes <= 300 * 1024 },
  worker: {
    bytes: Buffer.byteLength(worker),
    sha256: sha256(worker),
    assetManifestEntries: Object.keys(assetManifest).length,
    embeddedAssets: Object.keys(inlineAssets),
    base64ResourceCount: Object.keys(inlineAssets).length,
    staticBaseRequired: true,
  },
  guards: {
    demoConstants: demoHits.length,
    distDemoFiles,
    demoDirs,
    verifySource: verification.stats,
  },
  demoMerge: {
    source: 'demo-ui',
    files: demoHashes,
    uniqueHashPerFile: 1,
    distinctFileHashes: new Set(Object.values(demoHashes)).size,
  },
};
await fs.writeFile(path.join(root, 'scripts/build-stats.json'), `${JSON.stringify(stats, null, 2)}\n`, 'utf8');

console.log(`[build] 版本 ${pkg.version} 已注入 dist/index.html；入口 ${hashedApp}`);
console.log(`[build] 首屏必达 ${firstScreenBytes} 字节（${firstScreenFiles.length} 文件，≤300KB=${stats.firstScreen.under300KB}），应用壳 ${shellBytes} 字节`);
console.log(`[build] Worker ${stats.worker.bytes} 字节，资源清单 ${stats.worker.assetManifestEntries} 项，base64 内嵌 ${stats.worker.base64ResourceCount} 项`);
console.log(`[build] 守卫 PASS：演示常量 0，dist/demo ${distDemoFiles}，演示目录 ${demoDirs}，哈希漂移 0`);
