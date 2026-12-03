#!/usr/bin/env node
/**
 * 单一来源校验器（P0-2 / P0-5 / N-8 / P3-2）。
 *
 * 两类校验：
 *   1. 清单 entries：mobile/www 与 iOS public 的关键文件哈希，防止产物漂移；
 *   2. parity：web/ 与 dist/ 规范副本必须逐字节一致，改源码不重建立即失败。
 * 另含演示常量、演示目录数、dist/demo、版本号注入四道构建守卫。
 *
 * CLI：
 *   node scripts/verify-source.mjs             校验，失败退出码非 0
 *   node scripts/verify-source.mjs --write     重新生成基线清单
 *   node scripts/verify-source.mjs --json      机器可读报告
 */
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const repoRoot = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
export const defaultManifestPath = path.join(repoRoot, 'scripts/source-manifest.json');

/** P0-5 点名的三处演示成绩原文 + 一处演示秒数原文；构建期任一命中即失败（按原文，不依赖行号）。 */
export const DEMO_CONSTANTS = Object.freeze([
  '从约70%／30分钟提升到85%／25分钟',
  '两场整卷17/30、11/25',
  '整卷21/35、18/25',
  '102分59秒、105分19秒',
]);

const SKIP_DIRS = new Set(['node_modules', '.git', '.cache', '.local-data', 'output', 'test-results', '.workbuddy']);
const GENERATED_NAMES = new Set(['index.html', 'notification-worker.js', 'cloud-bundle.js']);
const MANAGED_OUTPUTS = Object.freeze([
  'mobile/www',
  'mobile/ios/App/App/public',
]);

/** 以 fs.readdir 递归列出相对路径（POSIX 分隔符）。 */
export async function listFiles(directory, rootPath = directory) {
  let entries = [];
  try {
    entries = await fs.readdir(directory, { withFileTypes: true });
  } catch {
    return [];
  }
  const files = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.') || SKIP_DIRS.has(entry.name)) continue;
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await listFiles(absolute, rootPath));
    else if (entry.isFile()) files.push(path.relative(rootPath, absolute).split(path.sep).join('/'));
  }
  return files.sort();
}

/** 计算文件 SHA-256 与字节数。 */
export async function hashFile(filename) {
  const content = await fs.readFile(filename);
  return { sha256: crypto.createHash('sha256').update(content).digest('hex'), bytes: content.length };
}

/** 计算文本 SHA-256。 */
export function hashText(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

/** web/ → dist/ 中应逐字节相同的文件对（排除构建注入的三个文件与演示目录）。 */
export async function collectParity(rootPath = repoRoot) {
  const files = await listFiles(path.join(rootPath, 'web'), path.join(rootPath, 'web'));
  const pairs = [];
  for (const file of files) {
    if (file.startsWith('demo/') || GENERATED_NAMES.has(path.basename(file))) continue;
    try {
      await fs.access(path.join(rootPath, 'dist', file));
      pairs.push({ source: `web/${file}`, copy: `dist/${file}` });
    } catch {
      // 源文件尚未进入 dist（例如刚新增），不纳入基线，避免误报。
    }
  }
  return pairs.sort((a, b) => a.source.localeCompare(b.source));
}

/** 两个未纳管目录中，有 web/ 同源文件的关键产物哈希。 */
export async function collectEntries(rootPath = repoRoot) {
  const webFiles = new Set(await listFiles(path.join(rootPath, 'web'), path.join(rootPath, 'web')));
  const entries = [];
  for (const managed of MANAGED_OUTPUTS) {
    const directory = path.join(rootPath, managed);
    for (const file of await listFiles(directory, directory)) {
      if (file.startsWith('demo/') || file.startsWith('vendor/') || !webFiles.has(file)) continue;
      if (GENERATED_NAMES.has(path.basename(file))) continue;
      const full = path.join(directory, file);
      entries.push({ path: `${managed}/${file}`, ...await hashFile(full) });
    }
  }
  return entries.sort((a, b) => a.path.localeCompare(b.path));
}

/** 生成基线清单对象（不含时间戳，保证可重复）。 */
export async function buildManifest(rootPath = repoRoot) {
  return {
    version: 1,
    policy: 'entries = generated copies; parity = web/dist byte equality',
    entries: await collectEntries(rootPath),
    parity: await collectParity(rootPath),
  };
}

/** 写入基线清单。 */
export async function writeManifest(manifestPath = defaultManifestPath, rootPath = repoRoot) {
  const manifest = await buildManifest(rootPath);
  await fs.mkdir(path.dirname(manifestPath), { recursive: true });
  await fs.writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  return manifest;
}

/** 检查 web/app.js（或指定文件）是否含演示成绩原文。 */
export async function checkDemoConstants(sourcePath = path.join(repoRoot, 'web/app.js')) {
  let source = '';
  try {
    source = await fs.readFile(sourcePath, 'utf8');
  } catch {
    return [`无法读取 ${sourcePath}`];
  }
  return DEMO_CONSTANTS.filter(constant => source.includes(constant));
}

/** 统计 dist/ 下路径含 demo 段的文件数。 */
export async function checkNoDemoInDist(rootPath = repoRoot) {
  const files = await listFiles(path.join(rootPath, 'dist'), path.join(rootPath, 'dist'));
  return files.filter(file => file.split('/').includes('demo')).length;
}

/** 统计仓库内 demo/ 目录数（排除依赖与输出目录）。 */
export async function countDemoDirs(rootPath = repoRoot) {
  const count = async directory => {
    let entries = [];
    try {
      entries = await fs.readdir(directory, { withFileTypes: true });
    } catch {
      return 0;
    }
    let total = 0;
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.') || SKIP_DIRS.has(entry.name)) continue;
      // demo-ui 是归并后的唯一演示源；demo 是禁止出现的生产副本目录。
      if (entry.name === 'demo' || entry.name === 'demo-ui') total += 1;
      total += await count(path.join(directory, entry.name));
    }
    return total;
  };
  return count(rootPath);
}

