import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { cacheControlFor } from '../server.mjs';
import { CAPABILITIES, capabilityMatrix, detectMode } from '../web/capability-config.mjs';
import * as source from '../scripts/verify-source.mjs';

const root = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const dist = path.join(root, 'dist');
const stats = JSON.parse(await fs.readFile(path.join(root, 'scripts/build-stats.json'), 'utf8'));
const sha256 = content => crypto.createHash('sha256').update(content).digest('hex');

test('P2-5 能力矩阵接口与四类能力固定', () => {
  assert.deepEqual(CAPABILITIES.offline, { push: false, sync: false, login: false, export: true });
  assert.deepEqual(CAPABILITIES.cloud, { push: true, sync: true, login: true, export: true });
  assert.deepEqual(capabilityMatrix('offline'), { mode: 'offline', capabilities: CAPABILITIES.offline });
  assert.deepEqual(capabilityMatrix('unknown').capabilities, CAPABILITIES.cloud);
  assert.equal(typeof detectMode, 'function');
});

test('P0-1 首屏入口不含两件大件的静态引用，且大件独立产出', async () => {
  const html = await fs.readFile(path.join(dist, 'index.html'), 'utf8');
  assert.doesNotMatch(html, /cloud-bundle/);
  assert.doesNotMatch(html, /reference-content/);
  const entry = html.match(/<script type="module" src="\.\/(app\.[a-f0-9]{12}\.js)"/);
  assert.ok(entry, 'HTML 必须引用带指纹的入口 JS');
  const app = await fs.readFile(path.join(dist, entry[1]), 'utf8');
  const staticSpecifiers = [...app.matchAll(/(?:import|export)\s+(?:[^'"]*?from\s*)?['"](\.\/[^'"]+)['"]/g)].map(match => match[1]);
  assert.ok(!staticSpecifiers.includes('./cloud-bundle.js'), '未登录不得静态导入 cloud-bundle');
  assert.ok(!staticSpecifiers.includes('./reference-content.mjs'), '未开方法库不得静态导入 reference-content');
  for (const name of ['cloud-bundle.js', 'reference-content.mjs']) {
    const hashed = stats.firstScreen.largeFiles[name].hashed;
    const [base, extension] = [name.slice(0, -path.extname(name).length), path.extname(name)];
    assert.equal(hashed, `${base}.${hashed.slice(base.length + 1, -extension.length)}${extension}`);
    assert.match(hashed, new RegExp(`^${base.replace(/[.-]/g, '\\$&')}\\.[a-f0-9]{12}${extension.replace('.', '\\.')}$`));
    const content = await fs.readFile(path.join(dist, hashed));
    assert.equal(content.length, stats.firstScreen.largeFiles[name].bytes);
    assert.ok(!stats.firstScreen.files.includes(hashed), '大件不得进入首屏必达集合');
  }
});

test('P0-1 带指纹资源 immutable、HTML/规范名 no-cache', () => {
  assert.equal(cacheControlFor('/app.012345abcdef.js'), 'public, max-age=31536000, immutable');
  assert.equal(cacheControlFor('/index.html'), 'no-cache');
  assert.equal(cacheControlFor('/app.js'), 'no-cache');
  assert.equal(cacheControlFor('/styles.012345abcdef.css'), 'public, max-age=31536000, immutable');
});

test('P0-1 首屏必达字节统计与实际产物一致', async t => {
  let actual = 0;
  for (const name of stats.firstScreen.files) actual += (await fs.stat(path.join(dist, name))).size;
  assert.equal(actual, stats.firstScreen.bytes);
  assert.ok(stats.firstScreen.under300KB, `首屏 ${actual} 字节超过 300KB`);
  t.diagnostic(`首屏必达 ${actual} 字节 / ${stats.firstScreen.files.length} 文件（口径：${stats.firstScreen.definition}）`);
});

test('P2-1 Worker 资源外置：清单化、仅应用壳内嵌、体积如实记录', async t => {
  const worker = await fs.readFile(path.join(dist, 'server/index.js'), 'utf8');
  assert.equal(stats.worker.base64ResourceCount, 1);
  assert.deepEqual(stats.worker.embeddedAssets, ['/index.html']);
  assert.ok(stats.worker.assetManifestEntries > 0);
  assert.match(worker, /X-Static-Asset/);
  assert.match(worker, /public, max-age=31536000, immutable/);
  assert.ok(!/[A-Za-z0-9+/=]{12000,}/.test(worker), 'Worker 不得再内嵌整包 base64 资源');
  assert.equal(crypto.createHash('sha256').update(worker).digest('hex'), stats.worker.sha256);
  t.diagnostic(`Worker ${stats.worker.bytes} 字节（目标 ≤100KB，实际差距 ${Math.max(0, stats.worker.bytes - 100 * 1024)} 字节），资源清单 ${stats.worker.assetManifestEntries} 项，base64 内嵌 ${stats.worker.base64ResourceCount} 项`);
});

test('P2-2 应用壳 ≤300KB，占位符已在构建产物中替换', async t => {
  assert.ok(stats.shell.under300KB, `应用壳 ${stats.shell.bytes} 字节超过 300KB`);
  const sw = await fs.readFile(path.join(dist, 'notification-worker.js'), 'utf8');
  assert.ok(!sw.includes('__APP_SHELL_'));
  assert.match(sw, /addEventListener\('push'/);
  assert.match(sw, /addEventListener\('notificationclick'/);
  assert.match(sw, /history\.replaceState\(null,"",location\.pathname\+"\?offline"/);
  t.diagnostic(`应用壳 ${stats.shell.bytes} 字节 / ${stats.shell.assets.length} 资源`);
});

test('P3-1 版本号单一来源：源码占位符、产物已注入', async () => {
  const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  const sourceHtml = await fs.readFile(path.join(root, 'web/index.html'), 'utf8');
  const builtHtml = await fs.readFile(path.join(dist, 'index.html'), 'utf8');
  assert.match(sourceHtml, /__APP_VERSION__/);
  assert.ok(!builtHtml.includes('__APP_VERSION__'));
  assert.ok(builtHtml.includes(pkg.version));
});

test('P0-5/N-8/P3-2 演示副本归并且生产产物无 demo', async () => {
  const files = await source.listFiles(dist, dist);
  assert.equal(files.filter(file => file.split('/').includes('demo')).length, 0);
  assert.equal(await source.countDemoDirs(root), 1);
  assert.equal(stats.guards.distDemoFiles, 0);
  assert.equal(stats.demoMerge.uniqueHashPerFile, 1);
  assert.equal(stats.demoMerge.source, 'demo-ui');
  for (const [name, expected] of Object.entries(stats.demoMerge.files)) {
    const actual = sha256(await fs.readFile(path.join(root, 'demo-ui', name)));
    assert.equal(actual, expected, `${name} 归并后哈希必须与归并前一致`);
  }
});

test('P0-5 构建守卫的三处演示成绩原文有精确字面量', () => {
  assert.equal(source.DEMO_CONSTANTS.length, 4);
  assert.ok(source.DEMO_CONSTANTS.includes('从约70%／30分钟提升到85%／25分钟'));
  assert.ok(source.DEMO_CONSTANTS.includes('两场整卷17/30、11/25'));
  assert.ok(source.DEMO_CONSTANTS.includes('整卷21/35、18/25'));
  assert.ok(source.DEMO_CONSTANTS.includes('102分59秒、105分19秒'));
});

test('P0-2 verify-source 检测产物漂移（临时副本，不留脏状态）', async () => {
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'xingce-verify-'));
  const manifestPath = path.join(temporary, 'manifest.json');
  const sample = path.join(temporary, 'sample.txt');
  try {
    await fs.writeFile(sample, 'before', 'utf8');
    await fs.writeFile(manifestPath, JSON.stringify({
      version: 1,
      entries: [{ path: 'sample.txt', sha256: sha256('before'), bytes: Buffer.byteLength('before') }],
      parity: [],
    }), 'utf8');
    const before = await source.verify({ root: temporary, manifestPath, includeRepoChecks: false });
    assert.equal(before.ok, true);
    await fs.writeFile(sample, 'after', 'utf8');
    const after = await source.verify({ root: temporary, manifestPath, includeRepoChecks: false });
    assert.equal(after.ok, false);
    assert.ok(after.failures.some(failure => failure.includes('产物漂移')));
    await fs.writeFile(sample, 'before', 'utf8');
    const restored = await source.verify({ root: temporary, manifestPath, includeRepoChecks: false });
    assert.equal(restored.ok, true);
  } finally {
    await fs.rm(temporary, { recursive: true, force: true });
  }
});

test('P0-2 verify-source 检测源码/产物不配对（临时副本）', async () => {
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'xingce-parity-'));
  const manifestPath = path.join(temporary, 'manifest.json');
  try {
    await fs.mkdir(path.join(temporary, 'web'));
    await fs.mkdir(path.join(temporary, 'dist'));
    await fs.writeFile(path.join(temporary, 'web/a.mjs'), 'export const a=1;\n', 'utf8');
    await fs.writeFile(path.join(temporary, 'dist/a.mjs'), 'export const a=2;\n', 'utf8');
    await fs.writeFile(manifestPath, JSON.stringify({
      version: 1,
      entries: [],
      parity: [{ source: 'web/a.mjs', copy: 'dist/a.mjs' }],
    }), 'utf8');
    const result = await source.verify({ root: temporary, manifestPath, includeRepoChecks: false });
    assert.equal(result.ok, false);
    assert.ok(result.failures.some(failure => failure.includes('源码/产物不一致')));
  } finally {
    await fs.rm(temporary, { recursive: true, force: true });
  }
});

test('P0-2 mobile 产物目录整体缺失时跳过其清单条目；目录存在时照旧失败（临时副本）', async () => {
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'xingce-managed-'));
  const manifestPath = path.join(temporary, 'manifest.json');
  try {
    await fs.mkdir(path.join(temporary, 'web'));
    await fs.mkdir(path.join(temporary, 'dist'));
    await fs.writeFile(path.join(temporary, 'web/a.mjs'), 'export const a=1;\n', 'utf8');
    await fs.writeFile(path.join(temporary, 'dist/a.mjs'), 'export const a=1;\n', 'utf8');
    // 两个被 gitignore 的产物目录都不存在：对应 entries 应被跳过并计入 skippedEntries。
    const manifest = {
      version: 1,
      entries: [
        { path: 'mobile/www/a.mjs', sha256: sha256('anything'), bytes: 9 },
        { path: 'mobile/ios/App/App/public/a.mjs', sha256: sha256('anything'), bytes: 9 },
      ],
      parity: [{ source: 'web/a.mjs', copy: 'dist/a.mjs' }],
    };
    await fs.writeFile(manifestPath, JSON.stringify(manifest), 'utf8');
    const absent = await source.verify({ root: temporary, manifestPath, includeRepoChecks: false });
    assert.equal(absent.ok, true);
    assert.equal(absent.stats.skippedEntries, 2);
    // 目录存在但文件哈希不符：必须仍然失败（本地漂移检测语义不变）。
    await fs.mkdir(path.join(temporary, 'mobile/www'), { recursive: true });
    await fs.writeFile(path.join(temporary, 'mobile/www/a.mjs'), 'export const a=2;\n', 'utf8');
    const present = await source.verify({ root: temporary, manifestPath, includeRepoChecks: false });
    assert.equal(present.ok, false);
    assert.equal(present.stats.skippedEntries, 1);
    assert.ok(present.failures.some(failure => failure.includes('产物漂移：mobile/www/a.mjs')));
  } finally {
    await fs.rm(temporary, { recursive: true, force: true });
  }
});

test('P0-2 mobile/build.mjs 不再持有中文文案替换字面量', async () => {
  const text = await fs.readFile(path.join(root, 'mobile/build.mjs'), 'utf8');
  assert.doesNotMatch(text, /[\u4e00-\u9fff]/);
  assert.match(text, /capabilityMatrix/);
  assert.match(text, /OFFLINE_REPLACEMENTS/);
  assert.doesNotMatch(text, /\.replace\(/);
});