/** 检查 dist/index.html 已注入版本号且不再含占位符。 */
export async function checkVersionInjection(rootPath = repoRoot) {
  const pkg = JSON.parse(await fs.readFile(path.join(rootPath, 'package.json'), 'utf8'));
  const html = await fs.readFile(path.join(rootPath, 'dist/index.html'), 'utf8');
  return { ok: !html.includes('__APP_VERSION__') && html.includes(pkg.version), version: pkg.version };
}

/**
 * 执行校验。返回 {ok, failures, stats}；strict=true 时失败抛错供构建守卫使用。
 * includeRepoChecks=false 时只做清单校验，便于测试注入临时目录。
 */
export async function verify({
  root = repoRoot,
  manifestPath = defaultManifestPath,
  includeRepoChecks = true,
  strict = false,
} = {}) {
  const failures = [];
  const stats = { entries: 0, skippedEntries: 0, parity: 0, demoConstants: 0, distDemoFiles: 0, demoDirs: 0 };
  let manifest = null;
  try {
    manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  } catch (error) {
    failures.push(`清单不可读：${manifestPath}（${error.message}）`);
  }

  // 部署沙箱只上传源码，可能不含被 gitignore 的 mobile/www 与 iOS public 产物目录；
  // 目录整体缺失时跳过其 entries（计入 skippedEntries），目录存在时逐条照旧校验。
  const missingManaged = [];
  for (const managed of MANAGED_OUTPUTS) {
    try {
      await fs.access(path.join(root, managed));
    } catch {
      missingManaged.push(`${managed}/`);
    }
  }

  if (manifest) {
    for (const entry of manifest.entries || []) {
      stats.entries += 1;
      if (missingManaged.some(prefix => entry.path.startsWith(prefix))) {
        stats.skippedEntries += 1;
        continue;
      }
      const filename = path.join(root, entry.path);
      try {
        const actual = await hashFile(filename);
        if (actual.sha256 !== entry.sha256 || actual.bytes !== entry.bytes)
          failures.push(`产物漂移：${entry.path} 期望 ${entry.sha256}/${entry.bytes}，实际 ${actual.sha256}/${actual.bytes}`);
      } catch (error) {
        failures.push(`产物缺失：${entry.path}（${error.message}）`);
      }
    }
    for (const pair of manifest.parity || []) {
      stats.parity += 1;
      try {
        const [source, copy] = await Promise.all([hashFile(path.join(root, pair.source)), hashFile(path.join(root, pair.copy))]);
        if (source.sha256 !== copy.sha256)
          failures.push(`源码/产物不一致：${pair.source} ≠ ${pair.copy}（改了 web/ 未重建？）`);
      } catch (error) {
        failures.push(`parity 文件缺失：${pair.source} 或 ${pair.copy}（${error.message}）`);
      }
    }
  }

  if (includeRepoChecks) {
    const hits = await checkDemoConstants(path.join(root, 'web/app.js'));
    stats.demoConstants = hits.length;
    for (const hit of hits) failures.push(`演示成绩常量未清除：${hit}`);
    stats.distDemoFiles = await checkNoDemoInDist(root);
    if (stats.distDemoFiles) failures.push(`dist/ 存在 ${stats.distDemoFiles} 个演示文件`);
    stats.demoDirs = await countDemoDirs(root);
    if (stats.demoDirs !== 1) failures.push(`仓库演示目录数 = ${stats.demoDirs}，期望 1`);
    try {
      const version = await checkVersionInjection(root);
      if (!version.ok) failures.push(`dist/index.html 版本号注入失败（期望 ${version.version}）`);
    } catch (error) {
      failures.push(`版本号注入校验失败：${error.message}`);
    }
  }

  const result = { ok: failures.length === 0, failures, stats };
  if (strict && !result.ok) throw new Error(`[verify-source] 校验失败 ${failures.length} 项：\n${failures.join('\n')}`);
  return result;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const write = process.argv.includes('--write');
  const json = process.argv.includes('--json');
  if (write) {
    const manifest = await writeManifest();
    if (json) console.log(JSON.stringify({ written: true, ...manifest }));
    else console.log(`[verify-source] 基线已写入：${path.relative(repoRoot, defaultManifestPath)}（entries=${manifest.entries.length}, parity=${manifest.parity.length}）`);
  } else {
    const result = await verify();
    if (json) console.log(JSON.stringify(result));
    else {
      for (const failure of result.failures) console.error(`[verify-source] FAIL ${failure}`);
      console.log(`[verify-source] ${result.ok ? 'PASS' : 'FAIL'} entries=${result.stats.entries} skipped=${result.stats.skippedEntries} parity=${result.stats.parity} demoDirs=${result.stats.demoDirs} distDemo=${result.stats.distDemoFiles}`);
    }
    if (!result.ok) process.exit(1);
  }
}
